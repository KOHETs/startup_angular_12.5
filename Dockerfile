FROM node:24-slim
# chromium: lets models that pick Karma/Playwright actually run `pnpm test`, so no model is
# penalised for its choice of test runner.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates chromium \
    && rm -rf /var/lib/apt/lists/*
ENV CHROME_BIN=/usr/bin/chromium
# @angular/cli has no 22.3.3 (it is versioned apart from @angular/core 22.3.3); 22.3.1 is its latest.
RUN npm i -g opencode-ai pnpm@12.28.0 @angular/cli@22.3.1
USER node
WORKDIR /work
# Non-interactive run needs edits and shell auto-approved; acceptable only because the container
# sees nothing but its own output dir.
RUN mkdir -p /home/node/.config/opencode && \
    echo '{"$schema":"https://opencode.ai/config.json","permission":{"edit":"allow","bash":"allow","external_directory":"allow"}}' \
    > /home/node/.config/opencode/opencode.json
