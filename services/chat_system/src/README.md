# Live Study Room backend

This directory is the copyable Nest backend for the unchanged Live Study Room frontend.
It contains the chatsystem REST app and gateway WebSocket app. Both use the shared `chat` PostgreSQL schema, Redis for presence, and Kafka for live events.

## Run locally

From this directory:

```bash
npm install
npx prisma generate --schema prisma/schema.prisma
npm run start:dev
```

Run the chatsystem on port `3000` and gateway on `3001` with:

```bash
npm run start:dev:chat
npm run start:dev:gateway
```

Required environment values include `DATABASE_URL`, `MIGRATE_DATABASE_URL`, `REDIS_URL`, `KAFKA_BROKERS`, and `FRONTEND_ORIGIN=http://localhost:5180`. Uploaded files use `UPLOAD_DIR` or `data/uploads`.

The database must already contain the team's `chat.user` rows and their `user_tag_id` values. Apply `prisma/migrations` against that database before testing. The frontend contract is in the parent repository's `BACKEND-CONTRACT.md`; the backend routes intentionally match it without frontend changes.
