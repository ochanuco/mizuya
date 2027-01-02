import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	claudeReplyAfter,
	codexReplyAfter,
	findTranscript,
} from "./agent-reply.ts";
import { tempDir } from "./test-support.ts";

const jsonl = (entries: unknown[]) =>
	entries.map((e) => JSON.stringify(e)).join("\n");

describe("claudeReplyAfter", () => {
	const lines = [
		{ type: "user", message: { content: "前のターン" } },
		{
			type: "assistant",
			message: { content: [{ type: "text", text: "前の返事" }] },
		},
		{ type: "user", message: { content: "今のターン" } },
		{
			type: "assistant",
			message: { content: [{ type: "thinking", thinking: "" }] },
		},
		{
			type: "assistant",
			message: { content: [{ type: "tool_use", id: "t" }] },
		},
		{
			type: "user",
			message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
		},
		{
			type: "assistant",
			isSidechain: true,
			message: { content: [{ type: "text", text: "subagent の返事" }] },
		},
		{
			type: "assistant",
			message: { content: [{ type: "text", text: "今の返事" }] },
		},
		{ type: "system", subtype: "x" },
	];

	it("印より後の最初の言葉に続く、最後の返事を返す。subagent の返事は数えない", () => {
		expect(claudeReplyAfter(jsonl(lines), 2)).toEqual({
			text: "今の返事",
			settled: true,
		});
	});

	it("印より後に言葉が無ければ空", () => {
		expect(claudeReplyAfter(jsonl(lines), 8)).toEqual({
			text: "",
			settled: false,
		});
	});

	it("言葉に続く返事が無ければ空", () => {
		expect(claudeReplyAfter(jsonl(lines.slice(0, 6)), 2)).toEqual({
			text: "",
			settled: false,
		});
	});

	it("ツールを呼ぶ前の発言で記録が切れていれば、最後の返事とは見ない", () => {
		const turn = [
			{ type: "user", message: { content: "今のターン" } },
			{
				type: "assistant",
				message: {
					stop_reason: "tool_use",
					content: [{ type: "text", text: "新着なしです" }],
				},
			},
			{
				type: "assistant",
				message: {
					stop_reason: "tool_use",
					content: [{ type: "tool_use", id: "t" }],
				},
			},
			{
				type: "user",
				message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
			},
			{
				type: "assistant",
				message: {
					stop_reason: "end_turn",
					content: [{ type: "text", text: "最後の返事" }],
				},
			},
		];
		for (const written of [2, 3, 4]) {
			expect(claudeReplyAfter(jsonl(turn.slice(0, written)), 0)).toEqual({
				text: "新着なしです",
				settled: false,
			});
		}
		expect(claudeReplyAfter(jsonl(turn), 0)).toEqual({
			text: "最後の返事",
			settled: true,
		});
	});
});

describe("codexReplyAfter", () => {
	const lines = [
		{ type: "session_meta", payload: { id: "c1", cwd: "/w" } },
		{
			type: "event_msg",
			payload: { type: "task_complete", last_agent_message: "前" },
		},
		{ type: "response_item", payload: { type: "message", role: "user" } },
		{
			type: "event_msg",
			payload: { type: "task_complete", last_agent_message: "今" },
		},
	];

	it("印より後で最後に終わったターンの返事を返す", () => {
		expect(codexReplyAfter(jsonl(lines), 2)).toEqual({
			text: "今",
			settled: true,
		});
		expect(codexReplyAfter(jsonl(lines), 4)).toEqual({
			text: "",
			settled: false,
		});
	});
});

describe("findTranscript", () => {
	it("Codex は cwd が同じで、since より後に書かれた rollout のうち最も新しいものを返す", async () => {
		const home = tempDir();
		const now = new Date();
		const dir = join(
			home,
			"sessions",
			String(now.getFullYear()),
			String(now.getMonth() + 1).padStart(2, "0"),
			String(now.getDate()).padStart(2, "0"),
		);
		mkdirSync(dir, { recursive: true });
		const write = (name: string, id: string, cwd: string, at: Date) => {
			const path = join(dir, name);
			writeFileSync(
				path,
				`${jsonl([
					{ type: "session_meta", payload: { id, cwd } },
					{ type: "event_msg", payload: { type: "task_started" } },
				])}\n`,
			);
			utimesSync(path, at, at);
		};
		const since = new Date(now.getTime() - 10_000);
		write("rollout-a.jsonl", "old", "/seat", new Date(now.getTime() - 60_000));
		write("rollout-b.jsonl", "other", "/elsewhere", now);
		write("rollout-c.jsonl", "mine", "/seat", now);
		const t = await findTranscript({
			agent: "codex",
			cwd: "/seat",
			claudeConfigDir: "/nonexistent",
			codexHome: home,
			since,
		});
		expect(t).toMatchObject({ sessionId: "mine", lines: 2 });
	});
});
