# Jak zaimplementować kontrolę zużycia i kosztów oraz dlaczego nie robić tego samodzielnie.

## Wstęp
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

## Konfiguracja dostępnych modeli i pricingu
Bazową rzeczą, od której należałoby zacząć, jest decyzja, jakie modele i których providerów chcemy wspierać. Wymaga to dodania określonej konfiguracji, nawet jeśli nie chcemy wspierać konfiguracji dostępnych modeli per tenant. Sama minimalna wersja obejmuje dodanie listy modeli wraz z ceną, która zawiera input, output, cache read i cache write.

W demo modele i ceny trzymane są w bazie, w tabelach `ai_models` i `ai_model_prices`, a przykładowe modele dodawane są razem z migracją ([1796083200000-CreateAiChat.ts](src/backend/src/database/migrations/1796083200000-CreateAiChat.ts)).

Zmiana cen i dodawanie nowych modeli odbywa się przez admin API ([admin.controller.ts](src/backend/src/ai/admin/admin.controller.ts)).

Taka konfiguracja musi być stale utrzymywana i aktualizowana, ponieważ dostępne modele oraz ceny się zmieniają. Trzeba to monitorować i być na bieżąco, aby uniknąć niespodzianek w rachunkach i żeby dashboardy nie świeciły na czerwono. Nie wspominając już o tym, że cena za 1M tokenów potrafi różnić się w zależności od wielkości prompta, czego przykładem jest Haiku od Anthropica (wyższa cena powyżej 100K tokenów wejściowych), a czego nie ma w demo. Samo to jedno wymaganie może namieszać w implementacji modelu kosztów.

## Modele per tenant
Kolejnym wymaganiem, które pojawia się dość szybko, jest konfiguracja dostępnych modeli per tenant. Powody bywają różne: droższe modele dostępne tylko w wyższym planie, klient, który ze względów prawnych nie chce, żeby jego dane trafiały do konkretnego providera, czy stopniowe udostępnianie nowego modelu. W demo jest to prosta tabela `ai_team_models`, która przypisuje modele do tenantów. Tenant bez wpisów nie ma dostępu do żadnego modelu, a domyślnym jest pierwszy według `sort_order`.

Lista modeli, które tenant może w danej chwili wybrać, to wynik kilku warunków naraz: model musi być ważny (`valid_from`/`valid_to`), mieć cenę, jego provider musi mieć skonfigurowany klucz API, a tenant musi mieć do niego dostęp ([model-catalog.service.ts](src/backend/src/ai/catalog/model-catalog.service.ts)).

Ten sam warunek sprawdzany jest przy każdej wysłanej wiadomości w [chat.service.ts](src/backend/src/ai/chat/chat.service.ts), a nie tylko przy wyświetlaniu listy w UI, bo nic nie stoi na przeszkodzie, żeby ktoś wysłał request z dowolnym `modelId`. Pola `valid_from` i `valid_to` pozwalają z wyprzedzeniem zaplanować wycofanie modelu, ale samo ostrzeganie użytkowników o zbliżającym się wycofaniu to już kolejna rzecz do zrobienia, której w demo nie ma.

## Różne modele, różni providerzy, śledzenie kosztów
Mając konfigurację, następny temat to komunikacja z różnymi providerami na przykładzie OpenAI i Anthropic. W demo wywołania API poszczególnych providerów ukryte są za wspólną abstrakcją `ChatProvider` ([chat-provider.ts](src/backend/src/ai/providers/chat-provider.ts)), z której korzysta [reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts) generujący odpowiedź w prostym chacie, a [chat.service.ts](src/backend/src/ai/chat/chat.service.ts) odpowiada za walidację i zapis wiadomości. Dla każdego providera użyte zostało dedykowane SDK. Podstawowym problemem jest tutaj to, że każde API wystawia nieco inne kontrakty i wymaga dostosowanej implementacji.

Różnice widać najlepiej przy zliczaniu tokenów. OpenAI ([openai.provider.ts](src/backend/src/ai/providers/openai.provider.ts)) wlicza tokeny z cache do `input_tokens` i raportuje zużycie tylko raz, na końcu strumienia.

Anthropic ([anthropic.provider.ts](src/backend/src/ai/providers/anthropic.provider.ts)) raportuje zużycie dwa razy (input w `message_start`, wartości końcowe w `message_delta`), a w `input_tokens` zwraca tylko tokeny spoza cache, więc trzeba je zsumować samodzielnie.

Ważne jest, aby przy częściowych odpowiedziach od modelu (błąd, timeout, anulowanie przez użytkownika) także zapisywać zarówno odpowiedź, jak i zużyte tokeny. Jeśli provider przyjął request i zaczął generować, nalicza koszt za cały input i za wygenerowany output, nawet jeśli odpowiedź nie dotarła do nas w całości. Request odrzucony na wejściu (np. 429) nie jest naliczany.

Problem w tym, że przy przerwanej odpowiedzi często nie wiemy, ile tokenów faktycznie zużyliśmy. Anthropic raportuje input już na początku stream'u (`message_start`), ale output dopiero na końcu. OpenAI raportuje całe zużycie dopiero w ostatnim evencie. Jeśli to my zerwiemy połączenie (timeout, anulowanie), tego eventu nigdy nie dostaniemy, więc przy OpenAI nie wiemy nic. Do tego dochodzą tokeny reasoningu, za które płacimy, a których nie widać w strumieniu. Odpowiedź przerwana w trakcie „myślenia” może nie mieć ani jednego widocznego słowa i mimo to kosztować.

W demo to, czego provider nie zdążył zaraportować, jest szacowane (~4 znaki na token) i oznaczane flagą `usage_estimated` ([reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts)).

W demo jest to tylko prosty estimate. Jeśli chcemy być dokładni, powinniśmy skorzystać z narzędzi, które dają providerzy: tokenizera (`tiktoken` dla OpenAI, endpoint `count_tokens` u Anthropica) do policzenia tokenów. Trzeba też okresowo porównywać własne dane z usage/cost API providera, które zwraca dane zbiorcze per projekt, workspace czy klucz API, a nie per request.

Przy 2 providerach i przykładzie samego chat streamingu to jeszcze nie jest wielki narzut, ale jak rozszerzymy listę wspieranych providerów oraz dołożymy kolejne funkcjonalności, np. embeddingi, multimodalność, pliki, agentów, batch processing czy fine tuning, to codebase szybko zacznie puchnąć. Bycie na bieżąco z API każdego providera, nadążanie za zmianami, aktualizacje czy utrzymywanie wspólnej abstrakcji to już spore wyzwanie.

Śledzenie i zapisywanie tokenów to tylko jedna część. Zostaje jeszcze przeliczanie tokenów na realne koszty. Polecam robić to asynchronicznie. W przykładzie jest to background job, który wyciąga nieprzetworzone wiadomości od modelu wraz ze zużytymi tokenami, na podstawie cen aktualizuje zużycie i oznacza wiadomość jako przetworzoną zachowująć atomość (w jednej transakcji). Zapisywanie użycia przy każdej wiadomości pozwala na ponowne przeliczenie kosztów w przypadku bugu w algorytmie lub pricingu (dobrze byłoby mieć wsparcie dla historii cen właśnie na potrzeby przeliczania kosztów wstecz). Na potrzeby pokazania zużycia jest prosta projekcja zużycia w USD w danym miesiącu, która może zostać wygenerowana ponownie w razie wystąpienia wspomnianych błędów.

Job znajduje się w [usage-processor.service.ts](src/backend/src/ai/usage/usage-processor.service.ts). Sama wiadomość jest kolejką: oznaczenie jej jako przetworzonej, zapis kosztu i zwiększenie miesięcznych sum dzieją się w jednej transakcji, więc żadna odpowiedź nie zostanie policzona dwa razy, nawet przy kilku instancjach API.

Samo przeliczenie na USD ([cost.ts](src/backend/src/ai/usage/cost.ts)) rozbija input na część z cache, część zapisaną do cache i resztę, bo każda z nich ma inną cenę.

## Budżet miesięczny per tenant
Mając koszty w USD, możemy wreszcie ograniczyć wydatki. W demo każdy tenant ma miesięczny budżet (`monthly_limit_usd` w tabeli `ai_team_settings`), który sprawdzany jest przed każdym wywołaniem modelu, w tej samej transakcji i pod tym samym lockiem co rate limiting. Brak budżetu oznacza blokadę, a po jego wyczerpaniu tenant musi poczekać do kolejnego miesiąca albo na podniesienie limitu przez admina. 

Nawet z tym zabezpieczeniem budżet nie jest twardym limitem. Sprawdzamy go przed wywołaniem, a koszt odpowiedzi znamy dopiero po niej, więc ostatnia wiadomość przed wyczerpaniem budżetu może go nieco przekroczyć. Przy długich odpowiedziach lub agentach wykonujących wiele kroków ta różnica potrafi być spora, dlatego warto ograniczać `max_output_tokens` albo rezerwować szacowany koszt jeszcze przed wywołaniem. Do tego dochodzą rzeczy, których w demo nie ma, a które w praktyce szybko się pojawiają: alerty po przekroczeniu np. 80% budżetu, budżety per user czy okresy rozliczeniowe inne niż miesiąc kalendarzowy.

Sporo już się tego nagromadziło, a jeszcze nie dotarliśmy do kwestii związanych z resiliency i error handlingiem.

## Rate limiting, cool down, fallback
Prawidłowa implementacja rate limitingu jest bardzo ważna, szczególnie w feature'ach związanych z AI. Providerzy też narzucają swoje limity, więc jeśli pozwolimy jednemu z klientów z dużym budżetem intensywnie używać feature'a AI, może to skończyć się wyczerpaniem ogólnego limitu danego providera dla wszystkich tenantów. W związku z tym polecam wewnętrzną implementację rate limitingu, zarówno per tenant, jak i per user. Standardowe jednostki w przypadku integracji z LLM to TPM (tokens per minute) oraz RPM (requests per minute) i właśnie w tych jednostkach wyrażone są limity u providerów.

W demo limity liczone są w 60-sekundowym oknie bezpośrednio w Postgresie, dzięki czemu każda instancja API widzi te same liczby ([rate-limit.service.ts](src/backend/src/ai/limits/rate-limit.service.ts)). RPM to liczba wysłanych zapytań, a TPM to suma tokenów odpowiedzi zakończonych w danym oknie.

Sprawdzenie odbywa się w [chat.service.ts](src/backend/src/ai/chat/chat.service.ts) przed zapisem czegokolwiek i przed wywołaniem modelu, pod lockiem per tenant, żeby równoległe wiadomości jednego tenanta nie przeszły limitu jednocześnie.

Jeśli przekroczony zostanie limit u danego providera, dostaniemy zwrotkę 429, a odpowiedź powinna zawierać header `retry-after`. Jeśli czas oczekiwania na możliwość ponownego wywołania API jest długi, powinniśmy go zapisać i nie pozwalać wysyłać kolejnych requestów, dopóki wskazany czas nie minie.

W demo krótkie 429 (do `AI_PROVIDER_MAX_RETRY_WAIT_SECONDS`) obsługują wbudowane retry z SDK, a dłuższe od razu kończą się błędem dzięki `fetch` przekazanemu do klienta ([provider-errors.ts](src/backend/src/ai/providers/provider-errors.ts)).

Błąd zamieniany jest na `ProviderRateLimitedError`, a [reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts) zapisuje cool down modelu w tabeli `ai_model_cooldowns` ([model-cooldown.service.ts](src/backend/src/ai/limits/model-cooldown.service.ts)).

Kolejne wiadomości do tego modelu dostają `503 provider_busy` bez kolejnych wywoływań ([chat.service.ts](src/backend/src/ai/chat/chat.service.ts)).

Często stosowaną praktyką na błędy zwracane przez API modelu jest fallback na inny model, często innego providera. W tym przykładzie nie jest to zastosowane, ponieważ dotyczy on prostego chatu, w którym użytkownik sam wybiera, z którego modelu chce skorzystać. Niemniej nierzadko zdarzają się błędy typu transient, podyktowane ograniczoną dostępnością, które w systemach agentowych, gdzie nie chcemy przerwania pracy z takiego powodu, powinny zostać odpowiednio obsłużone. Właśnie chociażby fallbackiem do innego providera.

## Podsumowanie
Jak widzisz, nazbierało się tutaj sporo zagadnień, których obsłużenie w większości jest konieczne, aby zapewnić prawidłowe działanie. Przy bardziej złożonym systemie, gdzie istnieje wiele funkcjonalności oraz wsparcie dla wielu providerów, robi się z tego sporo utrzymania oraz zarządzania, a potencjalne błędy mogą okazać się kosztowne. Dlatego nie polecam implementować tych wymagań samodzielnie. LiteLLM jest sprawdzonym narzędziem open source, które rozwiązuje każdy z powyższych problemów. Działa jako gateway pomiędzy naszą aplikacją a providerami i zapewnia obsługę wszystkich wspomnianych wyżej wymagań. W następnym artykule pokażę, w jaki sposób go uruchomić, skonfigurować oraz zintegrować z istniejącą aplikacją.
