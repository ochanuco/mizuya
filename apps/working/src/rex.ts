import * as v from "valibot";
import type { Exec } from "./exec.ts";
import { err, ok, type Result } from "./lib/core.ts";

/** 席のペインがいる Rex のセッション。 */
export type RexPane = { sessionId: string; blockId: string };

/** agent が OSC 7501 で Rex に知らせる状態。 */
export type RexStatus = {
	/** idle・working・blocked・done など。 */
	state: string;
	/** blocked のとき、何を待っているか（permission など）。 */
	kind: string | null;
	msg: string;
	updatedAt: Date;
};

export type RexError = { command: string; reason: string };

/** 受付が Rex のサーバーを動かす口。テストでは偽物に差し替える。 */
export type RexClient = {
	ping: () => Promise<Result<void, RexError>>;
	/** argv をシェルを通さずに起こす。環境はサーバーのもの（start.sh が最小にしてある）を引き継ぐ。 */
	open: (input: {
		label: string;
		cwd: string;
		argv: readonly string[];
	}) => Promise<Result<RexPane, RexError>>;
	status: (pane: RexPane) => Promise<Result<RexStatus | null, RexError>>;
	/** 一行目を打ち、本文を貼り、Enter を押す。 */
	submit: (
		pane: RexPane,
		lead: string,
		body: string,
	) => Promise<Result<void, RexError>>;
	key: (pane: RexPane, key: string) => Promise<Result<void, RexError>>;
	kill: (sessionId: string) => Promise<Result<void, RexError>>;
	sessions: () => Promise<
		Result<{ sessionId: string; label: string }[], RexError>
	>;
};

const newSchema = v.object({
	session_id: v.string(),
	initial_windows: v.pipe(
		v.array(v.object({ block_ids: v.array(v.string()) })),
		v.minLength(1),
	),
});

const statusSchema = v.object({
	records: v.array(
		v.object({
			state: v.string(),
			kind: v.optional(v.string()),
			msg: v.optional(v.string()),
			updated_at: v.string(),
		}),
	),
});

const lsSchema = v.object({
	sessions: v.array(v.object({ session_id: v.string(), label: v.string() })),
});

/**
 * rex の CLI で Rex のサーバーを動かす。--autostart=false を必ず付ける。
 * 受付の環境（Discord などの秘密を持つ）でサーバーが自動で起きると、席のペインがその環境を引き継ぐため。
 */
export const createRexClient = (opts: {
	bin: string;
	exec: Exec;
	env: Record<string, string>;
	cwd: string;
	settleMs?: number;
}): RexClient => {
	const run = async (args: readonly string[]) => {
		const r = await opts.exec(opts.bin, ["--autostart=false", ...args], {
			stdin: "",
			cwd: opts.cwd,
			timeoutMs: 30_000,
			env: opts.env,
		});
		return r.code === 0
			? ok(r.stdout)
			: err({
					command: `rex ${args[0] ?? ""}`,
					reason: r.stderr.trim() || `exit ${r.code}`,
				});
	};
	const json = <T>(
		command: string,
		text: string,
		schema: v.GenericSchema<unknown, T>,
	): Result<T, RexError> => {
		try {
			const parsed = v.safeParse(schema, JSON.parse(text));
			return parsed.success
				? ok(parsed.output)
				: err({ command, reason: "unexpected output" });
		} catch {
			return err({ command, reason: "invalid json" });
		}
	};
	const call = (pane: RexPane, method: string, input: unknown) =>
		run(["api", "call", "-s", pane.sessionId, method, JSON.stringify(input)]);

	return {
		ping: async () => {
			const r = await run(["server", "status"]);
			return r.ok ? ok(undefined) : r;
		},
		open: async ({ label, cwd, argv }) => {
			const r = await run([
				"new",
				label,
				"--cwd",
				cwd,
				"--shell=none",
				"--json",
				"--",
				...argv,
			]);
			if (!r.ok) return r;
			const parsed = json("rex new", r.value, newSchema);
			if (!parsed.ok) return parsed;
			const blockId = parsed.value.initial_windows[0]?.block_ids[0];
			if (blockId === undefined)
				return err({ command: "rex new", reason: "no block" });
			return ok({ sessionId: parsed.value.session_id, blockId });
		},
		status: async (pane) => {
			const r = await call(pane, "block.method", {
				block_id: pane.blockId,
				method: "program_status",
			});
			if (!r.ok) return r;
			const parsed = json("program_status", r.value, statusSchema);
			if (!parsed.ok) return parsed;
			const rec = parsed.value.records[0];
			if (rec === undefined) return ok(null);
			return ok({
				state: rec.state,
				kind: rec.kind ?? null,
				msg: rec.msg ?? "",
				updatedAt: new Date(rec.updated_at),
			});
		},
		submit: async (pane, lead, body) => {
			// 打った一行目に続けて貼ると、Claude は本文を <pasted_content> で包まずに持ち主の言葉として読む。
			// 本文を打たずに貼るのは、改行のたびに送信されないようにするため
			const typed = await run([
				"send",
				"-s",
				pane.sessionId,
				"-b",
				pane.blockId,
				lead,
			]);
			if (!typed.ok) return typed;
			if (body !== "") {
				const pasted = await call(pane, "block.event", {
					session_id: pane.sessionId,
					block_id: pane.blockId,
					event: { type: "paste", payload: { text: body } },
				});
				if (!pasted.ok) return pasted;
			}
			// 貼った本文を agent が読み終える前に Enter が届くと、本文の途中で送られる
			await new Promise((r) => setTimeout(r, opts.settleMs ?? 300));
			const entered = await run([
				"send-key",
				"-s",
				pane.sessionId,
				"-b",
				pane.blockId,
				"enter",
			]);
			return entered.ok ? ok(undefined) : entered;
		},
		key: async (pane, key) => {
			const r = await run([
				"send-key",
				"-s",
				pane.sessionId,
				"-b",
				pane.blockId,
				key,
			]);
			return r.ok ? ok(undefined) : r;
		},
		kill: async (sessionId) => {
			const r = await run(["kill", sessionId]);
			return r.ok ? ok(undefined) : r;
		},
		sessions: async () => {
			const r = await run(["ls", "--json"]);
			if (!r.ok) return r;
			const parsed = json("rex ls", r.value, lsSchema);
			if (!parsed.ok) return parsed;
			return ok(
				parsed.value.sessions.map((s) => ({
					sessionId: s.session_id,
					label: s.label,
				})),
			);
		},
	};
};
