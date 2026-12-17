#!/usr/bin/env bash
# Rex のペインで席の agent を起こす。seat-launch <環境のファイル> <agent> [引数...]
# 環境は受付が 1 行 1 つ（KEY=VALUE）でファイルに書く。Rex はペインの起動コマンドと --env の値を平文で残すので、秘密をそこに載せない。
# ファイルは読んだらすぐ消す。
set -euo pipefail
env_file="$1"
shift
while IFS= read -r line || [ -n "$line" ]; do
	[ -n "$line" ] && export "$line"
done <"$env_file"
rm -f "$env_file"
# 席の agent から Rex のサーバーを動かせないよう、つなぎ先を見せない。状態の知らせ（OSC 7501）はこれが無くても届く
unset REX_SERVER REX_BIN_DIR
exec "$@"
