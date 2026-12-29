#!/usr/bin/env bash
# Exercise the development database from a fresh volume, even while the portal is running.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."

project="vault-web-quickstart-$(openssl rand -hex 10)"
export DB_PORT=0
compose=(docker compose --project-name "$project" --file docker-compose.yml)

cleanup() {
  "${compose[@]}" down --volumes --timeout 10
}
trap cleanup EXIT

"${compose[@]}" up -d --wait --wait-timeout 90 db
endpoint=$("${compose[@]}" port db 5432)
if [[ ! "$endpoint" =~ ^127\.0\.0\.1:[1-9][0-9]*$ ]]; then
  printf 'Expected a loopback-only PostgreSQL port, got %s\n' "$endpoint" >&2
  exit 1
fi

# Check the actual Compose health status, since --wait also accepts running
# containers when their service has no healthcheck.
container=$("${compose[@]}" ps -q db)
health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")
if [[ "$health" != healthy ]]; then
  printf 'PostgreSQL healthcheck missing or not ready.\n' >&2
  exit 1
fi

# Connect over TCP immediately after --wait. The temporary server started
# during initialization only accepts Unix socket connections.
"${compose[@]}" exec -T db sh -eu -c '
  export PGPASSWORD="$POSTGRES_PASSWORD" PGCONNECT_TIMEOUT=5
  for database in "$POSTGRES_DB" cloud-db; do
    psql -X -h 127.0.0.1 -U "$POSTGRES_USER" -d "$database" -v ON_ERROR_STOP=1 -c "SELECT 1"
  done
'
printf 'PostgreSQL quickstart passed on %s.\n' "$endpoint"
