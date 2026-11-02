#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v dbname="$POSTGRES_DB" \
    -v svc_pw="$CHAT_DB_PASSWORD" <<'EOSQL'

CREATE ROLE chat_user LOGIN PASSWORD :'svc_pw';
GRANT CONNECT ON DATABASE :"dbname" TO chat_user;
GRANT USAGE ON SCHEMA public TO chat_user;   -- resolve extension operators

CREATE SCHEMA chat AUTHORIZATION migrator;
GRANT USAGE ON SCHEMA chat TO chat_user;

-- Migrations are applied by migrator after bootstrap, but this also repairs
-- permissions when the database volume already contains chat tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA chat TO chat_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA chat TO chat_user;

ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA chat
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO chat_user;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA chat
    GRANT USAGE, SELECT ON SEQUENCES TO chat_user;

EOSQL