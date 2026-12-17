import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");
const settings = JSON.parse(read("guard", "managed-settings.json")) as {
	extraKnownMarketplaces: Record<string, { source: { path: string } }>;
	enabledPlugins: Record<string, boolean>;
};

describe("managed settings の plugin", () => {
	it("有効にする plugin の marketplace を、すべて image の directory として宣言する", () => {
		for (const id of Object.keys(settings.enabledPlugins)) {
			const marketplace = id.split("@")[1] ?? "";
			expect(settings.extraKnownMarketplaces[marketplace], id).toBeDefined();
		}
	});

	it("宣言した directory を、start.sh が marketplace に足し、Dockerfile が image に置く", () => {
		const start = read("start.sh");
		const dockerfile = read("Dockerfile");
		for (const m of Object.values(settings.extraKnownMarketplaces)) {
			expect(start).toContain(`claude plugin marketplace add ${m.source.path}`);
			expect(dockerfile).toContain(` ${m.source.path}\n`);
		}
	});

	it("pstack を有効にし、役割ごとのモデルを起動のたびに rules へ置く", () => {
		expect(settings.enabledPlugins["pstack@cursor-plugins"]).toBe(true);
		expect(read("start.sh")).toContain(
			'cp /opt/mizuya-pstack/models.md "$CLAUDE_CONFIG_DIR/rules/pstack-models.md"',
		);
		expect(read("Dockerfile")).toContain(
			"COPY apps/working/guard/pstack-models.md /opt/mizuya-pstack/models.md",
		);
	});

	it("pstack の取り込みをコミット SHA で固定する", () => {
		expect(read("Dockerfile")).toMatch(
			/^ARG CURSOR_PLUGINS_REF=[0-9a-f]{40}$/m,
		);
	});
});
