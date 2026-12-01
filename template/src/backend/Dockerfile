# syntax=docker/dockerfile:1.7

FROM node:22-slim AS base
WORKDIR /app

# --- Dependencies (dev + prod, needed for build and watch mode) ---
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# --- Dev: nest start --watch (default for docker compose) ---
FROM deps AS dev
ENV NODE_ENV=development
COPY . .
EXPOSE 3000
CMD ["npm", "run", "start:dev"]

# --- Build ---
FROM deps AS build
COPY . .
RUN npm run build && npm prune --omit=dev

# --- Production ---
FROM base AS production
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
