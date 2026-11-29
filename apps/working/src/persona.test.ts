import { describe, expect, it } from "vitest";
import type { Logger } from "./logger.ts";
import {
	createPersonaLoader,
	fetchPersona,
	renderSeatPersona,
} from "./persona.ts";

const conn = {
	url: "https://yunomi.example.com/",
	clientId: "id.access",
	clientSecret: "secret",
};

const body = {
	partner_id: "yukarin",
	text: "## Yunomi 上の人格\n本文",
	examples: [
		{
			id: "plain-1",
			scene: "plain",
			turns: [
				{ speaker: "other", text: "おはよう" },
				{ speaker: "partner", text: "おはようございます。" },
			],
		},
	],
	prompt: {
		source: "langfuse",
		name: "persona/yukarin",
		version: 3,
		label: "production",
		persona_hash: "abcdef012345",
	},
};

const logs: { level: string; msg: string; fields?: Record<string, unknown> }[] =
	[];
const logger: Logger = {
	debug: (msg, fields) => logs.push({ level: "debug", msg, fields }),
	info: (msg, fields) => logs.push({ level: "info", msg, fields }),
	warn: (msg, fields) => logs.push({ level: "warn", msg, fields }),
	error: (msg, fields) => logs.push({ level: "error", msg, fields }),
};

describe("fetchPersona", () => {
	it("人格の口を service token で読む", async () => {
		let seen: { url: string; headers: Headers } | null = null;
		const r = await fetchPersona(conn, "yukarin", (async (input, init) => {
			seen = { url: String(input), headers: new Headers(init?.headers) };
			return Response.json(body);
		}) as typeof fetch);
		expect(r.ok).toBe(true);
		expect(seen).toMatchObject({
			url: "https://yunomi.example.com/v1/partners/yukarin/working/persona",
		});
		expect(
			(seen as unknown as { headers: Headers }).headers.get(
				"cf-access-client-id",
			),
		).toBe("id.access");
	});

	it("失敗の status と想定外の形は失敗として返す", async () => {
		expect(
			await fetchPersona(
				conn,
				"yukarin",
				(async () => new Response("no", { status: 403 })) as typeof fetch,
			),
		).toEqual({ ok: false, error: "status 403" });
		expect(
			await fetchPersona(conn, "yukarin", (async () =>
				Response.json({ text: "" })) as typeof fetch),
		).toEqual({ ok: false, error: "unexpected shape" });
	});
});

describe("renderSeatPersona", () => {
	it("枠の文を付け、会話例を相手と人格の名前で並べる", () => {
		const text = renderSeatPersona("yukarin", body as never);
		expect(text).toContain("結月ゆかりの非公式ファンメイドの人格");
		expect(text).toContain("## Yunomi 上の人格\n本文");
		expect(text).toContain("相手: おはよう\n結月ゆかり: おはようございます。");
	});
});

describe("createPersonaLoader", () => {
	it("人格の口から読めればその版を使い、版をログに残す", async () => {
		logs.length = 0;
		const load = createPersonaLoader({
			partner: "yukarin",
			connection: conn,
			fallback: async () => "image",
			logger,
			fetch: (async () => Response.json(body)) as typeof fetch,
		});
		expect(await load()).toContain("## Yunomi 上の人格");
		expect(logs).toContainEqual({
			level: "info",
			msg: "seat persona",
			fields: {
				partner: "yukarin",
				source: "langfuse",
				version: 3,
				label: "production",
				personaHash: "abcdef012345",
			},
		});
	});

	it("人格の口が使えなければ image の版に落ちる", async () => {
		logs.length = 0;
		const down = createPersonaLoader({
			partner: "akarin",
			connection: conn,
			fallback: async () => "image",
			logger,
			fetch: (async () => {
				throw new TypeError("network");
			}) as typeof fetch,
		});
		expect(await down()).toBe("image");
		expect(logs.map((l) => l.level)).toEqual(["warn", "info"]);

		const unset = createPersonaLoader({
			partner: "yukarin",
			connection: null,
			fallback: async () => "image",
			logger,
		});
		expect(await unset()).toBe("image");
	});
});
