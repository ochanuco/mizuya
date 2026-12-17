import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	err,
	ok,
	PARTNER_SEATS,
	type PartnerId,
	partnerOfAgent,
	type Result,
} from "./lib/core.ts";
import type { Logger } from "./logger.ts";
import type { SeatAgent } from "./seat-engine.ts";

/** 席の agent が人格を読む場所を決める 2 つの設定の置き場。 */
export type PersonaDirs = { claudeConfigDir: string; codexHome: string };

/**
 * 席の人格のファイル。Claude は output style（--settings の outputStyle が名前で選ぶ）、
 * Codex は起動のたびに developer_instructions に載せる本文。
 */
export const personaFilePath = (partner: PartnerId, dirs: PersonaDirs) =>
	PARTNER_SEATS[partner].agent === "claude"
		? join(dirs.claudeConfigDir, "output-styles", `${partner}.md`)
		: join(dirs.codexHome, "mizuya", `${partner}.md`);

/**
 * output style のファイル。keep-coding-instructions で Claude Code のコーディングの指示を残し、人格は話し方にだけ効かせる。
 * name は --settings の outputStyle が指す名前で、ファイル名と同じにする。
 */
export const renderOutputStyle = (partner: PartnerId, body: string) =>
	`---
name: ${partner}
description: ${PARTNER_SEATS[partner].name}の人格（Working の席）
keep-coding-instructions: true
---

${body.trim()}
`;

/**
 * TOML の basic string にする。-c の値は TOML として読めなければ生の文字列にされ、引用符や \n がそのまま人格に入ってしまうので、
 * 改行・引用符・バックスラッシュだけでなく、TOML が生では許さない制御文字（DEL を含む）も必ず escape する。
 */
export const tomlBasicString = (text: string) => {
	const escaped = [...text]
		.map((ch) => {
			switch (ch) {
				case "\\":
					return "\\\\";
				case '"':
					return '\\"';
				case "\n":
					return "\\n";
				case "\r":
					return "\\r";
				case "\t":
					return "\\t";
				case "\b":
					return "\\b";
				case "\f":
					return "\\f";
			}
			const code = ch.codePointAt(0) ?? 0;
			return code < 0x20 || code === 0x7f
				? `\\u${code.toString(16).padStart(4, "0")}`
				: ch;
		})
		.join("");
	return `"${escaped}"`;
};

const writeAtomically = async (path: string, content: string) => {
	await mkdir(dirname(path), { recursive: true });
	const tmp = `${path}.${randomUUID()}.tmp`;
	await writeFile(tmp, content);
	await rename(tmp, path);
};

/**
 * 席を作るたびに、読んだ人格を席の agent が読む場所に書く。Codex の本文には managed の CLAUDE.md を続ける
 * （Claude Code は managed の CLAUDE.md を自分で読むが、Codex は読まない）。
 * 書けなかったら前に書いたファイルのまま続ける。再開した席が新しい人格を読むのは構わない。
 */
export const createPersonaPublisher = (deps: {
	partner: PartnerId;
	dirs: PersonaDirs;
	load: () => Promise<string>;
	/** Codex の本文に足す、managed の CLAUDE.md の置き場所。 */
	managedInstructionsPath: string;
	logger: Logger;
}): (() => Promise<void>) => {
	return async () => {
		try {
			const persona = await deps.load();
			const content =
				PARTNER_SEATS[deps.partner].agent === "claude"
					? renderOutputStyle(deps.partner, persona)
					: `${persona.trim()}\n\n${(await readFile(deps.managedInstructionsPath, "utf8")).trim()}\n`;
			await writeAtomically(personaFilePath(deps.partner, deps.dirs), content);
		} catch (e) {
			deps.logger.warn("seat persona not written", {
				partner: deps.partner,
				error: e instanceof Error ? e.message : String(e),
			});
		}
	};
};

/**
 * 席の agent の起動引数のうち、人格に当たる部分。first / reopen / resume / hs turn のどの起こし方にも同じものを付ける。
 * 人格のファイルが無いまま起こすと、人格を失った席が黙って動くので、起こさずに失敗させる。
 */
export const seatPersonaArgs =
	(dirs: PersonaDirs) =>
	async (agent: SeatAgent): Promise<Result<string[], { reason: string }>> => {
		const partner = partnerOfAgent(agent);
		const file = personaFilePath(partner, dirs);
		try {
			await access(file);
		} catch {
			return err({ reason: `persona file missing: ${file}` });
		}
		if (agent === "claude") {
			return ok(["--settings", JSON.stringify({ outputStyle: partner })]);
		}
		try {
			const text = await readFile(file, "utf8");
			return ok(["-c", `developer_instructions=${tomlBasicString(text)}`]);
		} catch (e) {
			return err({ reason: `persona file unreadable: ${String(e)}` });
		}
	};

export type SeatPersonaArgs = ReturnType<typeof seatPersonaArgs>;
