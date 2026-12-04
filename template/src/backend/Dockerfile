# syntax=docker/dockerfile:1.7

FROM node:22-slim AS base
WORKDIR /app

# --- Dependencies (dev + prod, needed for the build) ---
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# --- Build ---
FROM deps AS build
COPY . .
RUN npm run build && npm prune --omit=dev

# --- Production: the image docker compose runs (`make watch` rebuilds it on changes) ---
FROM base AS production
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
