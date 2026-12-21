FROM node:22.23.4-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PNPM_STORE_DIR="/pnpm/store"
ENV PATH="$PNPM_HOME:$PATH"
ENV TURBO_TELEMETRY_DISABLED="1"
WORKDIR /app
RUN corepack enable

FROM base AS deps
COPY json/ ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    if [ -f pnpm-lock.yaml ]; then \
      pnpm fetch --frozen-lockfile && pnpm install --offline --frozen-lockfile; \
    else \
      pnpm install --no-frozen-lockfile; \
    fi

FROM deps AS builder
COPY full/ ./
RUN pnpm build:server

FROM base AS prod-deps
COPY json/ ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    if [ -f pnpm-lock.yaml ]; then \
      pnpm fetch --prod --frozen-lockfile && pnpm install --prod --offline --frozen-lockfile; \
    else \
      pnpm install --prod --no-frozen-lockfile; \
    fi \
    && mkdir -p /app/packages/shared/node_modules /app/packages/rules/node_modules

FROM gcr.io/distroless/nodejs22-debian13:nonroot@sha256:985b7a195968208e02e7af9713e0941b395b71a0cc861f218991076a73a28533 AS runner
ENV NODE_ENV="production"
ENV PATH="/nodejs/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
ENV NODE_OPTIONS="--import /app/apps/server/dist/observability/register.mjs"
WORKDIR /app
COPY --from=prod-deps --chown=65532:65532 /app/node_modules ./node_modules
COPY --from=prod-deps --chown=65532:65532 /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=prod-deps --chown=65532:65532 /app/packages/rules/node_modules ./packages/rules/node_modules
COPY --from=prod-deps --chown=65532:65532 /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=builder --chown=65532:65532 /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=65532:65532 /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder --chown=65532:65532 /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=65532:65532 /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=65532:65532 /app/packages/rules/dist ./packages/rules/dist
COPY --from=builder --chown=65532:65532 /app/packages/rules/package.json ./packages/rules/package.json
EXPOSE 3000
CMD ["apps/server/dist/index.js"]
