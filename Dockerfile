# The local stack in a container, for a machine without Node: web app, /api and /mcp (dev sign-in) on :8787.
# Production does not run in Docker; it is two Cloudflare Workers (docs/deploy.md).
#   docker build -t grain-lineups . && docker run --rm -p 8787:8787 grain-lineups
FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN cp .dev.vars.example .dev.vars && npm run build:web && npx wrangler d1 migrations apply grain_lineups --local
EXPOSE 8787
CMD ["npx", "wrangler", "dev", "src/local.ts", "--ip", "0.0.0.0", "--port", "8787", "--test-scheduled"]
