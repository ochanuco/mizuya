# mizuya

水屋（みずや）は、茶室の裏にある準備の場所。表で話す yunomi に対して、mizuya は裏で仕事と運用を受け持つ窓口で、人が操作し許可する仕組みを置く。

機能は 3 つあり、それぞれ `apps/` の下に置く。

| 場所           | 中身                                                                                                                                                                                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/worker`  | GitHub Actions のデプロイ承認。Environment の required reviewers で止まった run を Discord に知らせ、ボタンで承認・却下できるようにする Cloudflare Worker。Working 向けのボタン、`/ai` コマンドと GitHub の出来事を受け箱に置いて Working に渡す。説明は [apps/worker/README.md](apps/worker/README.md)                                      |
| `apps/working` | Working（仕事）。Discord の仕事フォーラムの依頼を席で `hs turn` を使って Claude CLI と Codex CLI に作業させる、docker01 のコンテナ。記憶と人格は yunomi のものを使い、席の agent のセッションは hishaku の Manager に投稿ごとの番号で預けて Mac の `hs open` で続けられるようにする。説明は [apps/working/README.md](apps/working/README.md) |
| `apps/budget`  | Cloudflare の利用額の見張り。毎日の利用額と予算に対する累計・月末の予測を Discord に報告し、閾値を越えたら承認者に知らせる Cloudflare Worker。説明は [apps/budget/README.md](apps/budget/README.md)                                                                                                                                          |

## 開発

repo の root で、pnpm workspace の全 app に対して実行する。

```sh
pnpm install          # apps/worker の postinstall で wrangler types を生成する
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run build        # wrangler deploy --dry-run
```

## デプロイ

main への push で、変わった app ごとに GitHub Actions の workflow が出す。

| app            | workflow        | 説明                                                         |
| -------------- | --------------- | ------------------------------------------------------------ |
| `apps/worker`  | `deploy`        | [apps/worker/README.md](apps/worker/README.md#デプロイ)      |
| `apps/working` | `working-image` | [apps/working/README.md](apps/working/README.md#配備)        |
| `apps/budget`  | `deploy-budget` | [apps/budget/README.md](apps/budget/README.md#デプロイ)      |
