# LiteLLM demo

The chat of [`../26-12-01_usage-tracking`](../26-12-01_usage-tracking) (conversations, streamed replies, per-team and
per-user usage, a budget per team, RPM/TPM limits per team and per user, models per team), but every requirement from
[its article](../26-12-01_usage-tracking/article.md) is handled by a [LiteLLM](https://docs.litellm.ai) proxy instead
of the app's own code. The app keeps only conversations and messages; it talks to one OpenAI-compatible API (LiteLLM)
with one SDK, whatever the provider.

```
UI (5182) ──► backend (3102) ──► LiteLLM proxy (4002) ──► OpenAI / Anthropic / ...
                 │                  │        │
                 ▼                  ▼        ▼
        Postgres: db "demo"   db "litellm"   Redis
        (one server, 5444)
```

## Run

```bash
make up        # creates .env from .env.example, starts db, redis, litellm, backend, ui and creates the demo team
make watch     # make up, then rebuilds backend/ui when their files change
```

- Chat UI: http://localhost:5182
- API: http://localhost:3102/api/health
- **LiteLLM admin UI: http://localhost:4002/ui** (user `admin`, password `admin`: `LITELLM_UI_USERNAME` / `LITELLM_UI_PASSWORD`)
- LiteLLM API docs (Swagger): http://localhost:4002 (management endpoints need the master key `sk-demo-master-key-change-me`)

Provider keys go in `.env.local` (git-ignored): `OPENAI_API_KEY=...`, `ANTHROPIC_API_KEY=...`. Only the LiteLLM
container gets them. Without keys set `LITELLM_CONFIG=config.fake.yaml` in `.env.local`: every model answers through
LiteLLM's mock mode (canned text, real token counting and pricing), and Claude Sonnet 5.5 always fails with a 429 to
show fallback and cooldown. After changing env files: `make up`; after changing `litellm/config*.yaml`:
`make litellm-reload`.

Services in `docker-compose.yml`:

| Service | What |
|---|---|
| `db` | Postgres 17. The app's database `demo` and LiteLLM's database `litellm` (own role `litellm`), same server. |
| `litellm-db-init` | One-shot: creates LiteLLM's role and database if missing (idempotent, works on an existing volume). |
| `redis` | LiteLLM's shared state: rate-limit counters, cooldowns, routing usage, spend update buffer. |
| `litellm` | The proxy (`ghcr.io/berriai/litellm:v1.112.3`), config from `litellm/`. Runs its own Prisma migrations on start. |
| `litellm-setup` | One-shot: creates the default per-user limits and the demo tenant's team in LiteLLM if missing (`litellm/scripts/setup-demo-team.sh`). |
| `backend`, `ui` | The chat (NestJS, React), as in the usage-tracking demo, minus everything LiteLLM does. |

## How the app uses LiteLLM

- **Tenant = LiteLLM team**, with the tenant id as `team_id`. Teams (models, budget, limits) are created by an admin in
  LiteLLM; a tenant without a team gets `403 ai_not_enabled`.
- **One service-account key per tenant.** On a tenant's first request the backend (with the master key) creates a
  [service-account key](https://docs.litellm.ai/docs/proxy/service_accounts) of the tenant's team
  (`/key/service-account/generate`, no `user_id`, so deleting a user never deletes it) and stores it in
  `ai_tenant_keys`. Every user of the tenant calls LiteLLM with it, so the team's budget, RPM/TPM and models apply. A key
  deleted in LiteLLM is replaced on the next request; a blocked key or team stays blocked. In a real system the key is
  created at tenant onboarding and kept in a secret store.
- **User = LiteLLM end user ("customer"), not a team member and without a key.** The backend sends the user id as
  `user` on every call. LiteLLM records spend per user and applies the default per-user limits: the budget record
  `per-user-default` (RPM/TPM only, no USD), linked to every end user by `max_end_user_budget_id` in
  `litellm/config.yaml`. End users are global in LiteLLM (not per team), so user ids must be unique system-wide (UUIDs).
- **Budget in USD per tenant only.** Users have rate limits only, unless an admin gives one user a USD budget of their own.
- **Model calls**: `POST /v1/chat/completions` with the OpenAI SDK (`stream: true`, `include_usage`), `user` = user id
  (end-user tracking), header `x-litellm-tags: chat,tenant:<tenant id>` (spend per feature and per tenant) and `x-litellm-session-id` = conversation id.
  The backend saves anything only after LiteLLM accepted the call; its refusals become the app's errors
  (`src/backend/src/ai/litellm/litellm-errors.ts`): `budget_exceeded` → 403, 429 (team or end-user RPM/TPM) → 429 with Retry-After, model not allowed → 400.
- Each reply stores `litellm_call_id` (its row in LiteLLM's spend logs) and `served_model` (differs from the requested
  model after a fallback; the UI shows "answered by ...").
- `GET /api/chat/models` = LiteLLM's `/model_group/info` with the tenant's key (only the team's models).
  `GET /api/chat/usage` = team spend vs. budget from `/team/info` (and the user's, from `/customer/info`, only if an
  admin gave them a USD budget), as percentages only.

## Admin tasks

All of it can be done in the admin UI (http://localhost:4002/ui) or with the management API and the master key
(`M='Authorization: Bearer sk-demo-master-key-change-me'`, `J='Content-Type: application/json'`).

### Admin accounts

- Built-in admin: `LITELLM_UI_USERNAME` / `LITELLM_UI_PASSWORD` (env). Logging in with the master key also works.
- More admins: **Internal Users → + Invite User**, role **Admin** (`proxy_admin`) or **Admin Viewer**
  (`proxy_admin_viewer`, read-only). The UI shows an invitation link; the invited person opens it and sets a password.
  Same over the API:
  ```bash
  curl -s localhost:4002/user/new -H "$M" -H "$J" -d '{"user_email":"jane@example.com","user_role":"proxy_admin"}'
  curl -s localhost:4002/invitation/new -H "$M" -H "$J" -d '{"user_id":"<user_id from above>"}'
  # link: http://localhost:4002/ui?invitation_id=<id>
  ```
- Team admins (a tenant's own admin, manages only their team's keys and members): add a member with role `admin` in
  **Teams → team → Members** (an Enterprise feature per LiteLLM's docs). The app's users are not members. SSO (Entra ID, Okta, Google) is configured with env vars.

### API keys

- **Virtual Keys → + Create New Key**: owner (you / a service account; for an application use a service account), team, models, budget and duration, RPM/TPM,
  expiry. The secret (`sk-...`) is shown once. API:
  ```bash
  curl -s localhost:4002/key/generate -H "$M" -H "$J" \
    -d '{"team_id":"00000000-0000-4000-8000-0000000000a1","key_alias":"reporting-job","models":["gpt-6-luna"],
         "max_budget":2,"budget_duration":"30d","rpm_limit":20,"duration":"90d"}'
  ```
  The key works against `http://localhost:4002/v1` with any OpenAI SDK, and with Anthropic's SDK at `/v1/messages`.
- Block / unblock / regenerate / delete a key in the key's page (`/key/block`, `/key/regenerate`, `/key/delete`).
  The chat's tenant keys appear there with alias `chat-backend:<tenant>:...` and no user. API for one:
  ```bash
  curl -s localhost:4002/key/service-account/generate -H "$M" -H "$J" \
    -d '{"team_id":"<tenant uuid>","key_alias":"chat-backend:<tenant uuid>","metadata":{"service_account_id":"chat-backend"}}'
  ```
  Rotation without downtime: create a new key, switch the app to it, delete the old one (`/key/regenerate` and scheduled
  rotation are Enterprise features).

### Teams (tenants), budgets, limits, models

- **Teams → + Create New Team**: team id = the tenant id, allowed models, **Max Budget (USD)** and **Reset Budget**
  (`budget_duration`: `1d`, `7d`, `30d`, `1mo` = calendar month), **TPM/RPM limits**. API (what `litellm-setup` does):
  ```bash
  curl -s localhost:4002/team/new -H "$M" -H "$J" -d '{"team_id":"<tenant uuid>","team_alias":"Acme",
    "models":["gpt-6.2-sol","claude-sonnet-5-5"],"max_budget":50,"budget_duration":"1mo","rpm_limit":60,"tpm_limit":400000}'
  curl -s localhost:4002/team/update -H "$M" -H "$J" -d '{"team_id":"<tenant uuid>","max_budget":100}'
  curl -s localhost:4002/team/block -H "$M" -H "$J" -d '{"team_id":"<tenant uuid>"}'
  ```

### Users (end users): rate limits

- Default limits of every user: the budget record `per-user-default` (`max_end_user_budget_id` in the config). Change it
  with `/budget/update`:
  ```bash
  curl -s localhost:4002/budget/update -H "$M" -H "$J" -d '{"budget_id":"per-user-default","rpm_limit":20,"tpm_limit":200000}'
  ```
- Other limits for one user: create another budget record and link it (it may also have a USD `max_budget`):
  ```bash
  curl -s localhost:4002/budget/new -H "$M" -H "$J" -d '{"budget_id":"power-user","rpm_limit":60,"tpm_limit":600000}'
  curl -s localhost:4002/customer/update -H "$M" -H "$J" -d '{"user_id":"<user uuid>","budget_id":"power-user"}'
  ```
- Block a user: `/customer/block` with `{"user_ids":["<user uuid>"]}`. List users with their spend: `/customer/list`,
  one user: `/customer/info?end_user_id=<user uuid>`. A user appears there after their first call is written (10-60 s);
  limits apply from the first call.
- Soft budget (`soft_budget`) and budget alerts (e.g. at 80%) go to Slack/email once alerting is configured.
- Models for everyone: `litellm/config.yaml` (read-only in the UI) or **Models → + Add Model** (stored encrypted in
  LiteLLM's database with `LITELLM_SALT_KEY`).

### Usage and billing

- **Usage** page, "Select the usage data you want to view": **Team Usage** (spend, requests, tokens per tenant),
  **Customer Usage** (per user of the app, i.e. end user, with spend by team), **Tag Usage** (`chat`, `tenant:<id>`),
  per key and per model. Export as CSV. (**User Activity** / "Spend Per User Within Team" count internal users only:
  the app's users show there as "(no user)".)
- **Logs**: every request with model, deployment, tokens, cost, latency, status, key, team, end user, call id. Prompts are
  not stored (`store_prompts_in_spend_logs: false`).
- API: `/team/info?team_id=...` (spend in the current period, reset date), `/team/daily/activity`,
  `/customer/info`, `/spend/logs?request_id=<litellm_call_id>`; or SQL on `make litellm-db-shell`
  (`"LiteLLM_SpendLogs"`, `"LiteLLM_EndUserTable"`, `"LiteLLM_DailyTeamSpend"`, `"LiteLLM_DailyTagSpend"`). Usage per
  tenant and user this month:
  ```sql
  select team_id, end_user, count(*) requests, sum(prompt_tokens) prompt, sum(completion_tokens) completion, sum(spend) usd
  from "LiteLLM_SpendLogs" where status = 'success' and "startTime" >= date_trunc('month', now())
  group by team_id, end_user;
  ```

## The article's requirements, and how LiteLLM covers them

| Requirement | Usage-tracking demo (own code) | Here (LiteLLM) |
|---|---|---|
| Models and prices | `ai_models`, `ai_model_prices`, admin API, prices kept up to date by hand | `model_list` in `litellm/config.yaml` / Models page. Prices come from LiteLLM's built-in price list (updated with every release, incl. cache read/write prices), nothing to maintain; `model_info` prices only for a model missing from it, and provider discounts / margins in **Cost Tracking**. Check the prices of your models when upgrading LiteLLM. |
| Models per tenant | `ai_team_models`, checked on every message | Team `models` (and key `models`, access groups); LiteLLM rejects others (`team_model_access_denied`). `/model_group/info` lists what a key may use. |
| Multiple providers | Own `ChatProvider` per provider, SDK per provider, own usage normalisation | One OpenAI-compatible API for 100+ providers; usage always in OpenAI shape (`prompt_tokens` incl. cached, `cached_tokens`, `cache_creation_input_tokens`). The app has one client. |
| Token usage per tenant and user | `ai_messages` token columns | Spend logs per request with key, team (tenant), end user (user), tags; Team / Customer / Tag Usage in the UI; daily aggregates per team/tag/key. |
| Cost in USD | Background job pricing each reply, monthly totals per team and user | Calculated per request at call time (`x-litellm-response-cost`), counted on the key, user, team and end user; spend updates buffered in Redis and written in batches (`use_redis_transaction_buffer`) so several instances don't lose updates. |
| Partial responses | Own estimate of what the provider didn't report | LiteLLM logs the call; a cancelled stream has no usage on the app's side (`usage_missing`), the spend log is the source of truth. |
| Periodic budget per tenant | `monthly_limit_usd`, checked before each call | Team `max_budget` + `budget_duration` (reset automatically); possible also per key and per end user (not used by default here), per model (`model_max_budget`, Enterprise); soft budgets. Checked before the call (still not a hard cap for the last call, as in the article). |
| RPM / TPM | Own sliding window in Postgres, per team and user | Per team (`rpm_limit`/`tpm_limit`) and per user (end-user budget record `per-user-default`); also possible per key and per model; counters in Redis shared by all instances; 429 with `retry-after` and `x-ratelimit-*` headers. |
| Fallback | Not implemented | `router_settings.fallbacks` (per model, plus `context_window_fallbacks`); only to models the caller may use. `x-litellm-attempted-fallbacks` tells the app it happened. |
| Cooldown after provider limits | `ai_model_cooldowns` from Retry-After | `allowed_fails` + `cooldown_time` per deployment, in Redis for every instance; `num_retries`; deployment `rpm`/`tpm` to route around a provider's limit before hitting it; load balancing across deployments of one model. |

What's still the app's: conversations, who the user and tenant are, mapping them to LiteLLM, showing errors and the
budget percentage. What's new to run: LiteLLM, its database and Redis (and keeping its version up to date).

Try it (fake mode): send to `claude-sonnet-5-5` → the reply says "answered by gpt-6.2-sol"; send 11 messages in a
minute → `Rate limit reached (end user)`, while another user (another `X-User-Id`, e.g. with curl; the UI uses
`DEMO_USER_ID`) can still send; set the team's budget to 0.000001 in **Teams → Demo tenant** → "Your team has used its AI
budget for this period."

## Not in this demo

LiteLLM alerting (Slack/email), SSO, guardrails, caching of responses (Redis is ready: `cache_params.mode: default_off`),
Prometheus/OpenTelemetry. The tenant keys are stored in plain text in the app's database (encrypt them or keep them in a
secret store in production). Not used on purpose: per-user virtual keys (one key and LiteLLM user per person is hard to
manage and rotate at scale), Customer Management (free for 5 organizations × 5 teams × 5 members only) and JWT auth
(Enterprise). The master key and passwords in `.env.example` are demo values.

## Layout

```
litellm/config.yaml           models, router (retries, cooldown, fallbacks), Redis, spend logs
litellm/config.fake.yaml      the same with mock responses (no provider keys)
litellm/scripts/              create-database.sh (LiteLLM's db on the shared server), setup-demo-team.sh
src/backend/src/ai
  litellm/                    admin client (teams, end users, service-account keys), chat client (OpenAI SDK), tenant keys, error mapping
  chat/                       ChatService (send / cancel), ReplyRunnerService (reads the stream), SSE controller
  entities/                   conversations, messages, tenant keys (schema: src/database/migrations)
src/ui/src/features/chat      chat page: conversations, messages, model picker, team/user budget bars
```
