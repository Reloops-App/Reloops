#!/usr/bin/env sh
# One image, several jobs. docker-compose.yml runs each as its own service:
#
#   init      copy Kong, database and edge-function files into the shared
#             config volume so the stock Supabase images can read them
#   migrate   apply supabase/migrations and make sure storage buckets exist
#   app       serve the web app and run the asset intelligence worker
#   gen-keys  print a fresh .env with random secrets and signed API keys
set -eu
umask 022
cd "${RELOOPS_APP_DIR:-/app}"

role="${1:-app}"
[ "$#" -gt 0 ] && shift

require() {
  for name in "$@"; do
    eval "value=\${$name:-}"
    if [ -z "$value" ]; then
      echo "Missing $name. Generate settings with: docker run --rm <image> gen-keys > .env" >&2
      exit 1
    fi
  done
}

case "$role" in
  init)
    target="${RELOOPS_CONFIG_DIR:-/reloops-config}"
    staging="$target/.staging"
    rm -rf "$staging"
    mkdir -p "$staging/supabase"
    cp -R docker/kong "$staging/kong"
    cp -R docker/db "$staging/db"
    cp -R docker/functions-main "$staging/main"
    cp -R supabase/functions supabase/shared "$staging/supabase/"
    node scripts/docker-functions-config.mjs supabase "$staging/main/functions.json" /home/deno/reloops
    # Replace each folder whole so files removed from the image disappear too.
    for dir in kong db main supabase; do
      rm -rf "${target:?}/$dir"
      mv "$staging/$dir" "$target/$dir"
    done
    rm -rf "$staging"
    echo "Config volume refreshed from image $(cat VERSION 2>/dev/null || echo unknown)"
    ;;

  migrate)
    require POSTGRES_PASSWORD SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
    password="$(node -e 'process.stdout.write(encodeURIComponent(process.env.POSTGRES_PASSWORD))')"
    db_url="postgresql://postgres:${password}@${POSTGRES_HOST:-db}:${POSTGRES_PORT:-5432}/postgres?sslmode=disable"
    if ! supabase db push --db-url "$db_url" --yes --workdir "$PWD"; then
      echo "Migration failed. Existing data has been preserved. Fix the migration before restarting." >&2
      exit 1
    fi
    node scripts/ensure-storage-buckets.mjs
    ;;

  app)
    require ANON_KEY SUPABASE_PUBLIC_URL FRONTEND_URL SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
    # configure-docker-web.mjs reads the browser-safe settings from .env.
    {
      echo "VITE_SUPABASE_URL=$SUPABASE_PUBLIC_URL"
      echo "VITE_SUPABASE_ANON_KEY=$ANON_KEY"
      echo "VITE_APP_URL=$FRONTEND_URL"
    } > .env
    node scripts/configure-docker-web.mjs

    SUPABASE_INTERNAL_URL="$SUPABASE_URL" node scripts/wait-functions.mjs

    node apps/asset-intelligence-worker/dist/index.js &
    worker_pid=$!
    node scripts/serve-web.mjs &
    web_pid=$!

    cleanup() {
      kill "$worker_pid" "$web_pid" >/dev/null 2>&1 || true
    }
    trap cleanup EXIT
    trap 'exit 0' INT TERM
    echo "Reloops is ready at $FRONTEND_URL"

    # Exit if either process dies so Compose restarts the container.
    while kill -0 "$worker_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
      sleep 2
    done
    exit 1
    ;;

  gen-keys)
    exec node scripts/docker-gen-keys.mjs "$@"
    ;;

  *)
    exec "$role" "$@"
    ;;
esac
