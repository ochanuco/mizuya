import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
	findTranscript,
	type Reply,
	replyAfter,
	type Transcript,
} from "./agent-reply.ts";
import { err, ok, type Result } from "./lib/core.ts";
import type { Logger } from "./logger.ts";
import type { RexClient, RexPane, RexStatus } from "./rex.ts";
import type {
	SeatAgent,
	SeatEngine,
	SeatEngineError,
	SeatHandle,
	SeatMessage,
} from "./seat-engine.ts";
import type { SeatPersonaArgs } from "./seat-persona.ts";
import type { createSeatWorktrees } from "./seat-worktree.ts";

export type RexEngineOptions = {
	rex: RexClient;
	worktrees: ReturnType<typeof createSeatWorktrees>;
	/** 席の agent に渡す環境（seatEnv）。 */
	seatEnv: Record<string, string>;
	/** Claude の席にだけ足す環境（claudeSeatEnv）。 */
	claudeEnv?: Record<string, string>;
	/** 席の記録（どの席がどのペインにいるか）と、ペインに渡す環境のファイルを置く場所。 */
	stateDir: string;
	/** 環境のファイルを読んで消してから agent を起こすコマンド（seat-launch.sh）。 */
	launcher: string;
	claudeBin: string;
	codexBin: string;
	claudeConfigDir: string;
	codexHome: string;
	/** 席の作業場所を Claude CLI の信頼済みにし、登録した realpath を返す。 */
	trust: (dir: string) => Promise<Result<string, { reason: string }>>;
	/** 人格を席の agent に渡す起動引数。最初の起動にも、開き直しにも、再開にも付ける。 */
	personaArgs: SeatPersonaArgs;
	logger: Logger;
	pollMs?: number;
	/** 許可を求めて止まったままこの時間がたったら、受付に知らせる。auto モードの判定の間も blocked になるので、すぐには知らせない。 */
	permissionAfterMs?: number;
	/** ターンが終わったのに最後の返事が記録に無いとき、記録が書き出されるのをこの時間まで待つ。 */
	replyWaitMs?: number;
	now?: () => Date;
};

const TERMINAL_PREFIX = "rex:";
const POLL_MS = 2_000;
const PERMISSION_AFTER_MS = 60_000;
const REPLY_WAIT_MS = 10_000;
const REPLY_RETRY_MS = 500;
const STATE_FILE = "rex-seats.json";
const RESUME_LOOKBACK_MS = 30 * 24 * 60 * 60_000;
/** 打つ一行目。続く本文を貼るので、本文が / や ! で始まってもコマンドにならない。 */
const LEAD = "受付が持ち主の投稿から渡す続きです。次の内容に従ってください。";

const SEAT_CLAUDE_FLAGS = ["--permission-mode", "auto"];
/**
 * 承認なし・sandbox なしで動かす（持ち主の方針）。コンテナが外側の囲いで、秘密の読み出しは managed hook（src/guard）が止める。
 * 記憶の道具が Akarin の記憶を読み書きするよう、Codex が動かすコマンドにだけ YUNOMI_PARTNER を渡す。
 */
const SEAT_CODEX_FLAGS = [
	"-s",
	"danger-full-access",
	"-a",
	"never",
	"-c",
	"check_for_update_on_startup=false",
	"-c",
	"shell_environment_policy.set.YUNOMI_PARTNER=akarin",
];

type Saved = {
	terminal: string;
	path: string;
	cwd: string;
	agent: SeatAgent;
	model: string | null;
	dispatchId: string;
	pane: RexPane;
	launchedAt: string;
	inFlight: boolean;
	sentAt: string | null;
	mark: { path: string; lines: number } | null;
	queue: string[];
};

type Run = Omit<Saved, "launchedAt" | "sentAt"> & {
	launchedAt: Date;
	sentAt: Date | null;
	sawWorking: boolean;
	/** 持ち主がペインで打って動いている。終わるまで受付の言葉は渡さない。 */
	busy: boolean;
	blockedSince: Date | null;
	permissionSent: boolean;
	pendingModel: string | null;
};

type State = {
	runs: Saved[];
	/** 席の worktree ごとの、続きを起こす会話の ID。寝かせた席を起こすのに使う。 */
	sessions: Record<string, { agent: SeatAgent; sessionId: string }>;
};

const failed = (command: string, reason: string): SeatEngineError => ({
	type: "EngineFailed",
	command,
	reason,
});

const isGone = (reason: string) => /not found|no such/i.test(reason);

/**
 * Rex のペインで席を回す。席の agent は対話のまま動き、持ち主は Rex のアプリから同じペインに入れる。
 * ターンの終わりは agent が Rex に知らせる状態（working から done）で知り、返事は agent の会話の記録から読む。
 * 状態の知らせは取りこぼしうるので、イベントを待たずに状態を読み直し続ける。
 * どの席がどのペインにいるかを stateDir に書くので、受付を作り直しても、Rex のサーバーが生きていれば席は続く。
 */
export const createRexEngine = (
	opts: RexEngineOptions,
): SeatEngine & { close: () => Promise<void> } => {
	const log = opts.logger;
	const now = opts.now ?? (() => new Date());
	const pollMs = opts.pollMs ?? POLL_MS;
	const permissionAfterMs = opts.permissionAfterMs ?? PERMISSION_AFTER_MS;
	const replyWaitMs = opts.replyWaitMs ?? REPLY_WAIT_MS;
	const runs = new Map<string, Run>();
	let sessions: State["sessions"] = {};
	const inbox: SeatMessage[] = [];
	let wake: (() => void) | null = null;
	let timer: ReturnType<typeof setInterval> | null = null;
	let polling = false;
	const stateFile = join(opts.stateDir, STATE_FILE);
	const envDir = join(opts.stateDir, "rex-env");

	const emit = (
		msg: Omit<SeatMessage, "outcome" | "stopReason"> & Partial<SeatMessage>,
	) => {
		inbox.push({ outcome: null, stopReason: null, ...msg });
		wake?.();
	};

	const save = async () => {
		const state: State = {
			sessions,
			runs: [...runs.values()].map((r) => ({
				terminal: r.terminal,
				path: r.path,
				cwd: r.cwd,
				agent: r.agent,
				model: r.model,
				dispatchId: r.dispatchId,
				pane: r.pane,
				launchedAt: r.launchedAt.toISOString(),
				inFlight: r.inFlight,
				sentAt: r.sentAt?.toISOString() ?? null,
				mark: r.mark,
				queue: r.queue,
			})),
		};
		await mkdir(dirname(stateFile), { recursive: true });
		const tmp = `${stateFile}.${randomUUID()}`;
		await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
		await rename(tmp, stateFile);
	};

	const load = async (): Promise<State> => {
		try {
			return JSON.parse(await readFile(stateFile, "utf8")) as State;
		} catch {
			return { runs: [], sessions: {} };
		}
	};

	/** 秘密はペインの起動コマンド（Rex が平文で残す）に載せず、ファイルで渡す。seat-launch.sh が読んで消す。 */
	const writeEnv = async (agent: SeatAgent) => {
		await mkdir(envDir, { recursive: true, mode: 0o700 });
		const env = {
			...opts.seatEnv,
			...(agent === "claude" ? opts.claudeEnv : {}),
		};
		const file = join(envDir, `${randomUUID()}.env`);
		const lines = Object.entries(env)
			.filter(([, v]) => !v.includes("\n"))
			.map(([k, v]) => `${k}=${v}`);
		await writeFile(file, `${lines.join("\n")}\n`, { mode: 0o600 });
		return file;
	};

	const transcript = (run: Run, since: Date) =>
		findTranscript({
			agent: run.agent,
			cwd: run.cwd,
			claudeConfigDir: opts.claudeConfigDir,
			codexHome: opts.codexHome,
			since,
		});

	const argvOf = (
		agent: SeatAgent,
		model: string | null,
		how: "start" | "resume",
		sessionId: string | null,
		persona: readonly string[],
		prompt: string,
	) => {
		if (agent === "claude") {
			const resume =
				how === "start"
					? ["--session-id", randomUUID()]
					: sessionId
						? ["--resume", sessionId]
						: ["--continue"];
			return [
				opts.claudeBin,
				...SEAT_CLAUDE_FLAGS,
				...persona,
				...(model ? ["--model", model] : []),
				...resume,
				prompt,
			];
		}
		// Codex は Claude の opus のような短い名前を解決しない
		const flags = [
			...SEAT_CODEX_FLAGS,
			...persona,
			...(model ? ["-m", `gpt-5.6-${model}`] : []),
		];
		if (how === "start") return [opts.codexBin, ...flags, prompt];
		return [
			opts.codexBin,
			...flags,
			"resume",
			...(sessionId ? [sessionId] : ["--last"]),
			prompt,
		];
	};

	/** ペインを開き、最初の指示を起動の引数で渡す。起動の引数の指示は打った言葉として読まれる。 */
	const open = async (
		run: Pick<Run, "terminal" | "path" | "cwd" | "agent" | "model">,
		how: "start" | "resume",
		prompt: string,
	): Promise<
		Result<{ pane: RexPane; mark: Saved["mark"] }, SeatEngineError>
	> => {
		const sessionId =
			how === "resume" ? (sessions[run.path]?.sessionId ?? null) : null;
		const before =
			how === "resume"
				? await findTranscript({
						agent: run.agent,
						cwd: run.cwd,
						claudeConfigDir: opts.claudeConfigDir,
						codexHome: opts.codexHome,
						since: new Date(now().getTime() - RESUME_LOOKBACK_MS),
					})
				: null;
		const persona = await opts.personaArgs(run.agent);
		if (!persona.ok) return err(failed("persona", persona.error.reason));
		const envFile = await writeEnv(run.agent);
		const opened = await opts.rex.open({
			label: basename(run.path),
			cwd: run.cwd,
			argv: [
				opts.launcher,
				envFile,
				...argvOf(run.agent, run.model, how, sessionId, persona.value, prompt),
			],
		});
		if (!opened.ok)
			return err(failed(opened.error.command, opened.error.reason));
		return ok({
			pane: opened.value,
			mark: before ? { path: before.path, lines: before.lines } : null,
		});
	};

	const kill = async (run: Run) => {
		const killed = await opts.rex.kill(run.pane.sessionId);
		if (!killed.ok && !isGone(killed.error.reason)) {
			log.warn("rex seat kill failed", {
				terminal: run.terminal,
				reason: killed.error.reason,
			});
		}
	};

	const sendTurn = async (run: Run, text: string) => {
		run.sawWorking = false;
		run.sentAt = now();
		run.inFlight = true;
		if (run.pendingModel !== null) {
			// モデルは起動の引数でしか確実に変えられないので、同じ会話のまま起こし直して続きを渡す
			run.model = run.pendingModel;
			run.pendingModel = null;
			await kill(run);
			const reopened = await open(run, "resume", text);
			if (!reopened.ok) {
				run.inFlight = false;
				await save();
				emit({
					...head(run),
					type: "escalation",
					body: "",
					stopReason: "turn_failed",
				});
				return;
			}
			run.pane = reopened.value.pane;
			run.mark = reopened.value.mark;
			await save();
			return;
		}
		const t = await transcript(run, run.launchedAt);
		run.mark = t ? { path: t.path, lines: t.lines } : null;
		const sent = await opts.rex.submit(run.pane, LEAD, text);
		if (!sent.ok) {
			log.error("rex seat send failed", {
				terminal: run.terminal,
				reason: sent.error.reason,
			});
			run.inFlight = false;
			emit({
				...head(run),
				type: "escalation",
				body: "",
				stopReason: "turn_failed",
			});
		}
		await save();
	};

	const head = (run: Run) => ({
		id: randomUUID(),
		from: run.terminal,
		subject: "",
		dispatchId: run.dispatchId,
	});

	const readReply = async (
		run: Run,
	): Promise<{ reply: Reply; found: Transcript | null }> => {
		let found: Transcript | null = null;
		let reply: Reply = { text: "", settled: false };
		if (run.mark !== null) {
			reply = await replyAfter(run.agent, run.mark.path, run.mark.lines);
		}
		if (reply.text.trim() === "") {
			found = await transcript(run, run.launchedAt);
			// 前の記録の続きでなければ、新しい会話の記録を頭から読む
			if (found && found.path !== run.mark?.path)
				reply = await replyAfter(run.agent, found.path, 0);
		}
		return { reply, found };
	};

	const finish = async (run: Run) => {
		run.inFlight = false;
		let { reply, found } = await readReply(run);
		// agent はペインに done を出してから会話の記録を書き出すことがあるので、最後の返事が無ければしばらく読み直す
		for (
			let waited = 0;
			!reply.settled && waited < replyWaitMs;
			waited += REPLY_RETRY_MS
		) {
			await new Promise((r) => setTimeout(r, REPLY_RETRY_MS));
			({ reply, found } = await readReply(run));
		}
		const { text } = reply;
		if (!reply.settled) {
			log.warn("seat reply unsettled", {
				terminal: run.terminal,
				empty: text.trim() === "",
			});
		}
		found ??= await transcript(run, run.launchedAt);
		if (found)
			sessions[run.path] = { agent: run.agent, sessionId: found.sessionId };
		const queued = run.queue.splice(0);
		const body = text.trim();
		if (queued.length > 0) {
			// 続きをすぐ渡すので、このターンの返事は途中経過として書く
			if (body !== "") emit({ ...head(run), type: "status", body: text });
			await sendTurn(run, queued.join("\n\n---\n\n"));
			return;
		}
		if (body === "") {
			emit({
				...head(run),
				type: "escalation",
				body: "",
				stopReason: "no_reply",
			});
		} else {
			emit({
				...head(run),
				type: "worker_done",
				body: text,
				outcome: "succeeded",
			});
		}
		await save();
	};

	const observe = async (run: Run, st: RexStatus | null) => {
		const state = st?.state ?? "";
		if (state !== "blocked") {
			run.blockedSince = null;
			run.permissionSent = false;
		}
		if (state === "working") {
			if (run.inFlight) run.sawWorking = true;
			else run.busy = true;
			return;
		}
		if (state === "blocked") {
			run.blockedSince ??= now();
			if (
				!run.permissionSent &&
				now().getTime() - run.blockedSince.getTime() >= permissionAfterMs
			) {
				run.permissionSent = true;
				emit({
					...head(run),
					type: "permission",
					body: st?.msg || st?.kind || "",
				});
			}
			return;
		}
		if (state !== "done" && state !== "idle") return;
		if (run.inFlight) {
			const after =
				st !== null && run.sentAt !== null && st.updatedAt > run.sentAt;
			if ((state === "done" && after) || (state === "idle" && run.sawWorking))
				await finish(run);
			return;
		}
		// 受付が渡していないターン（持ち主がペインで打った言葉）の返事は投稿に書かない
		run.busy = false;
		if (run.queue.length > 0)
			await sendTurn(run, run.queue.splice(0).join("\n\n---\n\n"));
	};

	const poll = async () => {
		if (polling) return;
		polling = true;
		try {
			for (const run of [...runs.values()]) {
				const st = await opts.rex.status(run.pane);
				if (!st.ok) {
					if (!isGone(st.error.reason)) continue;
					// agent が終わってペインが閉じた。会話と worktree は残っているので、受付が寝かせた席として扱える
					runs.delete(run.terminal);
					await save();
					log.warn("rex seat pane gone", { terminal: run.terminal });
					emit({
						...head(run),
						type: "escalation",
						body: "",
						stopReason: "turn_failed",
					});
					continue;
				}
				await observe(run, st.value);
			}
		} catch (e) {
			log.error("rex seat poll crashed", { error: String(e) });
		} finally {
			polling = false;
		}
	};

	const stop = async (run: Run) => {
		runs.delete(run.terminal);
		await kill(run);
		await save();
	};

	const launch = async (
		path: string,
		spec: string,
		agent: SeatAgent,
		how: "start" | "resume",
		model: string | null,
	): Promise<Result<SeatHandle, SeatEngineError>> => {
		let cwd = await realpath(path).catch(() => path);
		// Codex は worktree の元のリポジトリ（席の元）で信頼を引くので、受付が起動時に 1 度だけ登録する
		if (agent === "claude") {
			const trusted = await opts.trust(path);
			if (!trusted.ok) {
				return err({
					type: "SeatTrustFailed",
					command: "trust",
					reason: trusted.error.reason,
				});
			}
			cwd = trusted.value;
		}
		const terminal = `${TERMINAL_PREFIX}${basename(path)}`;
		const prev = runs.get(terminal);
		if (prev) await stop(prev);
		const base = { terminal, path, cwd, agent, model };
		const opened = await open(base, how, spec);
		if (!opened.ok) return opened;
		const at = now();
		const run: Run = {
			...base,
			dispatchId: randomUUID(),
			pane: opened.value.pane,
			launchedAt: at,
			inFlight: true,
			sentAt: at,
			sawWorking: false,
			busy: false,
			mark: opened.value.mark,
			queue: [],
			blockedSince: null,
			permissionSent: false,
			pendingModel: null,
		};
		runs.set(terminal, run);
		await save();
		return ok({ dispatchId: run.dispatchId, terminal, path });
	};

	return {
		close: async () => {
			if (timer) clearInterval(timer);
			timer = null;
		},
		start: async () => {
			if (timer !== null) return ok(undefined);
			const pinged = await opts.rex.ping();
			if (!pinged.ok)
				return err(failed(pinged.error.command, pinged.error.reason));
			const state = await load();
			sessions = state.sessions ?? {};
			const live = await opts.rex.sessions();
			if (!live.ok) return err(failed(live.error.command, live.error.reason));
			const alive = new Set(live.value.map((s) => s.sessionId));
			// 受付だけが作り直されたときは、Rex のサーバーに残っている席のペインにつなぎ直す
			for (const s of state.runs) {
				if (!alive.has(s.pane.sessionId)) continue;
				runs.set(s.terminal, {
					...s,
					launchedAt: new Date(s.launchedAt),
					sentAt: s.sentAt ? new Date(s.sentAt) : null,
					sawWorking: false,
					busy: false,
					blockedSince: null,
					permissionSent: false,
					pendingModel: null,
				});
			}
			const known = new Set([...runs.values()].map((r) => r.pane.sessionId));
			for (const s of live.value) {
				// 記録に無い席のペインは、前の受付が閉じそこねたもの。持ち主が自分で開いたペインには触らない
				if (s.label.startsWith("seat-") && !known.has(s.sessionId))
					await opts.rex.kill(s.sessionId);
			}
			await save();
			timer = setInterval(() => void poll(), pollMs);
			void poll();
			return ok(undefined);
		},
		startSeat: async ({ name, spec, agent, model = null }) => {
			const added = await opts.worktrees.add(name);
			if (!added.ok) return added;
			delete sessions[added.value];
			return launch(added.value, spec, agent, "start", model);
		},
		resumeSeat: async ({ path, spec, agent, model = null }) => {
			if (!(await opts.worktrees.exists(path))) {
				return err({
					type: "SeatWorktreeMissing",
					command: "resume",
					reason: path,
				});
			}
			return launch(path, spec, agent, "resume", model);
		},
		switchModel: async ({ terminal, model }) => {
			const run = runs.get(terminal);
			if (!run) return err(failed("switchModel", `no seat: ${terminal}`));
			run.pendingModel = model;
			return ok(undefined);
		},
		send: async ({ dispatchId, subject, body }) => {
			const run = [...runs.values()].find((r) => r.dispatchId === dispatchId);
			if (!run)
				return err(failed("send", `no seat for dispatch ${dispatchId}`));
			const text = `【${subject}】\n\n${body}`;
			if (run.inFlight || run.busy) {
				run.queue.push(text);
				await save();
			} else {
				await sendTurn(run, text);
			}
			return ok({ dispatchId: run.dispatchId, terminal: run.terminal });
		},
		answerPermission: async ({ terminal, allow }) => {
			const run = runs.get(terminal);
			if (!run) return err(failed("answerPermission", `no seat: ${terminal}`));
			// 許可の画面は、選ばれている「はい」を Enter で、「いいえ」を Esc で選ぶ
			const r = await opts.rex.key(run.pane, allow ? "enter" : "escape");
			return r.ok
				? ok(undefined)
				: err(failed(r.error.command, r.error.reason));
		},
		stopSeat: async ({ dispatchId, terminal }) => {
			const run =
				(terminal ? runs.get(terminal) : undefined) ??
				[...runs.values()].find(
					(r) => dispatchId !== null && r.dispatchId === dispatchId,
				);
			if (run) await stop(run);
			return ok(undefined);
		},
		removeWorktree: async (path) => {
			delete sessions[path];
			await save();
			return opts.worktrees.remove(path);
		},
		closeTerminal: async (handle) => {
			const run = runs.get(handle);
			if (run) await stop(run);
			return ok(undefined);
		},
		liveTerminals: async () => ok(new Set(runs.keys())),
		residue: () => opts.worktrees.residue(),
		waitMessages: async (timeoutMs) => {
			if (inbox.length === 0) {
				await new Promise<void>((resolve) => {
					const t = setTimeout(resolve, timeoutMs);
					wake = () => {
						clearTimeout(t);
						resolve();
					};
				});
				wake = null;
			}
			return ok(inbox.splice(0));
		},
	};
};
