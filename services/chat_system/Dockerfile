FROM node:24-bookworm-slim AS builder

WORKDIR /usr/src/chat-system

COPY services/chat_system/src/package*.json ./
RUN npm ci

COPY services/chat_system/src/ ./
RUN MIGRATE_DATABASE_URL=postgresql://localhost:5432/app npx prisma generate --schema prisma/schema.prisma
RUN npm run build && npx nest build gateway

FROM node:24-bookworm-slim AS runner

WORKDIR /usr/src/chat-system

ENV NODE_ENV=production

COPY --from=builder /usr/src/chat-system/node_modules ./node_modules
COPY --from=builder /usr/src/chat-system/generated ./generated
COPY --from=builder /usr/src/chat-system/dist ./dist
COPY --from=builder /usr/src/chat-system/package.json ./package.json

EXPOSE 3000 3001

CMD ["sh", "-c", "node dist/apps/chatsystem/main.js & node dist/apps/gateway/main.js & wait"]