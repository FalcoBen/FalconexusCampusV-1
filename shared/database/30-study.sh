#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v dbname="$POSTGRES_DB" \
    -v svc_pw="$STUDY_DB_PASSWORD" <<'EOSQL'

CREATE ROLE study_user LOGIN PASSWORD :'svc_pw';
GRANT CONNECT ON DATABASE :"dbname" TO study_user;
GRANT USAGE ON SCHEMA public TO study_user;

CREATE SCHEMA study AUTHORIZATION migrator;
GRANT USAGE ON SCHEMA study TO study_user;

ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA study
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO study_user;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA study
    GRANT USAGE, SELECT ON SEQUENCES TO study_user;

EOSQL
