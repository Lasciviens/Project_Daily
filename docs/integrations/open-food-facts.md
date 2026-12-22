# Open Food Facts

Checked: 22.12.2026 against OFF's own API docs (`docs/api/index.md` → versions, rate limits, authentication, search; `docs/api/ref-api-and-product-schema-change-log.md`; both on the main branch of github.com/openfoodfacts/openfoodfacts-server) and one live product read each on `/api/v2` and `/api/v3.6` (code `3329770077003`), sent with a generic client name — the Log's first entry. The searches were last run live on 03.11.2026 ("skyr" on `/api/v2/search` and `/cgi/search.pl`, "peanut butter" on `/cgi/search.pl`, with `docs/api/ref/api.yaml` → search) and 24.11.2026 ("cottage cheese"); not run again on 22.12.2026.

Open Food Facts (OFF) is a free, open product database. The browser reads it directly for two things: a scanned barcode → one product, and the online name search in Log food and Food → Ingredients (`OnlineFoodSearch`, shown after Kassalapp's Norwegian results).

## How we authenticate
No key and no account: every request is anonymous. OFF's answers are CORS-open (`access-control-allow-origin: *` — the header that lets a page on another site, here GitHub Pages, read the answer), so no edge function sits in between. Requests send `User-Agent: LascisBoard/1.0 (personal food tracker)`, as OFF asks (a browser may leave it out).

## Endpoints we call
| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET https://world.openfoodfacts.org/api/v2/product/<barcode>.json?fields=…` | `openFoodFactsApi.lookupBarcode` | a scanned or typed barcode | 15 product reads / min per IP |
| `GET https://world.openfoodfacts.org/cgi/search.pl?search_terms=<words>&search_simple=1&action=process&json=1&fields=…&page_size=50&sort_by=popularity_key` | `openFoodFactsApi.searchFoodsByName` | the Search button of `OnlineFoodSearch` (never search-as-you-type) | 10 searches / min per IP; 503 under load |

**API versions** (OFF's docs, 22.12.2026): v3 is "Current — recommended for all new integrations" (latest v3.6); **v2, which the barcode lookup uses, is "Deprecated — still supported for backward compatibility"**, with no end date given; word search exists only as the legacy `/cgi/search.pl` ("Full-text search … Legacy `/cgi/search.pl` only" for v2, "Not available" for v3, pointing to Search-a-licious). Both of our calls still answer as documented below; moving the barcode lookup to v3 is not a change of address alone (the trap "v3 answers in another shape").

The Scriptable food logger (`docs/scriptable-food-logger.md`) calls the same `/cgi/search.pl` form from the iPhone.

**Ask AI's `find_food`** (24.11.2026, `supabase/claude-src/food-lookup.ts`) calls the same two endpoints from the `claude` function: `/cgi/search.pl` with `search_terms`, `search_simple=1`, `action=process`, `json=1`, `fields=code,product_name,product_name_en,brands,nutriments`, `page_size=30` (a URLSearchParams value each; the model's words go only into `search_terms`), and `/api/v2/product/<code>.json` for the ref `off:<code>` a proposal takes (8–14 digits as checked). The same User-Agent, 4 s, 2 MB read as a stream, redirects refused. It keeps a product only with `energy-kcal_100g` (else `energy_100g` ÷ 4.184), `proteins_100g`, `carbohydrates_100g` and `fat_100g` all present and inside what a food can hold (energy 0–950 kcal, each macro 0–100 g, together ≤ 105 g), its names and brand holding every typed word (the same word check, `foodHasEveryWord` = `containsEveryWord`, compared by `verify-claude-chat` §18). The shape was checked live on 24.11.2026 for "cottage cheese" (search) and one product by code: the fields above as listed below. A 503 or 429 is "busy right now", never retried by the tool.

## Fields we read and write
| Field | Shape seen (03.11.2026) | Where it goes |
|---|---|---|
| `products[]` (search), `product` + `status` (barcode) | an array of objects; one object, `status: 0` = not found | one `BarcodeProduct` each |
| `code` | `"3329770077003"` (a string) | `code` |
| `product_name_en`, `product_name` | `"Skyr nature 0%"`; either may be missing or `""` | `name`: English first, then the main name, then the brand |
| `brands` | one comma-separated string: `"Milky Food Professional, SODIPOL"` | `brand` |
| `nutriments["energy-kcal_100g"]` (else `energy_100g` in kJ ÷ 4.184), `proteins_100g`, `carbohydrates_100g`, `fat_100g`, `sugars_100g`, `fiber_100g` | numbers per 100 g, often missing | the per-100 g macros; a search result without kcal is dropped |
| `serving_size`, `serving_quantity` | `"150 g"`, `150` | the portion preset |
| `image_front_url` (else `image_url`) | an image URL | `image_url` |

A search result is kept only when its `product_name_en`, `product_name` and `brands` together contain every typed word (`foodSearch.containsEveryWord`: folded like the library search, so "brod" finds "Brød" and "kylling" finds "Kyllingfilet"). Nothing is written to OFF.

## Fields we deliberately don't use
- `generic_name`, `categories`, `labels`, `_keywords`: the word check reads only what the owner sees (the names and the brand). A product that matched through its category is exactly what looked wrong ("Fromage Blanc Nature" for "skyr").
- Nutri-Score, Eco-Score (renamed Green-Score: `environmental_score_*` from API v3.1, still `ecoscore_*` on v2), NOVA, ingredients and allergens: nothing on screen uses them. Seen live 22.12.2026 for one product: `nutriscore_grade: "a"`, `nutriscore_version: "2023"`, `nova_group: 1`, `ecoscore_grade: "a"` (v2) / `environmental_score_grade: "a"` (v3.6).
- `nutriments_estimated`, `nutrition_data`, `nutrition_data_per`, `nutrition_data_prepared_per`: `/cgi/search.pl` sends them without being asked; ignored.

## Traps
- **`/api/v2/search` has no word search.** It ignores `search_terms` without an error and returns the whole database sorted by `sort_by` — with `popularity_key`, the most-scanned products, the same for every query (live "skyr": `count` 4,892,295). OFF's docs: "search API v2 does not support full text request (search_term), you have to use search API v1"; full-text search is "Legacy `/cgi/search.pl` only" until Search-a-licious.
- `/cgi/search.pl` ranks by popularity, not by match: for "skyr" its top 20 started with "Fromage Blanc Nature" and other fresh cheeses, and only 6 contained "skyr". Hence the word check.
- Search-a-licious (`search.openfoodfacts.org/search?q=…`) ranks by match, but it serves only its own list of sites: no `access-control-allow-origin` for ours, and a preflight (the browser's permission check before a request) answers 400. Using it would need an edge function. Its `brands` is an array, not a string.
- Under load OFF answers 503 with an HTML page ("unusually high demand, or the page you requested is not available to anonymous users"): about half of the searches on 03.11.2026, on v1 and v2 alike. That page has no CORS header, so a browser sees a failed request, not status 503: the code's 503 retry and its "busy" message run only outside the browser (not changed on 03.11.2026).
- OFF's limit is 10 searches / min per IP, and it warns that search-as-you-type gets an IP blocked quickly.
- **v3 answers in another shape** (live 22.12.2026, the same product on `/api/v2/product/3329770077003.json` and `/api/v3.6/product/3329770077003`). v2: `{ code, product, status: 1, status_verbose: "product found" }`, `product.schema_version: 998`, and `nutriments` as the table above reads it (`energy-kcal_100g: 57`, `proteins_100g: 9.5`, …). v3.6: `{ code, product, status: "success", result: { id: "product_found", … }, errors: [], warnings: [] }`, `product.schema_version: 1004`, **`nutriments` is an empty object** and the values are in `nutrition.aggregated_set.nutrients.<name>.value` (`energy-kcal`, `proteins`, `carbohydrates`, `fat`, `sugars`, `fiber`; each with `unit` and `source`), with `aggregated_set.per: "100g"` and `preparation: "as_sold"`. OFF's change log: API 3.5 brought the "New product nutrition facts structure" (a breaking change, "still currently under active development"), and a missing product has answered HTTP 404, not 200, since API version 1 — `lookupBarcode` and `find_food` already read a 404 as "not found". Reading `nutriments` from a v3.5+ answer would give every food no values, without an error.

## Log
### 22.12.2026 — re-checked against the provider
No code changed. Two product reads, with a generic client name.

- **Confirmed:** no key; the limits are the same words as before — "15 req/min/IP address for all read product queries", "10 req/min/IP address for all search queries … don't use it for a search-as-you-type feature", and a 503 when the global limits are passed; the v2 barcode answer still has every field in "Fields we read and write" (`code`, `product_name`, `product_name_en`, `brands` as one string, `nutriments`, `serving_size` "100 g", `serving_quantity` 100, `image_front_url`), plus the unasked `nutriments_estimated`, `nutrition_data` and `nutrition_data_prepared_per`; `access-control-allow-origin: *` on both answers. Source: https://github.com/openfoodfacts/openfoodfacts-server/blob/main/docs/api/index.md (published as https://openfoodfacts.github.io/openfoodfacts-server/api/).
- **Changed — v2 is marked deprecated:** the docs' version table now reads v3 "Current" (latest v3.6), v2 "Deprecated — still supported for backward compatibility", v1 / v0 "Legacy". No end date. This page did not record a version status on 03.11.2026, so when the label was added is **not verified**. "API versions" above and the new trap say what a move to v3 has to handle.
- **Corrected here:** the search row said `page_size=20`; the code has asked for 50 since the 03.11.2026 review (`openFoodFactsApi.ts`).
- **OFF asks, we don't fully do:** a User-Agent "in the form of `AppName/Version (ContactEmail)`" — ours is `LascisBoard/1.0 (personal food tracker)`, with no contact (the repo holds no email address by rule; a link to the repo could stand in — not changed); and "Tell us how you'll use it" through its API usage form (an owner step, optional).
- **New and unused:** Nutri-Score computed with the 2023 method (`nutriscore_version: "2023"`), NOVA group and Green-Score are on every product read (the fields above); API v3.6's `tags_sources` (where each category or label tag came from; 27.05.2026, with a `rules` source since 11.2026); sign-in by OIDC is announced for writes ("will be supported in the future") — we never write.
- **Not verified:** the two searches (not run again); Search-a-licious's CORS answer for our origin (the trap above, last seen 03.11.2026); whether a version between v3 and v3.4 still fills `nutriments`.

### 03.11.2026 — the online search asked an endpoint that ignores the words
The owner saw the same three products in every online search: "Fromage Blanc Nature" (Milky Food Professional, SODIPOL), "sidi ali" (LES EAUX MINERALES D'OULMES) and "Perly" (COOPERATIVE AGRICOLE COPAG, Jaouda). `searchFoodsByName` called `/api/v2/search?search_terms=…`, which ignores the words: live, "skyr" returned the whole database (count 4,892,295) sorted by popularity, with exactly those three on top. Kassalapp's rows come first, and the places left of the 20 went to OFF's most-scanned products. Fixed: the search asks `/cgi/search.pl` (live "skyr": 4,341 hits) and keeps only products whose names or brand contain every typed word (live, through the real module: "skyr" → 6 skyr products, "peanut butter" → 15 peanut butters). `scripts/verify-food-search.cjs` section 6 feeds the real module both answers. The barcode lookup is unchanged.

- 03.11.2026 (review) — A busy 503 page carries no CORS header, so a browser's `fetch` throws instead of answering 503: `searchFoodsByName` retries such a failure like a 503 (3 tries), then says OFF is busy. It asks for `page_size=50` (20 left about 6 after the word check). A number alone in the query ("skyr 0%", "cola 0") is never required by the word check — names write it their own way.
