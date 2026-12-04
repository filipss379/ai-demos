# Usage tracking demo

Chat with conversations and streamed replies from OpenAI or Anthropic models, with per-team and per-user token usage,
USD spend, monthly budgets, RPM/TPM rate limits and per-team model access. Built from `../template`
(React UI + NestJS API + Postgres, docker compose).

## Run

```bash
make up        # creates .env from .env.example if missing, builds and starts db + backend + ui
make watch     # make up, then rebuilds and replaces backend/ui when their files change (Compose Watch)
```

The containers run the built images (backend `node dist/main.js`, UI in nginx); see `../template/README.md`.

- UI: http://localhost:5181 (chat)
- API: http://localhost:3101/api/health

Put API keys in `.env.local` (git-ignored): `OPENAI_API_KEY=...`, `ANTHROPIC_API_KEY=...`. A model is offered only if its
provider has a key. Without keys, `AI_FAKE_PROVIDERS=true` makes both providers stream canned text with synthetic usage.
After changing env files: `make up` (recreates the containers whose settings changed; `restart` would keep the old env).

Tests (stack running): `cd src/backend && npm run test:e2e` (uses a separate `demo_test` database).

## What it does

| Area | How |
|---|---|
| Conversations and messages | `ai_conversations`, `ai_messages`; only the author reads a conversation. History of completed messages is sent with each call. |
| Streaming | `POST /api/chat/messages` answers with server-sent events: `conversation`, `delta`…, `done` (the saved reply with its usage). The reply is generated in the background: closing the browser does not stop it (it is billed anyway). `POST /api/chat/messages/:id/cancel` stops it. |
| Multi-provider | `src/backend/src/ai/providers/`: OpenAI Responses API and Anthropic Messages API, both streamed, behind one `ChatProvider` interface. SDK retries are on for the initial request only (408/409/5xx, network, and 429s that ask for at most `AI_PROVIDER_MAX_RETRY_WAIT_SECONDS`); a stream that started is never retried. |
| Provider pushback | A 429 (or Anthropic's 529) that outlasts the retries fails the reply with "busy, try again in N s" and pauses the model for the provider's Retry-After (`ai_model_cooldowns`, shared by every instance): messages for it get `503 provider_busy` with `Retry-After` until then, without calling the provider. OpenAI's `insufficient_quota` is billing, not load: no retry, no pause, its own message. |
| Token usage | Taken from the provider's stream and stored on the reply in one shape: `input_tokens` **includes** cached and cache-write tokens. OpenAI reports it that way; Anthropic reports uncached input only, so cache reads and writes are added. Also stored: provider response id, time to first token. |
| Partial responses | A reply that fails, times out or is cancelled keeps its text and the usage reported so far (Anthropic reports input at the start, OpenAI only at the end). What the provider did not report is estimated (~4 chars/token) and flagged `usage_estimated`. Only requests the provider accepted are counted. |
| Spend (USD) | A background job (`UsageProcessorService`, every 15 s) prices each finished reply once, with the model's current price, into `ai_usage_records` and monthly totals per team (`ai_team_monthly_usage`) and per user (`ai_user_monthly_usage`). Partial replies are priced like any other. |
| Monthly budget | `ai_team_settings.monthly_limit_usd`, checked before every model call: no budget = blocked; spent ≥ budget = blocked until next month (UTC) or a higher budget. Spent = priced cost + replies not priced yet, estimated at the current price. Users see only a percentage (`GET /api/chat/usage`), never amounts. |
| RPM / TPM | Per team and per user (of that team), sliding 60 s window counted in Postgres (works across instances): RPM = messages sent, TPM = tokens of replies finished in the window. Checked under a per-team advisory lock. 429 with `Retry-After`. Defaults from env, overridable per team. |
| Models and prices | `ai_models` (provider, model id, display name, order, valid from/to) and `ai_model_prices` (one price per model per 1M tokens: input, cached input, cache write, output). A model is offered only if valid now, priced, its provider has a key, and the team may use it. |
| Models per team | `ai_team_models`: the models each team may use (none = no models). The first by sort order is the default. |

Seeded by the migration: GPT-6.2 Sol, GPT-6 Luna, Claude Sonnet 5.5, Claude Haiku 5.5 with their December 2026 prices,
and the demo team (`DEMO_TENANT_ID`) with a $5 budget and all four models.

## Admin API

No UI: models, prices and team settings change through `/api/admin/*` with `X-Admin-Key: $ADMIN_API_KEY`
(`change-me` in `.env.example`). This is the only place amounts in USD are visible.

```bash
K='X-Admin-Key: change-me'; T=00000000-0000-4000-8000-0000000000a1
curl -s -H "$K" localhost:3101/api/admin/models
curl -s -H "$K" localhost:3101/api/admin/teams/$T                       # limits, models, spend this month per user
curl -s -H "$K" -H 'Content-Type: application/json' -X PUT localhost:3101/api/admin/teams/$T/limits \
  -d '{"monthlyLimitUsd": 20, "userRpm": 5, "teamTpm": 200000}'           # null = default (rate) / blocked (budget)
curl -s -H "$K" -H 'Content-Type: application/json' -X PUT localhost:3101/api/admin/teams/$T/models \
  -d '{"modelIds": ["<model id>"]}'
curl -s -H "$K" -H 'Content-Type: application/json' -X PUT localhost:3101/api/admin/models/<id>/price \
  -d '{"inputPerMillionUsd": 2, "cachedInputPerMillionUsd": 0.1, "cacheWritePerMillionUsd": 2.5, "outputPerMillionUsd": 10}'
curl -s -H "$K" -H 'Content-Type: application/json' -X POST localhost:3101/api/admin/models \
  -d '{"provider": "anthropic", "name": "claude-opus-5-5", "displayName": "Claude Opus 5.5", "sortOrder": 50,
       "price": {"inputPerMillionUsd": 4, "cachedInputPerMillionUsd": 0.2, "cacheWritePerMillionUsd": 5, "outputPerMillionUsd": 20}}'
curl -s -H "$K" -X POST localhost:3101/api/admin/usage/process          # run the cost job now
```

## Not in this demo (deliberately)

Retries and fallback to another model, model retirement warnings, admin audit trail,
OpenTelemetry. Cancelling works on the API instance that generates the reply. Anthropic Haiku 5.5's higher price above
100K input tokens is not modelled.

## Layout

```
src/backend/src/ai
  entities/      TypeORM entities (schema: src/database/migrations/1796083200000-CreateAiChat.ts)
  providers/     ChatProvider interface, OpenAI, Anthropic, fake; ProviderRegistry
  chat/          ChatService (checks + saving), ReplyRunnerService (background generation), SSE controller
  usage/         cost calculation, SpendingService (budget), UsageProcessorService (cost job), token estimate
  limits/        RateLimitService (RPM/TPM)
  catalog/       ModelCatalogService (models a team can use now)
  admin/         admin API
src/backend/test/ai-chat.e2e-spec.ts   integration tests (scripted providers, real Postgres)
src/ui/src/features/chat               chat page: conversations, messages, model picker, stop, budget bar
```
