# Nie pisz własnego gateway do AI. Kontrola zużycia i kosztów z LiteLLM.

## Wstęp
W [poprzednim artykule](../26-12-01_usage-tracking/article.md) przeszliśmy przez listę wymagań, które pojawiają się w każdej poważniejszej integracji z AI: wiele modeli i providerów, śledzenie tokenów per tenant i per user, przeliczanie ich na koszty, budżety, rate limiting, fallbacki i cool down. Pokazałem, jak wygląda ich własnoręczna implementacja i dlaczego robienie tego samemu jest, lekko mówiąc, średnim pomysłem. Zakończyłem obietnicą, że pokażę, jak to samo załatwić gotowym narzędziem. No to czas ją spełnić ;).

W tym katalogu znajdziesz to samo demo chata co poprzednio, ale z jedną fundamentalną różnicą: aplikacja nie liczy już nic. Nie ma tabel z cenami, joba przeliczającego koszty, własnego rate limitera ani tabeli z cooldownami. Zostały tylko konwersacje i wiadomości, a całą resztę robi [LiteLLM](https://docs.litellm.ai) stojący pomiędzy aplikacją a providerami. Krótka instrukcja uruchomienia i opis demo są w [README.md](README.md).

Zanim przejdziemy dalej, dwie uwagi techniczne:
- Screeny pochodzą z demo uruchomionego w trybie fake ([config.fake.yaml](litellm/config.fake.yaml)). Żaden provider nie jest wtedy wywoływany, a modele odpowiadają ustalonym tekstem, ale tokeny i koszty są liczone tak jak przy prawdziwych odpowiedziach. Dzięki temu każdy może to odpalić bez kluczy API i dostać dokładnie to samo. Dodatkowo Claude Sonnet 5.5 zawsze kończy się tam błędem 429, żeby można było pokazać fallback i cool down.
- LiteLLM wyświetla w panelu czerwony baner z ostrzeżeniem, że włączone jest logowanie hasłem z env. Na screenach go ukryłem, żeby nie zaśmiecał obrazka.
  
Całość wygląda tak: UI rozmawia z backendem, backend z LiteLLM przez jedno SDK (OpenAI), a LiteLLM z OpenAI, Anthropic i innymi providerami. LiteLLM trzyma swój stan w Postgresie (osobna baza i osobny użytkownik na tym samym serwerze co baza aplikacji) oraz w Redisie. Dalej pójdę po kolei tymi samymi punktami co w pierwszym artykule i pokażę, gdzie dany problem jest rozwiązany, jak to skonfigurować w panelu oraz gdzie leży ta sama konfiguracja jako kod albo API.

## Uruchomienie: kilka kontenerów zamiast tysiąca linii kodu
Całą infrastrukturę opisuje [docker-compose.yml](docker-compose.yml). Oprócz bazy, backendu i UI pojawiają się trzy nowe elementy:
- `litellm`: sam proxy, w przypiętej wersji obrazu (wersja jest w [.env.example](.env.example)). Przy starcie sam robi migracje swojej bazy.
- `redis`: współdzielony stan LiteLLM, czyli liczniki rate limitów, cooldowny i bufor zapisu zużycia. To dzięki niemu kilka instancji proxy widzi te same liczby.
- Dwa kontenery do konfiguracji. Pierwszy tworzy bazę i rolę dla LiteLLM, jeśli ich nie ma ([create-database.sh](litellm/scripts/create-database.sh)), a drugi zakłada demo tenanta i domyślne limity użytkowników ([setup-demo-team.sh](litellm/scripts/setup-demo-team.sh)). Oba są idempotentne, więc można je puszczać przy każdym starcie bez obaw, że coś nadpiszą.

Wszystko startujemy jednym poleceniem z [Makefile](Makefile), a po zmianie plików konfiguracyjnych wystarczy jedno krótkie polecenie, które restartuje samo LiteLLM (opis w [README.md](README.md)). Sekrety (klucz master, sól do szyfrowania poświadczeń, klucze providerów) idą przez zmienne środowiskowe, a wartości demo są w [.env.example](.env.example).

## Konfiguracja dostępnych modeli i pricingu
W poprzednim przykładzie sami musieliśmy utrzymyć listę dostępnych modeli wraz z cenami oraz admin API do ich aktualizowania. Tutaj to wszystko zastępuje jedna sekcja pliku [litellm/config.yaml](litellm/config.yaml). Każdy wpis to publiczna nazwa modelu (tę wysyła aplikacja), miejsce, do którego trafia request (provider i jego klucz z env) oraz opcjonalnie własne limity RPM/TPM danego deploymentu.

Cen w ogóle tam nie ma. LiteLLM ma wbudowaną mapę cen modeli (z cenami za input, output, cache read i cache write), którą aktualizuje z każdą wersją, i to z niej liczy koszt każdego requestu. Własne ceny w `model_info` ustawia się tylko dla modelu, którego w mapie nie ma (np. self-hosted albo nowszy niż nasza wersja LiteLLM). 

![Model Management: modele zdefiniowane w configu, z cenami z wbudowanej mapy LiteLLM](images/01-model-management.png)

*Model Management. Modele z config.yaml mają w kolumnie "Created By" wpis "Defined in config" i nie da się ich edytować z UI.*

Tu jest pierwsza ważna decyzja: gdzie trzymać modele. Masz dwie drogi i obie działają naraz. Modele z pliku są tylko do odczytu w panelu, więc zmiana idzie przez commit i review jak każda inna zmiana w repo. Modele dodane z panelu (zakładka Add Model) lądują w bazie LiteLLM, a ich poświadczenia są szyfrowane. Ja zostałbym przy config as code, a panel zostawił do analityki.

![Add Model: dodawanie modelu z poziomu panelu](images/02-add-model.png)

*Add Model: ta sama konfiguracja, ale klikana. Model trafia do bazy LiteLLM, a nie do pliku.*

## Modele per tenant
Pamiętasz konfigurację modeli per tenant i sprawdzanie dostępu przy każdej wiadomości? W LiteLLM tenant to po prostu **team**, a jako `team_id` używam dokładnie tego samego identyfikatora, który ma tenant w aplikacji. Team ma listę dozwolonych modeli i LiteLLM odrzuca każdy request z modelem spoza niej. Nie musimy już niczego sprawdzać samodzielnie, a ktoś, kto wyśle request z dowolnym `modelId`, i tak dostanie błąd.

![Team: przegląd z budżetem, limitami i modelami](images/03-team-overview.png)

*Strona teamu (Teams → Demo tenant → Overview). Budżet, limity RPM/TPM, lista modeli i klucze w jednym miejscu.*

Team można stworzyć na trzy sposoby:
- **Panel.** Teams → Create Team i wypełniasz formularz: nazwa, modele, budżet w USD, okres resetu budżetu, limity TPM i RPM.
- **API.** Te same pola przyjmuje endpoint `/team/new`. Dokładne wywołania (tworzenie, aktualizacja, blokowanie teamu) są w sekcji "Admin tasks" w [README.md](README.md).

![Create Team: formularz tworzenia teamu](images/04-create-team.png)

*Create Team wypełniony przykładowymi danymi (bez zapisu). Zwróć uwagę na "Premium feature" przy budżetach per model: to funkcja płatnej wersji.*

![Swagger LiteLLM: endpoint /team/new](images/19-swagger-team-new.png)

*To samo przez API. Swagger pod głównym adresem opisuje wszystkie pola.*

Po stronie aplikacji jest tylko jedno miejsce, które o tym wie. Użytkownik danego tenanta widzi tylko te modele, które zwracane są z LiteLLM ([litellm-chat.service.ts](src/backend/src/ai/litellm/litellm-chat.service.ts)). Gdyby mimo to ktoś próbował użyć modelu spoza listy, [litellm-errors.ts](src/backend/src/ai/litellm/litellm-errors.ts) zmapuje odpowiedź LiteLLM na czytelny błąd `model_unavailable`. Tenant, który nie ma teamu w LiteLLM, dostaje `ai_not_enabled` ([tenant-keys.service.ts](src/backend/src/ai/litellm/tenant-keys.service.ts)).

## Różne modele, różni providerzy, jedno SDK
To jest ten moment, w którym najbardziej widać różnicę względem poprzedniego demo. Tam były dwa providery, dwa SDK, dwie implementacje streamingu i osobna normalizacja zużycia, bo OpenAI wlicza tokeny z cache do `input_tokens`, a Anthropic nie, i raportuje zużycie w innym miejscu odpowiedzi.

Tutaj aplikacja ma jednego klienta: SDK OpenAI skierowane na adres LiteLLM ([litellm-chat.service.ts](src/backend/src/ai/litellm/litellm-chat.service.ts)). Niezależnie od tego, czy odpowiada GPT czy Claude, request, strumień i zużycie wyglądają tak samo, a LiteLLM tłumaczy to w obie strony. Dodanie kolejnego providera sprowadza się do dopisania wpisu w `config.yaml`. Embeddingi, batch czy inne endpointy też działają przez ten sam adres i jeden klucz.

Dwie rzeczy w tym pliku warto zauważyć. Po pierwsze, w wywołaniu wyłączone są retry po stronie SDK, bo retry, timeouty i fallbacki są od teraz sprawą LiteLLM. Po drugie, aplikacja przekazuje kontekst, po którym LiteLLM potem agreguje zużycie: identyfikator użytkownika, tagi (funkcja, tenant) oraz identyfikator sesji, którym jest id konwersacji.

### Kto za co płaci: klucz, user i tagi
Tu jest najważniejsza decyzja projektowa, więc rozwinę ją trochę dokładniej.
- **Tenant = team + jeden klucz service account.** Na potrzeby demo przy pierwszym requeście tenanta backend (z kluczem master) tworzy w LiteLLM klucz należący do teamu, a nie do żadnego użytkownika, i zapisuje go u siebie ([tenant-keys.service.ts](src/backend/src/ai/litellm/tenant-keys.service.ts), wywołanie API w [litellm-admin.service.ts](src/backend/src/ai/litellm/litellm-admin.service.ts)). Dzięki temu budżet i limity teamu działają dla wszystkich jego użytkowników.
- **User = end user (customer) w LiteLLM, bez własnego klucza.** Backend przekazuje id użytkownika w polu `user` każdego requestu. LiteLLM zapisuje na niego zużycie i stosuje jego limity. Nie trzeba zakładać kluczy per osoba, co przy większej liczbie użytkowników byłoby problematyczne w zarzadzaniu.
- **Tagi i sesja.** Nagłówki z tagami (`chat` i `tenant:<id>`) oraz id sesji pozwalają potem rozbić koszty per funkcja, per tenant i per konwersacja.

Uważaj na jedno: end userzy są w LiteLLM globalni, nie per team, więc id użytkowników muszą być unikalne w całym systemie (stąd UUID-y).

![Virtual Keys: klucz service account tenanta](images/05-virtual-keys.png)

*Virtual Keys. Klucz tenanta ma alias z id teamu, nie ma właściciela i jest przypięty do teamu.*

![Szczegóły klucza: ile jeszcze można wydać](images/06-key-detail.png)

*Strona klucza pokazuje wydatki i to, ile zostało do wyczerpania budżetu teamu, na którym klucz stoi.*

### Śledzenie zużycia i kosztów
W poprzednim demo był job, który wyciągał nieprzetworzone wiadomości, przeliczał je na USD i w jednej transakcji aktualizował miesięczne sumy. W LiteLLM koszt jest liczony **w momencie wywołania** dla każdego requestu i dopisywany do klucza, użytkownika, teamu i end usera. Zapisy zużycia są buforowane w Redisie i wrzucane do Postgresa partiami (opcja `use_redis_transaction_buffer` w [config.yaml](litellm/config.yaml)), tak żeby kilka instancji proxy nie gubiło sobie nawzajem aktualizacji. To dokładnie ten problem, który wcześniej rozwiązywałem lockiem i transakcją.

Aplikacja nie przelicza niczego. Zapisuje tylko to, co zwrócił LiteLLM w ostatnim chunku strumienia ([reply-runner.service.ts](src/backend/src/ai/chat/reply-runner.service.ts)), oraz dwa identyfikatory z nagłówków odpowiedzi: id wywołania w logach LiteLLM i nazwę modelu, który faktycznie odpowiedział ([chat.service.ts](src/backend/src/ai/chat/chat.service.ts)). Jeśli odpowiedź została przerwana i zużycia nie ma, wiadomość dostaje flagę `usage_missing`, a źródłem prawdy jest log po stronie LiteLLM, a nie nasze szacowanie.

Co do wglądu w dane, panel ma kilka widoków (strona Usage, wybór w pierwszym polu):
- **Team Usage:** wydatki, requesty i tokeny per tenant.
- **Customer Usage:** to samo per użytkownik aplikacji, czyli end user, z rozbiciem na modele.
- **Tag Usage:** per tag, więc per funkcja (`chat`) i per tenant (`tenant:<id>`).

Wszystko da się wyeksportować do CSV. Mała pułapka: widoki "User Activity" i "Spend Per User Within Team" liczą tylko użytkowników wewnętrznych LiteLLM, więc użytkownicy aplikacji wyświetlają się tam jako "(no user)". Do ich zużycia służy Customer Usage.

![Usage: widok Team Usage](images/08-usage-team.png)

*Usage → Team Usage: wydatki, liczba requestów (w tym nieudanych) i tokeny, rozbite po modelach.*

![Usage: widok Customer Usage](images/09-usage-customer.png)

*Usage → Customer Usage: wydatki per użytkownik aplikacji. Cztery UUID-y to użytkownicy demo.*

![Usage: widok Tag Usage](images/10-usage-tag.png)

*Usage → Tag Usage: koszty per tag, w tym `chat` i `tenant:<id>`.*

Poza agregatami są jeszcze logi: każdy request z modelem, deploymentem, tokenami, kosztem, opóźnieniem, statusem, kluczem, teamem i end userem. Prompty i odpowiedzi nie są domyślnie zapisywane (ustawione w [config.yaml](litellm/config.yaml)), a logi są trzymane przez 90 dni. Jeśli potrzebujesz zapytań, których panel nie ma, w [README.md](README.md) jest przykład SQL-a na bazie LiteLLM i lista tabel, w których leżą logi i agregaty.

![Logs: lista requestów, w tym odrzuconych](images/11-logs.png)

*Logs. Trzy czerwone wpisy na górze to requesty odrzucone przez limit użytkownika, o którym za chwilę.*

![Logs: szczegóły jednego requestu](images/12-log-detail.png)

*Szczegóły requestu: model, który odpowiedział, tokeny, koszt, czasy i tagi. Id wywołania z nagłówka odpowiedzi to ten sam, który zapisujemy przy wiadomości w aplikacji.*

## Budżet per tenant
W poprzednim demo budżet był zarządzany przez nas. Teraz w pełni śledzi to LiteLLM. W praktyce to dwa pola teamu: maksymalny budżet w USD i okres, po którym się resetuje (np. miesiąc kalendarzowy). Reset robi LiteLLM sam. To samo można ustawić per klucz albo per end user, a w panelu na stronie Budgets tworzy się reużywalne "rekordy budżetów" przypisywane do użytkowników. Budżety per model i część funkcji zarządzania są dostępne tylko w wersji Enterprise.

Po przekroczeniu budżetu LiteLLM odrzuca request, a [litellm-errors.ts](src/backend/src/ai/litellm/litellm-errors.ts) zamienia to w błąd `spending_limit_exceeded` z komunikatem dla użytkownika. Użytkownik w UI widzi tylko procenty, a odczyt budżetu teamu jest zrobiony w kontrolerze czatu ([chat.controller.ts](src/backend/src/ai/chat/chat.controller.ts)).

![Chat: wyczerpany budżet teamu](images/17-chat-budget.png)

*Budżet teamu wyczerpany. Pasek zrobił się czerwony, a wiadomość została odrzucona zanim cokolwiek zapisaliśmy.*

Niestety ten sam haczyk co wcześniej: budżet jest sprawdzany przed wywołaniem, a koszt znamy dopiero po odpowiedzi, więc ostatnia wiadomość może go lekko przekroczyć. LiteLLM tego nie zmienia, więc nadal warto ograniczać `max_output_tokens` (w demo robi to aplikacja). Za to dostajemy rzeczy, które wcześniej zostawiłem jako "do zrobienia": miękki budżet (`soft_budget`) i alerty po przekroczeniu progu, np. 80%, wysyłane na Slacka lub mailem. W demo alertów nie konfigurowałem, ale są w panelu w sekcji Alerts.

## Rate limiting
Wcześniej własny sliding window w Postgresie, lock per tenant i osobne tabele. Teraz limity RPM i TPM to po prostu pola:
- **Per team.** Te same pola co w formularzu tworzenia teamu (widać je na screenach wyżej).
- **Per użytkownik.** Domyślne limity każdego użytkownika to rekord budżetu `per-user-default` (tylko RPM/TPM, bez limitu w USD), który LiteLLM przypina do każdego end usera dzięki ustawieniu `max_end_user_budget_id` w [config.yaml](litellm/config.yaml). Rekord tworzy [setup-demo-team.sh](litellm/scripts/setup-demo-team.sh). Dla jednego użytkownika można utworzyć inny rekord (np. "power user" z wyższymi limitami) i go przypisać.
- **Per klucz i per model**, jeśli ich potrzebujesz.
- **Per deployment u providera.** Pola `rpm` i `tpm` w deploymencie w `config.yaml` opisują limity per provider, a router omija deployment, gdy zbliża się limit, zanim dostaniemy od providera 429.

Użycie leżą w Redisie, więc działają poprawnie przy wielu instancjach. Odpowiedź 429 zawiera nagłówki `retry-after` i `x-ratelimit-*`, które backend mapuje na własny błąd z czasem oczekiwania ([litellm-errors.ts](src/backend/src/ai/litellm/litellm-errors.ts)).

![Budgets: domyślne limity użytkownika](images/07-budgets.png)

*Budgets: rekord `per-user-default` z limitami 100 000 TPM i 10 RPM, bez limitu w USD.*

![Chat: limit użytkownika](images/16-chat-rate-limit.png)

*Jedenasty request w ciągu minuty od tego samego użytkownika. Inny użytkownik tego samego teamu może dalej pisać.*

## Rate limity providerów, cooldown i fallback
Ostatnia część, bolesna przy własnej implementacji: co robić, gdy provider mówi nie. Całość jest opisana w sekcji `router_settings` pliku [config.yaml](litellm/config.yaml) i obejmuje:
- **Retry.** Liczba ponowień nieudanego wywołania na tej samej grupie modeli (inne deploymenty w pierwszej kolejności), z opóźnieniem i globalnym timeoutem.
- **Cooldown.** Deployment, który zwraca błąd określoną liczbę razy w ciągu minuty (albo odpowie 429), jest pomijany przez określony czas przez wszystkie instancje proxy, bo stan leży w Redisie. Jeśli provider podał `Retry-After`, ma on pierwszeństwo. To zastępuje tabelę `ai_model_cooldowns` i cały kod parsujący nagłówki.
- **Fallback.** Gdy model zawiedzie po wszystkich ponowieniach, ten sam request trafia do następnego modelu z listy. W demo Sonnet ma fallback na GPT-6.2 Sol i odwrotnie, a tańsze modele na siebie nawzajem. Jest też osobny fallback na większe okno kontekstu, dla promptów, które nie mieszczą się w oknie modelu. Fallback działa tylko na modele, których wywołujący może używać, więc nie da się nim obejść ograniczeń teamu.

![Router Settings: cooldown i retry z configu](images/13-router-settings.png)

*Settings → Router Settings. Ustawienia z pliku mają plakietkę "config.yaml" i są zablokowane w panelu.*

![Router Settings: fallbacki](images/14-router-fallbacks.png)

*Zakładka Fallbacks: pary modeli zdefiniowane w configu. Można je też zmieniać z panelu i API, ale ja trzymam je w pliku.*

W trybie fake ([config.fake.yaml](litellm/config.fake.yaml)) Sonnet zawsze odpowiada błędem rate limit, więc fallback widać na pierwszej wiadomości. Aplikacja dowiaduje się o nim z nagłówka odpowiedzi z nazwą modelu, który odpowiedział, i pokazuje w UI plakietkę "answered by ...".

![Chat: odpowiedź po fallbacku](images/15-chat-fallback.png)

*Wybrany claude-sonnet-5-5, a odpowiedział gpt-6.2-sol. Użytkownik dostał odpowiedź, a nie błąd 429.*

Zwróć uwagę, ile kodu po stronie aplikacji to jest. Dokładnie zero. W [litellm-errors.ts](src/backend/src/ai/litellm/litellm-errors.ts) jest tylko obsługa sytuacji, w której fallbacki też się wyczerpały (wtedy użytkownik dostaje komunikat, że model jest zajęty). To jest ten sam fragment, który w pierwszym demo musiałem wydzielać do `ProviderRateLimitedError`, serwisu cooldownów i osobnej tabeli.

## Administracja: panel, API czy config
Jedna z największych zalet to różne sposoby konfiguracji tej samej rzeczy. Ściąga, gdzie co leży:

| Co | Jako kod / skrypt | Panel | API |
|---|---|---|---|
| Modele | [config.yaml](litellm/config.yaml) | Model Management | tak |
| Ceny | wbudowana mapa LiteLLM (`model_info` tylko dla modeli spoza niej) | Cost Tracking (rabaty, marża) | tak |
| Retry, cooldown, fallbacki | [config.yaml](litellm/config.yaml) | Router Settings | tak |
| Teamy (tenanci): modele, budżet, limity | [setup-demo-team.sh](litellm/scripts/setup-demo-team.sh) | Teams | `/team/new`, `/team/update`, `/team/block` |
| Domyślne limity użytkowników | [setup-demo-team.sh](litellm/scripts/setup-demo-team.sh) i `max_end_user_budget_id` w configu | Budgets | `/budget/new`, `/budget/update` |
| Klucze | tworzone przez backend ([tenant-keys.service.ts](src/backend/src/ai/litellm/tenant-keys.service.ts)) | Virtual Keys | `/key/service-account/generate` |
| Baza i rola LiteLLM | [create-database.sh](litellm/scripts/create-database.sh) | nie dotyczy | nie dotyczy |
| Usage i logi | retencja w [config.yaml](litellm/config.yaml) | Usage, Logs | `/team/info`, `/customer/info`, `/spend/logs` |

Przykłady wywołań API (tworzenie klucza, teamu, blokowanie użytkownika, zmiana limitów) są w sekcji "Admin tasks" w [README.md](README.md).

Do panelu loguje się wbudowany admin z env albo kluczem master. Dodatkowych adminów zapraszasz z poziomu Internal Users (rola Admin albo Admin Viewer tylko do odczytu), a LiteLLM generuje link zaproszeniowy, który zaproszony otwiera i ustawia hasło. Admin per tenant, który zarządza tylko kluczami swojego teamu, to funkcja Enterprise według dokumentacji LiteLLM.

![Invite User: zapraszanie dodatkowych adminów](images/18-invite-user.png)

*Internal Users → Invite User. Ta sama operacja jest dostępna w API.*

## Co z tego nie wynika (czyli uczciwe minusy)
Nie będę udawał, że to magia i nic nie kosztuje:
- **Nowa infrastruktura do utrzymania.** LiteLLM, jego baza i Redis. Do tego pilnowanie aktualizacji samego proxy, bo to narzędzie, które stoi na ścieżce każdego requestu do AI.
- **Część funkcji jest płatna.** Budżety per model, admini per team, automatyczna rotacja kluczy czy logowanie przez JWT to Enterprise. W demo celowo ich nie używam. Z tego samego powodu nie używam kluczy per użytkownik ani Customer Management, który w wersji darmowej ma niewielkie limity.
- **Rzeczy, których w demo nie ma:** alerty na Slacka i mail, SSO, guardrails, cache odpowiedzi (Redis jest gotowy, a cache domyślnie wyłączony), Prometheus i OpenTelemetry. Klucze tenantów są w bazie aplikacji w jawnej postaci. Na produkcji szyfrujesz je albo trzymasz w secret store.
- **Aplikacja nadal odpowiada za swoje.** Konwersacje, tożsamość użytkownika i tenanta, mapowanie ich na LiteLLM oraz pokazywanie błędów i procentów budżetu.

## Podsumowanie
Porównaj sobie oba katalogi. W pierwszym demo każde z ośmiu wymagań z listy z początku poprzedniego artykułu było kawałkiem własnego kodu, tabelą albo jobem, który ktoś musi utrzymywać, testować i poprawiać, gdy provider zmieni API. W drugim jest to konfiguracja: jeden plik YAML z modelami i routerem, skrypt zakładający team i kilka ustawień w panelu. Aplikacja zeszła do roli cienkiego klienta, który wysyła request z odpowiednim kluczem i identyfikatorem użytkownika, a resztę załatwia gateway.

Czy to znaczy, że LiteLLM jest odpowiedzią na wszystko? Nie. Dokłada nowy element do infrastruktury, ma płatne funkcje i trzeba rozumieć, jak liczy koszty i limity. Ale w porównaniu z pisaniem tego samemu, a potem gonieniem zmian w API providerów i cenach, jest to zdecydowanie lepszy deal. Jeśli budujesz cokolwiek więcej niż prosty chat, zacznij od gatewaya, a nie od własnych tabel z cenami ;).
