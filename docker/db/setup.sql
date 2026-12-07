-- Runs on every `docker compose up`, after Postgres is healthy and before the
-- Supabase services connect. Every statement is idempotent, so a changed
-- JWT_SECRET or JWT_EXPIRY in .env is applied on the next start. (The Postgres
-- image sets the supabase_admin password only when the volume is first
-- created, so POSTGRES_PASSWORD itself cannot be rotated this way.)
-- Mirrors the schema step `supabase start` runs for Postgres 15+.
\set ON_ERROR_STOP on
\set pgpass `echo "$POSTGRES_PASSWORD"`
\set jwt_secret `echo "$JWT_SECRET"`
\set jwt_exp `echo "$JWT_EXPIRY"`

ALTER DATABASE postgres SET "app.settings.jwt_secret" TO :'jwt_secret';
ALTER DATABASE postgres SET "app.settings.jwt_exp" TO :'jwt_exp';

ALTER USER postgres WITH PASSWORD :'pgpass';
ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER pgbouncer WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_replication_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_read_only_user WITH PASSWORD :'pgpass';

CREATE SCHEMA IF NOT EXISTS _realtime;
ALTER SCHEMA _realtime OWNER TO postgres;
