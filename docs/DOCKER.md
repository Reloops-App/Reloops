# Running Reloops with Docker

`docker-compose.yml` runs the whole app, including its Supabase backend, as
ordinary Compose services. Nothing is started through the Docker socket, so
`docker compose ps`, `logs`, `down` and backups work the way you expect.

## Quick start from the published image

You only need Docker with Compose v2.24 or newer and the `docker-compose.yml`
file; no checkout is required.

```bash
mkdir reloops && cd reloops
curl -fsSLO https://raw.githubusercontent.com/causefx/Reloops/main/docker-compose.yml
docker run --rm ghcr.io/causefx/reloops:latest gen-keys > .env
docker compose up -d --wait --wait-timeout 900 reloops
```

Then open **http://127.0.0.1:6173**. The first start pulls the Supabase images
and can take a few minutes.

`gen-keys` writes random secrets and matching API keys. Keep `.env` private and
back it up with your data: `POSTGRES_PASSWORD` is fixed once the database
volume exists.

## Building from a checkout

```bash
pnpm docker:start
```

This creates `.env.docker` once (kept separate from the `.env` that
`pnpm start` uses for development) and runs Compose with
`docker-compose.build.yml`, which builds the image from the checkout instead of
pulling it. Without pnpm:

```bash
node scripts/docker-gen-keys.mjs --write .env.docker
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.build.yml \
  up -d --build --wait --wait-timeout 900 reloops
```

Use the same `--env-file` and `-f` flags for later `logs`, `ps` and `down`
commands, or export `COMPOSE_ENV_FILES=.env.docker` and
`COMPOSE_FILE=docker-compose.yml:docker-compose.build.yml` in your shell.

## What runs

| Service | Image | Purpose |
| --- | --- | --- |
| `reloops-init` | Reloops | Copies Kong routes, setup SQL and edge functions into the `reloops-config` volume, then exits |
| `db` | `supabase/postgres` 15 | Database (`db-data` volume) |
| `db-setup` | `supabase/postgres` 15 | Sets service role passwords and JWT settings, then exits |
| `auth` | `supabase/gotrue` | Sign-in and accounts |
| `rest` | `postgrest/postgrest` | Database API |
| `realtime` | `supabase/realtime` | Live updates |
| `storage` | `supabase/storage-api` | Uploaded files (`storage-data` volume) |
| `functions` | `supabase/edge-runtime` | Reloops edge functions |
| `kong` | `kong` | API gateway the browser uses (port 56321) |
| `migrate` | Reloops | Applies `supabase/migrations` and creates storage buckets, then exits |
| `reloops` | Reloops | Web app (port 6173) and asset intelligence worker |
| `studio`, `meta` | Supabase | Optional database UI (`--profile studio`) |
| `mailpit` | `axllent/mailpit` | Optional mail catcher (`--profile mail`) |

Supabase image versions match the ones Supabase CLI 2.119.0 runs for
`pnpm start`, so the Docker stack and local development share a backend.

Startup order is enforced with Compose health checks: the database comes up,
`db-setup` runs, the Supabase services start, `migrate` applies migrations, and
only then does the app start. If a migration fails, `migrate` exits with the
error, the app does not start, and your existing data is left as it was.

The edge functions run behind a small router (`docker/functions-main`) that
applies each function's `verify_jwt` setting from `supabase/config.toml`, so the
public share and API endpoints behave as they do under `supabase functions
serve`.

## Settings

All settings go in `.env` (or `.env.docker` in a checkout).

| Variable | Default | Notes |
| --- | --- | --- |
| `RELOOPS_PUBLIC_URL` | `http://127.0.0.1:6173` | Address people open in the browser |
| `SUPABASE_PUBLIC_URL` | `http://127.0.0.1:56321` | Address the browser uses for the API |
| `RELOOPS_BIND_ADDRESS` | `127.0.0.1` | Host interface for the app and API ports. Use `0.0.0.0` to reach them from other machines |
| `RELOOPS_WEB_PORT` / `RELOOPS_API_PORT` | `6173` / `56321` | Host ports; update the matching `*_PUBLIC_URL` too |
| `RELOOPS_IMAGE` | `ghcr.io/causefx/reloops:latest` | Pin a version, e.g. `ghcr.io/causefx/reloops:0.4.0` |
| `DISABLE_SIGNUP` | `false` | Set to `true` after creating your accounts |
| `ENABLE_EMAIL_AUTOCONFIRM` | `true` | New accounts work without a confirmation email |
| `ADDITIONAL_REDIRECT_URLS` | `RELOOPS_PUBLIC_URL` | Comma-separated auth redirect allow-list |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL`, `SMTP_SENDER_NAME` | unset | Outgoing mail for password resets and confirmations |
| `JWT_EXPIRY` | `3600` | Session token lifetime in seconds |
| `STORAGE_FILE_SIZE_LIMIT` | `2147483648` | Largest upload in bytes (2 GiB) |
| `ASSET_AI_PROVIDER`, `OPENAI_API_KEY`, `ASSET_AI_*` | `mock` | Asset intelligence worker; see [Local Setup](SETUP.md#optional-openai-metadata) |
| `SCREENSHOTONE_ACCESS_KEY` | unset | Website screenshots |

Secrets created by `gen-keys`: `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANON_KEY`,
`SERVICE_ROLE_KEY`, `SECRET_KEY_BASE`, `REALTIME_DB_ENC_KEY`. If you change
`JWT_SECRET`, generate new `ANON_KEY` and `SERVICE_ROLE_KEY` values signed with
it (`scripts/docker-gen-keys.mjs` exports `signApiKey`).

### Reverse proxy or another machine

The browser talks to two addresses: the app and the API. Proxy both, for
example `https://reloops.example.com` to port 6173 and
`https://reloops-api.example.com` to port 56321, then set:

```bash
RELOOPS_PUBLIC_URL=https://reloops.example.com
SUPABASE_PUBLIC_URL=https://reloops-api.example.com
```

and run `docker compose up -d`. Keep them on separate origins: uploaded HTML5
banners are served from the API address and should not share the app's origin.

### Email

Without SMTP settings, accounts still work (auto-confirm is on), but password
reset emails cannot be sent. To see outgoing mail locally, start the mail
catcher and point auth at it:

```bash
SMTP_HOST=mailpit
SMTP_PORT=1025
```

```bash
docker compose --profile mail up -d
```

Mail appears at http://127.0.0.1:56324.

### Database UI

```bash
docker compose --profile studio up -d
```

Supabase Studio opens at http://127.0.0.1:56323. It has no login of its own,
which is why its port is always bound to 127.0.0.1.

## Everyday commands

```bash
docker compose ps                    # status of every service
docker compose logs -f reloops       # app and worker logs
docker compose logs migrate          # migration output
docker compose pull && docker compose up -d --wait reloops   # upgrade
docker compose down                  # stop; data stays in the volumes
docker compose exec reloops node scripts/requeue-asset-intelligence.mjs --all
```

`docker compose down -v` also deletes the database and uploaded files.

## Backups

Your data is in two volumes, `reloops_db-data` (database) and
`reloops_storage-data` (original files). Back up both, plus `.env`. A database
dump on its own does not include file contents.

```bash
docker compose exec -T db pg_dump -U postgres -d postgres --format=custom > reloops.dump
docker run --rm -v reloops_storage-data:/data -v "$PWD":/backup busybox \
  tar czf /backup/reloops-storage.tgz -C /data .
```

## Publishing the image

`.github/workflows/docker.yml` builds the image, starts the full stack and runs
the runtime and browser integration tests on every pull request. On pushes to
`main` and on `v*` tags it then publishes a multi-architecture image
(`linux/amd64`, `linux/arm64`) to `ghcr.io/<owner>/reloops`:

- `main` → `latest` and `sha-<commit>`
- `v1.2.3` → `1.2.3` and `1.2`

A newly created GHCR package is private. Make it public under the package's
settings on GitHub if others should pull it without logging in.
