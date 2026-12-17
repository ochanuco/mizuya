import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");
const assembled = execFileSync(
	"bash",
	[join(root, "guard", "build-claude-md.sh")],
	{ encoding: "utf8" },
);

describe("managed の CLAUDE.md", () => {
	it("元の文書を、RTK の注意、書き方、仕事のしかた、引き継ぎの手順、申し送りの雛形の順に並べる", () => {
		const order = [
			read("guard", "CLAUDE.md").trim(),
			read("guard", "writing.md").trim(),
			read("guard", "working.md").trim(),
			read("handoff", "prompt.md").trim(),
			"### 申し送りの雛形",
			read("handoff", "issue-template.md").trim(),
		].map((part) => assembled.indexOf(part));
		expect(order.every((i) => i >= 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
	});

	it("申し送りの雛形を引き継ぎの手順の直後の 4 つのバッククォートの塀に入れる", () => {
		const tail = assembled.slice(assembled.indexOf("### 申し送りの雛形"));
		expect(tail).toMatch(
			/^### 申し送りの雛形\n\n````markdown\n<!-- working-handoff/,
		);
		expect(tail.trimEnd().endsWith("{{next}}\n````")).toBe(true);
	});

	it("@import を含まない（-p では外のパスを読まない）", () => {
		expect(assembled).not.toMatch(/^@\S+/m);
	});

	it("差し込み前のプレースホルダ（${name}）を残さない", () => {
		expect(assembled).not.toContain("${");
	});

	it("書き方の節を、Output Discipline と Japanese Text の順に持つ", () => {
		const a = assembled.indexOf("## Output Discipline");
		const b = assembled.indexOf("## Japanese Text");
		expect(a).toBeGreaterThanOrEqual(0);
		expect(b).toBeGreaterThan(a);
	});

	it("表示名を呼び捨てにせず、さんを付けて呼ばせる", () => {
		expect(assembled).toContain("名前に「さん」を付けて呼ぶ");
	});

	it("見張りを自分で登録・停止し、登録した内容を返事に書かせる", () => {
		expect(assembled).toContain("yunomi-memory watch-add --query");
		expect(assembled).toContain("--source");
		expect(assembled).toContain("--interval-hours");
		expect(assembled).toContain('--schedule "<cron 式>"');
		expect(assembled).toContain("0 9-18 * * 1-5");
		expect(assembled).toContain("--until");
		expect(assembled).toContain("yunomi-memory watch-stop --id");
		expect(assembled).toContain(
			"何を・どこを・いつ（何時間おきか、cron 式の時間帯と曜日）見張るか",
		);
		expect(assembled).not.toContain("登録と停止は会話のとき");
	});

	it("エンジニアリングの作業を pstack の poteto-mode で進めさせ、スキルの場所を示す", () => {
		expect(assembled).toContain("/pstack:poteto-mode");
		expect(assembled).toContain(
			"/opt/cursor-plugins/harness/pstack/claude-code/skills/poteto-mode/SKILL.md",
		);
	});
});
