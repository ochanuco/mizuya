import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";

/** 決めてほしいこととして立てた投稿。 */
export type AskedPost = {
	title: string;
	/** 最後に書いた本文。 */
	body: string;
	/** これまでに書いた PR と issue（`owner/repo#番号`）。 */
	refs: readonly string[];
	/** 最後に書いた時刻。 */
	askedAt: Date;
	partner: string;
};

export type AskedStore = {
	all: () => ReadonlyMap<string, AskedPost>;
	set: (threadId: string, post: AskedPost) => Promise<void>;
	delete: (threadId: string) => Promise<void>;
};

const fileSchema = v.record(
	v.string(),
	v.object({
		title: v.string(),
		body: v.string(),
		refs: v.array(v.string()),
		asked_at: v.number(),
		partner: v.string(),
	}),
);

/** 本文と件名に書かれた GitHub の PR と issue を `owner/repo#番号` で返す。 */
export const githubRefs = (text: string): string[] => {
	const refs = new Set<string>();
	for (const m of text.matchAll(
		/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/g,
	))
		refs.add(`${m[1]}#${m[2]}`.toLowerCase());
	for (const m of text.matchAll(/(?<![\w./-])([\w.-]+\/[\w.-]+#\d+)/g))
		refs.add((m[1] ?? "").toLowerCase());
	return [...refs];
};

/**
 * 決めてほしいことで立てた投稿。次の回が同じ件で新しい投稿を立てないよう、受付を作り直しても残る volume に置く。
 * 読めないファイルは空として始める。失うのは、同じ件の投稿がもう 1 度立つことだけで済む。
 */
export const openAskedStore = async (dir: string): Promise<AskedStore> => {
	await mkdir(dir, { recursive: true });
	const path = join(dir, "asked-posts.json");
	const posts = new Map<string, AskedPost>();
	const raw = await readFile(path, "utf8").catch(() => null);
	if (raw !== null) {
		let json: unknown = null;
		try {
			json = JSON.parse(raw);
		} catch {}
		const parsed = v.safeParse(fileSchema, json);
		for (const [id, p] of Object.entries(parsed.success ? parsed.output : {}))
			posts.set(id, {
				title: p.title,
				body: p.body,
				refs: p.refs,
				askedAt: new Date(p.asked_at),
				partner: p.partner,
			});
	}

	let writing: Promise<void> = Promise.resolve();
	const flush = () => {
		const body = Object.fromEntries(
			[...posts].map(([id, p]) => [
				id,
				{
					title: p.title,
					body: p.body,
					refs: p.refs,
					asked_at: p.askedAt.getTime(),
					partner: p.partner,
				},
			]),
		);
		const write = async () => {
			const tmp = `${path}.tmp`;
			await writeFile(tmp, JSON.stringify(body, null, "\t"));
			await rename(tmp, path);
		};
		writing = writing.then(write, write);
		return writing;
	};

	return {
		all: () => posts,
		set: (threadId, post) => {
			posts.set(threadId, post);
			return flush();
		},
		delete: (threadId) =>
			posts.delete(threadId) ? flush() : Promise.resolve(),
	};
};
