#!/usr/bin/env sh
set -eu

# Every container is declared in docker-compose.yml, so Compose stops them all.
# Data stays in the named volumes; add -v to `docker compose down` to delete it.
# Source checkouts keep Docker settings in .env.docker (see `pnpm docker:keys`)
# so they don't collide with the pnpm development .env.
if [ -f .env.docker ]; then
  docker compose --env-file .env.docker down
else
  docker compose down
fi
