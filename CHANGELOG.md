# Changelog

Every push to `main` is built and tested; only tagged versions are published to phones.
Major versions bundle a set of features that are switched on together.


## v2.8.7
- Meeting cities are screened first with Aviasales' recent prices: only the 6 cheapest (plus cities you added) get the full live search, so a 22-city trip sends far fewer requests and is blocked less. Skipped cities are listed with Aviasales' rough price.
- Sources that didn't answer some requests are asked once more after a minute; what was already found is kept.
- A partial result says which sources answered and which didn't, and to search again in a few minutes.

## v2.8.6
- Searches made before signing in are recorded: with nobody signed in, an anonymous session logs the searches (no name or email). Signing up turns that session into the account, so its searches are the account's; signing in to an existing account notes the anonymous id on it. The admin's activity log shows "anonymous a1b2c3", or the person's email "(before signing in)".
- The daily rescue finds the account an anonymous search belongs to; with no account it is only counted for the admin.
- Anonymous sessions on Android also get Aviasales prices.
- A line on the start screen says searches are recorded anonymously.

## v2.8.5
- Bags for airlines without data: the screen says the cost can't be worked out (and which airlines are missing) instead of "no suitcase, $0", and offers no AI explanation for them.
- The AI explanation gets readable names and which airlines have no data, and an answer that quotes the data's field names is not shown.
- A flight with a stop says the bag is bought once for the whole ticket.
- Airline codes from Aviasales show by name (Air India, Thai, Emirates, Qatar and 30 more).
- The airline's own price leads: when Wizz Air or Ryanair prices the same flight as a search engine, its price is the one shown (e.g. $1,117 from Wizz instead of $918 from Google), with the other listed beside it.

## v2.8.4
- Wizz Air works again in web searches: currency rates came from api.frankfurter.app, which stopped answering browsers (Frankfurter moved to frankfurter.dev), so converting Wizz's fares failed and Wizz was switched off as "Failed to fetch". Rates now come from the new address, with a second free source as a fallback.

## v2.8.3
- Web searches across many meeting cities work again: the server's per-minute cap (40) was hit by a 22-city search, and the app took the server's "slow down" as Google, Ryanair and Aviasales refusing, so it found no route. The cap is now 240 a minute; on "slow down" the app waits and sends again; a moment when the server can't be reached is retried.
- A search that found nothing only because sources didn't answer keeps the earlier prices on screen, with a note to try again, instead of "no complete route".
- Every place box (trip wizard, trip settings) shows matches as you type, like the start screen; a tap fills the place. The phone's built-in list is gone everywhere.
- A country or region keeps its name: "Tel Aviv → Italy", and the box shows "Italy · country (…)" instead of airport codes.

## v2.8.2
- Search box with autocomplete: as you type (Hebrew or English), up to 6 matches appear under the box: countries, regions, cities and airports. One tap goes straight to the dates; Enter takes the first match. The phone's built-in list (which opened over the screen and found "Thessaloniki" for "Lon") is gone.
- Countries work: "Italy", "איטליה", "England", "ארה\"ב"... stand for the country's main airports (up to 6, so the search stays quick).
- Typing survives a screen update: a sync or search finishing while you type no longer takes the text box away, so the delete key keeps working.
- Android back button: closes what is open (account, feedback, tour), steps back in the trip wizard, returns from a trip to the start screen, and leaves the app from the start screen.
- The footer names all four price sources, Aviasales included.

## v2.8.1
- A source that is down no longer stalls the search: when a site answers "HTTP 503" or can't be reached a few times in a row, it is switched off for that search, waiting requests end at once, and its failure is listed once (a Wizz outage had kept a search going for over 4 minutes with a long list of the same error).
- Aviasales prices are found: one request per month of the trip's dates instead of one per day (Aviasales keeps the prices its users saw recently, so a single day was almost always empty). A code or date it doesn't know counts as no prices.
- Hebrew numbers agree with the noun: "שתי מזוודות", "שני נוסעים", "מזוודה אחת" instead of "שני מזוודות" or "1 מזוודות", in the app's text and in the AI's answers.
- Price ranges and date spans read in the right order in Hebrew ($70–$467, not $467–$70).

## v2.8.0
- A fourth source: Aviasales. Every search of a signed-in user (web and Android), the daily price watch and the daily check of failed searches now also ask Aviasales, which adds airlines and flights with a stop that the other sources miss (e.g. Tel Aviv → Basel). Its prices are what Aviasales users saw in the last 48 hours, so each one says so and links to the booking page to confirm.
- The Aviasales key stays on the server: the app asks the server, which adds it; it never reaches a phone or a browser. Only signed-in users, within the per-minute limit.
- Google: an error page from Google is no longer taken as "no flights"; it is retried and, if it stays, reported as a source that didn't answer, so the no-direct card offers Search again.
- Wizz Air: an expired session (401/403) is retried once with a new session, then reported as a refusal instead of an error.
- Sources toggle: Aviasales can be switched off like the others.
- Pipeline emails: an email for every finished pipeline run, passed or failed, with the version, build number and commit; the server's email test now says which version and build it tests.
- Tests: the Aviasales answer read into flights, its flights with a stop kept for the no-direct answer, and the server adding its own key (never one sent by the caller) and refusing every other address on that host.

## v2.7.0
- Bags for the whole holiday, not flight by flight: a suitcase flies on every flight of whoever carries it, so the app now chooses the suitcases themselves (how many, how heavy) so that every flight takes them, at the lowest total for the whole holiday. A 26 kg suitcase is ruled out when one of the flights is Ryanair (23 kg at most), and the screen says which airline sets the limit.
- Trips with a meeting city: travellers are entered group by group; each group packs together, and different groups never share a suitcase, even on the flights they share. Every flight of the best plan shows what each group buys on it.
- "Suitcases to take" per group, then "What to buy on each flight", the holiday total, and the saving against a separate suitcase per traveller.
- Tests: the holiday plan against a brute-force search of every suitcase set and every way to hand the suitcases out on every flight; the same suitcases on every flight; groups on shared flights; the workbench with the couple-via-London + family trip.

## v2.6.0
- New Bags tab: enter how many kg each traveller takes (and who wants a cabin trolley), and the app works out the cheapest way to buy the bags on each flight of the trip, by each airline's rules: weight tiers, bags per traveller, one-per-booking bags, extra weight, bag packs. "Share bags" lets the family pack together (one 32 kg bag is often cheaper than two 20 kg ones) and says how much it saves.
- Every price shows its source and the date it was checked; low-cost prices (Wizz Air, Ryanair, easyJet) are dynamic, so they show as a range with an estimate. Airlines with no data are named, never guessed; too much luggage for an airline's limits is said.
- Data: Wizz Air, Ryanair, easyJet, El Al, Israir and Arkia, in data/bags.json. The app reads the newest approved copy from the project, so rule updates reach users without a new version.
- Kept current: every Monday a check reads each airline's pages; unchanged rules get the new date, changed pages get a proposal from the AI that is accepted only if every number is on the page and the rules are sane (weights up to 32 kg, heavier never cheaper), and the admin is emailed to approve it. Rules not confirmed for 30 days are marked "may be out of date".
- "Explain with AI": the AI gets only this trip's airline rows and the computed plan, and its answer is shown only if every number in it comes from that data.
- Every search without a price now always answers: flights with a stop, airports nearby, which source didn't answer (with Search again), or nothing on these dates, with the links to check the sites by hand. A background check keeps the last alternatives.
- No more "no flights found" when there are flights. When "direct flights only" finds nothing, the trip screen says so ("No direct flights to Basel on these dates") and shows what the search found just outside it: how many flights with one stop and from what price, with one tap to show them, and direct flights to airports within about two hours (e.g. Basel → Zurich, Strasbourg, Karlsruhe), each with its price and "Add to the search".
- Regions by name: typing or picking "Black Forest", "Tuscany", "Dolomites", "Lake Garda", "Tyrol", "Swiss Alps" and more (in Hebrew too) searches every airport that serves the region. Plan with AI does the same and says which airports it chose.
- 14 more airports in the pickers (Stuttgart, Karlsruhe/Baden-Baden, Strasbourg, Innsbruck, Verona, Bolzano, Nuremberg, Memmingen and others).
- A code that isn't in the airport list gets a "check the code" note in the new-trip steps before the search runs.
- The admin's activity log says why a search had no price: "no flights (0 direct, 14 with a stop from $620; nearby ZRH $410)".
- Tests: flights with a stop and nearby airports when nothing is direct, no extra searches when there are direct flights or in background checks, regions, distances, and the whole flow on the workbench (Basel → Zurich offered, one tap brings the flights via Vienna).

- Tests: the bag plan against a brute-force search of every possible purchase, hand-checked cases per airline, the data's sanity, the weekly check's grounding, the AI grounding check, and the Bags tab end to end; every no-price case of a search; the Basel search on the live sites.

## v2.4.0
- Price drop emails, for the web app, iPhone and Android alike: on a trip's Price screen (or the last step of a new trip), "Email me when the price drops", checked once, twice or 3 times a day (around 07:40, 13:40 and 19:40 Israel time). The server checks and sends from the admin's Gmail; the first check sends a "now watching" email with the price, then only real drops do. No need to keep the phone on.
- Each email is in the trip's language, says the cheapest price and what dropped, links back to the trip and says how to stop.
- The admin's activity log shows every check and email under "Price alerts".
- Tests: who is emailed and when (first check, no change, a drop, the whole trip dropping, 1/2/3 times a day, past trips), and the switch on the Price screen.

## v2.3.1
- Plan with AI keeps the conversation: answering its questions continues with the same trip, the earlier messages and the details already filled in (and any edits made to the form), instead of starting a new trip from scratch. The exchange shows as a chat; "New trip with AI" starts over.
- The AI helper is easy to find: open on the start screen, and a "Rather say it in words?" row at the top of the trip form.
- A new account waiting for approval sees a clear note that AI opens once the admin approves it.
- Dates in the trip form show as DD/MM/YYYY on every phone (they followed the phone's format, e.g. 01/26/2027).
- The account menu draws above the start screen's sun; the app name stays on one line.

## v2.3.0
A new look, simple and clear: one question to start, three short steps, the price first.
- Start screen: "Where to?" with one search box, popular places, "Say it in words" (AI) and "Meet in the middle" (group trip), and my trips below.
- New trip in 3 steps: from where, when (one calendar, round trip or one way, flexible by 3 days) and who's flying; the search then runs by itself.
- Trip screen: the cheapest price at the top, the 3 best options as tickets, and only 3 tabs (Flights, Hotels, Price). "Edit" opens the full trip form.
- Hotels and Price explain what to do before the first search instead of showing $0.
- Calmer colours (navy, warm gold, sage), Rubik and Fredoka fonts with Hebrew, one set of line icons, bigger text and 48px buttons, dark mode included.
- Currency, language and the guided tour moved to the account menu; feedback stays at the top of the start screen.
- Update check also when the app returns to the front, and the update banner shows on every screen.

## v2.2.0
The app now also runs in any browser (iPhone, Android, computer), always the same version as the Android app.
- The app also runs in a browser at /app on the server. Searches go through the server's new search relay, which only serves signed-in, approved users, only reaches Google Flights, Wizz Air and Ryanair, and allows 40 requests a minute per person.
- Phase 0 test: every 2 hours a scheduled job runs 9 real searches through the relay and records the results on the probe-results branch, against the gate (Google and Ryanair 90%, Wizz 80% over 3 days).
- Guided tour (11 steps) that opens each screen and highlights its control; starts on the first web visit and can be replayed from the bottom of every screen.
- "Send feedback" at the top of every screen (and at the bottom): emailed to the admin and kept in the activity log (new "Feedback" filter).
- An email to the admin when a new user is waiting for approval (Resend free plan, to the admin only).
- New trips say their dates are only an example (a month ahead).
- The web app is published only with a release, together with the APK, so both are always the same version.
- New tests: relay rules on the server, the relay client, the tour and feedback on the workbench, the approval and feedback emails, and a deploy check that /app and the relay answer.

## v2.1.2
Ready for 10–20 people at once.
- Shared AI: when the main model is busy, a second model answers; each request uses fewer tokens; if both are busy, the message says how many seconds to wait.
- AI usage is counted exactly even when requests arrive at the same moment (no lost counts, the daily limit holds).
- Background checks: each phone gets its own minute, so phones on one home WiFi don't ask the airlines at the same moment.
- Google: at most 3 requests at once per phone, with one polite retry when Google says "too many requests".
- New load tests: 20 users on the AI server and 20 users on the database (real rules) at the same time.

## v2.1.1
- Edit a trip from the Edit button on its ticket, or the Edit trip tab; Save stays on screen while you scroll the form.
- One progress bar while searching (no floating copy on the Flights screen).

## v2.1.0
New, shorter screens.
- My trips: the home screen lists every trip as a ticket, with its best price, the change since the last check and the days left. Plan with AI is here too.
- Each trip has its own tabs: Flights (search first, then the 3 best options; everything else under "More"), Hotels (hotels per stop and the trip cost), Alerts (tracking and price history) and Trip (setup and sources).
- Group trips open on the route map, with the options and the timeline below it.

## v2.0.3
- Sign in with Google on the phone.
- If a sign-in fails, the message now includes the reason.
- Web admin: Download report (people, activity, error reports, builds) and a Releases and builds section.

## v2.0.2
Fix: phones can now reach the account database ("client is offline").
- The app routed every web request through Android's own networking, which broke the database connection. Flight searches, AI and update checks still use Android networking directly; the database now uses the normal connection.

## v2.0.1
Fix: on phones, accounts now reach the database.
- The Android app couldn't connect to the account database, so new people never appeared in the admin dashboard, the admin saw 0 users, and the activity log stayed empty. The app now uses a connection that works inside Android apps.
- If the account data can't be reached, the account card says why, with a Try again button, and the admin dashboard shows the error instead of an empty list.
- Web admin: a failed Google sign-in names the Firebase setting to fix.

## v2.0.0
Accounts and a personal app.
- Sign in with Google or with an email and password; the app is still fully usable without an account.
- Personal app once signed in: your own trips (create, change, delete, backed up to your account and restored on any phone), your language and currency, and a greeting. Trips made on the phone before signing in move into your account.
- Admin dashboard (admin only): every user with status, last visit, app version, trips, AI use today and in total, and reported errors; approve or block people and set each person's daily AI requests (5-200).
- Plan with AI and Smart routes use one shared AI server (free Groq model); nobody needs their own key. Approved people get a daily allowance, shown under each AI button.
- Downloads and update checks also come from the app's own server, with a download page for friends.
- Security: Firestore rules (each person sees only their own data), signed sign-in tokens checked by the AI server, all keys kept as server secrets.

## v1.0.0
Builds up to 31.
- Flight search across Google Flights, Wizz Air and Ryanair with free sources; direct flights only by default.
- Simple trips and trips where groups meet in a city on the way, with 3 options to choose from, a route map, a timeline and per-leg history.
- Hotels per stop (verified on two sites), trip cost, price tracking with background checks and alerts.
- Travel-app design, English and Hebrew, USD/EUR/ILS at the day's rate.
- Plan with AI and Smart routes (with your own key), search progress bar.
