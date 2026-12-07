# Local Setup

This guide runs the full Reloops OSS stack locally.

## Requirements

- Docker Desktop on macOS/Windows, or Docker Engine with Compose on Linux

For manual local development without Docker Compose, you will also need Node.js 22+, pnpm 10+, and the Supabase CLI or Node/npm with `npx`.

## Quick Start

From the repository root, run:

```bash
pnpm docker:start
```

or, without Node.js or pnpm on the host:

```bash
docker run --rm -v "$PWD":/out -w /out node:22-alpine node scripts/docker-gen-keys.mjs --write .env.docker
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.build.yml \
  up -d --build --wait --wait-timeout 900 reloops
```

Open:

```text
http://127.0.0.1:6173
```

Every container (Postgres, Auth, PostgREST, Realtime, Storage, Edge Functions, the Kong gateway and the app) is declared in `docker-compose.yml`; nothing is started through the Docker socket. Settings and secrets for a checkout live in `.env.docker`, separate from the `.env` used for manual development. To run the published image without a checkout, see [Running Reloops with Docker](DOCKER.md).

Startup applies pending migrations in a separate `migrate` service. If a migration fails, the app does not start and your data is left as it was. Back up the database and storage volumes before upgrades; [Running Reloops with Docker](DOCKER.md#backups) has the commands, the full list of settings, reverse proxy notes, and the optional Studio and mail catcher.

```bash
docker compose --env-file .env.docker logs -f reloops
pnpm docker:stop
```

For an automated walkthrough of the built Docker app, including PDF review and restart persistence, see [Testing](TESTING.md#docker-walkthrough).

## Manual Local Development

Use this path if you want to run the app directly on your machine:

```bash
cp .env.example .env
pnpm install
pnpm start
```

## Optional OpenAI Metadata

The app runs without an OpenAI key. By default, `ASSET_AI_PROVIDER=mock` generates deterministic smart metadata from filenames, file types, existing tags, dimensions, and project association. It does not inspect image or video contents or call an AI service. A populated Smart Metadata panel therefore does not mean content analysis is enabled.

When an asset is created, a database trigger adds a job to `asset_intelligence_jobs`. The local worker polls every five seconds by default, processes the job, and saves `smart_description`, `smart_tags`, `ai_description`, and `ai_metadata`. Manual descriptions and tags are preserved.

For OpenAI content analysis, edit `.env`:

```bash
ASSET_AI_PROVIDER=openai
OPENAI_API_KEY=sk-...
ASSET_AI_MODEL=gpt-4.1-mini
```

For the Docker stack, put these in `.env.docker` and run `pnpm docker:start` again.

For manual development with Supabase already running, sync the environment and restart the asset intelligence worker:

```bash
pnpm sync-env
pnpm worker:asset-intelligence
```

Stop the previous worker before starting its replacement. OpenAI mode requires an API key and analyzes images and sampled video frames. For video analysis, the worker needs `ffmpeg` and `ffprobe` (included in the Docker image). If frame extraction fails, it falls back to a cover image or metadata-only analysis.

To queue existing assets that are missing a smart or AI description:

```bash
pnpm ai:requeue
```

To replace existing mock metadata with OpenAI analysis, use `--all` after enabling OpenAI and restarting the worker:

```bash
pnpm ai:requeue --all
```

For a Docker installation, run `docker compose exec reloops node scripts/requeue-asset-intelligence.mjs --all` instead (add `--env-file .env.docker` in a checkout).

This reprocesses all assets, including those with existing generated metadata. You can limit it to a workspace with `--workspace=<workspace-id>`.

## Useful Commands

```bash
pnpm docker:start            # full local app through Docker Compose
pnpm docker:stop             # stop the Docker Compose stack (data is kept)
pnpm start                   # full local app
pnpm dev                     # web app only
pnpm supabase:reset          # reset local database
pnpm supabase:functions      # serve all Edge Functions
pnpm worker:asset-intelligence
pnpm docker:asset-intelligence
pnpm test
```

## OpenClaw API Skill

Reloops OSS includes an OpenClaw skill for the local API-key agent surface:

```text
skills/openclaw-reloops-api
```

The local API base is:

```text
http://127.0.0.1:56321/functions/v1
```

See [OpenClaw Reloops OSS API Skill](openclaw-reloops-api.md) for setup, supported endpoints, helper scripts, and test prompts.

## Ports

- Web: `6173`
- Supabase API: `56321`
- Supabase DB: `56322` (manual development only; not published by Docker)
- Supabase Studio: `56323` (Docker: `--profile studio`)
- Mail UI: `56324` (Docker: `--profile mail`)
- Edge inspector: `56328` (manual development only)
