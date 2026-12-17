import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Exec } from "./exec.ts";
import { err, ok, type Result } from "./lib/core.ts";
import type { SeatEngineError, SeatResidue } from "./seat-engine.ts";

/** 席の worktree。席の元のリポジトリ（seatsRepo）から、席ごとのブランチで seatsDir の下に作る。 */
export const createSeatWorktrees = (opts: {
	exec: Exec;
	env: Record<string, string>;
	seatsRepo: string;
	seatsDir: string;
}) => {
	const git = async (
		args: readonly string[],
	): Promise<Result<string, SeatEngineError>> => {
		const r = await opts.exec("git", ["-C", opts.seatsRepo, ...args], {
			stdin: "",
			cwd: opts.seatsRepo,
			timeoutMs: 60_000,
			env: { ...opts.env, GIT_TERMINAL_PROMPT: "0" },
		});
		return r.code === 0
			? ok(r.stdout)
			: err({
					type: "EngineFailed",
					command: `git ${args.join(" ")}`,
					reason: r.stderr.trim() || `exit ${r.code}`,
				});
	};

	const exists = (path: string) =>
		stat(path).then(
			() => true,
			() => false,
		);

	const remove = async (
		path: string,
	): Promise<Result<void, SeatEngineError>> => {
		const removed = await git(["worktree", "remove", "--force", path]);
		if (!removed.ok) {
			// worktree の記録が壊れていても場所は消す
			try {
				await rm(path, { recursive: true, force: true });
			} catch (e) {
				return err({ type: "EngineFailed", command: "rm", reason: String(e) });
			}
			await git(["worktree", "prune"]);
		}
		await git(["branch", "-D", basename(path)]);
		return ok(undefined);
	};

	return {
		exists,
		remove,
		add: async (name: string): Promise<Result<string, SeatEngineError>> => {
			const path = join(opts.seatsDir, name);
			// 前に閉じそこねた同じ名前の worktree があると作れない
			if (await exists(path)) await remove(path);
			await mkdir(opts.seatsDir, { recursive: true });
			const created = await git(["worktree", "add", "-B", name, path]);
			return created.ok ? ok(path) : created;
		},
		residue: async (): Promise<Result<SeatResidue, SeatEngineError>> => {
			try {
				const entries = await readdir(opts.seatsDir, { withFileTypes: true });
				return ok({
					worktrees: entries
						.filter((e) => e.isDirectory())
						.map((e) => join(opts.seatsDir, e.name)),
					terminals: [],
				});
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code === "ENOENT") {
					return ok({ worktrees: [], terminals: [] });
				}
				return err({
					type: "EngineFailed",
					command: "residue",
					reason: String(e),
				});
			}
		},
	};
};
