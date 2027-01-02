import {
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeProjectDir } from "./agent-reply.ts";
import { err, ok } from "./lib/core.ts";
import { silentLogger } from "./logger.ts";
import type { RexClient, RexPane, RexStatus } from "./rex.ts";
import { createRexEngine } from "./rex-engine.ts";
import type { SeatMessage } from "./seat-engine.ts";
import { seatPersonaArgs } from "./seat-persona.ts";
import { personaDirsWithFiles, tempDir } from "./test-support.ts";

type Pane = RexPane & {
	label: string;
	cwd: string;
	argv: readonly string[];
	status: RexStatus | null;
	submitted: { lead: string; body: string }[];
	keys: string[];
};

/** Rex のサーバーの偽物。ペインの状態はテストが書き換える。 */
const fakeRex = () => {
	const panes: Pane[] = [];
	const killed: string[] = [];
	let n = 0;
	const find = (pane: RexPane) =>
		panes.find(
			(p) => p.sessionId === pane.sessionId && !killed.includes(p.sessionId),
		);
	const client: RexClient = {
		ping: async () => ok(undefined),
		open: async ({ label, cwd, argv }) => {
			n++;
			const pane: Pane = {
				sessionId: `session:${n}`,
				blockId: `block:${n}`,
				label,
				cwd,
				argv,
				status: null,
				submitted: [],
				keys: [],
			};
			panes.push(pane);
			return ok({ sessionId: pane.sessionId, blockId: pane.blockId });
		},
		status: async (pane) => {
			const p = find(pane);
			return p
				? ok(p.status)
				: err({ command: "rex api", reason: "block not found" });
		},
		submit: async (pane, lead, body) => {
			find(pane)?.submitted.push({ lead, body });
			return ok(undefined);
		},
		key: async (pane, key) => {
			find(pane)?.keys.push(key);
			return ok(undefined);
		},
		kill: async (sessionId) => {
			killed.push(sessionId);
			return ok(undefined);
		},
		sessions: async () =>
			ok(
				panes
					.filter((p) => !killed.includes(p.sessionId))
					.map((p) => ({ sessionId: p.sessionId, label: p.label })),
			),
	};
	return { client, panes, killed };
};

const fakeWorktrees = (seatsDir: string) => ({
	exists: async (path: string) => {
		try {
			statSync(path);
			return true;
		} catch {
			return false;
		}
	},
	remove: async () => ok(undefined),
	add: async (name: string) => {
		const path = join(seatsDir, name);
		mkdirSync(path, { recursive: true });
		return ok(path);
	},
	residue: async () => ok({ worktrees: [], terminals: [] }),
});

const status = (state: string, at: Date, msg = ""): RexStatus => ({
	state,
	kind: null,
	msg,
	updatedAt: at,
});

/** Claude が書く会話の記録を足す。 */
const appendClaude = (
	configDir: string,
	cwd: string,
	sessionId: string,
	entries: unknown[],
) => {
	const dir = claudeProjectDir(configDir, cwd);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `${sessionId}.jsonl`);
	let prev = "";
	try {
		prev = readFileSync(file, "utf8");
	} catch {}
	writeFileSync(
		file,
		prev + entries.map((e) => `${JSON.stringify(e)}\n`).join(""),
	);
};

const userLine = (text: string) => ({
	type: "user",
	message: { role: "user", content: text },
});
const replyLine = (text: string, stopReason = "end_turn") => ({
	type: "assistant",
	message: {
		role: "assistant",
		stop_reason: stopReason,
		content: [{ type: "text", text }],
	},
});

const engines: { close: () => Promise<void> }[] = [];
afterEach(async () => {
	for (const e of engines.splice(0)) await e.close();
});

const setup = (
	over: {
		stateDir?: string;
		rex?: ReturnType<typeof fakeRex>;
		replyWaitMs?: number;
	} = {},
) => {
	const root = tempDir();
	const stateDir = over.stateDir ?? join(root, "state");
	const seatsDir = join(root, "seats");
	const dirs = personaDirsWithFiles(root);
	const claudeConfigDir = dirs.claudeConfigDir;
	const rex = over.rex ?? fakeRex();
	const engine = createRexEngine({
		rex: rex.client,
		worktrees: fakeWorktrees(seatsDir),
		seatEnv: { HOME: "/home/worker", GH_TOKEN: "gh-secret", PATH: "/bin" },
		claudeEnv: { LANGFUSE_SECRET_KEY: "lf-secret" },
		stateDir,
		launcher: "/usr/local/bin/seat-launch",
		claudeBin: "claude",
		codexBin: "codex",
		claudeConfigDir,
		codexHome: dirs.codexHome,
		trust: async (dir) => ok(dir),
		personaArgs: seatPersonaArgs(dirs),
		logger: silentLogger,
		pollMs: 5,
		permissionAfterMs: 0,
		replyWaitMs: over.replyWaitMs ?? 0,
	});
	engines.push(engine);
	return { engine, rex, stateDir, seatsDir, claudeConfigDir, dirs };
};

const nextMessages = async (
	engine: ReturnType<typeof createRexEngine>,
): Promise<SeatMessage[]> => {
	const r = await engine.waitMessages(2_000);
	if (!r.ok) throw new Error(r.error.reason);
	return r.value;
};

const later = () => new Date(Date.now() + 60_000);

describe("createRexEngine", () => {
	it("席のペインを、秘密を起動の引数に載せずに起こし、最初の指示を引数で渡す", async () => {
		const { engine, rex } = setup();
		expect((await engine.start()).ok).toBe(true);
		const r = await engine.startSeat({
			name: "seat-1",
			title: "t",
			spec: "/help ではなく、これは指示",
			agent: "claude",
		});
		expect(r.ok && r.value.terminal).toBe("rex:seat-1");
		const pane = rex.panes[0];
		expect(pane?.label).toBe("seat-1");
		const argv = pane?.argv ?? [];
		expect(argv[0]).toBe("/usr/local/bin/seat-launch");
		expect(argv.slice(2, 7)).toEqual([
			"claude",
			"--permission-mode",
			"auto",
			"--settings",
			'{"outputStyle":"yukarin"}',
		]);
		expect(argv).toContain("--session-id");
		expect(argv.at(-1)).toBe("/help ではなく、これは指示");
		expect(argv.join(" ")).not.toContain("gh-secret");
		const envFile = argv[1] ?? "";
		expect(statSync(envFile).mode & 0o777).toBe(0o600);
		const env = readFileSync(envFile, "utf8");
		expect(env).toContain("GH_TOKEN=gh-secret");
		expect(env).toContain("LANGFUSE_SECRET_KEY=lf-secret");
	});

	it("Codex の席には Langfuse の鍵を渡さない", async () => {
		const { engine, rex } = setup();
		await engine.start();
		await engine.startSeat({
			name: "seat-2",
			title: "t",
			spec: "s",
			agent: "codex",
		});
		const argv = rex.panes[0]?.argv ?? [];
		expect(argv.slice(2, 4)).toEqual(["codex", "-s"]);
		expect(readFileSync(argv[1] ?? "", "utf8")).not.toContain("LANGFUSE");
	});

	it("Codex の席には、人格を developer_instructions として最初の起動にも再開にも渡す", async () => {
		const { engine, rex } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-3",
			title: "t",
			spec: "s",
			agent: "codex",
		});
		if (!r.ok) throw new Error("start");
		const instructions = 'developer_instructions="akarinの人格"';
		expect(rex.panes[0]?.argv).toContain(instructions);
		await engine.stopSeat({
			dispatchId: r.value.dispatchId,
			terminal: r.value.terminal,
		});
		await engine.resumeSeat({
			path: r.value.path,
			title: "t",
			spec: "続き",
			agent: "codex",
		});
		const argv = rex.panes[1]?.argv ?? [];
		expect(argv).toContain(instructions);
		expect(argv.indexOf(instructions)).toBeLessThan(argv.indexOf("resume"));
	});

	it("人格のファイルが無い席は、人格を持たないまま起こさずに失敗させる", async () => {
		const { engine, rex, dirs } = setup();
		await engine.start();
		rmSync(join(dirs.claudeConfigDir, "output-styles", "yukarin.md"));
		const r = await engine.startSeat({
			name: "seat-4",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		expect(!r.ok && r.error).toMatchObject({
			type: "EngineFailed",
			command: "persona",
		});
		expect(rex.panes).toHaveLength(0);
	});

	it("done になったら、そのターンの返事を会話の記録から読んで worker_done で届ける", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-3",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-3", [
			userLine("s"),
			replyLine("できました\n状態: 完了"),
		]);
		pane.status = status("done", later());
		const msgs = await nextMessages(engine);
		expect(msgs).toMatchObject([
			{
				type: "worker_done",
				body: "できました\n状態: 完了",
				outcome: "succeeded",
				dispatchId: r.value.dispatchId,
			},
		]);
	});

	it("返事の無いターンは escalation の no_reply にする", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		await engine.startSeat({
			name: "seat-4",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-4", [userLine("s")]);
		pane.status = status("done", later());
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "escalation", stopReason: "no_reply" },
		]);
	});

	it("done のあとに書き出された返事を読み直して拾う", async () => {
		const { engine, rex, claudeConfigDir } = setup({ replyWaitMs: 1_500 });
		await engine.start();
		await engine.startSeat({
			name: "seat-4b",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-4b", [userLine("s")]);
		pane.status = status("done", later());
		setTimeout(
			() =>
				appendClaude(claudeConfigDir, pane.cwd, "sid-4b", [
					replyLine("遅れて書けました"),
				]),
			600,
		);
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "worker_done", body: "遅れて書けました" },
		]);
	});

	it("途中の発言まで書かれた記録は、最後の返事が書き出されるまで読み直す", async () => {
		const { engine, rex, claudeConfigDir } = setup({ replyWaitMs: 1_500 });
		await engine.start();
		await engine.startSeat({
			name: "seat-4c",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-4c", [
			userLine("s"),
			replyLine("新着なしです", "tool_use"),
		]);
		pane.status = status("done", later());
		setTimeout(
			() =>
				appendClaude(claudeConfigDir, pane.cwd, "sid-4c", [
					replyLine("最後の返事"),
				]),
			600,
		);
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "worker_done", body: "最後の返事" },
		]);
	});

	it("待っても最後の返事が書かれなければ、途中の発言を返事として届ける", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		await engine.startSeat({
			name: "seat-4d",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-4d", [
			userLine("s"),
			replyLine("ここまで調べました", "tool_use"),
		]);
		pane.status = status("done", later());
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "worker_done", body: "ここまで調べました" },
		]);
	});

	it("ターンの間に届いた言葉は溜め、終わったら途中経過を書いてまとめて渡す", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-5",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		const pane = rex.panes[0] as Pane;
		await engine.send({
			dispatchId: r.value.dispatchId,
			subject: "a",
			body: "1",
		});
		await engine.send({
			dispatchId: r.value.dispatchId,
			subject: "b",
			body: "2",
		});
		expect(pane.submitted).toEqual([]);
		appendClaude(claudeConfigDir, pane.cwd, "sid-5", [
			userLine("s"),
			replyLine("途中です"),
		]);
		pane.status = status("done", later());
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "status", body: "途中です" },
		]);
		await new Promise((res) => setTimeout(res, 30));
		expect(pane.submitted).toHaveLength(1);
		expect(pane.submitted[0]?.body).toBe("【a】\n\n1\n\n---\n\n【b】\n\n2");
	});

	it("受付が渡していないターン（持ち主がペインで打った）の返事は届けず、その間の言葉は終わってから渡す", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-6",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-6", [
			userLine("s"),
			replyLine("最初"),
		]);
		pane.status = status("done", later());
		await nextMessages(engine);
		// 持ち主がペインで打った
		pane.status = status("working", new Date());
		await new Promise((res) => setTimeout(res, 30));
		await engine.send({
			dispatchId: r.value.dispatchId,
			subject: "続き",
			body: "x",
		});
		expect(pane.submitted).toEqual([]);
		appendClaude(claudeConfigDir, pane.cwd, "sid-6", [
			userLine("直接"),
			replyLine("直接の返事"),
		]);
		pane.status = status("done", new Date());
		await new Promise((res) => setTimeout(res, 50));
		expect(pane.submitted).toHaveLength(1);
		expect(pane.submitted[0]?.body).toBe("【続き】\n\nx");
		const r2 = await engine.waitMessages(20);
		expect(r2.ok && r2.value).toEqual([]);
	});

	it("許可を求めて止まったら permission を 1 度だけ届け、答えをキーでペインに送る", async () => {
		const { engine, rex } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-7",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		const pane = rex.panes[0] as Pane;
		pane.status = status("blocked", later(), "approve Bash: rm -rf x");
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "permission", body: "approve Bash: rm -rf x" },
		]);
		const again = await engine.waitMessages(30);
		expect(again.ok && again.value).toEqual([]);
		await engine.answerPermission?.({
			terminal: r.value.terminal,
			allow: true,
		});
		await engine.answerPermission?.({
			terminal: r.value.terminal,
			allow: false,
		});
		expect(pane.keys).toEqual(["enter", "escape"]);
	});

	it("ペインが無くなったら席を外して turn_failed を届ける", async () => {
		const { engine, rex } = setup();
		await engine.start();
		await engine.startSeat({
			name: "seat-8",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		rex.killed.push("session:1");
		expect(await nextMessages(engine)).toMatchObject([
			{ type: "escalation", stopReason: "turn_failed" },
		]);
		const live = await engine.liveTerminals();
		expect(live.ok && [...live.value]).toEqual([]);
	});

	it("受付を作り直しても、Rex に残るペインにつなぎ直し、間に終わったターンの返事を届ける。記録に無い席のペインは閉じる", async () => {
		const first = setup();
		await first.engine.start();
		const r = await first.engine.startSeat({
			name: "seat-9",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		await first.engine.close();
		const orphan = await first.rex.client.open({
			label: "seat-orphan",
			cwd: "/",
			argv: [],
		});
		const mine = await first.rex.client.open({
			label: "owner-shell",
			cwd: "/",
			argv: [],
		});
		const pane = first.rex.panes[0] as Pane;
		appendClaude(first.claudeConfigDir, pane.cwd, "sid-9", [
			userLine("s"),
			replyLine("留守の間に終わった"),
		]);
		pane.status = status("done", later());

		// 記録の場所と Rex のサーバーは最初の受付と同じ
		const engine = createRexEngine({
			rex: first.rex.client,
			worktrees: fakeWorktrees(first.seatsDir),
			seatEnv: {},
			stateDir: first.stateDir,
			launcher: "/usr/local/bin/seat-launch",
			claudeBin: "claude",
			codexBin: "codex",
			claudeConfigDir: first.claudeConfigDir,
			codexHome: first.dirs.codexHome,
			trust: async (dir) => ok(dir),
			personaArgs: seatPersonaArgs(first.dirs),
			logger: silentLogger,
			pollMs: 5,
		});
		engines.push(engine);
		expect((await engine.start()).ok).toBe(true);
		const live = await engine.liveTerminals();
		expect(live.ok && [...live.value]).toEqual(["rex:seat-9"]);
		expect(await nextMessages(engine)).toMatchObject([
			{
				type: "worker_done",
				body: "留守の間に終わった",
				dispatchId: r.value.dispatchId,
			},
		]);
		expect(orphan.ok && first.rex.killed).toContain(
			orphan.ok ? orphan.value.sessionId : "",
		);
		expect(mine.ok && first.rex.killed).not.toContain(
			mine.ok ? mine.value.sessionId : "",
		);
	});

	it("寝かせた席は、前の会話の ID で起こす", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-10",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-10", [
			userLine("s"),
			replyLine("ok"),
		]);
		pane.status = status("done", later());
		await nextMessages(engine);
		await engine.stopSeat({
			dispatchId: r.value.dispatchId,
			terminal: r.value.terminal,
		});
		expect(rex.killed).toContain(pane.sessionId);
		await engine.resumeSeat({
			path: r.value.path,
			title: "t",
			spec: "起きて",
			agent: "claude",
		});
		const argv = rex.panes[1]?.argv ?? [];
		expect(argv.slice(-3)).toEqual(["--resume", "sid-10", "起きて"]);
		expect(argv).toContain('{"outputStyle":"yukarin"}');
	});

	it("モデルを変えると、次のターンで同じ会話のまま起こし直して続きを渡す", async () => {
		const { engine, rex, claudeConfigDir } = setup();
		await engine.start();
		const r = await engine.startSeat({
			name: "seat-11",
			title: "t",
			spec: "s",
			agent: "claude",
		});
		if (!r.ok) throw new Error("start");
		const pane = rex.panes[0] as Pane;
		appendClaude(claudeConfigDir, pane.cwd, "sid-11", [
			userLine("s"),
			replyLine("ok"),
		]);
		pane.status = status("done", later());
		await nextMessages(engine);
		await engine.switchModel({ terminal: r.value.terminal, model: "opus" });
		await engine.send({
			dispatchId: r.value.dispatchId,
			subject: "次",
			body: "y",
		});
		expect(rex.killed).toContain(pane.sessionId);
		const argv = rex.panes[1]?.argv ?? [];
		expect(argv).toContain("opus");
		expect(argv).toContain('{"outputStyle":"yukarin"}');
		expect(argv.slice(-3)).toEqual(["--resume", "sid-11", "【次】\n\ny"]);
	});
});
