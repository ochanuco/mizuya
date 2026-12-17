import type { Button } from "./discord-rest.ts";

const PREFIX = "seatperm:";

/** 席の agent がペインで許可を求めて止まったときに、mizuya の bot が付けるボタン。押すと受付がペインにキーを送る。 */
export const PERMISSION_BUTTONS: readonly Button[] = [
	{ customId: `${PREFIX}allow`, label: "許可する", style: "success" },
	{ customId: `${PREFIX}deny`, label: "却下する", style: "secondary" },
];

/** 押されたボタンの custom_id を読む。許可待ちのボタンでなければ null。 */
export const permissionPressOf = (customId: string): boolean | null => {
	if (customId === `${PREFIX}allow`) return true;
	if (customId === `${PREFIX}deny`) return false;
	return null;
};

export const permissionText = (what: string) =>
	`席が許可を求めて止まっています${what ? `（${what}）` : ""}。Rex のペインで答えるか、ここで選んでください。`;

export const permissionAnsweredText = (content: string, allow: boolean) =>
	`${content}\n→ ${allow ? "許可しました。" : "却下しました。"}`;
