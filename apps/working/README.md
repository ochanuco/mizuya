# apps/working

Working（仕事）を受け持つコンテナ。Claude CLI、Codex CLI、hishaku の CLI `hs`、Working 受付を 1 つの Linux コンテナで動かす。仕事フォーラムの投稿 1 件に席（worktree と、そこで `hs turn` が 1 ターンずつ回す CLI agent）を 1 つ付け、Yukarin の人格の Claude CLI か、Akarin の人格の Codex CLI で作業させる（[Akarin の席](docs/seats.md#akarin-の席)）。受付は agent の中身には触れず、Discord と `hs turn` の間で言葉を運ぶ。

記憶と人格の正本は yunomi（`ochanuco/yunomi`）にある。Working は yunomi の Worker の記憶の口（`/v1/partners/:partnerId/working/memory`）と席の出来事の口（`/v1/partners/:partnerId/working/events`）を HTTP で使い、人格は人格の口（`/v1/partners/:partnerId/working/persona`）から読み、使えないときは image の build で yunomi の `partners/` から取り込んだ版を使う（[人格](#人格)）。

## 中身

| ファイル                        | 役割                                                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Dockerfile`                    | Debian に Claude CLI、Codex CLI（`CODEX_VERSION` で固定）、hishaku の CLI `hs`（`HS_VERSION` で固定）、`gh`、mise と依存のビルドに要る OS のパッケージを入れる。人格の元ファイル、managed の CLAUDE.md（席の仕事のしかた）、取り消せない操作を止める hook も入れる |
| `mise/config.toml`              | 席の既定の道具（node、pnpm、uv、jq）。`/etc/mise/config.toml` に置く                                                                                                                                                                                               |
| `persona.sh`                    | image に入れた人格の元ファイル `~/persona/<パートナー>`（引数、既定は `yukarin`）の `identity/*.md`・`profile.yaml`・`examples.yaml` を連結し、人格の口が使えないときの人格として標準出力に出す                                                                    |
| `compose.example.yaml`          | 常駐させるときの compose の雛形                                                                                                                                                                                                                                    |
| `src/`                          | Working 受付（`@mizuya/working`）。mizuya の bot で Gateway から仕事チャンネルを読み、Worker の受け箱からボタンを受け、Discord REST と `hs turn` の席で作業する                                                                                                    |
| `src/memory-cli/`               | 記憶の道具 `yunomi-memory`。Worker の Working の記憶の口を読み書きする。node の組み込みだけで書き、`/opt/yunomi-memory/` に置いて node で直接動かす                                                                                                                |
| `mac-state/`                    | Mac から Orca の席の状態を送るスクリプトと launchd の plist の雛形（[mac-state/README.md](mac-state/README.md)）                                                                                                                                                   |
| `src/guard/`                    | Claude CLI の PreToolUse hook。道具を使う前に、聞かずに実行してよいかを決める。node の組み込みだけで書き、`/opt/mizuya-guard/` に置いて node で直接動かす                                                                                                          |
| `src/repo-map/`                 | 受付が chabatake の `repo-map.yaml` を取って `STATE_DIR` に写しを置く処理と、席の Claude の SessionStart hook。hook は node の組み込みだけで書き、`/opt/mizuya-repo-map/` に置いて node で直接動かす                                                               |
| `guard/managed-settings.json`   | hook を登録する Claude CLI の managed settings。`/etc/claude-code/` に置く                                                                                                                                                                                         |
| `guard/codex-requirements.toml` | 同じ hook を登録する Codex CLI の managed な要件。`/etc/codex/requirements.toml` に置く                                                                                                                                                                            |
| `guard/pstack-models.md`        | pstack の役割ごとのモデル。start.sh が起動のたびに `~/.claude/rules/` へ置く                                                                                                                                                                                       |
| `guard/CLAUDE.md`               | rtk が縮めた出力の読み方。managed の CLAUDE.md の最初の部分                                                                                                                                                                                                        |
| `guard/writing.md`              | Output Discipline と Japanese Text の節。この文面の正本は mizuya にある                                                                                                                                                                                            |
| `guard/working.md`              | 席の仕事のしかた（返事の書き方、状態の行、記憶、見張り、pstack）。managed の CLAUDE.md の一部                                                                                                                                                                      |
| `guard/build-claude-md.sh`      | 上の 3 つと `handoff/prompt.md`・`handoff/issue-template.md` を連結して、managed の CLAUDE.md を出す。Dockerfile の `claude-md` stage が `/etc/claude-code/CLAUDE.md` に置く                                                                                       |
| `start.sh`                      | コンテナの entrypoint。席の元の git リポジトリ（`init-seats-repo.sh`）と、TokenEconomizer・Langfuse・pstack の plugin を用意してから受付を動かす。受付が終われば、コンテナも終わる                                                                                 |
| `docs/`                         | 受付の動きの詳細（[受付](docs/intake.md)、[席](docs/seats.md)、[席の状態と知らせ](docs/status.md)、[朝会・見張り・見回り](docs/scheduled.md)、[GitHub と chakai](docs/github.md)、[環境変数](docs/env.md)）                                                        |

`hs` は GitHub Releases（`ochanuco/hishaku`）の `hs_linux_<arch>.tar.gz` を使い、同じ版の `checksums.txt` で確かめてから `/usr/local/bin/hs` に置く。版は Dockerfile の `HS_VERSION` の 1 か所にあり、Renovate が Releases に追従して上げる。

## volume

| volume                  | マウント先             | 残るもの                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mizuya-working-claude` | `/home/worker/.claude` | Claude CLI のログイン情報（`.credentials.json`）、設定（`.claude.json`）、セッション（`projects/`）                                                                                                                                                                                                                                                           |
| `mizuya-working-codex`  | `/home/worker/.codex`  | Codex CLI のログイン情報（`auth.json`）、設定（`config.toml`）、会話（`sessions/`）                                                                                                                                                                                                                                                                           |
| `mizuya-working-orca`   | `/home/worker/.config` | `~/.config` の下の設定（volume の名前は前からのもの）                                                                                                                                                                                                                                                                                                         |
| `mizuya-working-state`  | `/home/worker/state`   | フォーラム投稿と席の対応（`seats.json`）、許可を待っている操作（`approvals.json`）、止めた操作と許可の記録（`guard/`）、最後に届いた Mac の席の状態（`mac-state.json`）、活動ログの記録（`activity-log.jsonl`・`activity-log-state.json`）、記憶の口の接続情報（`memory-credentials.json`）、`hs` が prepare から push までの間に残す状態（`cache/hishaku/`） |
| `mizuya-working-work`   | `/home/worker/work`    | 席の元にする空の git リポジトリ（`seats/`）と、席の worktree（`orca/workspaces/seats/seat-<投稿の ID>/`）。席の Claude はその中に clone する。mise が入れた道具（`.mise/`）、pnpm の store（`.pnpm-store/`）、uv のキャッシュと Python（`.cache/uv/`・`.uv/`）                                                                                                |

`CLAUDE_CONFIG_DIR` を `~/.claude` に向けているので、通常は `~/.claude.json` に置かれる設定も volume に入る。

## Working 受付

受付は mizuya の bot（`DISCORD_TOKEN`）で Discord の Gateway につなぎ、仕事テキストチャンネルと仕事フォーラムの投稿に書かれたメッセージを読む（Message Content intent）。人格の bot（`YUKARIN_DISCORD_TOKEN` / `AKARIN_DISCORD_TOKEN`）は REST で使い、Gateway にはつながない。扱うのは `WORKING_OWNER_DISCORD_USER_IDS` の人の発言に限る。

受付は外から受ける口を持たない。次のものは mizuya の Worker が受けて受け箱に置き、受付が外向きの WebSocket で取りに行く。

- 席のメッセージのボタン
- `/ai` コマンド
- GitHub の出来事
- 会話で頼まれた仕事

仕事フォーラムの投稿 1 件に席を 1 つ付け、投稿への返事を次のターンの指示として渡し、席の返事を投稿に書いてタグとリアクションで状態を見せる。席の agent のセッションは hishaku の Manager に投稿ごとの番号で預け、Mac の `hs open <番号>` で続けられる。

| 文書                                   | 中身                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| [docs/intake.md](docs/intake.md)       | 受け箱、投稿の流れ、`/ai` コマンド、タグ、作業中かの見せ方、添付、会話で頼まれた仕事、許可    |
| [docs/seats.md](docs/seats.md)         | 席の一生、hishaku の番号、Mac への貸し出し、Akarin の席、席の権限、ビルドとテスト、記憶の道具 |
| [docs/status.md](docs/status.md)       | Talking への席の知らせ、席の状態の受け口と渡す口、活動ログ                                    |
| [docs/scheduled.md](docs/scheduled.md) | 朝会、見張り、見回り、Dkron から起こす                                                        |
| [docs/github.md](docs/github.md)       | GitHub の出来事、issue、chakai のタスク、席が出した PR の label                               |
| [docs/env.md](docs/env.md)             | 環境変数のすべて                                                                              |

## 環境変数

必須のものを挙げる。ほかの変数と既定値は [docs/env.md](docs/env.md) にある。

| 変数                             | 必須 | 内容                                                                                        |
| -------------------------------- | ---- | ------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN`                  | はい | mizuya の bot トークン。Gateway での受信とボタンに使う                                      |
| `YUKARIN_DISCORD_TOKEN`          | はい | ゆかりんの bot トークン。Yukarin の席の発言・投稿・リアクション・入力中の表示に REST で使う |
| `WORK_TEXT_CHANNEL_ID`           | はい | 依頼を受ける仕事テキストチャンネル                                                          |
| `WORK_FORUM_CHANNEL_ID`          | はい | 投稿を立てる仕事フォーラム                                                                  |
| `WORKING_OWNER_DISCORD_USER_IDS` | はい | 作業を頼める人の Discord ユーザー ID（カンマ区切り）                                        |

mizuya の bot には、仕事チャンネルと仕事フォーラムで、読む・送る・スレッドでの送信・履歴の読み取りの権限が要る。人格の bot には、読む・送る・スレッドでの送信・公開スレッドの作成・スレッドの管理（タグの付け替え）・埋め込み・ファイル・履歴の読み取り・リアクションの権限が要る（どちらも chabatake の `discord/chanuco` の上書き）。mizuya の application では Message Content intent を有効にする。

## 配備

main への push で `.github/workflows/working-image.yml` が `ghcr.io/ochanuco/mizuya-working:main` と `:sha-<short>` を公開する。PR ではビルドだけ確かめる。公開の後、Environment `production-approval` で持ち主が承認すると、`deploy` job が chabatake の `docker01-app` を dispatch して `:sha-<short>` を docker01 に配置する（`ochanuco/.github` の `actions/chabatake-dispatch`）。docker01 の stack は chabatake の `docker01/mizuya-working` にある。作り直すと作業中の席が切れるので、承認は作業の切れ目に出す。

docker01 に、yunomi の gateway とは別の compose project で置く（`compose.example.yaml`）。gateway を更新しても Working の作業は止まらない。

- 受付は外から受ける口を持たない（Discord は Gateway、ボタンと GitHub の出来事は受け箱へ外向きにつなぐ）。生存確認の `8080` は公開しない。
- 席の状態の受け口（コンテナの `8090`）は、Mac から届く LAN の口に公開する。`MAC_STATE_URL` は `http://<host>:<公開したポート>/mac-state` にする。
- 席の状態を渡す口（コンテナの `8091`）も、別の stack の yunomi の gateway から届くよう LAN の口に公開する。
- Dkron から起こされる口（コンテナの `8092`）は、Dkron から届く LAN の口に公開する。`SCHEDULER_SELF_URL` は `http://<host>:<公開したポート>/run` にする。
- `restart: unless-stopped` で、ホストの再起動後も受付が上がる。
- volume は 5 つ（[volume](#volume)）。コンテナを作り直しても、ログイン・投稿と席の対応・席の worktree と Claude・Codex の会話が残る。席の agent はコンテナと一緒に終わるので、受付は起動時に止めた席として扱い、返事で起こす。

### 初回だけ人が行うこと

#### Claude CLI のログイン

```sh
docker exec -it <コンテナ名> claude   # /login で表示された URL を開いて承認し、/exit
docker exec <コンテナ名> claude auth status
```

ログイン情報は `mizuya-working-claude` の volume に残る。期限が切れたら同じ手順でやり直す。

#### Codex CLI のログイン

Akarin の席を使うときだけ行う。

```sh
docker exec -it <コンテナ名> codex login --device-auth   # 表示された URL とコードで承認する
docker exec <コンテナ名> codex login status
```

ログイン情報は `mizuya-working-codex` の volume に残る。

## 人格

席の人格は、yunomi の Worker の人格の口（`/v1/partners/:partnerId/working/persona`、yunomi の `docs/working-persona-api.md`）から、席を作るたびに読む。Talking が今使っている版（Langfuse の label で選ばれた版）で、本文（identity、話し方、価値観・境界）と会話例が返る。受付は「非公式ファンメイドの人格」の枠を付けて、席の agent が読む場所に書く。どの版で席を作ったか（`source`、`version`、`personaHash`）は `seat persona` のログに残す。接続には記憶の口と同じ `YUNOMI_URL` と service token を使う。

人格は最初のメッセージには入れず、agent ごとに次の場所へ置く。受付は起動時にも書くので、受付を作り直した後の再開でも席は人格を読める。再開する Claude の席は、そのとき書かれているファイルを読む。

| 席                | 書く場所                                      | 渡し方                                                                                                                                                |
| ----------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yukarin（Claude） | `$CLAUDE_CONFIG_DIR/output-styles/yukarin.md` | output style（`keep-coding-instructions: true`）。起動のたびに `--settings '{"outputStyle":"yukarin"}'` で選ぶ。pstack の subagent には引き継がれない |
| Akarin（Codex）   | `$CODEX_HOME/mizuya/akarin.md`                | 人格に managed の CLAUDE.md を続けた本文を、起動と再開のたびに `-c developer_instructions=<TOML の文字列>` で渡す                                     |

どの起こし方（最初、モデルを変えた開き直し、寝かせた席の再開、`hs turn`）にも同じ引数を付ける。人格のファイルが無いときは、人格を持たない席を黙って動かさず、起こすのを断る。Codex には、ファイルを読んで developer instructions にする設定が無いので、`-c` で渡す。Codex は再開した会話に、最初に渡された developer instructions をそのまま保つ（再開のときに渡した本文は反映されない）。

managed の CLAUDE.md（席の仕事のしかた）は、Claude Code は自分で読む。Codex は読まないので、人格のファイルに続けて渡す。

人格の口が使えないとき（接続情報が無い、Worker が落ちている、応答の形が違う）は、image の版に落ちる。Dockerfile の `persona` stage が `YUNOMI_REF`（yunomi のコミット SHA）の `partners/yukarin` と `partners/akarin` の `identity/`・`profile.yaml`・`examples.yaml` を `~/persona/<パートナー>/` に置き、`persona.sh` がそれを連結する。

- 朝会と見回りを止める時間帯は、Yukarin の `profile.yaml` の `living_rhythm.typical_sleep` から読む。人格の口は設定値を返さないので、これは image の版から読む。読めなければ受付は起動しない。
- `YUNOMI_REF` は Renovate が yunomi の main に追従して上げる PR を立てる（`renovate.json5` の `yunomi persona`）。

## 試し方

リポジトリの root で行う。

```sh
docker build -f apps/working/Dockerfile -t mizuya-working:spike .

docker run -d --name working \
  --env-file .env.working \
  -v mizuya-working-claude:/home/worker/.claude \
  -v mizuya-working-codex:/home/worker/.codex \
  -v mizuya-working-orca:/home/worker/.config \
  -v mizuya-working-state:/home/worker/state \
  -v mizuya-working-work:/home/worker/work \
  mizuya-working:spike
```

### 1. Claude CLI にログインする

```sh
docker exec -it working claude   # /login で表示された URL を開いて承認し、/exit
docker exec working claude auth status
```

### 2. 席で作業させる

仕事フォーラムに投稿を立てると、受付がその投稿の席を作る。席は `seat-<投稿の ID>` の worktree になる。コンテナの中からは次で確かめる。

```sh
docker exec working git -C /home/worker/work/seats worktree list
```

`docker rm -f working` で作り直しても、ログイン・投稿と席の対応・席の worktree と会話は volume に残る。

`.env.working` には[環境変数](#環境変数)を書く（commit しない）。受付は起動時に Discord に接続できなければ終了し、コンテナも一緒に終わる。
