/**
 * 席の agent に渡してよい環境変数。受付の秘密（Discord のトークン、記憶の口・chimera・chakai の service token）は渡さない。
 * MIZUYA_* は hook（src/guard）が席と許可の記録を探すのに使う。
 */
const SEAT_ENV_KEYS = [
	"HOME",
	"LANG",
	"LC_ALL",
	"TZ",
	"USER",
	"CLAUDE_CONFIG_DIR",
	"CODEX_HOME",
	"XDG_CONFIG_HOME",
	"GH_TOKEN",
	"GIT_AUTHOR_NAME",
	"GIT_AUTHOR_EMAIL",
	"GIT_COMMITTER_NAME",
	"GIT_COMMITTER_EMAIL",
	"MISE_DATA_DIR",
	"MISE_CACHE_DIR",
	"MISE_STATE_DIR",
	"MISE_TRUSTED_CONFIG_PATHS",
	"UV_CACHE_DIR",
	"UV_PYTHON_INSTALL_DIR",
	"npm_config_store_dir",
] as const;

export const seatEnv = (
	env: Record<string, string | undefined>,
	dirs: { stateDir: string; seatsDir: string },
): Record<string, string> => {
	const out: Record<string, string> = {};
	for (const key of SEAT_ENV_KEYS) {
		const val = env[key];
		if (val !== undefined && val !== "") out[key] = val;
	}
	// shims は席の中だけで通す。受付の node が mise の node に替わらないように
	const home = env.HOME ?? "";
	out.PATH = `${env.MISE_DATA_DIR ?? `${home}/.local/share/mise`}/shims:${env.PATH ?? ""}`;
	out.MIZUYA_STATE_DIR = dirs.stateDir;
	out.MIZUYA_SEATS_DIR = dirs.seatsDir;
	return out;
};

/**
 * Claude の席にだけ足す環境変数。Langfuse の plugin（managed settings で有効）が席の会話を trace にして送る。
 * Codex の席と、受付が自分で動かす claude には渡さない。キーが無ければ plugin の hook は何も送らずに終わる。
 */
const CLAUDE_SEAT_ENV_KEYS = [
	"LANGFUSE_PUBLIC_KEY",
	"LANGFUSE_SECRET_KEY",
	"LANGFUSE_BASE_URL",
	"CC_LANGFUSE_CAPTURE_IMAGES",
] as const;

export const claudeSeatEnv = (
	env: Record<string, string | undefined>,
): Record<string, string> => {
	const out: Record<string, string> = {};
	for (const key of CLAUDE_SEAT_ENV_KEYS) {
		const val = env[key];
		if (val !== undefined && val !== "") out[key] = val;
	}
	// Claude の席はいつも Yukarin（intake の agentOf）。trace の user で人格を見分ける
	out.LANGFUSE_USER_ID = "yukarin";
	return out;
};
