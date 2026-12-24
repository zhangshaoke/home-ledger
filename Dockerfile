FROM node:22.23.2-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@10.33.2
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
# Only what runs is shipped, together with the licenses of all of it.
RUN pnpm --filter @ledger/api deploy --prod --legacy /out \
    && node scripts/prune-modules.mjs /out \
    && node scripts/notices.mjs --out THIRD-PARTY-NOTICES.txt --tree /out/node_modules --package apps/web --text Node.js=/usr/local/LICENSE

FROM node:22.23.2-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /data && chown node:node /data
COPY --from=build /out apps/api
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/LICENSE /app/THIRD-PARTY-NOTICES.txt ./
COPY deploy/service /usr/local/bin/ledger-service
COPY deploy/maintenance /usr/local/bin/ledger-maintenance
WORKDIR /app/apps/api
ENV NODE_ENV=production PORT=3000 DATABASE_URL=file:/data/ledger.db LEDGER_DATA_DIR=/data LEDGER_WEB_DIST=/app/apps/web/dist
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/ledger-service"]
CMD ["sh", "-c", "node dist/migrate.js && exec node dist/main.js"]
