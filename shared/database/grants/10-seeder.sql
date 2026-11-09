-- Table/sequence grants for seeder_user.
--
-- Applied by auto_migration.sh AFTER migrations, because the user tables do not
-- exist when the init scripts run (see db_dev.md section 8). GRANT is
-- idempotent, so this is safe to run on every `make migrate`.
--
-- Scope: the seeder reads, writes and deletes the user projections only
-- (chat."user", study.users, schedule.users). DELETE is for the admin
-- endpoint. No access to the auth schema, no DDL anywhere.

GRANT SELECT, INSERT, UPDATE, DELETE ON chat."user" TO seeder_user;
GRANT USAGE, SELECT ON SEQUENCE chat."user_user_id_seq" TO seeder_user;

-- study.users.id is a cuid (TEXT), so there is no sequence to grant.
GRANT SELECT, INSERT, UPDATE, DELETE ON study.users TO seeder_user;

-- schedule
GRANT SELECT, INSERT, UPDATE, DELETE ON schedule.users TO seeder_user;

-- settings
GRANT SELECT, INSERT, UPDATE, DELETE ON settings.users TO seeder_user;

-- auth 
GRANT USAGE ON SCHEMA auth TO seeder_user;
GRANT SELECT, INSERT, DELETE ON auth.users TO seeder_user;
GRANT UPDATE (username, email, avatar_url, updated_at) ON auth.users TO seeder_user;
GRANT USAGE, SELECT ON SEQUENCE auth.users_user_id_seq TO seeder_user;

