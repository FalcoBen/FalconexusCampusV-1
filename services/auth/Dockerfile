FROM node:24-alpine AS build
WORKDIR /repo

COPY services/auth/package.json services/auth/package-lock.json ./services/auth/
RUN cd services/auth && npm ci

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma

RUN SERVICE=auth \
    AUTH_MIGRATE_URL="postgresql://migrator:build-only@localhost:5432/app?schema=auth" \
    ./services/auth/node_modules/.bin/prisma generate --config prisma/prisma.config.ts

COPY services/auth ./services/auth
RUN cd services/auth && npm run build

FROM node:24-alpine
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo/services/auth /repo/services/auth
EXPOSE 3333
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:${PORT:-3333}/api/health >/dev/null || exit 1
CMD ["node", "services/auth/dist/main.js"]
