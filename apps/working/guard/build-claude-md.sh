#!/usr/bin/env bash
# 席の Claude と Codex に渡す managed の CLAUDE.md を、元の文書を連結して標準出力に出す。
# @import は -p で外のパスを読まないので、image の build で 1 つに連結する。引き継ぎの手順は雛形が後ろに続く前提で書いてある。
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
handoff="${HANDOFF_DIR:-$here/../handoff}"
# $(cat) は末尾の改行を落とすので、どの文書も空行 1 つで区切れる
part() {
	printf '%s\n\n' "$(cat "$1")"
}
part "$here/CLAUDE.md"
part "$here/writing.md"
part "$here/working.md"
part "$handoff/prompt.md"
printf '### 申し送りの雛形\n\n````markdown\n%s\n````\n' "$(cat "$handoff/issue-template.md")"
