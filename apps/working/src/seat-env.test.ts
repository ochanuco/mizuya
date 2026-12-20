import { describe, expect, it } from "vitest";
import { claudeSeatEnv, seatEnv } from "./seat-env.ts";

describe("seatEnv", () => {
	it("受付の秘密を渡さず、席の場所と mise の shims を足す", () => {
		const env = seatEnv(
			{
				HOME: "/home/w",
				PATH: "/usr/bin",
				GH_TOKEN: "gh",
				DISCORD_TOKEN: "secret",
				HISHAKU_ACCESS_CLIENT_SECRET: "secret",
			},
			{ stateDir: "/state", seatsDir: "/seats" },
		);
		expect(env).toEqual({
			HOME: "/home/w",
			GH_TOKEN: "gh",
			PATH: "/home/w/.local/share/mise/shims:/usr/bin",
			MIZUYA_STATE_DIR: "/state",
			MIZUYA_SEATS_DIR: "/seats",
		});
	});
});

describe("claudeSeatEnv", () => {
	it("Langfuse の設定だけを渡し、trace の user を Yukarin にする", () => {
		expect(
			claudeSeatEnv({
				LANGFUSE_PUBLIC_KEY: "pk",
				LANGFUSE_SECRET_KEY: "sk",
				LANGFUSE_BASE_URL: "http://langfuse.example.com:3000",
				CC_LANGFUSE_CAPTURE_IMAGES: "false",
				GH_TOKEN: "gh",
			}),
		).toEqual({
			LANGFUSE_PUBLIC_KEY: "pk",
			LANGFUSE_SECRET_KEY: "sk",
			LANGFUSE_BASE_URL: "http://langfuse.example.com:3000",
			CC_LANGFUSE_CAPTURE_IMAGES: "false",
			LANGFUSE_USER_ID: "yukarin",
		});
	});

	it("キーが無ければキーを渡さない", () => {
		expect(claudeSeatEnv({ LANGFUSE_SECRET_KEY: "" })).toEqual({
			LANGFUSE_USER_ID: "yukarin",
		});
	});
});
