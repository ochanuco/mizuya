# Working のコンテナ。Working 受付と、受付が hs turn か Rex のペインで動かす席の Claude CLI・Codex CLI を同じコンテナで動かす。
# ビルドコンテキストはリポジトリルート: docker build -f apps/working/Dockerfile .
FROM node:26.14.0-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Node 25 から corepack が同梱されなくなったので npm から入れる
RUN npm install -g corepack@0.36.0 && corepack enable
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @mizuya/working... \
 && pnpm --filter @mizuya/working deploy --prod --legacy /out

FROM node:26.14.0-slim AS node

# TAKT の claude-sdk provider の SDK。~/.takt の下に入り、イメージに焼き込む。版は mise/config.toml の takt と揃える。
FROM node:26.14.0-slim AS takt
ENV TAKT_CONFIG_DIR=/home/worker/.takt
RUN npx -y takt@0.74.0 install claude-sdk

# 人格の元ファイル。正本は yunomi の partners にあり、版をコミット SHA で固定して取り込む。YUNOMI_REF は Renovate が yunomi の main に追従して上げる。
FROM node:26.14.0-slim AS persona
# renovate: datasource=git-refs depName=https://github.com/ochanuco/yunomi currentValue=main
ARG YUNOMI_REF=d6b21d841379e73e1537e9b8a9eba5ff41a6c9e0
ADD https://github.com/ochanuco/yunomi.git#${YUNOMI_REF}:partners /partners
RUN for p in yukarin akarin; do \
		mkdir -p "/persona/$p" \
		&& cp -R "/partners/$p/identity" "/partners/$p/profile.yaml" "/partners/$p/examples.yaml" "/persona/$p/"; \
	done

# 席の Claude と Codex が読む managed の CLAUDE.md。@import は -p で外のパスを読まないので、元の文書を build で 1 つに連結する。
FROM node:26.14.0-slim AS claude-md
COPY apps/working/guard/CLAUDE.md apps/working/guard/writing.md apps/working/guard/working.md apps/working/guard/build-claude-md.sh /src/guard/
COPY apps/working/handoff/prompt.md apps/working/handoff/issue-template.md /src/handoff/
RUN bash /src/guard/build-claude-md.sh > /CLAUDE.md

# 席の Claude と Codex が docs を書いたときに検査する hook。正本は ochanuco/.github の actions/docs-lint にあり、版をコミット SHA で固定して取り込む。
# DOTGITHUB_REF は Renovate が .github の main に追従して上げる。
FROM node:26.14.0-slim AS docs-lint
RUN npm install -g corepack@0.36.0 && corepack enable
# renovate: datasource=git-refs depName=https://github.com/ochanuco/.github currentValue=main
ARG DOTGITHUB_REF=76e5200368f56848e54dd7b7f37f23b092f8dd4b
ADD https://github.com/ochanuco/.github.git#${DOTGITHUB_REF}:actions/docs-lint /docs-lint
RUN cd /docs-lint && pnpm install --frozen-lockfile --prod

FROM debian:bookworm-slim

ARG MISE_VERSION=2026.11.2
ARG MISE_SHA256_AMD64=62cad463c1413f05398ca339168a8f655120b6f0b0b8adce3bc6758bafaf0602
ARG MISE_SHA256_ARM64=18bf3ac02033c2a50b772b411e35528cd1888386b4316895fcae626db6ad96f3
ARG CODEX_VERSION=0.167.0
ARG CODEX_SHA256_AMD64=3bbf75e83de6b58aed28f2cf6e33ad423ec31fd4700a1457b94be557ea5a7c6e
ARG CODEX_SHA256_ARM64=0de261ecf1e7f3028a7952f03fca2093f749277d38590b78bb32f8567756bbb7
# build-essential・python3・pkg-config は席で clone したリポジトリの依存のビルド（node-gyp、Python の C 拡張）に使う。
# libgl1・libglib2.0-0 は opencv-python を import するのに要る。
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl git jq bash procps \
		build-essential python3 pkg-config xz-utils unzip libgl1 libglib2.0-0 \
	&& rm -rf /var/lib/apt/lists/*

# 席の Claude がリポジトリの mise.toml の道具を入れるのに使う。
# GitHub Releases の大きな asset は時々 504 を返すので、curl での取得はすべて再試行させる
RUN arch="$(dpkg --print-architecture)" \
	&& case "$arch" in \
		amd64) asset=x64; sha="$MISE_SHA256_AMD64" ;; \
		arm64) asset=arm64; sha="$MISE_SHA256_ARM64" ;; \
		*) echo "unsupported arch: $arch" >&2; exit 1 ;; \
	esac \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o /usr/local/bin/mise \
		"https://github.com/jdx/mise/releases/download/v${MISE_VERSION}/mise-v${MISE_VERSION}-linux-${asset}" \
	&& echo "$sha  /usr/local/bin/mise" | sha256sum -c - \
	&& chmod 755 /usr/local/bin/mise
# mise.toml を持たないリポジトリ（uv だけで回すものなど）でも、席で同じ道具が使えるようにする。
COPY apps/working/mise/config.toml /etc/mise/config.toml

# Claude CLI が clone・issue・PR に使う。認証は環境変数 GH_TOKEN で渡す。
RUN curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
		https://cli.github.com/packages/githubcli-archive-keyring.gpg \
	&& echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
		> /etc/apt/sources.list.d/github-cli.list \
	&& apt-get update \
	&& apt-get install -y --no-install-recommends gh \
	&& rm -rf /var/lib/apt/lists/*

# Akarin の席で動かす Codex CLI。codex はコマンドを横に置いた codex-code-mode-host と codex-exec-server で動かすので、
# 本体だけでなく配布の一式（codex-package）を /opt/codex に展開する。codex は自分の実体の場所から一式を探すので、PATH には symlink で出す。
RUN arch="$(dpkg --print-architecture)" \
	&& case "$arch" in \
		amd64) triple=x86_64-unknown-linux-musl; sha="$CODEX_SHA256_AMD64" ;; \
		arm64) triple=aarch64-unknown-linux-musl; sha="$CODEX_SHA256_ARM64" ;; \
		*) echo "unsupported arch: $arch" >&2; exit 1 ;; \
	esac \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o /tmp/codex.tar.gz \
		"https://github.com/openai/codex/releases/download/rust-v${CODEX_VERSION}/codex-package-${triple}.tar.gz" \
	&& echo "$sha  /tmp/codex.tar.gz" | sha256sum -c - \
	&& mkdir -p /opt/codex \
	&& tar -xzf /tmp/codex.tar.gz -C /opt/codex \
	&& ln -s /opt/codex/bin/codex /usr/local/bin/codex \
	&& rm -f /tmp/codex.tar.gz

# 受付が席の agent のセッションを hishaku の Manager に預ける CLI。版はここだけで上げ、Renovate が Releases に追従する。
# 版ごとの sha256 を持たず、その版の checksums.txt で確かめる。Renovate が版だけを上げても検証が外れないように。
# renovate: datasource=github-releases depName=ochanuco/hishaku
ARG HS_VERSION=0.2.7
RUN arch="$(dpkg --print-architecture)" \
	&& case "$arch" in \
		amd64|arm64) ;; \
		*) echo "unsupported arch: $arch" >&2; exit 1 ;; \
	esac \
	&& base="https://github.com/ochanuco/hishaku/releases/download/v${HS_VERSION}" \
	&& mkdir -p /tmp/hs \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o "/tmp/hs/hs_linux_${arch}.tar.gz" "$base/hs_linux_${arch}.tar.gz" \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o /tmp/hs/checksums.txt "$base/checksums.txt" \
	&& cd /tmp/hs \
	&& grep " hs_linux_${arch}.tar.gz\$" checksums.txt | sha256sum -c - \
	&& tar -xzf "hs_linux_${arch}.tar.gz" hs \
	&& install -m 755 hs /usr/local/bin/hs \
	&& cd / && rm -rf /tmp/hs

# 席の agent を対話のまま動かすターミナルの Rex。SEAT_RUNNER=rex のとき、start.sh がサーバーを動かし、受付が席ごとのペインを開く。
# 配布はコミットの下に置かれるので、版とコミットと sha256 をまとめて上げる（一覧は https://blob.superlogical.com/api/releases/rex/stable）。
ARG REX_VERSION=1.0.1
ARG REX_COMMIT=fd6318a2a8b1aeb29f554dc25d55aaaa8febbdb0
ARG REX_SHA256_AMD64=5edbd023e837b88cc376b547ac0c8408091930ba61cb941e5b429da1e22a19ac
ARG REX_SHA256_ARM64=8668f9a895c444e18c6df83094e290cdb920c5ae7cbc92eb4d3e12fc10d05cea
RUN arch="$(dpkg --print-architecture)" \
	&& case "$arch" in \
		amd64) sha="$REX_SHA256_AMD64" ;; \
		arm64) sha="$REX_SHA256_ARM64" ;; \
		*) echo "unsupported arch: $arch" >&2; exit 1 ;; \
	esac \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o /tmp/rex.tar.gz \
		"https://blob.superlogical.com/download/rex/stable/${REX_COMMIT}/rex-linux-${arch}.tar.gz" \
	&& echo "$sha  /tmp/rex.tar.gz" | sha256sum -c - \
	&& tar -xzf /tmp/rex.tar.gz -C /usr/local/bin rex \
	&& chmod 755 /usr/local/bin/rex \
	&& rm -f /tmp/rex.tar.gz \
	&& test "$(rex version | head -1)" = "rex ${REX_VERSION}"
COPY apps/working/seat-launch.sh /usr/local/bin/seat-launch

# 席の Claude と Codex の Bash の出力を縮める CLI。managed settings と requirements.toml の PreToolUse hook がコマンドを書き換えて通す。
# hs と同じく、版ごとの sha256 を持たずその版の checksums.txt で確かめる。
# renovate: datasource=github-releases depName=rtk-ai/rtk
ARG RTK_VERSION=1.1.0
RUN arch="$(dpkg --print-architecture)" \
	&& case "$arch" in \
		amd64) asset=rtk-x86_64-unknown-linux-musl.tar.gz ;; \
		arm64) asset=rtk-aarch64-unknown-linux-gnu.tar.gz ;; \
		*) echo "unsupported arch: $arch" >&2; exit 1 ;; \
	esac \
	&& base="https://github.com/rtk-ai/rtk/releases/download/v${RTK_VERSION}" \
	&& mkdir -p /tmp/rtk \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o "/tmp/rtk/$asset" "$base/$asset" \
	&& curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o /tmp/rtk/checksums.txt "$base/checksums.txt" \
	&& cd /tmp/rtk \
	&& grep " $asset\$" checksums.txt | sha256sum -c - \
	&& tar -xzf "$asset" rtk \
	&& install -m 755 rtk /usr/local/bin/rtk \
	&& cd / && rm -rf /tmp/rtk

# 席の Claude と Codex の plugin TokenEconomizer。plugin は clone の symlink を辿るので clone ごと置く。
# Claude は managed settings が directory の marketplace として指し、enabledPlugins で強制的に有効にする
# （allowManagedHooksOnly の下で plugin の hook が動くのは、managed settings が有効にしたものだけ）。Codex は requirements.toml が hook を持つ。
# renovate: datasource=github-tags depName=microsoft/TokenEconomizer
ARG TOKENECONOMIZER_VERSION=v0.1.0
ADD https://github.com/microsoft/TokenEconomizer.git#${TOKENECONOMIZER_VERSION} /opt/tokeneconomizer

# 席の Claude の会話を自前の Langfuse に trace として送る plugin。TokenEconomizer と同じく、managed settings が directory の marketplace として指し、
# enabledPlugins で強制的に有効にする。tag は付け替えられるので、取り込みはコミット SHA で固定し、Renovate が tag と SHA を一緒に上げる。
# renovate: datasource=github-tags depName=langfuse/Claude-Observability-Plugin currentValue=v1.2.2
ARG LANGFUSE_PLUGIN_REF=b1619f994240ad49de4a97caa01d7d7853944fc0
ADD https://github.com/langfuse/Claude-Observability-Plugin.git#${LANGFUSE_PLUGIN_REF} /opt/langfuse-observability
# plugin の hook は uv の script として動く。席の外（受付が動かす要約の claude）には mise の shims が無いので、image に置く。
COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv

# 席の Claude が engineering の作業を進める pstack（pstack@cursor-plugins）。Cursor の plugin の marketplace ごと置き、
# managed settings が directory の marketplace として指し、enabledPlugins で有効にする。main は動くので、取り込みはコミット SHA で固定し、
# CURSOR_PLUGINS_REF は Renovate が cursor/plugins の main に追従して上げる。
# renovate: datasource=git-refs depName=https://github.com/cursor/plugins currentValue=main
ARG CURSOR_PLUGINS_REF=21fd23b108e61ccfbc99f48a07a3168dbec8e052
ADD https://github.com/cursor/plugins.git#${CURSOR_PLUGINS_REF} /opt/cursor-plugins

# 取り消せない操作を止める PreToolUse hook。managed settings も hook も root の持ち物にし、
# Claude CLI（worker で動く）が書き換えて止めるのをやめさせられないようにする。
COPY apps/working/guard/managed-settings.json /etc/claude-code/managed-settings.json
# 席の仕事のしかた（rtk が縮めた出力の読み方、書き方、Working の返事の決まり、Mac への引き継ぎの手順）を伝える managed の CLAUDE.md。
COPY --from=claude-md /CLAUDE.md /etc/claude-code/CLAUDE.md
COPY apps/working/guard/codex-requirements.toml /etc/codex/requirements.toml
# pstack の役割ごとのモデル。start.sh が起動のたびに ~/.claude/rules/ へ置く（~/.claude は volume なので image の版に揃える）。
COPY apps/working/guard/pstack-models.md /opt/mizuya-pstack/models.md
COPY apps/working/src/guard/hook.ts apps/working/src/guard/decide.ts \
	apps/working/src/guard/env.ts apps/working/src/guard/ledger.ts \
	apps/working/src/guard/bash.ts apps/working/src/guard/shell.ts \
	apps/working/src/guard/operation.ts /opt/mizuya-guard/
# 席の Claude の SessionStart で、作業中のリポジトリを含むセットを repo-map の写しから出す。
COPY apps/working/src/repo-map/hook.ts apps/working/src/repo-map/render.ts /opt/mizuya-repo-map/
COPY --from=docs-lint /docs-lint /opt/docs-lint

# Working の記憶の口を呼ぶ CLI。接続情報は受付が STATE_DIR に書き、この CLI の中でだけ読む。
COPY apps/working/src/memory-cli/cli.ts apps/working/src/memory-cli/bin.ts /opt/yunomi-memory/
RUN printf '#!/bin/sh\nexec /usr/local/bin/node /opt/yunomi-memory/bin.ts "$@"\n' > /usr/local/bin/yunomi-memory \
	&& chmod 755 /usr/local/bin/yunomi-memory

RUN useradd -m -s /bin/bash worker
USER worker
WORKDIR /home/worker
# named volume は空のときマウント先の所有者を引き継ぐ。先に worker 所有で作っておかないと root 所有になり書けない。
RUN mkdir -p /home/worker/.claude /home/worker/.codex /home/worker/.config /home/worker/state /home/worker/work \
	/home/worker/.local/state/rex
# TokenEconomizer が repo ごとに学んだことも、作り直しで消えないよう work の volume に置く。
RUN ln -s /home/worker/work/.tokeneconomizer /home/worker/.tokeneconomizer

RUN curl -fsSL https://claude.ai/install.sh | bash
RUN git config --global credential.helper '!gh auth git-credential'
ENV PATH=/home/worker/.local/bin:$PATH
# .claude.json（ログインの付随情報）も volume に入れるため、設定の置き場所を 1 か所にまとめる。
ENV CLAUDE_CONFIG_DIR=/home/worker/.claude
# Codex CLI のログイン情報（auth.json）・設定・会話を volume に置く。
ENV CODEX_HOME=/home/worker/.codex
# mise が入れた道具とダウンロードのキャッシュを work の volume に置き、コンテナを作り直しても入れ直さない。
# pnpm の store と uv のキャッシュも同じ volume に置くと、席の node_modules と .venv に hardlink で入る。
ENV MISE_DATA_DIR=/home/worker/work/.mise \
	MISE_CACHE_DIR=/home/worker/work/.mise/cache \
	MISE_STATE_DIR=/home/worker/work/.mise/state \
	MISE_TRUSTED_CONFIG_PATHS=/home/worker/work \
	UV_CACHE_DIR=/home/worker/work/.cache/uv \
	UV_PYTHON_INSTALL_DIR=/home/worker/work/.uv/python \
	npm_config_store_dir=/home/worker/work/.pnpm-store

# 人格の口が使えないときの人格。persona.sh が元ファイルを連結して、席の人格のファイルに書く。
COPY --from=persona --chown=worker:worker /persona/ /home/worker/persona/
COPY --chown=worker:worker apps/working/persona.sh /home/worker/bin/persona.sh
# TAKT のグローバル設定。~/.takt は volume に入れていないので、イメージに焼き込む。
COPY --from=takt --chown=worker:worker /home/worker/.takt/ /home/worker/.takt/
COPY --chown=worker:worker apps/working/takt/ /home/worker/.takt/

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=build --chown=worker:worker /out /home/worker/app
COPY --chown=worker:worker apps/working/start.sh apps/working/init-seats-repo.sh /home/worker/bin/

# 8080 は生存確認（healthz）、8090 は Mac からの席の状態
EXPOSE 8080 8090 8092
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
	CMD ["curl", "-fsS", "http://127.0.0.1:8080/healthz"]
ENTRYPOINT ["/home/worker/bin/start.sh"]
