# 席

席は、投稿ごとの worktree と、そこで動く CLI agent の組を指す。Yukarin の席は Claude CLI、Akarin の席は Codex CLI で動く。agent の動かし方は `SEAT_RUNNER` で選ぶ。`hs`（既定）は `hs turn` で 1 ターンずつ非対話で、`rex` は Rex のペインで対話のまま動かす（[Rex のペインで動かす](#rex-のペインで動かす)）。

## 席の一生

- start.sh は起動時に、`SEATS_REPO`（既定は `~/work/seats`）に空の git リポジトリを用意する（`init-seats-repo.sh`）。席の worktree はここから作る。
- 席は投稿ごとに `seat-<投稿の ID>` の worktree として作る。その realpath を Claude CLI の信頼済みの場所に登録してから、依頼を最初のターンの指示として渡す。信頼していない場所では、Claude CLI が作業場所の `.claude` の設定を読まないからだ。hook は worktree の名前から投稿を引く。
- 受付は指示が届くたびに、`hs turn` で席の agent を非対話で 1 ターン走らせる。番号を借りた席（[hishaku の番号](#hishaku-の番号)）は番号の会話を続け、番号の無い席（朝会・見回り・見張り・GitHub の出来事、Manager に届かないとき）は作業場所の会話を続ける。
- ターンの最後のメッセージが返事になり、その最後の行が状態の行になる。失敗したターンと返事が空のターンは `決めてほしい` にする。
- 席の agent は、聞きたいことがあれば返事に書き、最後の行を `状態: 決めてほしい` にしてターンを終える。持ち主の答えは次のターンの指示として渡す。
- 席を始められなかったときは、止まった所（作業場所の確認、worktree の作成、貸し出しの確認など）を短く投稿に書く。
- 「起動し直して」「再起動して」だけの返事は、席の agent への返事にせず起動し直す。席が無ければふつうの返事として扱う。
- 同時に動かしておく席は `SEAT_LIMIT`（既定は 6）までにする。上限を超えた投稿には「順番待ち」と書き、空いたら古い順に始める。止めた席と順番待ちの席は数えない。
- `決めてほしい` のまま `SEAT_SLEEP_AFTER_MINUTES`（既定は 120 分）たった席は、worktree と会話を残して止める。返事が来たら、その worktree で前の会話のまま起こす。worktree が無くなっていたら、投稿のやりとりを読ませた新しい席で始める。
- 席を閉じるときは、席の agent を止め、worktree とそのブランチを消す。席の agent には、完了にする前に commit と push を済ませるよう指示してある。
- 席を閉じる・寝かせる・起動し直す・席がいなくなっていたときは、agent が止まってから会話を hishaku に預けて貸し出しを返す。
- 席の状態は受付のプロセスの中だけにある。受付を作り直すと動いている席は無くなり、起動時に対応表にある席を止めた扱いにする。作業中だった席は、投稿で知らせて `決めてほしい` にする。

### Rex のペインで動かす

`SEAT_RUNNER=rex` のとき、席の agent を Rex のペインで対話のまま動かす。持ち主は Mac と iPhone の Rex アプリから、席のペインを見て、そのまま打てる。hishaku の Manager は使わない。

- start.sh が Rex のサーバーを受付とは別のプロセスで動かす。サーバーの環境は最小にして、受付の秘密を持たせない。席のペインはサーバーの環境を引き継ぐからだ。
- 席ごとに、worktree の名前（`seat-<投稿の ID>`）のラベルで Rex のセッションを作り、agent を起こす。最初の指示は起動の引数で渡す。
- 席に要る環境は、受付がペインごとにファイル（0600）に書き、`seat-launch` が読んで消してから agent を起こす。Rex はペインの起動コマンドを平文で残すので、秘密を引数に載せない。
- Claude CLI と Codex CLI は、ペインの状態（idle・working・blocked・done）を Rex に知らせる。受付はこの状態を 2 秒ごとに読み直し、渡したターンが done になったら、agent の会話の記録（Claude は `projects/` の jsonl、Codex は `sessions/` の rollout）から、そのターンの返事を読む。
- 続きは、一行目を打ってから本文を貼って送る。本文が `/` や `!` で始まっても、コマンドにはならない。ターンの間に届いた言葉は溜め、done になってからまとめて渡す。
- 受付が渡していないターン（持ち主がペインで打った言葉）の返事は、投稿に書かない。その間に届いた投稿の言葉は、ターンが終わってから渡す。
- 許可を求めて止まった（blocked）まま 1 分たったら、投稿に「許可する」「却下する」のボタンを出す。押すと、受付がペインに Enter か Esc を送る。朝会などの席は却下する。
- 寝かせるときは、Rex のセッションごと agent を終わらせる。起こすときは、新しいペインで前の会話の ID を続ける（Claude は `--resume`、Codex は `resume`）。モデルを変えたときも、次のターンで同じように起こし直す。
- 受付だけを作り直したときは、`~/state/rex-seats.json` の記録から、Rex に残っている席のペインにつなぎ直す。その間に終わったターンの返事も届ける。記録に無い `seat-` のペインは閉じる。持ち主が開いたほかのペインには触らない。
- コンテナを作り直すと、Rex のサーバーは前のペインを戻さない（`--restore=false`）。受付は動いていた席を寝かせる。
- guard は、席から `rex` を動かすことと、Rex の記録の場所（`~/.local/state/rex`）に触ることを止める。席のペインには Rex のサーバーのつなぎ先（`REX_SERVER`）も渡さない。

#### 持ち主が Rex のアプリから入る

`REX_TAILSCALE_HOSTNAME` を設定すると、Rex のサーバーが内蔵の Tailscale で tailnet に入る。入れるのは、既定では tailnet の持ち主だけ。ログインは最初の 1 回だけ持ち主がする。

1. `docker exec mizuya-working rex api call server.tailscale.login '{}'` でログインの URL を出す。
2. 持ち主がその URL でログインする。ログインは Rex の記録の volume（`~/.local/state/rex`）に残り、コンテナを作り直しても続く。
3. Mac と iPhone の Rex アプリで、その名前のホストを足す。

### 完了した席を残す

`完了` か `見張り中` で手を止めた投稿の席は、すぐには閉じず `SEAT_DONE_LINGER_MINUTES`（既定は 60 分）残す。

- すぐ続きを書かれたら、残している席にそのまま渡し、同じ会話を続ける。続きを渡すとタグを `作業中` にする。
- 時間がたったら、完了したときと同じく閉じる。
- 残している席は上限に数える。上限で新しい席が順番待ちになるときは、前に終えた残している席から閉じて空ける。順番待ちの投稿があるときは残さずに閉じる。
- 朝会・見回り・見張り・GitHub の出来事の席は残さない。
- 受付を作り直したときに残していた席は閉じる。

### 閉じる一言

持ち主が手を止めた席に閉じる一言だけを書いたら、席の agent に渡さずにすぐ閉じ、その書き込みに ✅ を付ける。手を止めた席とは、完了して残している席・返事を待っている席・止めた席を指す。閉じる一言は次のとおりで、前後の空白、大文字小文字、末尾の `。`・`!`・`！` は問わない。

`終了`・`クローズ`・`close`・`閉じて`・`おわり`・`終わり`・`中止`・`キャンセル`・`cancel`・`やめて`・`やめ`

- 残している席は終えた状態の絵文字を、ほかの席は `完了` のタグと 🎉 をすぐ付ける。
- 返事を待っていた席の許可の依頼は、`不要` のボタンと同じく却下として片付ける。
- 席が作業中・順番待ち・Mac に貸し出し中・無いときは、ふつうの返事として扱う。

## hishaku の番号

`HISHAKU_URL` と service token がそろっていれば、受付は席の agent のセッションを hishaku の Manager に預け、投稿ごとの 4 桁の番号で続ける。Mac の `hs open <番号>` で同じ会話を Mac の Orca に開ける。

- 席を作るとき、受付が Manager に `POST /v1/sessions` で番号を取る（`post_id` は投稿の ID、`agent`、件名、GitHub の issue から立てた投稿は `repo`）。番号は席を閉じたあとも覚えておき、同じ投稿でまた席を開くときも同じ番号を使う。
- 番号を取ったら、投稿の件名の頭に `[<番号>] ` を付ける（状態の絵文字があればその後ろ）。記憶・活動ログ・席の端末の題には絵文字と番号を外した件名を使う。
- 席の agent を起こす前に `hs prepare <番号> --holder <HISHAKU_HOLDER>` で貸し出しを受け、正本の記録を agent の置き場所に置く。席の間は `hs renew` で貸し出しを延ばし、閉じるときは `hs push --release` で記録を預けて返す。
- `hs push --release` の前に、席の worktree の直下の clone のうち既定のブランチから外れているものがちょうど 1 つなら、その `repo` と `branch` を `PATCH /v1/sessions/<番号>` で meta に書く。こうしておくと、Mac の `hs open` がそのブランチで worktree を作れる。0 か 2 つ以上なら書かず、申し送り issue の作業ブランチに任せる。
- 他の機械が借りていれば（`hs prepare` の終了コード 2）、席を起こさず投稿を貸し出し中にする（[Mac への貸し出し](#mac-への貸し出し)）。持ち主がこの受付なら、前の受付が返さずに落ちたとみなして取り直す。
- 途中で他の機械に取られていたら（終了コード 3）、投稿に一言書き、その席の会話は以後預けない（`hs` が枝として残す）。
- 引き継ぎ（`状態: 引き継ぎ`）では、記録を預けて貸し出しを返せたことを確かめてから返事を書き、最後に `hs open <番号>` の 1 行を足す。預けられなければ、その行の代わりに申し送り issue から始めることを書き添える。席は申し送り issue の「hishaku の番号」の行に番号を書く。
- 番号を取れない・`hs` が失敗したときは、番号の無い席として走らせる。
- 朝会・見回り・GitHub の出来事・見張りの席は番号を取らない。
- `hs` は prepare から push までの状態を `XDG_CACHE_HOME` に残す。受付は `STATE_DIR/cache` を渡し、コンテナを作り直しても続きを預けられるようにする。

## Mac への貸し出し

Mac で `hs open <番号>`（`hs resume`）を打つと、席が借りていれば Manager に返してほしいと頼み、返るのを待つ。受付は頼まれた投稿を席のターンの終わりに Mac へ渡し、貸し出しの間を投稿に見せる。状態とボタンは mizuya の bot、人格の発言は担当の bot が書く。

- `hs renew` の応答の `release_requested_by` がこの受付（`HISHAKU_HOLDER`）以外になったら、席のターンが終わるのを待って記録を預けて返し、席を閉じる。手が止まっていればすぐ渡す。投稿に「Mac に貸し出しました（<番号>）。席は止めています。」と「取り戻す」のボタンを出し、タグを `引き継ぎ` にする。
- 貸し出し中は Manager の `GET /v1/sessions/<番号>` を定期的に読む。Mac が借りたら「Mac で再開しました（HH:MM）。」を 1 度書く。持ち主がいなくなったら（見回りの合間に借りて返していても、世代が進んでいれば）「Mac から戻りました。この投稿に書けば、席が前の会話のまま続けます。」を 1 度書き、タグを `決めてほしい` に戻す。次の書き込みで前の会話のまま続ける。
- 貸し出し中に投稿へ書かれたら、席に渡さずに溜め、「いまは Mac で作業中です（<番号>）。…」と「取り戻す」のボタンを出す。Mac が返したら溜めた分を渡して席を起こす。
- 「取り戻す」を押すと、「Mac はまだ <番号> を持っています（最後に預けたのは HH:MM）。…」と「取り戻す」「やめる」のボタンで確かめる。時刻は meta の `pushed_at`（Mac が最後に記録を置いた時刻）で、無ければ受付が最後に預けた時刻を出す。確定すると `hs prepare --takeover` で貸し出しを奪い、席を前の会話のまま起こす。mizuya の bot で「取り戻しました（世代 <N>）。…」、担当の bot で「戻りました。Mac で HH:MM までに進めたところから続けますね。」と書く。Mac で最後に預けたあとの分は `hs` が枝として残す。押したときに Mac がもう返していれば、奪わずに戻す。
- ボタンは持ち主（`WORKING_OWNER_DISCORD_USER_IDS`）以外が押しても効かない。

## Akarin の席

受付は Akarin 宛ての依頼に Akarin の席を作る。Discord には mizuya の bot 1 つで出るので、宛先は role で決める。

- 依頼（仕事テキストチャンネルの発言、フォーラムの新しい投稿）で role `あかり`（`AKARIN_ROLE_ID`）か、あかりんの bot がメンションされていれば Akarin の席を作る。フォーラムの新しい投稿は、それ以外なら Yukarin の席にする。
- 仕事テキストチャンネルでは、次のどれかへのメンションで Yukarin 宛てになる。`あかり` と両方なら Akarin 宛てにする。
  - role `ゆかり`（`YUKARIN_ROLE_ID`）
  - ゆかりんの bot
  - mizuya の bot
- メンションが無ければ、返信した先が人格の bot の発言ならその席宛てにする。それ以外は依頼とみなさない。
- 投稿の担当は席を作るときに決める。投稿への返事、止めた席を起こすとき、完了のあとにまた書いたときも、同じ担当が受ける。
- 人格の作業は担当の人格の bot（ゆかりん・あかりん）、システムの介入は mizuya の bot で書く。
  - 人格の bot が書くもの: 席の返事、投稿（朝会・見回り・GitHub の出来事・活動ログを含む）
  - 人格の bot が行うもの: タグの付け替え、リアクション、入力中の表示
  - mizuya の bot が書くもの: 許可・却下・不要・取り戻すのボタンが付いたメッセージ、Mac への貸し出しの知らせ
  - mizuya の bot が行うもの: Gateway での読み取り
- ボタンは、それを求める人格の発言のすぐ後に、押し方を添えて出す。`不要` のボタンは、朝会・見回り・見張り・GitHub の出来事が立てる投稿に、立てるときに 1 度だけ付ける。席の `決めてほしい` の返事には付けない（止めた操作の許可を求めるときに限り、許可・却下に並べて付ける）。
- ボタンの `custom_id` には `working:` を頭に付ける。mizuya の Worker はこれを見て受け箱に回す。
- 投稿の最初の人格の発言では、依頼者にメンションして通知する。朝会・見回り・GitHub の出来事の投稿は、持ち主（`WORKING_OWNER_DISCORD_USER_IDS` の先頭）にメンションする。通知するのはその人に限る。
- Akarin の席は Codex CLI で動き、人格は人格の口の Akarin の版（使えなければ `persona.sh akarin`）、記憶は Akarin の記憶（`/v1/partners/akarin/working/memory`）を使う。
- Codex は worktree の信頼を元のリポジトリで引く。受付は起動時に、席の元のリポジトリを `CODEX_HOME/config.toml` で信頼済みにする。
- 朝会は Yukarin が受け持ち、Akarin は行わない。

## 席の agent に渡すもの

席の最初のメッセージは、hishaku の番号（あれば）と投稿で頼まれたこと（完了のあとなら投稿のこれまでのやりとり）だけになる。人格と仕事のしかたは、席の agent の設定として渡す。

- 人格（[人格](../README.md#人格)）: Claude は output style、Codex は `developer_instructions`
- 仕事のしかた: managed の CLAUDE.md（`/etc/claude-code/CLAUDE.md`）。Claude Code は自分で読み、Codex には人格に続けて渡す。image の build で、次の文書をこの順に連結して作る。
  - `guard/CLAUDE.md`
  - `guard/writing.md`
  - `guard/working.md`
  - `handoff/prompt.md`（Mac への引き継ぎの手順）
  - `handoff/issue-template.md`（申し送りの雛形）

完了のあとに hishaku から前の会話のまま続けられたときは、やりとりを付けず、番号と新しい返事だけを渡す。

仕事のしかたには、投稿への返事はターンの最後のメッセージに書くこと、途中で聞きたいことは返事に書いて `状態: 決めてほしい` で終えること、返事の最後の行に状態を書くことを入れてある。managed の CLAUDE.md は、席から任された subagent や、受付が自分で動かす haiku の要約（件名づけ）も読みうる。そのため仕事のしかたの節は、受付から依頼を受けて動く席の会話に向けて書いてあり、それ以外の呼び出しは状態の行などに従わなくてよいと書いてある。

## 関連リポジトリセット

席の Claude は、セッションの始まりに、手元のリポジトリを含むセットを chabatake の `repo-map.yaml` から受け取る。Mac の SessionStart hook と同じ書式（`## 関連リポジトリセット: <セット名> — <説明>` の見出しと 1 リポジトリ 1 行）で、手元に clone があればその場所を添える。

- 手元のリポジトリは、作業ディレクトリそのものと、その直下の clone を指す。どれも origin の URL の最後の要素を名前にする。
- 受付は起動時と 1 時間ごとに、`GH_TOKEN` で chabatake の main の `repo-map.yaml` を取り、`STATE_DIR` に写しを置く。hook（`src/repo-map/hook.ts`）はこの写しを読み、席を起動するたびに GitHub へは行かない。
- 取れなかったときや中身が不正なときは、前の写しをそのまま使う。

## 席の Claude の権限

席の Claude は、持ち主が手元で使うセッションと同じく Claude Code の auto モード（`--permission-mode auto`）で動く。取り消せない操作や外に出る操作を止めるかは、Claude Code の自動の判定が決める。席に話しかけられるのは持ち主（`WORKING_OWNER_DISCORD_USER_IDS`）に限られるので、投稿で明示的に頼んだ操作は持ち主の意思として扱われ、main への push やマージも聞かずに実行される。`main` への push やマージを止めたいときは、GitHub のブランチ保護とトークンの権限で止める。

`GH_TOKEN` は fine-grained PAT で、席が GitHub でできることはこの権限で決まる。

- Contents・Pull requests・Issues・Actions を Read and write、Metadata を Read-only にする。
- Actions の書き込みが無いと、席の `gh workflow run`（workflow_dispatch）が 403 になり、workflow の起動を持ち主に頼むことになる。
- `.github/workflows/` を変える PR を push するなら、Workflows の Read and write も要る。

Environment の承認は PAT の権限では通らず、mizuya の承認ボタンで持ち主が出す。

managed settings（`/etc/claude-code/managed-settings.json`、root の持ち物）で次を決める。作業場所の `.claude/settings.json` や Claude CLI 自身の書き換えでは外せない。

- PreToolUse hook（`src/guard/hook.ts`）: 秘密情報の読み出し（`printenv`、トークンの変数、`gh auth token`、`~/.claude`・`~/.config`・`STATE_DIR`・`.credentials.json` など）と、秘密情報や許可の記録の場所への書き込みを止める。Claude CLI が大きな道具の応答を書き出す `~/.claude/projects/<場所>/<セッション>/tool-results/` は、読むだけなら止めない。持ち主が投稿で許可した操作は、auto モードの判定によらず 1 回だけ通す。それ以外は何も返さず auto モードに任せる。
- PermissionDenied hook（同じ `hook.ts`）: auto モードが止めた操作を、その投稿に紐づけて記録する。受付が質問に書き添える。
- SessionStart hook（`src/repo-map/hook.ts`）: 手元のリポジトリを含む関連リポジトリセットを出す（[関連リポジトリセット](#関連リポジトリセット)）。
- `autoMode.allow`: `ochanuco/*` の PR のマージを、auto モードの既定の「Merge Without Review」の対象から外す。持ち主ひとりで回していて、approve する人がいないからだ。持ち主が頼んだマージか、席が頼まれた作業のために開いた PR に限る。`--admin` での必須チェックの回避は外さない。
- PreToolUse hook（`rtk hook claude`、Bash に限る）: rtk が出力を縮めるよう Bash のコマンドを書き換える。guard と並んで動き、guard が止めればそちらが勝つ。
- PostToolUse hook（Edit・Write）と Stop hook（`/opt/docs-lint`）: 席が書き換えた Markdown を確かめ、指摘を席に返す。Stop では textlint の error と量の上限に加えて、diff を `claude -p --model haiku` に評価させ、指摘があればターンを続けさせる。中身は ochanuco/.github の `actions/docs-lint` で、image が `DOTGITHUB_REF` の版を取り込む。
- `extraKnownMarketplaces` と `enabledPlugins`: TokenEconomizer（image の `/opt/tokeneconomizer`）と Langfuse の plugin（`langfuse-observability@langfuse-observability`、image の `/opt/langfuse-observability`）を強制的に有効にする。`allowManagedHooksOnly` の下で plugin の hook が動くのは、managed settings が有効にした plugin に限られるからだ。start.sh が起動のたびに `claude plugin install` で入れる。
  - pstack（`pstack@cursor-plugins`、image の `/opt/cursor-plugins`）は、席がエンジニアリングの作業を `/pstack:poteto-mode` の流儀で進めるための plugin で、hook を持たない。取り込みはコミット SHA（`CURSOR_PLUGINS_REF`）で固定し、Renovate が cursor/plugins の main に追従する PR を立てる（自動マージはしない）。`/pstack:poteto-mode` はスキルの呼び出しからは起こせないので、managed の CLAUDE.md が `SKILL.md` を自分で読むよう指示する。Claude の席だけで使い、Codex の席には入れない。
  - pstack の役割ごとのモデルは `guard/pstack-models.md` で決め、start.sh が起動のたびに `~/.claude/rules/pstack-models.md` へ置く。判断と文章は席の親のモデルに任せ、コードを書く役割と review の panel は Sonnet と Opus に回す。
  - TokenEconomizer が学んだことは `~/.tokeneconomizer`（work の volume）に残る。
  - Langfuse の plugin は Stop と SessionEnd の hook で、その回の会話を Langfuse に trace として送る。版はコミット SHA で固定し、Renovate が tag と一緒に上げる。キーが無い Claude では何も送らない。hook のログは `~/.claude/state/langfuse_hook.log` に残る。
- `disableClaudeAiConnectors`: ログインした claude.ai のアカウントのコネクタ（Gmail、Google Drive など）を席に読み込ませない。席は持ち主の名前で動き、Web のページや依頼の文面も読むので、使わない道具は持たせない。席に要る道具は MCP サーバーとして明示して足す。MCP の道具は既定の tool search で遅延読み込みし、最初の入力には名前だけが載る。

席の agent の環境は、受付が許可リストで組む。渡すものは次のとおりで、ほかの変数は渡さない。

- `HOME`・`LANG`・`TZ`・`USER`・`CLAUDE_CONFIG_DIR`・`CODEX_HOME`・`GH_TOKEN`
- `GIT_*`・`MISE_*`・`UV_*`・`npm_config_store_dir`
- mise の shims を先頭にした `PATH`
- hook が使う `MIZUYA_STATE_DIR`・`MIZUYA_SEATS_DIR`
- Claude の席に限り、Langfuse の plugin が読む `LANGFUSE_PUBLIC_KEY`・`LANGFUSE_SECRET_KEY`・`LANGFUSE_BASE_URL`・`CC_LANGFUSE_CAPTURE_IMAGES` と、trace の user にする `LANGFUSE_USER_ID=yukarin`
- 番号の会話を走らせる `hs` に限り、`HISHAKU_*` と `XDG_CACHE_HOME`。`hs` は agent を起こす前に service token を外す

Discord のトークン、受け箱の token と service token、`MAC_STATE_TOKEN`・`SEAT_STATUS_TOKEN`、記憶の口・chimera・chakai の service token、スケジューラの token は席に渡さない。

受付は起動のたびに、Claude CLI の設定（`CLAUDE_CONFIG_DIR/.claude.json`）の user スコープの MCP サーバー `chakai`（タスク台帳）を書き直す。席の環境変数には秘密を渡さないので、Access のヘッダーと `X-Actor: yukarin` を値のまま書き、`.claude.json` の読み出しは hook が止める。chakai は `X-Actor` で Yukarin の席からの呼び出しと見分ける。`CHAKAI_*` が欠けていれば消す。使い方は chakai の MCP が instructions で返すので、`WORKING_INSTRUCTIONS` には書かない。同じ設定に MCP サーバー `playwright`（代理操作するブラウザ。Akarin の席の Codex と同じ Access のヘッダー）も書き、見張りで、開いたあとに中身を読み込むページを開けるようにする。`PLAYWRIGHT_*` が欠けていれば消す。件名の要約は同じ設定を読むので、`--strict-mcp-config` で MCP サーバーにつながせない。

## 席の Codex の権限

持ち主の方針（都度許可を求めない、手元と同じものが見える）に合わせ、席の Codex は承認なし（`codex exec` は承認を求めない）・sandbox なし（`-s danger-full-access`）で動く。worktree への書き込み、ネットワーク、`git push`、`gh` を聞かずに実行する。コンテナが外側の囲いになり、Codex の sandbox（bubblewrap）は使わない。

- `/etc/codex/requirements.toml`（root の持ち物）で、Claude CLI と同じ PreToolUse hook（`src/guard/hook.ts`）と SessionStart hook（`src/repo-map/hook.ts`）を managed hook として登録し、`allow_managed_hooks_only = true` で作業場所や `CODEX_HOME` の hook を読ませない。managed hook は信頼の確認なしで動く。
- PreToolUse hook は、Claude の席と同じく秘密情報の読み出し（`~/.codex` の `auth.json` を含む）と、秘密情報や許可の記録の場所への書き込み（`apply_patch` でのファイルの書き換えを含む）を止める。止めた操作の許可の流れは Claude の席と同じ。Codex には auto モードの判定が無いので、取り消せない操作の前に聞くのは `WORKING_INSTRUCTIONS` の指示による。
- 同じ requirements.toml で、rtk の PreToolUse hook（`rtk hook codex`）と TokenEconomizer の hook も登録する。plugin の hook は `allow_managed_hooks_only` で読まれないので、plugin の `codex-hooks.json` と同じものをここに持つ。plugin は start.sh が起動のたびに `codex plugin add` で入れ直し、skill だけがそちらから来る。
- 同じ requirements.toml で、docs-lint の Stop hook も登録する。Codex の書き換えは Edit・Write を通らないので、PostToolUse の検査は無く、ターンの終わりにまとめて確かめる。
- 受付は起動のたびに、`CODEX_HOME/config.toml` の MCP サーバーを書き直す。席の環境変数には秘密を渡さないので、Access のヘッダーは値のまま書き、`~/.codex` の読み出しは hook が止める。
  - `playwright`（代理操作するブラウザ）。`PLAYWRIGHT_*` が欠けていれば消す
  - `chakai`（タスク台帳）。Access のヘッダーに `X-Actor: akarin` を足し、chakai は Akarin の席からの呼び出しと見分ける。`CHAKAI_*` が欠けていれば消す
- Codex は MCP の道具を最初から読み込む。
- 環境変数は Claude の席と同じく受付が組む許可リストを受け継ぐ。Codex は既定でコマンドに環境変数をそのまま渡すので、`GH_TOKEN` は `gh` と `git push` に届く。

## 席のビルドとテスト

席の `PATH` の先頭には mise の shims（`~/work/.mise/shims`）がある。clone したリポジトリで `mise install` を実行すると、そのリポジトリの `mise.toml`（または `.tool-versions`）の道具と、`/etc/mise/config.toml` の既定の道具が入る。`mise.toml` を持たないリポジトリでも既定の道具で `pnpm install` や `uv sync` を回せる。

- 道具とダウンロードのキャッシュは work の volume に置くので、コンテナを作り直しても入れ直さない。
- `~/work` の下の `mise.toml` は信頼済みとして扱う（`MISE_TRUSTED_CONFIG_PATHS`）ので、`mise trust` は要らない。
- 受付（start.sh が起動する node）の `PATH` には shims を足さない。受付はイメージの node で動く。
- TAKT のグローバル設定（`apps/working/takt/` → `~/.takt/`）は provider を `claude-sdk` にしてあり、席の claude のログインで動く。
- TAKT が起動する claude は Bash の承認に答えられず、テストを実行できない。テストはリポジトリの `.takt/config.yaml` の command gate（`workflow_overrides` の `type: command`）で TAKT に実行させ、落ちれば実装の step に差し戻させる。席の Claude は、ゲートのあるリポジトリに限って TAKT を使う（`WORKING_INSTRUCTIONS`）。

## 記憶の道具

席の agent は `yunomi-memory` で、Talking と共有する長い記憶を読み書きする。受付も、席が完了したときと Mac に引き継いだときに 1 行残す。決まったことと終わったことは、そのつど 1 件 1 行ずつ残すよう `WORKING_INSTRUCTIONS` に書いてある。

```sh
yunomi-memory read                                         # 事実・出来事・open loop・目標・見張りを JSON で出す
yunomi-memory write --kind decided --summary "<1行の要約>"  # 決まったこと
yunomi-memory write --kind done --summary "<1行の要約>"     # 終わったこと
yunomi-memory write --kind goal --summary "<1行の目標>"     # 持ち主の目標。id を返す
yunomi-memory close --id <目標の id> --status achieved      # 目標を閉じる（やめたら dropped）
yunomi-memory watch-add --query "<何を>" --source "<どこを>" --interval-hours 6 --until "2026-12-31T23:59:00+09:00"  # 見張りを足す。id と登録した内容を出す
yunomi-memory watch-add --query "<何を>" --schedule "0 9-18 * * 1-5"  # 時間帯や曜日を決めて見張りを足す
yunomi-memory watch-stop --id <見張りの id>                  # 見張りを止める
yunomi-memory watch-checked --id <見張りの id> --seen "<key>" --partner <パートナー>  # 見張りを調べ終えた。--seen は知らせたもの（0 件以上）。--partner は見張りを持つパートナー（省くと YUNOMI_PARTNER か既定）
```

- 呼ぶ先は yunomi の Worker の `/v1/partners/<パートナー>/working/memory` にする。パートナーは環境変数 `YUNOMI_PARTNER`（Akarin の席の Codex がコマンドに渡す）で決まり、無ければ `yukarin` になる。受付が完了のときに残す 1 行も、担当のパートナーの記憶に書く。記憶の持ち主は `WORKING_OWNER_DISCORD_USER_IDS` の先頭の人にする。
- 受付は起動時に `YUNOMI_URL` と `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` を `STATE_DIR/memory-credentials.json`（権限 600）に書き、`yunomi-memory` はそこから読む。service token は席の環境変数に載せず、標準出力にも標準エラーにも出さない。3 つのどれかが欠けていれば、記憶の道具は使えない。
- `watch-add` の項目と検証は Talking の道具 `watch_add` に揃えてある。`--schedule` は日本時間の 5 項目の cron 式で、`--interval-hours` とはどちらか一方を使う。日時の形、過去の期限、cron 式の誤り、発火の間隔が 30 分より短い式は Worker が 400 で弾き、理由を標準エラーに出す。同じ `--query` の見張りがあるときと、動いている見張りが 10 件あるときは 409 で足さない。
