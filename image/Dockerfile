FROM node:24-bookworm-slim AS node

FROM mcr.microsoft.com/playwright:v1.65.1-noble
# Node 24 whatever the Playwright image ships.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g @playwright/test@1.65.1
ENV NODE_PATH=/usr/local/lib/node_modules
# Agent CLIs: copied from the host by scripts/build-image.sh, so versions match.
COPY bin/claude bin/agy bin/opencode /usr/local/bin/
# Permission rules for OpenCode when it only reads (the judge).
COPY opencode-read.json /etc/dark-factory/
RUN mkdir -p /home/agent && chmod 777 /home/agent
ENV HOME=/home/agent
ENV GIT_AUTHOR_NAME=dark-factory GIT_AUTHOR_EMAIL=factory@localhost
ENV GIT_COMMITTER_NAME=dark-factory GIT_COMMITTER_EMAIL=factory@localhost
USER 1000:1000
