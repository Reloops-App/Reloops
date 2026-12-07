# The build output is plain JS, so build once on the runner's own platform
# even when publishing images for other architectures.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build

WORKDIR /app
RUN npm install -g pnpm@10.13.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/asset-intelligence-worker/package.json apps/asset-intelligence-worker/package.json
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @reloops/asset-intelligence-worker build
# Public placeholders are replaced at startup with the stack's URL and anon key,
# so one published image works at any address.
RUN VITE_SUPABASE_URL=http://reloops-runtime.invalid \
    VITE_SUPABASE_ANON_KEY=RELOOPS_RUNTIME_ANON_KEY \
    VITE_APP_URL=http://reloops-app.invalid \
    VITE_ASSET_PUBLIC_BASE_URL=http://reloops-runtime.invalid/storage/v1/object/public/assets/ \
    VITE_RELOOPS_OSS=true pnpm --filter @reloops/web build

FROM node:22-bookworm-slim

# Only `supabase db push` is used, which talks to Postgres directly; the
# Supabase services themselves run as their own containers in Compose.
ARG SUPABASE_CLI_VERSION=2.119.0
ARG RELOOPS_VERSION=dev

LABEL org.opencontainers.image.title="Reloops" \
      org.opencontainers.image.description="Reloops creative review app (web, asset worker, migrations)" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg git tini \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /opt/supabase-cli \
  && cd /opt/supabase-cli \
  && npm init -y >/dev/null \
  && npm install "supabase@${SUPABASE_CLI_VERSION}" \
  && ln -s /opt/supabase-cli/node_modules/.bin/supabase /usr/local/bin/supabase

WORKDIR /app
RUN npm init -y >/dev/null && npm install --omit=dev --no-package-lock @supabase/supabase-js@2.106.2
COPY --from=build /app/apps/web/dist /opt/reloops-web
COPY --from=build /app/apps/asset-intelligence-worker/dist apps/asset-intelligence-worker/dist
COPY apps/asset-intelligence-worker/package.json apps/asset-intelligence-worker/package.json
COPY scripts scripts
COPY supabase/config.toml supabase/config.toml
COPY supabase/migrations supabase/migrations
COPY supabase/functions supabase/functions
COPY supabase/shared supabase/shared
COPY docker docker
RUN echo "$RELOOPS_VERSION" > /app/VERSION

EXPOSE 6173
ENTRYPOINT ["tini", "--", "sh", "/app/docker/entrypoint.sh"]
CMD ["app"]
