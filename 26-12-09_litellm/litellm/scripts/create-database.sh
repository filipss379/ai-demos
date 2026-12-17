#!/bin/sh
# One-shot (litellm-db-init service): creates LiteLLM's role and database on the app's Postgres server if missing.
# LiteLLM gets its own role and database: it manages its schema itself (Prisma migrations on startup) and can't touch
# the app's tables. Idempotent, so it also works on a volume that existed before.
set -eu
export PGPASSWORD="$POSTGRES_PASSWORD"
psql -v ON_ERROR_STOP=1 -h db -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v db="$LITELLM_DB_NAME" -v user="$LITELLM_DB_USER" -v password="$LITELLM_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'user', :'password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'user') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SQL
echo "LiteLLM database '$LITELLM_DB_NAME' (owner '$LITELLM_DB_USER') is ready"
