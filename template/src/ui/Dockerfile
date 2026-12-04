# syntax=docker/dockerfile:1.7

# --- Base stage: shared Node setup ---
FROM node:22-slim AS base
WORKDIR /app

# --- Dependencies stage ---
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# --- Build stage: compile the application ---
FROM deps AS build
ARG VITE_DEMO_USER_ID
ARG VITE_DEMO_TENANT_ID
ENV VITE_DEMO_USER_ID=${VITE_DEMO_USER_ID} VITE_DEMO_TENANT_ID=${VITE_DEMO_TENANT_ID}
COPY . .
ENV NODE_ENV=production
RUN npm run build

# --- Production stage: serve with nginx; the image docker compose runs (`make watch` rebuilds it on changes) ---
FROM nginx:1.29-alpine AS production
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx && \
    touch /var/run/nginx.pid && chown nginx:nginx /var/run/nginx.pid
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
