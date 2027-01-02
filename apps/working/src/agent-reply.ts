import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { SeatAgent } from "./seat-engine.ts";

const CODEX_LOOKBACK_MS = 30 * 24 * 60 * 60_000;

/** 席の agent の会話の記録。行数は、送った時点でどこまで書かれていたかの印にする。 */
export type Transcript = { path: string; sessionId: string; lines: number };

/** 記録から読んだ返事。settled でなければ、ターンの最後の返事がまだ記録に書かれていない。 */
export type Reply = { text: string; settled: boolean };

const parse = (line: string): Record<string, unknown> | null => {
	try {
		const v = JSON.parse(line) as unknown;
		return v !== null && typeof v === "object"
			? (v as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
};

const linesOf = (text: string) => text.split("\n").filter((l) => l !== "");

type Block = { type?: string; text?: string };

/** 持ち主か受付が打った言葉。ツールの結果や、CLI が差し込む行は数えない。 */
const isPrompt = (e: Record<string, unknown>) => {
	if (e.type !== "user" || e.isSidechain === true || e.isMeta === true)
		return false;
	const content = (e.message as { content?: unknown } | undefined)?.content;
	if (typeof content === "string") return true;
	return (
		Array.isArray(content) &&
		(content as Block[]).some((b) => b.type === "text")
	);
};

/**
 * Claude の記録の from 行目より後で、最初に打たれた言葉に続く返事（最後の assistant の text）を返す。
 * subagent の記録（isSidechain）は返事に数えない。返事が無ければ空。
 * stop_reason が tool_use の発言はツールを呼ぶ前の途中の言葉で、続きがある。
 */
export const claudeReplyAfter = (text: string, from: number): Reply => {
	const entries = linesOf(text)
		.slice(from)
		.map(parse)
		.filter((e) => e !== null);
	const start = entries.findIndex(isPrompt);
	if (start < 0) return { text: "", settled: false };
	const reply: Reply = { text: "", settled: false };
	for (const e of entries.slice(start + 1)) {
		if (e.type !== "assistant" || e.isSidechain === true) continue;
		const message = e.message as
			| { content?: unknown; stop_reason?: unknown }
			| undefined;
		const midTurn = message?.stop_reason === "tool_use";
		if (midTurn) reply.settled = false;
		if (!Array.isArray(message?.content)) continue;
		for (const b of message.content as Block[]) {
			if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
				reply.text = b.text;
				reply.settled = !midTurn;
			}
		}
	}
	return reply;
};

/** Codex の rollout の from 行目より後で、最後に終わったターンの返事を返す。無ければ空。 */
export const codexReplyAfter = (text: string, from: number): Reply => {
	let reply = "";
	for (const line of linesOf(text).slice(from)) {
		const e = parse(line);
		const p = e?.payload as
			| { type?: string; last_agent_message?: unknown }
			| undefined;
		if (e?.type === "event_msg" && p?.type === "task_complete") {
			reply =
				typeof p.last_agent_message === "string" ? p.last_agent_message : "";
		}
	}
	return { text: reply, settled: reply.trim() !== "" };
};

/** Claude が会話の記録を置く場所。作業場所の英数字以外を - にした名前のディレクトリに入る。 */
export const claudeProjectDir = (configDir: string, cwd: string) =>
	join(configDir, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

const newest = async (paths: readonly string[]) => {
	let best: { path: string; mtime: number } | null = null;
	for (const path of paths) {
		const s = await stat(path).catch(() => null);
		if (s?.isFile() && (best === null || s.mtimeMs > best.mtime))
			best = { path, mtime: s.mtimeMs };
	}
	return best;
};

const countLines = async (path: string) =>
	linesOf(await readFile(path, "utf8").catch(() => "")).length;

/**
 * 席の作業場所の、いちばん新しく書かれた会話の記録。席ごとに作業場所が違うので、同じ場所の記録は席のものだけ。
 * Claude は作業場所のディレクトリの直下（subagent の記録は下のディレクトリ）、Codex は日付の下の rollout のうち cwd が同じもの。
 */
export const findTranscript = async (input: {
	agent: SeatAgent;
	cwd: string;
	claudeConfigDir: string;
	codexHome: string;
	since: Date;
}): Promise<Transcript | null> => {
	if (input.agent === "claude") {
		const dir = claudeProjectDir(input.claudeConfigDir, input.cwd);
		const names = await readdir(dir).catch(() => [] as string[]);
		const found = await newest(
			names.filter((n) => n.endsWith(".jsonl")).map((n) => join(dir, n)),
		);
		if (found === null) return null;
		return {
			path: found.path,
			sessionId: basename(found.path, ".jsonl"),
			lines: await countLines(found.path),
		};
	}
	const candidates: string[] = [];
	// 続きを起こした会話は、最初に始めた日の下の rollout に書き足される
	const day = new Date(input.since.getTime() - CODEX_LOOKBACK_MS);
	day.setHours(0, 0, 0, 0);
	for (; day.getTime() <= Date.now(); day.setDate(day.getDate() + 1)) {
		const dir = join(
			input.codexHome,
			"sessions",
			String(day.getFullYear()),
			String(day.getMonth() + 1).padStart(2, "0"),
			String(day.getDate()).padStart(2, "0"),
		);
		for (const n of await readdir(dir).catch(() => [] as string[])) {
			if (n.startsWith("rollout-") && n.endsWith(".jsonl"))
				candidates.push(join(dir, n));
		}
	}
	let best: Transcript | null = null;
	let bestMtime = 0;
	for (const path of candidates) {
		const s = await stat(path).catch(() => null);
		if (!s || s.mtimeMs < input.since.getTime() || s.mtimeMs <= bestMtime)
			continue;
		const text = await readFile(path, "utf8").catch(() => "");
		const meta = parse(text.slice(0, text.indexOf("\n") >>> 0))?.payload as
			| { id?: unknown; cwd?: unknown }
			| undefined;
		if (meta?.cwd !== input.cwd || typeof meta.id !== "string") continue;
		best = { path, sessionId: meta.id, lines: linesOf(text).length };
		bestMtime = s.mtimeMs;
	}
	return best;
};

/** 記録の from 行目より後の返事。 */
export const replyAfter = async (
	agent: SeatAgent,
	path: string,
	from: number,
): Promise<Reply> => {
	const text = await readFile(path, "utf8").catch(() => "");
	return agent === "claude"
		? claudeReplyAfter(text, from)
		: codexReplyAfter(text, from);
};
