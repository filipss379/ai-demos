Tytuł: Jak zaimplementować kontrolę zużycia i kosztów i dlaczego nie robić tego samodzielnie.


# Wstęp
Implementując integrację AI w produkcie jest szereg powtarzalnych wymagań, które właściwie zawsze muszą zostać spełnione. Niezależnie od tego czy budujemy prosty chat, RAG czy złożone systemy agentowe. Część z tych wymagań musi zostać spełnione od pierwszego dnia na produkcji, a innę przyjdą szybko wraz z odpowiednią skalą. Na wstępie wymieniłbym:
- Wsparcie dla różnych modeli i różnych providerów
- Śledzenie zużycia tokenów per tenant i per user
- Przeliczanie zużytych tokenów na realne koszty w zależności od modelu i providera
- Okresowe limity per tenant 
- Konfiguracja dostępnych modeli per tenant
- Rate limiting wyrażone w TPM (tokens per minute) i RPM (requests per minute)
- Fallback do innych modeli/providerów po błędach lub wyczerpaniu limitu danego provider'a.
- Cool down po przekroczeniu limitów u danego providera

W tym katalogu zawarte jest demo, które pokazuje przykładową implementacjing,ę poszczególnych z powyższych wymagań na prostym przykładzie chata z AI. W pliku README.md (ścieżka do readme w 26-12-01_usage-tracking z aktualnego pliku) znajduje się krótka instrukcja uruchomienia oraz opis co zawiera demo. Demo zawiera jedynie przykładową implementację i nie nadaje się do użycia produkcyjnego. Służy głównie do pokazania, że pisanie własnego kodu tak krytycznych wymagań jest lekko mówiąć średnim pomysłem i wielu miejscach może się okazać problematyczna ;).

Poniżej przejdę przez każdy punkt i postaram się rozwinąć każdy z nich pokazując przykładową implementację i potencjalne problemy. Na końcu krótko omówię popularne narzędzie open source, które rozwiązuje każde z powyższych problemów "out of the box" i (tutaj coś typu, że battle tested na produkcji).

# Konfiguracja dostępnych modeli i pricingu
Bazową rzeczą, od której należałoby zacząć to decyzja jakie modele, których providerów chcemy wspierać. Wymaga to dodawnia określonej konfiguracji, nawet jeśli nie chcemy wspierać konfiguracji dostępnych modeli per tenant. Sama minimalna wersja obejmuje dodanie listy modeli wraz z ceną, która obejmuje input, output, cache read i cache write. 
//przykładowe modele w demo dodawana są razem z migracją i tutaj pokazanie kawałków kodu i odniesienie do konrektnych plików.
Taka konfiguracja musi być stale utrzymywana i aktualizowana, ponieważ dostępne modele oraz ceny się zmieniają, co należy monitorować i być na bieżąco aby uniknąć niespodzianek w rachunkach i żeby dashboardy nie świeciły na czerwono. Nie wspominając już o tym, że zdarza się, że cena za 1M tokenów może różnić się w zależności od wielkości prompta/odpowiedzi, gdzie przykładem jest Haiku od Anthropica, czego nie ma w demo. Samo to jedno wymaganie może namieszać w implementacji modelu kosztów.

# Różne modele, różni providerzy, śledzenie kosztów
Mając konfigurację weźmy się za implementację komunikacji z różnymi providerami na przykładzie OpenAI i Anthropic. W demo przykładowa implementacja znajduje się w chat.service, gdzie następuje wywołanie metod api poszczególnych providerów ukryte za wspólną abstrakcją i obejmuje przykład prostego chata. API każdego z nich nieco się różni i dla każdego użyte zostało dedykowane SDK. Podstawowym problemem jest tutaj to, że każde API wystawia nieco inne kontrakty i wymaga dostosowanej implementacji.

// tutaj snippet kodu i przekierowanie do poszczególnych plików. W szczególności, że inaczej są zliczane tokeny.

Ważne jest aby przy częściowych odpowiedziach od modelu także zapisywać i odpowiedź i zużyte tokeny. Provider za to skasuje. Przy 2 providerach i przykładzie tylko chat streamingu to jeszcze nie jest wielki narzut, ale jak rozszerzymy listę wspieranych providerów oraz dołożymy kolejne funkcjonalności np embedding, multimodalność, pliki, agentów, batch processing czy fine tuning, to codebase szybko zacznie puchnąć. Bycie na biężąco z API każdego provider'a, nadążanie za zmianami, aktualizacje czy utrzymywanie wspólnej abstrakcji to już spore wyzwanie. 

Śledzenie i zapisywanie tokenów to tylko jedna część. Zostaje jeszcze przeliczanie tokenów na realne koszty. Polecam robić to asynchronicznie. W przykładzie jest to background job, który wyciąga nieprzetworzone wiadomości od modelu wraz z zużytymi tokenami i na podstawie cen aktualizuje zużycie oraz oznacza wiadomości jako przetworzone w jednej transkacji. Zapisywanie użycia przy każdej wiadomości pozwala na ponowne przeliczenie kosztów w przypadku bugu w algorytmie lub pricingu. (dobrze byłoby mieć wsparcie dla historii cen właśnie na potrzeby przeliczenia kosztów wstecz). Na potrzeby pokazania zużycia jest prosta projekcja zużycia w USD w danym miesiącu, która w dowolnym momencie może zostać wygenerowana ponownie w momencie wystąpienia wspomnianych błędów.

// snippety kodu przetwarzania

Sporo już się tego nagromadziło, a jeszcze nie dotarliśmy do kwestii związanych z resiliency i error handlingiem. 

# Rate limiting, cool down, fallback
Prawidłowa implementacja rate limitingu jest bardzo ważna, szczególnie w feature'ach związanych z AI. Providerzy też narzucają swoje limitu, także jeśli pozwolimy jednemu z klientów z dużym budżetem intesywnie używać feature'a AI, to może skończyć się wyczerpaniem ogólnego limitu danego provider'a dla wszystkich tenantów. W związku z tym polecam implementację rate limitu wewnętrznie, zarówno per tenant jak i per user. Standardowe jednostki w przypadku integracji z LLM to TPM (tokens per minute) oraz RPM (requests per minute) i w tych jednostkach wyrażone są limity u provider'ow. 

Przykłady kodu:
// snippety i ścieżki do przykładu

Jeśli przekroczony zostanie limit u danego providera dostaniemy zwrotkę 429, odpowiedź zawierać powinna header retry after, a czas oczekiwania na możliwośc ponownego wywołania api jest długi powinniśmy zapisać i nie pozwalać wysyłać kolejnych requestów dopóki wskazany czas nie minie. 


// snippety i ścieżki do przykładu

Często stosowaną praktyką na błędy zwracane przez API modelu jest fallback na inny model, często innego provider'a. W tym przykładzie nie jest to zastosowane, ponieważ dotyczy to prostego chatu, gdzie użytkownik sam wybiera, którego modelu chce użyć. Niemniej nierzadko zdarzają się błędy typu transient podyktowane ograniczoną dostępnością, które w systemach agentowych, gdzie nie chcemy przerwania pracy z takiego powodu powinny zostać odpowiednio obsłużone. Właśnie chociażby fallbackiem do innego providera.

# Podsumowanie
Jak widzisz nazbierało się tutaj sporo zagadnień, których obsłużenie w większości jest konieczne, aby zapewnić prawidłowe działanie. Przy bardziej złożonym systemie, gdzie istnieje wiele funkcjonalności oraz wsparcie dla wielu providerów robi się z tego sporo utrzymania oraz zarządzania, a potencjalne błędy mogą okazać się kosztowne. Dlatego nie polecam implementować tych wymagań samodzielnie. LiteLLM jest sprawdzonym narzędziem open source, które rozwiązuje każde z powyższych problemów. Działa jako gateway pomiędzy naszą aplikacją, który zapewnia obsługę wszytkich wspomnianych wyżej wymagań. W nastpęnym artykule pokażę w jaki sposób to uruchomić, skonfigurować oraz zintegrować z istniejącą aplikacją.