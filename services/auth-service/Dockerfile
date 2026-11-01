# FROM node:24-alpine AS build
# WORKDIR /repo

# COPY services/auth-service/package.json services/auth-service/package-lock.json ./services/auth-service/
# RUN cd services/auth-service && npm ci

# COPY package.json package-lock.json ./
# RUN npm ci

# COPY prisma ./prisma

# RUN SERVICE=auth \
#     AUTH_MIGRATE_URL="postgresql://migrator:build-only@localhost:5432/app?schema=auth" \
#     ./services/auth/node_modules/.bin/prisma generate --config prisma/prisma.config.ts

# COPY services/auth-service ./services/auth
# RUN cd services/auth && npm run build

# FROM node:24-alpine
# WORKDIR /repo
# ENV NODE_ENV=production

# COPY --from=build /repo/services/auth /repo/services/auth
# EXPOSE 5000
# HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
#   CMD wget -qO- http://127.0.0.1:5000/api/health >/dev/null || exit 1
  
# CMD ["node", "services/auth/dist/main.js"]


FROM node:24-bookworm-slim

ARG SERVICE_NAME
ARG SCHEMA_NAME=auth

RUN apt-get update -y \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/services/${SERVICE_NAME}

COPY services/${SERVICE_NAME}/package*.json ./
RUN npm install

COPY prisma/schema/${SCHEMA_NAME} /usr/src/prisma/schema/${SCHEMA_NAME}

COPY services/${SERVICE_NAME}/ ./

# RUN npx prisma generate

EXPOSE 3333
CMD ["npm", "run", "start:dev"]