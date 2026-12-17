#!/usr/bin/env bash
# Working 受付を動かす。受付が落ちたらコンテナごと終わらせ、再起動は Docker に任せる。
set -euo pipefail
cd /home/worker/app
mkdir -p /home/worker/work/.tokeneconomizer
/home/worker/bin/init-seats-repo.sh
# managed settings が marketplace を宣言しても、CLI に入れさせないと plugin は入らない。何度呼んでも同じ結果になる。
# plugin は /opt/tokeneconomizer をその場で読むので、image の版を上げればそのまま新しい版になる。
# 入らなくても席は動くので、失敗では止めない。
if ! { claude plugin marketplace add /opt/tokeneconomizer && claude plugin install tokeneconomizer@tokeneconomizer; } >/dev/null 2>&1; then
	echo "start.sh: Claude CLI に TokenEconomizer を入れられなかった" >&2
fi
# Langfuse の plugin も同じ。キーは受付が Claude の席にだけ渡し、キーの無い Claude（受付の要約など）では hook が何も送らずに終わる。
if ! { claude plugin marketplace add /opt/langfuse-observability && claude plugin install langfuse-observability@langfuse-observability; } >/dev/null 2>&1; then
	echo "start.sh: Claude CLI に Langfuse の plugin を入れられなかった" >&2
fi
# pstack も同じ。plugin は /opt/cursor-plugins をその場で読む。
if ! { claude plugin marketplace add /opt/cursor-plugins && claude plugin install pstack@cursor-plugins; } >/dev/null 2>&1; then
	echo "start.sh: Claude CLI に pstack を入れられなかった" >&2
fi
# pstack の役割ごとのモデルは Claude の rules として読まれる。image の版を毎回置いて、volume に古い版を残さない。
mkdir -p "$CLAUDE_CONFIG_DIR/rules"
cp /opt/mizuya-pstack/models.md "$CLAUDE_CONFIG_DIR/rules/pstack-models.md"
# hook はキーを見る前に依存（langfuse の SDK）を uv で揃える。最初の Stop で数秒待たせないよう、先に UV_CACHE_DIR に入れておく。
if ! uv sync --quiet --script /opt/langfuse-observability/hooks/langfuse_hook.py >/dev/null 2>&1; then
	echo "start.sh: Langfuse の plugin の依存を入れられなかった" >&2
fi
# Codex は plugin を CODEX_HOME に写して使うので、image の版を上げたら入れ直す必要がある。毎回入れ直せば済む。
# Codex の席の hook は requirements.toml が持ち、plugin から来るのは skill（$tokeneconomizer:status など）だけ。
if ! { codex plugin marketplace add /opt/tokeneconomizer && codex plugin add tokeneconomizer@tokeneconomizer; } >/dev/null 2>&1; then
	echo "start.sh: Codex CLI に TokenEconomizer を入れられなかった" >&2
fi
if [ "${SEAT_RUNNER:-hs}" = rex ]; then
	# 席のペインはサーバーの環境を引き継ぐので、受付の秘密（Discord や service token）を持たない最小の環境で起こす。
	# 席に要る環境は、受付がペインごとにファイルで渡す（seat-launch.sh）。
	# --restore=false: コンテナを作り直したら席は寝かせる（受付の reconcile）。保存されたペインが勝手に agent を起こさないように。
	# サーバーが落ちたら起こし直す。そのとき開いていたペインは無くなり、受付が席を寝かせる。
	rex_args=(server run --restore=false)
	if [ -n "${REX_TAILSCALE_HOSTNAME:-}" ]; then
		rex_args+=(--tailscale --tailscale-hostname "$REX_TAILSCALE_HOSTNAME")
	fi
	(
		while true; do
			env -i HOME="$HOME" USER="${USER:-worker}" LANG="${LANG:-C.UTF-8}" TZ="${TZ:-}" \
				PATH="/home/worker/.local/bin:/usr/local/bin:/usr/bin:/bin" \
				rex "${rex_args[@]}" || true
			echo "start.sh: Rex のサーバーが止まったので起こし直す" >&2
			sleep 2
		done
	) &
	for _ in $(seq 1 30); do
		rex --autostart=false server status >/dev/null 2>&1 && break
		sleep 1
	done
fi
exec node_modules/.bin/tsx src/main.ts
