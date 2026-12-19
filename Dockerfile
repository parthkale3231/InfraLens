# syntax=docker/dockerfile:1.7

# ==============================================================================
# Stage 1: Base Node.js 24 Debian Slim image
# ==============================================================================
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

# ==============================================================================
# Stage 2: Full workspace dependency installation (build-time only)
# ==============================================================================
FROM base AS deps
ENV MONGOMS_DISABLE_POSTINSTALL=1

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/package.json
COPY server/package.json ./server/package.json
COPY client/package.json ./client/package.json

RUN --mount=type=cache,target=/root/.npm \
    npm ci

# ==============================================================================
# Stage 3: Build @infralens/shared workspace
# ==============================================================================
FROM deps AS shared-build
COPY shared/tsconfig.json ./shared/tsconfig.json
COPY shared/src ./shared/src

RUN npm run build -w shared

# ==============================================================================
# Stage 4: Build @infralens/server TypeScript output
# ==============================================================================
FROM shared-build AS server-build
COPY server/tsconfig.json ./server/tsconfig.json
COPY server/src ./server/src

RUN npm run build -w server

# ==============================================================================
# Stage 5: Build @infralens/client React production bundle
# ==============================================================================
FROM shared-build AS client-build
COPY client/tsconfig.json ./client/tsconfig.json
COPY client/tsconfig.app.json ./client/tsconfig.app.json
COPY client/tsconfig.node.json ./client/tsconfig.node.json
COPY client/tsconfig.test.json ./client/tsconfig.test.json
COPY client/vitest.config.ts ./client/vitest.config.ts
COPY client/vite.config.ts ./client/vite.config.ts
COPY client/index.html ./client/index.html
COPY client/public ./client/public
COPY client/src ./client/src

RUN npm run build -w client

# ==============================================================================
# Stage 6: Production-only workspace dependency installation (server + shared)
# ==============================================================================
FROM base AS prod-deps
ENV NODE_ENV=production \
    MONGOMS_DISABLE_POSTINSTALL=1

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/package.json
COPY server/package.json ./server/package.json
COPY client/package.json ./client/package.json

RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace=shared --workspace=server --include-workspace-root

# ==============================================================================
# Stage 7: Backend Express API runtime (non-root)
# ==============================================================================
FROM node:24-bookworm-slim AS api-runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=5000 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

RUN groupadd --gid 1001 --system infralens && \
    useradd --uid 1001 --gid 1001 --system --no-create-home --shell /usr/sbin/nologin infralens

COPY --chown=infralens:infralens package.json ./package.json
COPY --chown=infralens:infralens shared/package.json ./shared/package.json
COPY --chown=infralens:infralens server/package.json ./server/package.json
COPY --chown=infralens:infralens --from=prod-deps /app/node_modules ./node_modules
COPY --chown=infralens:infralens --from=shared-build /app/shared/dist ./shared/dist
COPY --chown=infralens:infralens --from=server-build /app/server/dist ./server/dist

# Verify workspace ESM resolution and native argon2 loading at build time.
RUN node -e "import('@infralens/shared').then((m) => { if (!m.registerSchema) throw new Error('Failed to resolve @infralens/shared'); })" && \
    node -e "import('./server/node_modules/argon2/argon2.cjs').catch(() => import('argon2')).then((a) => { if (typeof a.hash !== 'function') throw new Error('Failed to load argon2'); })"

USER infralens
WORKDIR /app/server

EXPOSE 5000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/api/v1/health/ready').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/server.js"]

# ==============================================================================
# Stage 8: Nginx frontend static host & reverse proxy runtime (non-root)
# ==============================================================================
FROM nginx:1.30-alpine AS web-runtime

RUN rm -rf /etc/nginx/conf.d/default.conf /usr/share/nginx/html/*

COPY docker/nginx/nginx.conf /etc/nginx/nginx.conf
COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=client-build /app/client/dist /usr/share/nginx/html

RUN chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx /etc/nginx/conf.d && \
    touch /tmp/nginx.pid && \
    chown nginx:nginx /tmp/nginx.pid

USER nginx

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/nginx-health"]

CMD ["nginx", "-g", "daemon off;"]
