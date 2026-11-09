#!/bin/sh
# seeder_user: the platform role the UserSeeder connects as. It is NOT a
# per-schema runtime role -- it needs USAGE on the schemas that hold a user
# projection (chat, study, schedule) so it can write those tables, and nothing else.
#
# Table and sequence grants are NOT here on purpose: on a fresh volume the init
# scripts run before migrations, so chat."user" / study.users do not exist yet.
# Those grants are applied by auto_migration.sh after migrations (see
# db_dev.md section 8).
set -eu

psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v dbname="$POSTGRES_DB" \
    -v svc_pw="$SEEDER_DB_PASSWORD" <<'EOSQL'

CREATE ROLE seeder_user LOGIN PASSWORD :'svc_pw';
GRANT CONNECT ON DATABASE :"dbname" TO seeder_user;
GRANT USAGE ON SCHEMA public TO seeder_user;   -- resolve extension operators
GRANT USAGE ON SCHEMA chat TO seeder_user;
GRANT USAGE ON SCHEMA study TO seeder_user;
GRANT USAGE ON SCHEMA schedule TO seeder_user;
GRANT USAGE ON SCHEMA settings TO seeder_user;
GRANT USAGE ON SCHEMA auth TO seeder_user;

EOSQL