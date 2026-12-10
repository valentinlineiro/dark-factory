FROM node:24-bookworm-slim AS node

FROM mcr.microsoft.com/playwright:v1.65.1-noble
# Node 24 whatever the Playwright image ships.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl unzip && rm -rf /var/lib/apt/lists/*
RUN npm install -g @playwright/test@1.65.1
ENV NODE_PATH=/usr/local/lib/node_modules
# Agent CLIs: whatever scripts/build-image.sh copied from the host into bin/ (so versions match), and for a
# machine that copied nothing, claude and opencode installed here at the versions the factory was checked with.
# agy (Antigravity) has no public installer: it is copied from the host or absent.
COPY bin/ /usr/local/bin/
ARG CLAUDE_VERSION=2.1.341
ARG OPENCODE_VERSION=2.4.0
RUN command -v claude >/dev/null || npm install -g @anthropic-ai/claude-code@${CLAUDE_VERSION}
RUN command -v opencode >/dev/null || { curl -fsSL https://opencode.ai/v2/install | HOME=/opt/opencode bash -s -- --version ${OPENCODE_VERSION} \
  && ln -s /opt/opencode/.opencode/bin/opencode /usr/local/bin/opencode && chmod -R a+rX /opt/opencode; }
# Permission rules for OpenCode when it only reads (the judge).
COPY opencode-read.json /etc/dark-factory/
RUN mkdir -p /home/agent && chmod 777 /home/agent
ENV HOME=/home/agent
ENV GIT_AUTHOR_NAME=dark-factory GIT_AUTHOR_EMAIL=factory@localhost
ENV GIT_COMMITTER_NAME=dark-factory GIT_COMMITTER_EMAIL=factory@localhost
USER 1000:1000
