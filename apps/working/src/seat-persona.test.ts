import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { silentLogger } from "./logger.ts";
import {
	createPersonaPublisher,
	personaFilePath,
	renderOutputStyle,
	seatPersonaArgs,
	tomlBasicString,
} from "./seat-persona.ts";
import { personaDirsWithFiles, tempDir } from "./test-support.ts";

const TRICKY = [
	"あなたは「結月ゆかり」として話す。",
	"引用符 \"二重\" と '一重'、バックスラッシュ \\ と \\n の文字、Windows の C:\\work\\new。",
	"タブ\tと改行\r\nと DEL\u007fと NUL\u0000と ESC\u001b。",
	"```yaml\nspeaker: partner\n```",
	"絵文字 🥺 と結合文字 é。",
].join("\n");

describe("tomlBasicString", () => {
	it("引用符・バックスラッシュ・改行・制御文字を、TOML の basic string として読み戻せる形に escape する", () => {
		const encoded = tomlBasicString(TRICKY);
		// TOML の basic string の escape は JSON の escape の部分集合なので、JSON として読み戻せば元に戻る
		expect(JSON.parse(encoded)).toBe(TRICKY);
		// 生の改行・DEL・制御文字を 1 つも残さない
		// biome-ignore lint/suspicious/noControlCharactersInRegex: TOML が生では許さない文字を探す
		expect(encoded).not.toMatch(/[\u0000-\u001f\u007f]/);
	});

	it("DEL は JSON が生で通すが TOML は許さないので、\\u007f にする", () => {
		expect(tomlBasicString("a\u007fb")).toBe('"a\\u007fb"');
	});

	it("日本語はそのまま残す", () => {
		expect(tomlBasicString("あかり")).toBe('"あかり"');
	});
});

describe("personaFilePath", () => {
	const dirs = { claudeConfigDir: "/c", codexHome: "/x" };
	it("Claude は output style の置き場、Codex は CODEX_HOME の下に置く", () => {
		expect(personaFilePath("yukarin", dirs)).toBe(
			"/c/output-styles/yukarin.md",
		);
		expect(personaFilePath("akarin", dirs)).toBe("/x/mizuya/akarin.md");
	});
});

describe("renderOutputStyle", () => {
	it("コーディングの指示を残す output style にし、name を設定の outputStyle と同じにする", () => {
		expect(renderOutputStyle("yukarin", "本文\n")).toBe(
			"---\nname: yukarin\ndescription: 結月ゆかりの人格（Working の席）\nkeep-coding-instructions: true\n---\n\n本文\n",
		);
	});
});

describe("createPersonaPublisher", () => {
	const setup = () => {
		const root = tempDir();
		const dirs = {
			claudeConfigDir: join(root, "claude"),
			codexHome: join(root, "codex"),
		};
		const managed = join(root, "CLAUDE.md");
		writeFileSync(managed, "## 仕事のしかた\n\n管理された指示\n");
		return { dirs, managed };
	};

	it("Claude の人格を output style として書き、書き直しても一時ファイルを残さない", async () => {
		const { dirs, managed } = setup();
		let text = "初めの人格";
		const publish = createPersonaPublisher({
			partner: "yukarin",
			dirs,
			load: async () => text,
			managedInstructionsPath: managed,
			logger: silentLogger,
		});
		await publish();
		text = "次の人格";
		await publish();
		const file = personaFilePath("yukarin", dirs);
		expect(readFileSync(file, "utf8")).toBe(
			renderOutputStyle("yukarin", "次の人格"),
		);
		expect(readdirSync(join(dirs.claudeConfigDir, "output-styles"))).toEqual([
			"yukarin.md",
		]);
	});

	it("Codex の本文は、人格に managed の CLAUDE.md を続ける", async () => {
		const { dirs, managed } = setup();
		await createPersonaPublisher({
			partner: "akarin",
			dirs,
			load: async () => "あかりの人格",
			managedInstructionsPath: managed,
			logger: silentLogger,
		})();
		expect(readFileSync(personaFilePath("akarin", dirs), "utf8")).toBe(
			"あかりの人格\n\n## 仕事のしかた\n\n管理された指示\n",
		);
	});

	it("人格を読めなくても例外にせず、前に書いたファイルを残す", async () => {
		const { dirs, managed } = setup();
		const file = personaFilePath("yukarin", dirs);
		mkdirSync(join(dirs.claudeConfigDir, "output-styles"), { recursive: true });
		writeFileSync(file, "前の人格");
		await createPersonaPublisher({
			partner: "yukarin",
			dirs,
			load: async () => {
				throw new Error("down");
			},
			managedInstructionsPath: managed,
			logger: silentLogger,
		})();
		expect(readFileSync(file, "utf8")).toBe("前の人格");
	});
});

describe("seatPersonaArgs", () => {
	it("Claude は output style を設定で選ぶ", async () => {
		const dirs = personaDirsWithFiles(tempDir());
		expect(await seatPersonaArgs(dirs)("claude")).toEqual({
			ok: true,
			value: ["--settings", '{"outputStyle":"yukarin"}'],
		});
	});

	it("Codex はファイルの本文を TOML の文字列にして developer_instructions に渡す", async () => {
		const dirs = personaDirsWithFiles(tempDir());
		writeFileSync(personaFilePath("akarin", dirs), TRICKY);
		const r = await seatPersonaArgs(dirs)("codex");
		if (!r.ok) throw new Error("args");
		expect(r.value[0]).toBe("-c");
		expect(r.value[1]).toBe(
			`developer_instructions=${tomlBasicString(TRICKY)}`,
		);
	});

	it("人格のファイルが無ければ失敗にする", async () => {
		const dirs = {
			claudeConfigDir: join(tempDir(), "none"),
			codexHome: join(tempDir(), "none"),
		};
		for (const agent of ["claude", "codex"] as const) {
			const r = await seatPersonaArgs(dirs)(agent);
			expect(!r.ok && r.error.reason).toContain("persona file missing");
		}
	});
});
