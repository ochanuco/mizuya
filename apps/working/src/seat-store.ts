import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import { PARTNER_IDS, type PartnerId } from "./lib/core.ts";

/**
 * 席の状態。
 * - queued: 席の数が上限で、空くのを待っている
 * - working: 席の agent が作業している
 * - waiting: 席の agent がターンを終え、持ち主の返事を待っている。完了したあとしばらく残している席もここ（doneAt がある）
 * - sleeping: 決めてほしいまま時間がたったので agent を止めた。worktree と会話は残っている
 */
export type SeatStatus = "queued" | "working" | "waiting" | "sleeping";

export type Seat = {
	threadId: string;
	status: SeatStatus;
	/** 席の worktree。作る前（queued）は null。 */
	path: string | null;
	terminal: string | null;
	/** いまの Dispatch。席から届いたメッセージをこの席に引き当てる。 */
	dispatchId: string | null;
	/** この席の Dispatch すべて。席から届いたメッセージを投稿に引き当てる。 */
	dispatchIds: string[];
	/** 決めてほしいになった時刻。止めるまでの時間を数える。 */
	waitingSince: Date | null;
	/**
	 * 完了か見張り中で手を止めた時刻。閉じずに残している間だけある。
	 * 続きを書かれたら同じ Claude に渡してプロンプトキャッシュを使い、時間がたつか席が足りなくなったら閉じる。
	 */
	doneAt: Date | null;
	/** 残している席が終えたときの状態。閉じるときに件名の絵文字をこれにする。 */
	doneStatus: DoneStatus | null;
	/** 席ができる前・起こす前に届いた、席に渡す言葉。 */
	pending: string[];
	queuedAt: Date | null;
	/** 朝会の席。終わったら決めてほしいことを投稿にする。 */
	standup: boolean;
	/** 受付の絵文字を付けた、持ち主の最新の依頼メッセージ。 */
	request: MessageRef | null;
	/** request に bot が付けているリアクション。 */
	reaction: string | null;
	/** 席の CLI をいま動かしているモデル。null は CLI の既定のモデル。 */
	model: string | null;
	/** 作業中に頼まれたモデルの切り替え。手が止まったら切り替え、投稿に頼んだ人の名前で残す。 */
	modelChange: { by: string } | null;
};

/** 席を残したまま終えられる状態。 */
export type DoneStatus = "完了" | "見張り中";

export type MessageRef = { channelId: string; messageId: string };

const dateSchema = v.pipe(
	v.nullable(v.number()),
	v.transform((ms) => (ms === null ? null : new Date(ms))),
);

/**
 * 席の状態の記録。asking（席の質問待ち）と lent（Mac への貸し出し）は、hs で席を動かしていた頃の記録に残っている。
 * 読むときに、asking は waiting に、lent は worktree の無い止めた席に読み替える。
 */
const seatSchema = v.object({
	status: v.pipe(
		v.picklist(["queued", "working", "asking", "waiting", "sleeping", "lent"]),
		v.transform(
			(s): SeatStatus =>
				s === "asking" ? "waiting" : s === "lent" ? "sleeping" : s,
		),
	),
	path: v.nullable(v.string()),
	terminal: v.nullable(v.string()),
	dispatch_id: v.nullable(v.string()),
	dispatch_ids: v.array(v.string()),
	waiting_since: dateSchema,
	done_at: v.optional(dateSchema, null),
	done_status: v.optional(v.nullable(v.picklist(["完了", "見張り中"])), null),
	pending: v.array(v.string()),
	queued_at: dateSchema,
	standup: v.boolean(),
	request: v.optional(
		v.nullable(v.object({ channel_id: v.string(), message_id: v.string() })),
		null,
	),
	reaction: v.optional(v.nullable(v.string()), null),
	model: v.optional(v.nullable(v.string()), null),
	model_change: v.optional(v.nullable(v.object({ by: v.string() })), null),
});

const fileSchema = v.object({
	seats: v.record(v.string(), seatSchema),
	partners: v.optional(v.record(v.string(), v.picklist(PARTNER_IDS)), {}),
	models: v.optional(v.record(v.string(), v.string()), {}),
	issues: v.optional(
		v.record(v.string(), v.object({ repo: v.string(), number: v.number() })),
		{},
	),
	chakai: v.optional(
		v.record(
			v.string(),
			v.object({
				parent_id: v.string(),
				run_id: v.nullable(v.string()),
				task_id: v.nullable(v.string()),
				count: v.number(),
				nudged: v.boolean(),
				closing: v.optional(v.boolean(), false),
			}),
		),
		{},
	),
	titles: v.optional(v.record(v.string(), v.string()), {}),
	titles_due: v.optional(v.record(v.string(), v.number()), {}),
});

/** 投稿の元になった GitHub の issue。 */
export type IssueRef = { repo: string; number: number };

/**
 * 投稿が受け持つ chakai の親タスクと、その連続実行。
 * 席を閉じたあとも残し、同じ親がまた todo になったら同じ投稿で続ける。
 */
export type ChakaiWork = {
	parentId: string;
	/** 開いている run。連続実行を終えたか、席を閉じたら null。 */
	runId: string | null;
	/** 席に渡してあるタスク。 */
	taskId: string | null;
	/** この run で渡したタスクの数。 */
	count: number;
	/** 渡したタスクが doing のまま残ったので、状態を動かすよう促した。 */
	nudged: boolean;
	/** run を閉じると決めたが、まだ閉じられていない。見回りが閉じ直す。 */
	closing: boolean;
};

export type SeatStore = {
	get: (threadId: string) => Seat | null;
	all: () => Seat[];
	byDispatch: (dispatchId: string) => Seat | null;
	set: (seat: Seat) => Promise<void>;
	delete: (threadId: string) => Promise<void>;
	/** 投稿の担当。席を閉じたあとも残し、同じ投稿にまた書かれたら同じ担当が受ける。朝会などの席の担当は席と一緒に消す。 */
	partnerOf: (threadId: string) => PartnerId | null;
	assign: (threadId: string, partner: PartnerId) => Promise<void>;
	/** 投稿で選ばれたモデル。席を閉じたあとも残し、同じ投稿で席を開き直すときも同じモデルで動かす。 */
	modelOf: (threadId: string) => string | null;
	setModel: (threadId: string, model: string) => Promise<void>;
	/** 投稿の元になった issue。席を閉じたあとも残し、完了の後に issue を閉じるボタンが引く。 */
	issueOf: (threadId: string) => IssueRef | null;
	setIssue: (threadId: string, issue: IssueRef) => Promise<void>;
	chakaiOf: (threadId: string) => ChakaiWork | null;
	setChakai: (threadId: string, work: ChakaiWork) => Promise<void>;
	deleteChakai: (threadId: string) => Promise<void>;
	/** chakai の親タスクを受け持つ投稿。 */
	chakaiThreadOf: (parentId: string) => string | null;
	chakaiThreads: () => string[];
	/**
	 * 投稿にまだ付けられていない、付けたい件名。名前の変更の制限で待つ間も受付を作り直す間も残し、最後に覚えたものだけを付ける。
	 * null で消す。dueAt があれば、その時刻までは付けない（投稿が放っておかれてから付ける）。
	 */
	pendingTitleOf: (threadId: string) => string | null;
	setPendingTitle: (
		threadId: string,
		name: string | null,
		dueAt?: Date | null,
	) => Promise<void>;
	/** 付けたい件名を付けてよくなる時刻。null ならすぐ付けてよい。 */
	titleDueOf: (threadId: string) => Date | null;
	/** 付けたい件名が残っている投稿。 */
	pendingTitles: () => string[];
};

export const newSeat = (threadId: string, standup = false): Seat => ({
	threadId,
	status: "queued",
	path: null,
	terminal: null,
	dispatchId: null,
	dispatchIds: [],
	waitingSince: null,
	doneAt: null,
	doneStatus: null,
	pending: [],
	queuedAt: null,
	standup,
	request: null,
	reaction: null,
	model: null,
	modelChange: null,
});

/**
 * 投稿と席の対応。受付を作り直しても同じ席で続けられるよう volume 上の JSON に置く。
 * 受付が起動したときだけ読み、以降は手元の内容を正とする。
 */
export const openSeatStore = async (dir: string): Promise<SeatStore> => {
	await mkdir(dir, { recursive: true });
	const path = join(dir, "seats.json");
	const seats = new Map<string, Seat>();
	const partners = new Map<string, PartnerId>();
	const models = new Map<string, string>();
	const issues = new Map<string, IssueRef>();
	const chakai = new Map<string, ChakaiWork>();
	const titles = new Map<string, string>();
	const titlesDue = new Map<string, number>();
	const raw = await readFile(path, "utf8").catch(() => null);
	if (raw !== null) {
		const parsed = v.safeParse(
			fileSchema,
			(() => {
				try {
					return JSON.parse(raw);
				} catch {
					return null;
				}
			})(),
		);
		if (!parsed.success) throw new Error(`${path} を読めない`);
		for (const [id, p] of Object.entries(parsed.output.partners)) {
			partners.set(id, p);
		}
		for (const [id, m] of Object.entries(parsed.output.models)) {
			models.set(id, m);
		}
		for (const [id, i] of Object.entries(parsed.output.issues)) {
			issues.set(id, i);
		}
		for (const [id, c] of Object.entries(parsed.output.chakai)) {
			chakai.set(id, {
				parentId: c.parent_id,
				runId: c.run_id,
				taskId: c.task_id,
				count: c.count,
				nudged: c.nudged,
				closing: c.closing,
			});
		}
		for (const [id, t] of Object.entries(parsed.output.titles)) {
			titles.set(id, t);
		}
		for (const [id, at] of Object.entries(parsed.output.titles_due)) {
			if (titles.has(id)) titlesDue.set(id, at);
		}
		for (const [id, s] of Object.entries(parsed.output.seats)) {
			seats.set(id, {
				threadId: id,
				status: s.status,
				path: s.path,
				terminal: s.terminal,
				dispatchId: s.dispatch_id,
				dispatchIds: s.dispatch_ids,
				waitingSince: s.waiting_since,
				doneAt: s.done_at,
				doneStatus: s.done_status,
				pending: s.pending,
				queuedAt: s.queued_at,
				standup: s.standup,
				request: s.request
					? {
							channelId: s.request.channel_id,
							messageId: s.request.message_id,
						}
					: null,
				reaction: s.reaction,
				model: s.model,
				modelChange: s.model_change,
			});
		}
	}

	let writing: Promise<void> = Promise.resolve();
	const flush = () => {
		const body = {
			seats: Object.fromEntries(
				[...seats].map(([id, s]) => [
					id,
					{
						status: s.status,
						path: s.path,
						terminal: s.terminal,
						dispatch_id: s.dispatchId,
						dispatch_ids: s.dispatchIds,
						waiting_since: s.waitingSince?.getTime() ?? null,
						done_at: s.doneAt?.getTime() ?? null,
						done_status: s.doneStatus,
						pending: s.pending,
						queued_at: s.queuedAt?.getTime() ?? null,
						standup: s.standup,
						request: s.request
							? {
									channel_id: s.request.channelId,
									message_id: s.request.messageId,
								}
							: null,
						reaction: s.reaction,
						model: s.model,
						model_change: s.modelChange,
					},
				]),
			),
			partners: Object.fromEntries(partners),
			models: Object.fromEntries(models),
			issues: Object.fromEntries(issues),
			chakai: Object.fromEntries(
				[...chakai].map(([id, c]) => [
					id,
					{
						parent_id: c.parentId,
						run_id: c.runId,
						task_id: c.taskId,
						count: c.count,
						nudged: c.nudged,
						closing: c.closing,
					},
				]),
			),
			titles: Object.fromEntries(titles),
			titles_due: Object.fromEntries(titlesDue),
		};
		// 書きかけで落ちても前の内容が残るよう、別名に書いてから置き換える
		writing = writing.then(async () => {
			const tmp = `${path}.tmp`;
			await writeFile(tmp, JSON.stringify(body, null, "\t"));
			await rename(tmp, path);
		});
		return writing;
	};

	return {
		get: (id) => seats.get(id) ?? null,
		all: () => [...seats.values()],
		byDispatch: (d) =>
			[...seats.values()].find((s) => s.dispatchIds.includes(d)) ?? null,
		set: (seat) => {
			seats.set(seat.threadId, seat);
			return flush();
		},
		delete: (id) => {
			const seat = seats.get(id);
			if (!seat) return Promise.resolve();
			seats.delete(id);
			// 朝会・見回り・見張りの席は投稿を持たず同じ ID で開き直さないので、担当とモデルも残さない
			if (seat.standup) {
				partners.delete(id);
				models.delete(id);
			}
			return flush();
		},
		partnerOf: (id) => partners.get(id) ?? null,
		assign: (id, partner) => {
			if (partners.get(id) === partner) return Promise.resolve();
			partners.set(id, partner);
			return flush();
		},
		modelOf: (id) => models.get(id) ?? null,
		setModel: (id, model) => {
			if (models.get(id) === model) return Promise.resolve();
			models.set(id, model);
			return flush();
		},
		issueOf: (id) => issues.get(id) ?? null,
		setIssue: (id, issue) => {
			issues.set(id, issue);
			return flush();
		},
		chakaiOf: (id) => chakai.get(id) ?? null,
		setChakai: (id, work) => {
			chakai.set(id, work);
			return flush();
		},
		deleteChakai: (id) => {
			if (!chakai.delete(id)) return Promise.resolve();
			return flush();
		},
		chakaiThreads: () => [...chakai.keys()],
		chakaiThreadOf: (parentId) =>
			[...chakai].find(([, c]) => c.parentId === parentId)?.[0] ?? null,
		pendingTitleOf: (id) => titles.get(id) ?? null,
		setPendingTitle: (id, name, dueAt = null) => {
			const due = name === null ? null : (dueAt?.getTime() ?? null);
			if (
				(titles.get(id) ?? null) === name &&
				(titlesDue.get(id) ?? null) === due
			)
				return Promise.resolve();
			if (name === null) titles.delete(id);
			else titles.set(id, name);
			if (due === null) titlesDue.delete(id);
			else titlesDue.set(id, due);
			return flush();
		},
		titleDueOf: (id) => {
			const at = titlesDue.get(id);
			return at === undefined ? null : new Date(at);
		},
		pendingTitles: () => [...titles.keys()],
	};
};
