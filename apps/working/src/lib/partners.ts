/** パートナーの名簿。先頭は、宛先を指定しない呼び出しが使うパートナー。 */
export const PARTNER_IDS = ["yukarin", "akarin"] as const;

export type PartnerId = (typeof PARTNER_IDS)[number];

/** 席で動かす CLI。 */
export type PartnerAgent = "claude" | "codex";

/** パートナーごとの席の定め。name は人格の正式な名前、agent はその人格の席で動かす CLI。 */
export const PARTNER_SEATS: Record<
	PartnerId,
	{ name: string; agent: PartnerAgent }
> = {
	yukarin: { name: "結月ゆかり", agent: "claude" },
	akarin: { name: "紲星あかり", agent: "codex" },
};

/** CLI を動かす人格。席の CLI と人格は 1 対 1 に決まる。 */
export const partnerOfAgent = (agent: PartnerAgent): PartnerId => {
	const found = PARTNER_IDS.find((id) => PARTNER_SEATS[id].agent === agent);
	if (!found) throw new Error(`no partner runs ${agent}`);
	return found;
};
