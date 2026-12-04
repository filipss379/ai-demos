Tytuł: Jak zaimplementować kontrolę zużycia i kosztów oraz dlaczego nie robić tego samodzielnie.


# Wstęp
Przy implementacji integracji AI w produkcie pojawia się szereg powtarzalnych wymagań, które właściwie zawsze muszą zostać spełnione, niezależnie od tego, czy budujemy prosty chat, RAG czy złożone systemy agentowe. Część z tych wymagań musi zostać spełniona od pierwszego dnia na produkcji, a inne przyjdą szybko wraz z odpowiednią skalą. Na wstępie wymieniłbym:
- Wsparcie dla różnych modeli i różnych providerów
- Śledzenie zużycia tokenów per tenant i per user
- Przeliczanie zużytych tokenów na realne koszty w zależności od modelu i providera
- Okresowe limity per tenant
- Konfiguracja dostępnych modeli per tenant
- Rate limiting wyrażony w TPM (tokens per minute) i RPM (requests per minute)
- Fallback do innych modeli/providerów po błędach lub wyczerpaniu limitu danego providera
- Cool down po przekroczeniu limitów u danego providera

W tym katalogu zawarte jest demo, które pokazuje przykładową implementację poszczególnych powyższych wymagań na prostym przykładzie chata z AI. W pliku [README.md](README.md) znajduje się krótka instrukcja uruchomienia oraz opis tego, co zawiera demo. Demo zawiera jedynie przykładową implementację i nie nadaje się do użycia produkcyjnego. Służy głównie do pokazania, że pisanie własnego kodu dla tak krytycznych wymagań jest, lekko mówiąc, średnim pomysłem i w wielu miejscach może okazać się problematyczne ;).

Poniżej przejdę przez każdy punkt i postaram się go rozwinąć, pokazując przykładową implementację i potencjalne problemy. Na końcu krótko omówię popularne narzędzie open source, które rozwiązuje każdy z powyższych problemów "out of the box" i jest już sprawdzone w boju na produkcji (battle tested).

# Konfiguracja dostępnych modeli i pricingu
Bazową rzeczą, od której należałoby zacząć, jest decyzja, jakie modele i których providerów chcemy wspierać. Wymaga to dodania określonej konfiguracji, nawet jeśli nie chcemy wspierać konfiguracji dostępnych modeli per tenant. Sama minimalna wersja obejmuje dodanie listy modeli wraz z ceną, która zawiera input, output, cache read i cache write.

W demo modele i ceny trzymane są w bazie, w tabelach `ai_models` i `ai_model_prices`, a przykładowe modele dodawane są razem z migracją ([1796083200000-CreateAiChat.ts](src/backend/src/database/migrations/1796083200000-CreateAiChat.ts)):

```sql
-- One price per model (no history): USD per 1M tokens. A model without a price is never offered or called.
-- cache_write_per_million_usd NULL = cache writes are priced as ordinary input.
CREATE TABLE "ai_model_prices" (
  "model_id" uuid NOT NULL,
  "input_per_million_usd" numeric(18,6) NOT NULL,
  "cached_input_per_million_usd" numeric(18,6) NOT NULL,
  "cache_write_per_million_usd" numeric(18,6) NULL,
  "output_per_million_usd" numeric(18,6) NOT NULL,
  -- ...
)

-- Seed: models, prices (USD / 1M tokens, standard tier, Dec 2026)
WITH m AS (
  INSERT INTO "ai_models" ("provider", "name", "display_name", "sort_order") VALUES
    ('openai', 'gpt-6.2-sol', 'GPT-6.2 Sol', 10),
    ('openai', 'gpt-6-luna', 'GPT-6 Luna', 20),
    ('anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 30),
    ('anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5', 40)
  RETURNING "id", "name"
)
INSERT INTO "ai_model_prices" (...)
SELECT m."id", p.input, p.cached, p.cache_write, p.output
FROM m JOIN (VALUES
  ('gpt-6.2-sol', 2.00, 0.10, 2.50, 10.00),
  ('gpt-6-luna', 0.10, 0.01, 0.125, 0.50),
  ('claude-sonnet-5-5', 2.00, 0.10, 2.50, 10.00),
  ('claude-haiku-5-5', 0.10, 0.01, 0.125, 0.50)
) AS p(name, input, cached, cache_write, output) ON p.name = m."name"
```

Zmiana cen i dodawanie nowych modeli odbywa się przez admin API ([admin.controller.ts](src/backend/src/ai/admin/admin.controller.ts)).

Taka konfiguracja musi być stale utrzymywana i aktualizowana, ponieważ dostępne modele oraz ceny się zmieniają. Trzeba to monitorować i być na bieżąco, aby uniknąć niespodzianek w rachunkach i żeby dashboardy nie świeciły na czerwono. Nie wspominając już o tym, że cena za 1M tokenów potrafi różnić się w zależności od wielkości prompta, czego przykładem jest Haiku od Anthropica (wyższa cena powyżej 100K tokenów wejściowych), a czego nie ma w demo. Samo to jedno wymaganie może namieszać w implementacji modelu kosztów.

# Modele per tenant
Kolejnym wymaganiem, które pojawia się dość szybko, jest konfiguracja dostępnych modeli per tenant. Powody bywają różne: droższe modele dostępne tylko w wyższym planie, klient, który ze względów prawnych nie chce, żeby jego dane trafiały do konkretnego providera, czy stopniowe udostępnianie nowego modelu. W demo jest to prosta tabela `ai_team_models`, która przypisuje modele do tenantów. Tenant bez wpisów nie ma dostępu do żadnego modelu, a domyślnym jest pierwszy według `sort_order`.

Lista modeli, które tenant może w danej chwili wybrać, to wynik kilku warunków naraz: model musi być ważny (`valid_from`/`valid_to`), mieć cenę, jego provider musi mieć skonfigurowany klucz API, a tenant musi mieć do niego dostęp ([model-catalog.service.ts](src/backend/src/ai/catalog/model-catalog.service.ts)):

```ts
async forTeam(teamId: string, now: Date = this.clock.now(), db: EntityManager = this.db): Promise<AiModel[]> {
  const models = await db
    .createQueryBuilder(AiModel, 'model')
    .innerJoinAndSelect('model.price', 'price') // a model without a price is never offered
    .innerJoin('ai_team_models', 'team_model', 'team_model.model_id = model.id AND team_model.team_id = :teamId', {
      teamId,
    })
    .where('model.valid_from <= :now AND (model.valid_to IS NULL OR model.valid_to > :now)', { now })
    .orderBy('model.sort_order', 'ASC')
    .addOrderBy('model.display_name', 'ASC')
    .getMany();
  return models.filter((m) => this.providers.configured(m.provider));
}
```

Ten sam warunek sprawdzany jest przy każdej wysłanej wiadomości w [chat.service.ts](src/backend/src/ai/chat/chat.service.ts), a nie tylko przy wyświetlaniu listy w UI, bo nic nie stoi na przeszkodzie, żeby ktoś wysłał request z dowolnym `modelId`. Pola `valid_from` i `valid_to` pozwalają z wyprzedzeniem zaplanować wycofanie modelu, ale samo ostrzeganie użytkowników o zbliżającym się wycofaniu to już kolejna rzecz do zrobienia, której w demo nie ma.

# Różne modele, różni providerzy, śledzenie kosztów
Mając konfigurację, weźmy się za implementację komunikacji z różnymi providerami na przykładzie OpenAI i Anthropic. W demo wywołania API poszczególnych providerów ukryte są za wspólną abstrakcją `ChatProvider` ([chat-provider.ts](src/backend/src/ai/providers/chat-provider.ts)), z której korzysta [reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts) generujący odpowiedź w prostym chacie, a [chat.service.ts](src/backend/src/ai/chat/chat.service.ts) odpowiada za walidację i zapis wiadomości. Dla każdego providera użyte zostało dedykowane SDK. Podstawowym problemem jest tutaj to, że każde API wystawia nieco inne kontrakty i wymaga dostosowanej implementacji.

Wspólny kontrakt sprowadza się do streamu eventów i wspólnego typu reprezentującego zużycie tokenów:

```ts
// src/backend/src/ai/providers/chat-provider.ts
export interface TokenUsage {
  inputTokens: number; // INCLUDES cachedInputTokens and cacheWriteInputTokens
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
}

export type ProviderEvent =
  | { type: 'started'; responseId: string }
  | { type: 'delta'; text: string }
  | { type: 'usage'; usage: Partial<TokenUsage> }
  | { type: 'done'; stopReason: 'end' | 'max_tokens' | 'refusal' | 'other' };

export interface ChatProvider {
  readonly name: ProviderName;
  isConfigured(): boolean;
  stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ProviderEvent>;
}
```

Różnice widać najlepiej przy zliczaniu tokenów. OpenAI ([openai.provider.ts](src/backend/src/ai/providers/openai.provider.ts)) wlicza tokeny z cache do `input_tokens` i raportuje zużycie tylko raz, na końcu strumienia:

```ts
// OpenAI's input already includes cached tokens (`cached_tokens`) and cache writes (`cache_write_tokens`).
static usageOf(usage: ResponseUsage): TokenUsage {
  return {
    inputTokens: usage.input_tokens,
    cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? 0,
    cacheWriteInputTokens: usage.input_tokens_details?.cache_write_tokens ?? 0,
    // Includes reasoning tokens, which are billed as output.
    outputTokens: usage.output_tokens,
  };
}
```

Anthropic ([anthropic.provider.ts](src/backend/src/ai/providers/anthropic.provider.ts)) raportuje zużycie dwa razy (input w `message_start`, wartości końcowe w `message_delta`), a w `input_tokens` zwraca tylko tokeny spoza cache, więc trzeba je zsumować samodzielnie:

```ts
// Anthropic's `input_tokens` exclude cache reads and writes, which are reported separately and add to it.
static usageOf(usage: AnthropicUsage): TokenUsage {
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: (usage.input_tokens ?? 0) + cacheRead + cacheWrite,
    cachedInputTokens: cacheRead,
    cacheWriteInputTokens: cacheWrite,
    outputTokens: usage.output_tokens ?? 0,
  };
}
```

Ważne jest, aby przy częściowych odpowiedziach od modelu (błąd, timeout, anulowanie przez użytkownika) także zapisywać zarówno odpowiedź, jak i zużyte tokeny. Jeśli provider przyjął request i zaczął generować, nalicza koszt za cały input i za wygenerowany output, nawet jeśli odpowiedź nie dotarła do nas w całości. Request odrzucony na wejściu (np. 429) nie jest naliczany.

Problem w tym, że przy przerwanej odpowiedzi często nie wiemy, ile tokenów faktycznie zużyliśmy. Anthropic raportuje input już na początku strumienia (`message_start`), ale output dopiero na końcu. OpenAI raportuje całe zużycie dopiero w ostatnim evencie. Jeśli to my zerwiemy połączenie (timeout, anulowanie), tego eventu nigdy nie dostaniemy, więc przy OpenAI nie wiemy nic. Do tego dochodzą tokeny reasoningu, za które płacimy, a których nie widać w strumieniu. Odpowiedź przerwana w trakcie „myślenia” może nie mieć ani jednego widocznego słowa i mimo to kosztować.

W demo to, czego provider nie zdążył zaraportować, jest szacowane (~4 znaki na token) i oznaczane flagą `usage_estimated` ([reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts)):

```ts
// Partial usage: what the provider reported, and an estimate of what it would have reported. Only once it accepted
// the request (`started`): a request rejected up front is not billed.
if (started && !finalUsage) {
  if (!usage.inputTokens) {
    final.inputTokens = estimateTokens(system + history.map((t) => t.content).join('\n'));
    estimated = true;
  }
  const outputEstimate = estimateTokens(content);
  if (outputEstimate > final.outputTokens) {
    final.outputTokens = outputEstimate;
    estimated = true;
  }
}
```

W demo jest to tylko prosty estimate. Jeśli chcemy być dokładni, powinniśmy skorzystać z narzędzi, które dają providerzy: tokenizera (`tiktoken` dla OpenAI, endpoint `count_tokens` u Anthropica) do policzenia tokenów. Trzeba też okresowo porównywać własne dane z usage/cost API providera, które zwraca dane zbiorcze per projekt, workspace czy klucz API, a nie per request.

Przy 2 providerach i przykładzie samego chat streamingu to jeszcze nie jest wielki narzut, ale jak rozszerzymy listę wspieranych providerów oraz dołożymy kolejne funkcjonalności, np. embeddingi, multimodalność, pliki, agentów, batch processing czy fine tuning, to codebase szybko zacznie puchnąć. Bycie na bieżąco z API każdego providera, nadążanie za zmianami, aktualizacje czy utrzymywanie wspólnej abstrakcji to już spore wyzwanie.

Śledzenie i zapisywanie tokenów to tylko jedna część. Zostaje jeszcze przeliczanie tokenów na realne koszty. Polecam robić to asynchronicznie. W przykładzie jest to background job, który wyciąga nieprzetworzone wiadomości od modelu wraz ze zużytymi tokenami, na podstawie cen aktualizuje zużycie i oznacza wiadomość jako przetworzoną w jednej transakcji. Zapisywanie użycia przy każdej wiadomości pozwala na ponowne przeliczenie kosztów w przypadku bugu w algorytmie lub pricingu (dobrze byłoby mieć wsparcie dla historii cen właśnie na potrzeby przeliczania kosztów wstecz). Na potrzeby pokazania zużycia jest prosta projekcja zużycia w USD w danym miesiącu, która może zostać wygenerowana ponownie w razie wystąpienia wspomnianych błędów.

Job znajduje się w [usage-processor.service.ts](src/backend/src/ai/usage/usage-processor.service.ts). Sama wiadomość jest kolejką: oznaczenie jej jako przetworzonej, zapis kosztu i zwiększenie miesięcznych sum dzieją się w jednej transakcji, więc żadna odpowiedź nie zostanie policzona dwa razy, nawet przy kilku instancjach API:

```ts
return this.db.transaction(async (db) => {
  // The claim locks the row: a second instance waits, then finds it processed.
  const claimed = await db
    .createQueryBuilder()
    .update(AiMessage)
    .set({ usageProcessedAt: now })
    .where('id = :messageId AND usage_processed_at IS NULL AND status <> :inProgress AND model_id IS NOT NULL', {
      messageId,
      inProgress: 'in_progress',
    })
    .execute();
  if (!claimed.affected) return false;
  // ...
  const costUsd = calculateCost(price, reply);
  await db.insert(AiUsageRecord, { messageId: reply.id, /* ... */ costUsd, month, occurredAt, processedAt: now });

  // Totals are incremented in SQL, never from a value read earlier.
  await db.query(
    `INSERT INTO ai_team_monthly_usage AS t (${columns}, team_id, month)
     VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (team_id, month) DO UPDATE SET ${increment}`,
    values,
  );
  // ... the same for ai_user_monthly_usage
});
```

Samo przeliczenie na USD ([cost.ts](src/backend/src/ai/usage/cost.ts)) rozbija input na część z cache, część zapisaną do cache i resztę, bo każda z nich ma inną cenę:

```ts
export function calculateCost(price: Price, usage: TokenUsage): number {
  const input = Math.max(usage.inputTokens, 0);
  const cached = Math.min(Math.max(usage.cachedInputTokens, 0), input);
  const cacheWrite = Math.min(Math.max(usage.cacheWriteInputTokens, 0), input - cached);
  const uncached = input - cached - cacheWrite;
  const cost =
    (uncached * price.inputPerMillionUsd +
      cached * price.cachedInputPerMillionUsd +
      cacheWrite * (price.cacheWritePerMillionUsd ?? price.inputPerMillionUsd) +
      Math.max(usage.outputTokens, 0) * price.outputPerMillionUsd) /
    1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}
```

# Budżet miesięczny per tenant
Mając koszty w USD, możemy wreszcie ograniczyć wydatki. W demo każdy tenant ma miesięczny budżet (`monthly_limit_usd` w tabeli `ai_team_settings`), który sprawdzany jest przed każdym wywołaniem modelu, w tej samej transakcji i pod tym samym advisory lockiem co rate limiting. Brak budżetu oznacza blokadę, a po jego wyczerpaniu tenant musi poczekać do kolejnego miesiąca (UTC) albo na podniesienie limitu przez admina. Użytkownicy widzą jedynie procent wykorzystania, nigdy kwoty.

Tutaj wychodzi efekt uboczny asynchronicznego przeliczania kosztów. Job uruchamia się co 15 sekund, więc gdybyśmy patrzyli tylko na przeliczone sumy, tenant mógłby w tym czasie spokojnie przekroczyć budżet. Dlatego do zapisanej sumy doliczany jest szacowany koszt odpowiedzi, które nie zostały jeszcze przetworzone, według bieżącej ceny ([spending.service.ts](src/backend/src/ai/usage/spending.service.ts)):

```sql
-- Unprocessed replies first: a reply processed in between is then counted twice for a moment (the safe side).
SELECT
  COALESCE(SUM((
      (m.input_tokens - m.cached_input_tokens - m.cache_write_input_tokens) * p.input_per_million_usd
    + m.cached_input_tokens * p.cached_input_per_million_usd
    + m.cache_write_input_tokens * COALESCE(p.cache_write_per_million_usd, p.input_per_million_usd)
    + m.output_tokens * p.output_per_million_usd) / 1000000), 0) AS cost,
  COUNT(*) FILTER (WHERE p.model_id IS NULL) AS unpriced
FROM ai_messages m
LEFT JOIN ai_model_prices p ON p.model_id = m.model_id
WHERE m.team_id = $1
  AND m.role = 'assistant'
  AND m.status <> 'in_progress'
  AND m.usage_processed_at IS NULL
  AND m.total_tokens > 0
  AND m.completed_at >= $2
  -- ...
```

Warto zauważyć, że ten sam wzór na koszt istnieje teraz w dwóch miejscach: w TypeScripcie dla joba i w SQL-u dla sprawdzania budżetu. Każda zmiana w modelu kosztów (np. wspomniane progi cenowe) musi trafić do obu.

Nawet z tym zabezpieczeniem budżet nie jest twardym limitem. Sprawdzamy go przed wywołaniem, a koszt odpowiedzi znamy dopiero po niej, więc ostatnia wiadomość przed wyczerpaniem budżetu może go nieco przekroczyć. Przy długich odpowiedziach lub agentach wykonujących wiele kroków ta różnica potrafi być spora, dlatego warto ograniczać `max_output_tokens` albo rezerwować szacowany koszt jeszcze przed wywołaniem. Do tego dochodzą rzeczy, których w demo nie ma, a które w praktyce szybko się pojawiają: alerty po przekroczeniu np. 80% budżetu, budżety per user czy okresy rozliczeniowe inne niż miesiąc kalendarzowy.

Sporo już się tego nagromadziło, a jeszcze nie dotarliśmy do kwestii związanych z resiliency i error handlingiem.

# Rate limiting, cool down, fallback
Prawidłowa implementacja rate limitingu jest bardzo ważna, szczególnie w feature'ach związanych z AI. Providerzy też narzucają swoje limity, więc jeśli pozwolimy jednemu z klientów z dużym budżetem intensywnie używać feature'a AI, może to skończyć się wyczerpaniem ogólnego limitu danego providera dla wszystkich tenantów. W związku z tym polecam wewnętrzną implementację rate limitingu, zarówno per tenant, jak i per user. Standardowe jednostki w przypadku integracji z LLM to TPM (tokens per minute) oraz RPM (requests per minute) i właśnie w tych jednostkach wyrażone są limity u providerów.

Przykłady kodu:

W demo limity liczone są w przesuwanym 60-sekundowym oknie bezpośrednio w Postgresie, dzięki czemu każda instancja API widzi te same liczby ([rate-limit.service.ts](src/backend/src/ai/limits/rate-limit.service.ts)). RPM to liczba wysłanych wiadomości, a TPM to suma tokenów odpowiedzi zakończonych w danym oknie:

```sql
SELECT
  COUNT(*) FILTER (WHERE role = 'user' AND created_at > $4::timestamptz - make_interval(secs => $3)) AS team_requests,
  COUNT(*) FILTER (WHERE role = 'user' AND user_id = $2 AND created_at > $4::timestamptz - make_interval(secs => $3)) AS user_requests,
  COALESCE(SUM(total_tokens) FILTER (WHERE role = 'assistant' AND completed_at > $4::timestamptz - make_interval(secs => $3)), 0) AS team_tokens,
  COALESCE(SUM(total_tokens) FILTER (WHERE role = 'assistant' AND user_id = $2 AND completed_at > $4::timestamptz - make_interval(secs => $3)), 0) AS user_tokens
  -- ... + kiedy najstarszy wpis wypadnie z okna (Retry-After)
FROM ai_messages
WHERE team_id = $1 AND (...)
```

Sprawdzenie odbywa się w [chat.service.ts](src/backend/src/ai/chat/chat.service.ts) przed zapisem czegokolwiek i przed wywołaniem modelu, pod advisory lockiem per tenant, żeby równoległe wiadomości jednego tenanta nie przeszły limitu jednocześnie:

```ts
await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`ai-team:${teamId}`]);
const now = this.clock.now();

const settings = await db.findOneBy(AiTeamSettings, { teamId });
const limit = await this.rateLimits.check(teamId, userId, this.rateLimits.effectiveLimits(settings), now, db);
if (!limit.ok) {
  throw new RateLimitedException(limit.retryAfterSeconds, {
    code: 'rate_limited',
    message: `Rate limit reached (${limit.limit}: ${limit.used}/${limit.max} per minute). Try again in ${limit.retryAfterSeconds}s.`,
    // ...
  });
}
```

Jeśli przekroczony zostanie limit u danego providera, dostaniemy zwrotkę 429, a odpowiedź powinna zawierać header `retry-after`. Jeśli czas oczekiwania na możliwość ponownego wywołania API jest długi, powinniśmy go zapisać i nie pozwalać wysyłać kolejnych requestów, dopóki wskazany czas nie minie.

W demo krótkie 429 (do `AI_PROVIDER_MAX_RETRY_WAIT_SECONDS`) obsługują wbudowane retry z SDK, a dłuższe od razu kończą się błędem dzięki `fetch` przekazanemu do klienta ([provider-errors.ts](src/backend/src/ai/providers/provider-errors.ts)):

```ts
export function limitRetryWaits(maxWaitSeconds: number, now: () => Date, baseFetch: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const response = await baseFetch(input, init);
    if (response.status !== 429 || response.headers.has('x-should-retry')) return response;
    const wait = retryAfterSeconds(response.headers, now());
    const quota = (await response.clone().text().catch(() => '')).includes('insufficient_quota');
    if (!quota && (wait === undefined || wait <= maxWaitSeconds)) return response;
    const headers = new Headers(response.headers);
    headers.set('x-should-retry', 'false'); // a header both SDKs obey
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
```

Błąd zamieniany jest na `ProviderRateLimitedError`, a [reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts) zapisuje cool down modelu w tabeli `ai_model_cooldowns` ([model-cooldown.service.ts](src/backend/src/ai/limits/model-cooldown.service.ts)):

```ts
if (!cause && error instanceof ProviderRateLimitedError) {
  // Pushback that outlasted the SDK's retries: no one calls this model until the provider's Retry-After.
  const seconds = error.retryAfterSeconds;
  message = `${model.displayName} is busy at the provider (rate limit). Try again in ${seconds}s.`;
  await this.cooldowns.coolDown(model.id, seconds, 'rate_limited');
}
```

Kolejne wiadomości do tego modelu dostają `503 provider_busy` bez kolejnych wywoływań ([chat.service.ts](src/backend/src/ai/chat/chat.service.ts)):

```ts
const busy = await this.cooldowns.retryAfterSeconds(model.id, now, db);
if (busy) {
  throw new ProviderBusyException(busy, {
    code: 'provider_busy',
    message: `${model.displayName} is busy at the provider (rate limit). Try again in ${busy}s or pick another model.`,
    retryAfterSeconds: busy,
  });
}
```

Często stosowaną praktyką na błędy zwracane przez API modelu jest fallback na inny model, często innego providera. W tym przykładzie nie jest to zastosowane, ponieważ dotyczy on prostego chatu, w którym użytkownik sam wybiera, z którego modelu chce skorzystać. Niemniej nierzadko zdarzają się błędy typu transient, podyktowane ograniczoną dostępnością, które w systemach agentowych, gdzie nie chcemy przerwania pracy z takiego powodu, powinny zostać odpowiednio obsłużone. Właśnie chociażby fallbackiem do innego providera.

# Podsumowanie
Jak widzisz, nazbierało się tutaj sporo zagadnień, których obsłużenie w większości jest konieczne, aby zapewnić prawidłowe działanie. Przy bardziej złożonym systemie, gdzie istnieje wiele funkcjonalności oraz wsparcie dla wielu providerów, robi się z tego sporo utrzymania oraz zarządzania, a potencjalne błędy mogą okazać się kosztowne. Dlatego nie polecam implementować tych wymagań samodzielnie. LiteLLM jest sprawdzonym narzędziem open source, które rozwiązuje każdy z powyższych problemów. Działa jako gateway pomiędzy naszą aplikacją a providerami i zapewnia obsługę wszystkich wspomnianych wyżej wymagań. W następnym artykule pokażę, w jaki sposób go uruchomić, skonfigurować oraz zintegrować z istniejącą aplikacją.
