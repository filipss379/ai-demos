# AI demo template

Starting point for demo apps: React UI + NestJS API + Postgres, run with docker compose.
Copy this folder to start a new demo (`cp -R template my-demo`) and change `COMPOSE_PROJECT_NAME` and the ports in `.env`.

## Run

```bash
make up        # creates .env from .env.example if missing, builds and starts db + backend + ui
make watch     # make up, then rebuilds and replaces backend/ui when their files change
make logs      # follow logs (SERVICE=backend for one service)
make rebuild   # rebuild images without cache and recreate containers
make down      # stop (keeps data);  make clean  also deletes the db volume
make help      # everything else (migrations, psql, ...)
```

- UI: http://localhost:5180
- API: http://localhost:3100/api/health

Env: `.env` (from `.env.example`) then `.env.local` (git-ignored, overrides `.env`).

The containers always run the built images: the backend as `node dist/main.js`, the UI as static files in nginx, which
forwards `/api` to the backend. There are no bind mounts or watchers inside the containers; `make watch` uses
[Compose Watch](https://docs.docker.com/compose/how-tos/file-watch/) to rebuild an image and replace its container when
its files change (tens of seconds). For faster loops on one side, run it on your machine instead: `make install`, stop
that container (`docker compose stop backend`), then `npm run start:dev` in `src/backend` (with `DB_PORT` set to
`DB_HOST_PORT`) or `npm run dev` in `src/ui` (Vite on 5173, proxying `/api` to `API_PROXY_TARGET`, by default
http://localhost:3000).

## Identity (no login)

The UI sends a fixed user and tenant on every request as `X-User-Id` / `X-Tenant-Id`
(`src/ui/src/config/identity.ts`, overridable via `DEMO_USER_ID` / `DEMO_TENANT_ID`).
The backend's global `IdentityGuard` validates them; use `@CurrentIdentity()` in controllers and `@Public()` to skip.

## Layout

```
src/ui        React 19 + Vite 7, same dependencies as IAM frontend
              Tailwind v4 (generic neutral theme variables in index.css), shadcn-style components on @base-ui/react,
              cva + clsx + tailwind-merge, lucide-react, next-themes, sonner,
              Redux Toolkit, react-router-dom 7, i18next, React Compiler
  src/components/ui        UI kit (button, card, dialog, table, select, ...)
  src/components/layout    AppLayout, Header, Sidebar, navigation.ts (add views here)
  src/features/<feature>   page + redux slice per feature (features/hello is the sample)
  src/api, src/lib         API client (adds identity headers), error toasts
src/backend   NestJS 12 (ESM) + TypeORM + Postgres
  src/common/identity      header guard, @CurrentIdentity, @Public, GET /api/me
  src/greetings            sample module: entity, DTO, service, controller
  src/database             shared DB options, CLI data source, migrations (run on startup)
```

New migration after changing entities: `make migration-generate NAME=AddFoo`. It runs on your machine (`make install`
first) against the stack's Postgres, so the stack must be running; the migration runs on the next start.
