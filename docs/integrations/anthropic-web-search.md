# Anthropic web search (Ask AI's `search_web`)

Checked: 21.12.2026 against Anthropic's own pages, fetched that day as Markdown: the web search tool page (`platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool.md`), the server tools page (`…/tool-use/server-tools.md`) and the pricing page (`…/about-claude/pricing.md`); the field shapes against the response example on the web search page and the TypeScript SDK 1.5.0's types (`WebSearchTool20250305`, `ServerToolUseBlock`, `WebSearchResultBlock`, `WebSearchToolResultError`, `CitationsWebSearchResultLocation`). **No live call has been made yet** ("Not confirmed" at the end). Everything else about Claude (the key, the request, the ledger) is in `docs/integrations/anthropic.md`; this page is the web search only.

Words used here, once:
- **Server tool:** a tool Anthropic runs on its side inside one request (here: the search). Our code never sees the pages; it gets back what the model wrote and the list of results.
- **Search query:** the words sent to the search engine. Here the model writes them inside Anthropic's request.
- **Citation:** a mark on the model's text that says which result a sentence came from (`web_search_result_location`).
- **Prompt injection:** text in a web page written to look like an instruction to the model ("ignore your rules and …"). Every page is treated as if it tried.
- **SSRF** (server-side request forgery): tricking a server into fetching an address of the attacker's choosing. We fetch nothing, so there is none here.

## What it is for

The owner, 21.12.2026: "and give that ai access to internet.. Safely!" Asked which AI, the owner chose **"Ask AI chat (Recommended)"**: "You can ask things like "Is Dune in cinemas in Oslo?" or "Where can I stream X?" and it searches the web, answering with sources. Only when you ask."

## How it works

1. In an everyday Ask AI chat (not the coach, not the phone) the chat model may call our own tool **`search_web`** with one field, `query`.
2. Code checks the query (below) and the caps, then runs the one-shot job **`web_lookup`** (`job-web-lookup.ts`) through `runJob` like every job: the switches, the rate caps, the reservation against the budget, the ledger row. The job is `internal`: only the chat starts it (a `run` from the app is refused).
3. That job's request is a separate Anthropic call whose only input is the query, in its own escaped tag, with Anthropic's web search tool. Anthropic runs at most 2 searches and the model writes a short plain-text answer.
4. Code checks the answer (`readWebLookup`) and the sources (`webSources`), and hands the chat a tool result framed as data. The chat answers the person; the app shows "Searched the web" with the sources under the answer.

**Why a separate call, not the search tool inside the chat's own request.** (a) A chat's tool list is frozen and part of the cached, replayed prefix: a server tool in it could not be switched off or stopped at the day's cap in a running chat; our own tool can (`toolModes`, and code refuses the call). (b) Code sees the query before anything leaves. (c) The search model sees the query and nothing else: none of the owner's data, notes or tool results. (d) Code knows exactly when web text entered the chat, so it can lock proposals from that point. (e) The stored chat never holds `encrypted_content`, `server_tool_use` blocks without results, or a `pause_turn`, which its exact replay would have to carry.

## How we authenticate

The same as every Claude call: the `claude` function's `ANTHROPIC_API_KEY` secret, sent by the SDK in the `x-api-key` header. No new key or secret. Web search must be enabled for the Anthropic organization (Claude Console → Settings → Capabilities, where an administrator may also restrict domains); when it is not, the request fails with 400 `invalid_request_error` saying web search is not enabled. The ledger row has the reason; the chat reads "The web search failed".

## Endpoint

`POST https://api.anthropic.com/v1/messages`, not streamed (the SDK's `client.messages.create`), once per lookup; a second time only when our own check refused the first answer and there is time (runJob's one retry, within 50 s of the lookup's start).

## What is sent

| Field | Value | Why |
|---|---|---|
| `model` | the `web_lookup` job's setting, default `claude-haiku-5-5` (Sonnet 5.5 and Opus 5.5 are the other choices) | all three are on the tool page's supported-model list (checked 21.12.2026) |
| `max_tokens` | the job's setting, default 3000 (thinking counts) | room for a short answer after the results |
| `system` | the job's fixed instructions, one block with `cache_control: {type: 'ephemeral'}` | |
| `messages` | one user message: `<question>…</question>`, the checked query with `&`, `<`, `>` escaped | the only thing the search model knows |
| `thinking` | `{type: 'adaptive', display: 'summarized'}` | the default of every job |
| `output_config.effort` | `low` | a lookup, not reasoning |
| `tools` | `[{type: 'web_search_20250305', name: 'web_search', max_uses: 2}]` | the basic web search tool |

**Why `web_search_20250305`** and not `_20260209` / `_20260318` (dynamic filtering): the newer versions run the search inside Anthropic's code execution container (code blocks and a container in the answer, not eligible for zero data retention by default); the basic one is what the app's other search jobs already send, and the reservation's worst case (25,000 tokens a search) is written for it. Dynamic filtering would save tokens on long searches: worth measuring later, not needed for a question like "Is Dune in cinemas in Oslo?".

## What is read

- `content[]`, each block by its type:
  - `text`: the answer, all text blocks joined. Its `citations[]` of type `web_search_result_location`: only `url` (at most 2,048 characters, at most 40).
  - `server_tool_use` with `name: "web_search"`: `input.query` (a string, cut at 500 characters, at most 10): what the search engine really got. Logged, and shown to the person on the line.
  - `web_search_tool_result`: when `content` is a list, each `web_search_result`'s `url` and `title` (at most 40); when it is one object, it is a `web_search_tool_result_error` (`too_many_requests`, `invalid_tool_input`, `max_uses_exceeded`, `query_too_long`, `request_too_large`, `unavailable`) and is skipped.
- `usage.server_tool_use.web_search_requests`: how many searches ran (billed; a failed search is not).
- `stop_reason`: only `end_turn` is an answer; `pause_turn` (a long search turn Anthropic paused) is an error here, never continued.
- `usage`, `model`, the request id, `stop_details`: as for every call (`anthropic.md`).

**What code keeps** (`readWebLookup`): the answer text (cleaned, at most 2,000 characters, else refused, never cut); the sources: a cited URL only when it is exactly one this call's search returned, else the first three results on separate hosts, at most 5; each https, no user, password or port, no white space or hidden character, a host with a dot that is not an IP address; the title from the result (one line, at most 120 characters, the host when empty); the queries (one line each, at most 4). An answer with no search behind it is refused (`it did not search the web`).

## Fields deliberately unused

- `allowed_domains` / `blocked_domains`: an allow-list would make most questions fail (a cinema chain, a streaming guide, a news site, a shop: no fixed list covers them), and a block list cannot name the bad sites in advance. Safety does not come from a domain list here but from the walls below (no write after a search, a search model with no data, checked sources). The organization's Console settings still apply.
- `user_location`: the owner's whereabouts are private data. When a place matters, the question names it ("in Oslo").
- `encrypted_content`, `encrypted_index`: only for sending the results back in a later turn; the lookup is one turn and nothing is sent back.
- `page_age`, `cited_text`: page text we do not need (the answer says how recent a fact is when the page says).
- `allowed_callers`, `response_inclusion`, the web fetch tool, code execution: not used (see "Why `web_search_20250305`"). No web fetch means a page cannot make the model open an address carrying the owner's data.
- `cache_control` on the tool: the mark on the system block already covers it.

## Price and caps

- **$10 per 1,000 searches ($0.01 each)** plus the tokens of the results (input tokens), checked on the pricing page 21.12.2026 (`prices.ts` `WEB_SEARCH_USD_EACH`). A failed search is not billed.
- The reservation holds the search loop's worst case before the call is sent (`worstCostOf`: `(n + 1) × prompt + n(n + 1)/2 × 25,000` tokens at the one-hour cache-write price, plus `n × $0.01`): for n = 2 about $0.04 on Haiku 5.5. The ledger row then gets the real cost and `tools: [{name: 'web_search', searches: n}]`.
- At most **2 searches a lookup** (`max_uses`), **2 lookups an answer**, **20 lookups an Oslo day** (`WEB_LOOKUP_LIMITS`). The day's cap is counted from the ledger right after the call's own reservation, so calls at the same moment all count and the cap is never passed (two at once may both be refused; the safe side). On top: the monthly budget wall, the per-minute and per-day call caps, the master switch, Ask AI's switch, the `web_lookup` job's switch and the **Web search** tool switch (Developer → AI → Settings → Chat tools; on by default; Off stops it at once, also in an open chat).
- The cost of a lookup is added to the answer's cost line, and its ledger row shares the answer's run.

## What an attacker controlling each input could do, and what stops it

| Input | Who can write it | What they could try | What stops it |
|---|---|---|---|
| The person's message | the owner, or a stolen session | run searches without end; run up the bill | the per-answer, per-day and per-minute caps, the budget wall, the switches |
| `query` from the chat model | the model, steered by a web page or by a saved text that reads like an instruction | put the owner's data into a search (a leak to the search engine) | the search model only ever sees the query; code checks it: one line, at most 200 characters, no hidden character, no e-mail address or link, at least one word the person typed in this chat, and every number one the person typed (or this or next year); the instructions say so; the query is on the step and in the ledger |
| Search results and web pages | anyone on the web | prompt injection: steer a proposal, a note, or the answer | the search model has no tool but the search and no data; its answer is checked and handed over as data in its own tags; **from the first search on, the chat refuses every proposal and note for the rest of the chat** (`propose_*`, `note_shortcut`, `note_lesson`); the reply is shown as plain text (bold only, no link is drawn from it); no web fetch |
| Result URLs and titles | anyone on the web | a `javascript:` or look-alike link, a huge or hidden-character title | only https; kept only when exactly a URL this call's search returned; parsed, no user, password or port; the host shown is the parsed one (non-ASCII names in their `xn--` form); the title cut and cleaned; the app checks every link again and opens it in a new tab with `rel="noopener noreferrer"` |
| Anthropic's answer | Anthropic | an odd shape | read block by block by type, cut and counted; anything else ignored |

## How the owner's data is kept out of a search

- Structurally: the search runs in a separate call that gets the query and nothing else: no chat, no tool result, no notes, no "about me", no saved place, no position, no `user_location`.
- By code, before the query leaves: it must share a word with what the person typed in this chat, every number in it must be one they typed (or this or next year: "showtimes 2026"), and it may hold no e-mail address and no link. A refused query gets a result that says why; nothing is sent.
- By instruction: the tool tells the chat model to write the query from the person's own words, never from their data.
- In the open: the query is shown on the step ("Words: …"), the searches the search model really ran are on the "Searched the web" line, and both are in the ledger's text log.
- What is **not** enforced: a word the person did not type (a model may add "Norway" or "showtimes"), so a word from the owner's data could still reach a query when the model ignores its instructions. Numbers, e-mail addresses and links cannot.

## Traps

1. A search error comes back with HTTP 200 inside `web_search_tool_result` (`content` is then one object, not a list).
2. Web search switched off in the Console: a 400 for the whole request.
3. `pause_turn` can end a long search turn; continuing it means sending the paused message back. Not done here: it is an error.
4. A response that calls a server tool and a client tool together leaves the `server_tool_use` without its result and stops with `tool_use`: one reason the chat's own request carries no server tool.
5. Continuing a conversation with search results needs every `encrypted_content` sent back unchanged, or the request fails: not done here (one turn).
6. `count_tokens` refuses a server tool: the reservation adds the search loop itself.
7. Citations are always on for web search; `cited_text` is at most 150 characters and costs no tokens.
8. A request-level `allowed_domains` must be inside the organization's own allowed list (a 400 otherwise): one more reason not to send one.
9. Look-alike hosts (`аmazon.com` with a Cyrillic `а`): the app shows the parsed host, which is the `xn--` form.
10. Anthropic: "When displaying API outputs directly to end users, citations must be included to the original source." The app shows the sources under every answer that searched.

## Not confirmed by a live call yet

- Haiku 5.5's real search turn on this job: its time (the lookup has 35 s, the chat waits 50 s), its tokens and cost, that its text carries `web_search_result_location` citations, and how often `pause_turn` comes.
- That the organization has web search enabled (the receipt and place jobs use it; their ledger rows would show a 400 if it were off).
- The tests feed made-up answers through the real SDK (`verify-claude-function`, `verify-claude-chat`).

## Log

### 21.12.2026 — first version
Ask AI's web search (`search_web` → the internal job `web_lookup`), for the owner's "and give that ai access to internet.. Safely!". Checked that day: the web search page (tool versions, the `max_uses` rule, the response blocks, the error codes, citations, `pause_turn`, the supported models with `claude-haiku-5-5` on the list), the server tools page (mixing server and client tools, `allowed_callers`, domain filtering) and the pricing page ($10 per 1,000 searches, a failed search not billed). Built and tested with a fake network only.
