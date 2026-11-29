import * as v from "valibot";
import type { Logger } from "./logger.ts";

export type PersonaPartner = "yukarin" | "akarin";

const NAMES: Record<PersonaPartner, string> = {
	yukarin: "結月ゆかり",
	akarin: "紲星あかり",
};

/** yunomi の人格の口の応答（yunomi の docs/working-persona-api.md）。 */
const personaResponseSchema = v.object({
	text: v.pipe(v.string(), v.nonEmpty()),
	examples: v.array(
		v.object({
			turns: v.array(
				v.object({
					speaker: v.picklist(["other", "partner"]),
					text: v.string(),
				}),
			),
		}),
	),
	prompt: v.object({
		source: v.picklist(["langfuse", "bundled"]),
		name: v.string(),
		version: v.nullable(v.number()),
		label: v.nullable(v.string()),
		persona_hash: v.string(),
	}),
});

export type PersonaResponse = v.InferOutput<typeof personaResponseSchema>;

export type PersonaConnection = {
	url: string;
	clientId: string;
	clientSecret: string;
};

const FETCH_TIMEOUT_MS = 10_000;

export const fetchPersona = async (
	conn: PersonaConnection,
	partner: PersonaPartner,
	doFetch: typeof fetch = fetch,
): Promise<
	{ ok: true; value: PersonaResponse } | { ok: false; error: string }
> => {
	const url = `${conn.url.replace(/\/$/, "")}/v1/partners/${partner}/working/persona`;
	let res: Response;
	try {
		res = await doFetch(url, {
			headers: {
				"CF-Access-Client-Id": conn.clientId,
				"CF-Access-Client-Secret": conn.clientSecret,
			},
			redirect: "manual",
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.name : String(e) };
	}
	if (!res.ok) {
		await res.body?.cancel();
		return { ok: false, error: `status ${res.status}` };
	}
	const parsed = v.safeParse(personaResponseSchema, await res.json());
	return parsed.success
		? { ok: true, value: parsed.output }
		: { ok: false, error: "unexpected shape" };
};

/** 席の前置きの人格の部分。枠の文は Working のもので、人格の口の本文は枠を含まない。 */
export const renderSeatPersona = (
	partner: PersonaPartner,
	persona: Pick<PersonaResponse, "text" | "examples">,
): string => {
	const name = NAMES[partner];
	const examples = persona.examples.map((e) =>
		e.turns
			.map((t) => `${t.speaker === "partner" ? name : "相手"}: ${t.text}`)
			.join("\n"),
	);
	return [
		`あなたは以下の人格（${name}の非公式ファンメイドの人格）として、日本語で、この口調のまま答える。`,
		"",
		persona.text.trim(),
		...(examples.length > 0
			? ["", "## 会話例", "", examples.join("\n\n")]
			: []),
	].join("\n");
};

/**
 * 席を作るたびに人格を読む。人格の口が使えれば Talking と同じ版を使い、使えなければ image の版（persona.sh）に落ちる。
 * どの版で席を作ったかはログに残す。
 */
export const createPersonaLoader = (deps: {
	partner: PersonaPartner;
	connection: PersonaConnection | null;
	fallback: () => Promise<string>;
	logger: Logger;
	fetch?: typeof fetch;
}): (() => Promise<string>) => {
	return async () => {
		if (deps.connection) {
			const r = await fetchPersona(deps.connection, deps.partner, deps.fetch);
			if (r.ok) {
				deps.logger.info("seat persona", {
					partner: deps.partner,
					source: r.value.prompt.source,
					version: r.value.prompt.version,
					label: r.value.prompt.label,
					personaHash: r.value.prompt.persona_hash,
				});
				return renderSeatPersona(deps.partner, r.value);
			}
			deps.logger.warn("persona api unavailable; using image persona", {
				partner: deps.partner,
				error: r.error,
			});
		}
		deps.logger.info("seat persona", {
			partner: deps.partner,
			source: "image",
		});
		return deps.fallback();
	};
};
