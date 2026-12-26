// Settings → Integrations and APIs: every external API or service the app talks to, as one
// static, typed list. Pure and import-free (verified by
// scripts/verify-api-registry.cjs). Connection STATUS is not repeated here —
// entries with a card on Settings → Subscriptions link there instead.
//
// `since` is the date the entry's key file (`sinceFrom`) first appears in git
// (`git log --diff-filter=A --follow`). The repository's history starts on
// 04.06.2026, so that date means "on or before" (`sinceIsHistoryStart`).
// Secrets are listed by NAME only — values live in Supabase Vault / Edge
// Function secrets and never reach the client.

export type ApiCategory =
  | 'Platform' | 'AI' | 'Productivity' | 'Health' | 'Training' | 'Food'
  | 'Media' | 'Games' | 'Travel' | 'Home' | 'Device'

export const API_CATEGORIES: readonly ApiCategory[] = [
  'Platform', 'AI', 'Productivity', 'Health', 'Training', 'Food',
  'Media', 'Games', 'Travel', 'Home', 'Device',
]

/** How the call is made. */
export type ApiTransport = 'browser' | 'edge' | 'webhook-in' | 'cron' | 'device' | 'cdn'

export const TRANSPORT_LABEL: Record<ApiTransport, string> = {
  browser: 'Browser direct',
  edge: 'Edge function',
  'webhook-in': 'Webhook in',
  cron: 'Cron',
  device: 'From a device',
  cdn: 'Public CDN',
}

export type ApiAuth =
  | 'oauth'          // a real per-user OAuth token
  | 'api-key'        // a provider key kept server-side (or a client-safe key)
  | 'device-secret'  // a static revocable secret held by a device / webhook sender
  | 'session'        // the user's own Supabase session (JWT)
  | 'cookie-token'   // a pasted provider cookie exchanged for tokens (unofficial)
  | 'signed-url'     // HMAC-signed links
  | 'none'

export const AUTH_LABEL: Record<ApiAuth, string> = {
  oauth: 'OAuth',
  'api-key': 'API key',
  'device-secret': 'Device secret',
  session: 'User session',
  'cookie-token': 'Pasted token',
  'signed-url': 'Signed links',
  none: 'No auth',
}

export type ApiDirection = 'read' | 'write' | 'both'

export const DIRECTION_LABEL: Record<ApiDirection, string> = {
  read: 'Reads',
  write: 'Writes',
  both: 'Reads + writes',
}

/** Tones (THEME §2.4), kept next to their enums. Plain strings so this file stays import-free. */
export const DIRECTION_TONE: Record<ApiDirection, 'info' | 'highlight' | 'neutral'> = {
  read: 'info',
  write: 'highlight',
  both: 'neutral',
}
export const OFFICIAL_TONE = { official: 'success', unofficial: 'warn' } as const

export type ApiCost = 'free' | 'paid' | 'free-tier' | 'personal-key'

export const COST_LABEL: Record<ApiCost, string> = {
  free: 'Free',
  paid: 'Paid plan',
  'free-tier': 'Free tier',
  'personal-key': 'Free, personal key',
}

export interface ApiLink { label: string; path: string }
export interface ApiDocLink { label: string; url: string }

export interface ApiEntry {
  id: string
  name: string
  provider: string
  category: ApiCategory
  /** false = reverse-engineered / community / undocumented. */
  official: boolean
  /** The provider's API documentation. */
  docsUrl: string
  moreDocs?: ApiDocLink[]
  purpose: string
  transports: ApiTransport[]
  /** How it is wired, in one or two plain sentences. */
  connection: string
  edgeFunctions?: string[]
  /** Base URLs / hosts actually called. */
  endpoints?: string[]
  auth: ApiAuth
  authNote?: string
  /** Secret NAMES only. */
  secrets?: string[]
  direction: ApiDirection
  cadence: string
  usedIn: ApiLink[]
  /** Tables the data lands in (or is read from). */
  tables?: string[]
  migrations?: string[]
  cost?: ApiCost
  limits?: string
  caveats?: string[]
  /** DD.MM.YYYY */
  since: string
  sinceFrom: string
  sinceIsHistoryStart?: boolean
  /** Has a card (connect / status) on Settings → Subscriptions. */
  hasIntegrationCard?: boolean
  /**
   * A notice the provider's terms ask the app to show, in the provider's own words: shown on the card itself, not
   * behind Details. This list is the app's credits section.
   */
  notice?: string
  /** The provider's own logo beside the notice, when its terms ask for it (the card holds the file: this file stays import-free). */
  noticeLogo?: 'tmdb'
}

export const INTEGRATIONS_PATH = '/settings?tab=subscriptions'
const H0 = '04.06.2026'

export const API_REGISTRY: readonly ApiEntry[] = [
  // ── Platform ───────────────────────────────────────────────────────────
  {
    id: 'supabase', name: 'Supabase', provider: 'Supabase', category: 'Platform', official: true,
    docsUrl: 'https://supabase.com/docs',
    moreDocs: [{ label: 'Edge Functions', url: 'https://supabase.com/docs/guides/functions' }],
    purpose: 'The app\'s backend: Postgres database with row-level security, sign-in, file storage and the edge functions every server-side integration runs in.',
    transports: ['browser', 'edge', 'cron'],
    connection: 'The browser talks to Supabase directly with the signed-in session; edge functions use the platform-injected service role server-side. pg_cron runs the scheduled jobs.',
    endpoints: ['<project>.supabase.co/rest/v1', '/auth/v1', '/storage/v1', '/functions/v1'],
    auth: 'session', authNote: 'Publishable key (legacy: anon key) + the user\'s JWT in the browser; the secret key (legacy: service-role key) exists only inside edge functions.',
    secrets: ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY (legacy: VITE_SUPABASE_ANON_KEY)', 'SUPABASE_SECRET_KEYS (platform-injected; legacy: SUPABASE_SERVICE_ROLE_KEY)'],
    direction: 'both', cadence: 'Every page, on demand (TanStack Query caching)',
    usedIn: [{ label: 'Everywhere', path: '/home' }, { label: 'Activity log', path: '/developer?tab=activity' }],
    cost: 'free-tier', limits: 'Free plan: 1 GB storage — over it the project goes read-only, so game media copies stop at an 850 MB guard (the Kobo inbox takes up to 100 MB, book covers 20 MB, sleep images 10 MB).',
    caveats: ['Edge functions and migrations are deployed manually — a merged change can still be running old code.', 'Ten functions need "Enforce JWT Verification" OFF because they check their own secret.'],
    since: H0, sinceFrom: 'src/integrations/supabase/client.ts', sinceIsHistoryStart: true,
  },
  {
    id: 'github-pages', name: 'GitHub Pages + Actions', provider: 'GitHub', category: 'Platform', official: true,
    docsUrl: 'https://docs.github.com/en/pages',
    moreDocs: [{ label: 'GitHub Actions', url: 'https://docs.github.com/en/actions' }],
    purpose: 'Hosts the built web app and deploys it automatically about a minute after a merge to main.',
    transports: ['cdn'],
    connection: 'A GitHub Actions workflow builds the Vite app with the client build variables and publishes it to Pages; the service worker picks up the new version.',
    auth: 'none', direction: 'read', cadence: 'On every merge to main',
    usedIn: [{ label: 'The whole app', path: '/home' }],
    cost: 'free', caveats: ['Static hosting only — no server rewrites (hence the # router) and no always-on process.'],
    since: H0, sinceFrom: '.github/workflows/deploy.yml', sinceIsHistoryStart: true,
  },

  // ── AI ─────────────────────────────────────────────────────────────────
  {
    id: 'anthropic', name: 'Claude API', provider: 'Anthropic', category: 'AI', official: true,
    docsUrl: 'https://platform.claude.com/docs',
    purpose: 'The model behind the app\'s AI features: ✨ on the item screen, the recipe editor, Food\'s quick guess, the PT coach\'s assessment, the Kobo\'s passage question, the phone\'s question, and the Test bench. Ask AI (the chat, with photos and voice) and the Training coach chat run on it too.',
    transports: ['edge'],
    connection: 'Only through the claude edge function: it checks who asks, the job\'s settings and the monthly budget, calls the Messages API and writes every call — tokens, cost, how it ended — to the ledger. The key never reaches the browser.',
    edgeFunctions: ['claude'], endpoints: ['api.anthropic.com'],
    auth: 'api-key', authNote: 'Set up on the server: the key is a Supabase Edge Function secret. Developer → AI shows whether it is set.',
    secrets: ['ANTHROPIC_API_KEY'],
    direction: 'both', cadence: 'On each request — never runs by itself',
    usedIn: [{ label: 'Item screen ✨', path: '/daily' }, { label: 'Developer → AI', path: '/developer?tab=ai' }],
    tables: ['ai_calls', 'ai_settings', 'ai_job_settings', 'ai_tool_settings', 'ai_suggestions', 'ai_suggest_runs'], migrations: ['194', '195', '198', '199'],
    cost: 'paid', limits: 'Your own monthly budget stops every call when it is reached; the function also caps calls per minute and per day (Developer → AI → How it works).',
    caveats: ['The prices live in the function\'s code and are shown, read-only, on Developer → AI → Prices.', 'Set a monthly spend limit in Anthropic\'s Console too: it is the outer wall.'],
    since: '20.11.2026', sinceFrom: 'supabase/functions/claude/index.ts', hasIntegrationCard: true,
  },

  // ── Productivity ───────────────────────────────────────────────────────
  {
    id: 'google-oauth', name: 'Google OAuth 2.0', provider: 'Google', category: 'Productivity', official: true,
    docsUrl: 'https://developers.google.com/identity/protocols/oauth2',
    purpose: 'One "Connect Google" consent for Google Tasks on a single refresh token (Google Calendar was part of it until 25.11.2026).',
    transports: ['browser', 'edge'],
    connection: 'The browser starts the consent; calendar-oauth exchanges the code, calendar-token refreshes the access token and calendar-disconnect revokes it. The token refresh runs app-wide.',
    edgeFunctions: ['calendar-oauth', 'calendar-token', 'calendar-disconnect'], endpoints: ['accounts.google.com', 'oauth2.googleapis.com/token'],
    auth: 'oauth', secrets: ['VITE_GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    direction: 'both', cadence: 'Once to connect; tokens refresh automatically',
    usedIn: [{ label: 'Subscriptions', path: INTEGRATIONS_PATH }],
    tables: ['user_calendar_tokens'],
    cost: 'free', caveats: ['The consent screen must be in Production — Testing gives a 7-day refresh token.', 'A scope change needs one reconnect.'],
    since: H0, sinceFrom: 'supabase/functions/calendar-oauth/index.ts', sinceIsHistoryStart: true, hasIntegrationCard: true,
  },
  {
    id: 'google-tasks', name: 'Google Tasks API', provider: 'Google', category: 'Productivity', official: true,
    docsUrl: 'https://developers.google.com/tasks/reference/rest',
    purpose: 'Mirrors your tasks to Google Tasks so they appear on the phone, and pulls back what you change there.',
    transports: ['browser', 'edge', 'cron'],
    connection: 'Local edits go into an outbox drained by the browser and by google-tasks-sync, which alone pulls Google\'s changes back (cron, Sync now, and when the app opens).',
    edgeFunctions: ['google-tasks-sync'], endpoints: ['www.googleapis.com/tasks/v1'],
    auth: 'oauth', secrets: ['GOOGLE_TASKS_SYNC_SECRET (cron)'],
    direction: 'both', cadence: 'On each edit; Google → app every 20 min (cron), when the app opens and on Sync now',
    usedIn: [{ label: 'Daily — tasks', path: '/daily' }, { label: 'Work board', path: '/work' }, { label: 'Sync buttons', path: INTEGRATIONS_PATH }],
    tables: ['google_tasks_outbox', 'google_tasks_sync_state', 'google_task_lists'], migrations: ['071', '072', '073', '078', '079', '145', '148'],
    cost: 'free',
    caveats: ['A task with a calendar event is kept off Google Tasks so it appears in Google only once.', 'Due dates only (Google drops the time); manual order and tasks assigned from Docs/Chat are not mirrored.'],
    since: '19.06.2026', sinceFrom: 'src/features/todo/api/googleTasksApi.ts', hasIntegrationCard: true,
  },

  // ── Health ─────────────────────────────────────────────────────────────
  {
    id: 'health-auto-export', name: 'Apple Health (Health Auto Export)', provider: 'HealthyApps', category: 'Health', official: true,
    docsUrl: 'https://www.healthyapps.dev/',
    moreDocs: [{ label: 'Apple HealthKit', url: 'https://developer.apple.com/documentation/healthkit' }],
    purpose: 'Brings Apple Health metrics and workouts (sleep, steps, heart, weight, scale data) into the Health page.',
    transports: ['webhook-in'],
    connection: 'The Health Auto Export iPhone app reads HealthKit and POSTs to health-export-webhook, which stores every point as its own row.',
    edgeFunctions: ['health-export-webhook'],
    auth: 'device-secret', authNote: 'Authorization: Bearer <secret> — the only model the app supports.',
    secrets: ['HEALTH_EXPORT_WEBHOOK_SECRET', 'HEVY_USER_ID'],
    direction: 'write', cadence: 'Webhook: since-last-sync + a weekly re-export + a sleep catch-up every 2 h',
    usedIn: [{ label: 'Health', path: '/health' }, { label: 'Sleep', path: '/health?section=sleep' }, { label: 'Training — Today', path: '/training?tab=today' }, { label: 'Daily glance', path: '/daily' }],
    tables: ['health_metrics', 'health_workouts'], migrations: ['041'],
    cost: 'paid', limits: 'HealthKit is unreadable while the phone is locked; delivery is best-effort.',
    caveats: ['Needs Export Version 2, Summarize ON, Time Grouping Hours.', 'Re-exports repeat hours; totals collapse them per hour.'],
    since: '04.07.2026', sinceFrom: 'supabase/functions/health-export-webhook/index.ts', hasIntegrationCard: true,
  },

  // ── Training ───────────────────────────────────────────────────────────
  {
    id: 'hevy', name: 'Hevy API', provider: 'Hevy', category: 'Training', official: true,
    docsUrl: 'https://developers.hevy.com/docs',
    purpose: 'Workouts (with their pictures), routines and folders, exercises (with Hevy\'s own pictures and the notes pinned to them), body measurements, the account and each exercise\'s history — the source of truth for strength training. 21 of the 28 operations of Hevy\'s public API are used (22.12.2026; docs/integrations/hevy.md).',
    transports: ['edge', 'webhook-in'],
    connection: 'Hevy calls hevy-sync on a new workout; Sync runs the events-based incremental sync and re-reads routines, folders, exercises, measurements and the account; hevy-api writes workouts, routines, folders, custom exercises and measurements back, reads an exercise\'s history and checks the workouts against Hevy\'s full list (fetches missing ones; the app offers to delete ones Hevy no longer has, with Undo).',
    edgeFunctions: ['hevy-sync', 'hevy-initial-sync', 'hevy-incremental-sync', 'hevy-api'], endpoints: ['api.hevyapp.com/v1'],
    auth: 'api-key', secrets: ['HEVY_API_KEY', 'HEVY_WEBHOOK_SECRET', 'HEVY_USER_ID'],
    direction: 'both', cadence: 'Webhook on each workout + manual Sync',
    usedIn: [{ label: 'Training — Log', path: '/training?tab=log' }, { label: 'Routines', path: '/training?tab=library' }, { label: 'Exercises', path: '/training?tab=library&view=exercises' }, { label: 'Training — Results', path: '/training?tab=results' }, { label: 'Health — Body', path: '/health?section=body' }],
    tables: ['hevy_workouts', 'hevy_routines', 'hevy_routine_folders', 'hevy_sets', 'hevy_exercise_templates', 'hevy_body_measurements', 'hevy_account', 'hevy_pinned_notes', 'hevy_workout_pictures', 'training_short_sends'],
    migrations: ['024', '154', '243'],
    cost: 'paid', limits: 'Needs Hevy Pro for API access. Lists page at 10 (exercises at 100).',
    caveats: ['Strict payloads: no null fields, no folder_id on update.', 'The upsert logic is copied into all four functions — change them together.', 'Its API can\'t delete a routine, a folder or a custom exercise: delete those in the Hevy app.', 'Pinned notes and pictures are read-only here; a picture is shown only from Hevy\'s own picture host, and no picture\'s address is in a table the browser can read.', 'Hevy removes a webhook that fails to answer 200 within 5 seconds: hevy-sync answers first, then stores the workout (three tries; after that, Sync reads it).'],
    since: '28.06.2026', sinceFrom: 'supabase/functions/hevy-sync/index.ts', hasIntegrationCard: true,
  },
  {
    id: 'strava', name: 'Strava API', provider: 'Strava', category: 'Training', official: true,
    docsUrl: 'https://developers.strava.com/docs/reference/',
    purpose: 'Runs, rides and walks shown next to strength training.',
    transports: ['browser', 'edge'],
    connection: 'OAuth starts in the browser; strava-auth exchanges the code, strava-activities fetches, strava-disconnect revokes the app\'s access (/oauth/revoke).',
    edgeFunctions: ['strava-auth', 'strava-activities', 'strava-disconnect'], endpoints: ['www.strava.com/api/v3'],
    auth: 'oauth', secrets: ['VITE_STRAVA_CLIENT_ID', 'STRAVA_CLIENT_ID', 'STRAVA_CLIENT_SECRET'],
    direction: 'read', cadence: 'Manual sync',
    usedIn: [{ label: 'Training — Log (Strava)', path: '/training?tab=log&view=strava' }],
    tables: ['strava_activities'],
    cost: 'free', limits: 'Rate limited per 15 minutes and per day.',
    caveats: ['Strava\'s developer program changed on 01.06.2026: an API app needs a Strava subscription (existing apps from 30.06.2026). The owner has one and sync works (26.10.2026).', 'The API host changes: the new one works from 04.01.2027 and is required by 01.06.2027. Strava\'s two pages name different hosts; not switched yet (docs/integrations/strava.md).'],
    since: H0, sinceFrom: 'supabase/functions/strava-auth/index.ts', sinceIsHistoryStart: true, hasIntegrationCard: true,
  },
  {
    id: 'exercise-gifs', name: 'ExerciseGymGifsDB (jsDelivr)', provider: 'JahelCuadrado · jsDelivr', category: 'Training', official: false,
    docsUrl: 'https://github.com/JahelCuadrado/ExerciseGymGifsDB',
    moreDocs: [{ label: 'jsDelivr', url: 'https://www.jsdelivr.com/documentation' }],
    purpose: 'Animated exercise demos: the fallback picture when Hevy has none for an exercise, and the moving demo in the exercise popup when Hevy\'s picture is a still one.',
    transports: ['cdn'],
    connection: 'The manifest is fetched once per session and GIFs load lazily from the public CDN, matched to exercise names (or your manual override). Hevy\'s own picture (thumbnail_url) comes first.',
    endpoints: ['cdn.jsdelivr.net/gh/JahelCuadrado/ExerciseGymGifsDB@v1.1.0'],
    auth: 'none', direction: 'read', cadence: 'Once per session',
    usedIn: [{ label: 'Exercises', path: '/training?tab=library&view=exercises' }, { label: 'Training — Today', path: '/training?tab=today' }],
    tables: ['exercise_gif_overrides'], migrations: ['082'],
    cost: 'free', caveats: ['Fuzzy name matching can pick the wrong GIF — fix it with ✎ Fix GIF.'],
    since: '14.07.2026', sinceFrom: 'src/features/training/exerciseMedia.tsx',
  },

  // ── Food ───────────────────────────────────────────────────────────────
  {
    id: 'open-food-facts', name: 'Open Food Facts', provider: 'Open Food Facts', category: 'Food', official: true,
    docsUrl: 'https://openfoodfacts.github.io/openfoodfacts-server/api/',
    purpose: 'Barcode and name lookups for packaged foods, reviewed before they are saved per 100 g. A product\'s Nutri-Score, NOVA group and Green-Score show while it is reviewed (never saved).',
    transports: ['browser'],
    connection: 'Browser direct (CORS-open, no key); also the fallback when Kassalapp has nothing.',
    endpoints: ['world.openfoodfacts.org/api/v2'],
    auth: 'none', direction: 'read', cadence: 'On each search or scan',
    usedIn: [{ label: 'Log food', path: '/recipes' }, { label: 'Ingredients', path: '/recipes' }],
    tables: ['recipe_ingredient_library'],
    cost: 'free', caveats: ['Search can return 503 when busy — the app says so and retries.'],
    since: '19.07.2026', sinceFrom: 'src/features/recipes/api/openFoodFactsApi.ts',
  },
  {
    id: 'kassalapp', name: 'Kassalapp', provider: 'kassal.app', category: 'Food', official: true,
    docsUrl: 'https://kassal.app/api',
    purpose: 'Norwegian branded groceries with price and nutrition, listed first in online food search; on Shop\'s quick list, a scanned barcode\'s product and each matched item\'s price at every chain with a current price (read daily only from Meny, Spar, Joker, Oda, Bunnpris, Europris, Engrosnett, Havaristen, Holdbart, Fudi, Leske and FastCandy).',
    transports: ['edge'],
    connection: 'Through the food-search edge function so the personal key stays server-side.',
    edgeFunctions: ['food-search'], endpoints: ['kassal.app/api/v1'],
    auth: 'api-key', secrets: ['KASSALAPP_API_KEY'],
    direction: 'read', cadence: 'On each search or scan',
    usedIn: [{ label: 'Log food — online search', path: '/recipes' }, { label: 'Shop — quick list prices', path: '/shop?view=quick' }],
    cost: 'personal-key',
    limits: '60 calls a minute and 10 000 a calendar month on the free plan; the quick list prices every matched item in one bulk call (≤ 100 EANs), with 90 days of price history in the same call.',
    caveats: [
      'REMA 1000 and Coop have no current prices, Kiwi only for about 170 products: old ones still come back, often from 2024, and the quick list leaves out a price not checked in 14 days (the basket names them).',
      'From 01.01.2027 a used-up month is refused until the 1st of the next: the app says so and asks again only every six hours.',
    ],
    since: '19.07.2026', sinceFrom: 'supabase/functions/food-search/index.ts',
  },
  {
    id: 'prisjakt', name: 'Prisjakt (public pages)', provider: 'Prisjakt Norge AS', category: 'Home', official: false,
    docsUrl: 'https://www.prisjakt.no/',
    moreDocs: [{ label: 'schema.org Offer / AggregateOffer', url: 'https://schema.org/AggregateOffer' }],
    purpose: 'Shop\'s price watch: the lowest price, the highest and how many shops for a product link — or a shop\'s own price and its struck-out "before" price.',
    transports: ['edge'],
    connection: 'The shop-price edge function reads the product page\'s public schema.org data (the data shops publish for search engines) — Prisjakt has no public API. A read on paste, then at most once a day per watched item.',
    edgeFunctions: ['shop-price'], endpoints: ['www.prisjakt.no', 'shop product pages'],
    auth: 'none', direction: 'read', cadence: 'When a link is pasted or "Check now"; daily at 05:23 UTC for things to buy and things inside their return window',
    usedIn: [{ label: 'Shop — wishlist, models, owned items', path: '/shop' }],
    tables: ['shop_price_watch', 'shop_price_points'], migrations: ['137'],
    cost: 'free',
    caveats: ['Best effort: it stops working if Prisjakt changes its pages or blocks servers; a browser check page is reported as "blocked", never as a price.'],
    since: '08.10.2026', sinceFrom: 'supabase/functions/shop-price/index.ts',
  },
  {
    id: 'norges-bank', name: 'Norges Bank exchange rates', provider: 'Norges Bank', category: 'Platform', official: true,
    docsUrl: 'https://query.norges-bank.no/en/',
    purpose: 'The NOK rate of the day for TRY, EUR and USD, frozen on each Shop purchase, sale and extra cost — so a lira price keeps its worth from back then.',
    transports: ['edge'],
    connection: 'The shop-price function fetches the days that rows wait for — and the days a chain being built needs (day_rates) — (SDMX-JSON, no key) into fx_rates_nok; the database fills each row from there.',
    edgeFunctions: ['shop-price'], endpoints: ['data.norges-bank.no/api/data/EXR'],
    auth: 'none', direction: 'read', cadence: 'When a row waits for a rate (after a save), while a chain is being built, and in the daily sweep',
    usedIn: [{ label: 'Shop — Owned and Stats', path: '/shop?view=owned' }],
    tables: ['fx_rates_nok'], migrations: ['137'],
    cost: 'free',
    caveats: ['Published around 16:00 on Norwegian business days: a purchase today reads "rate pending" until then; a weekend uses Friday\'s rate.'],
    since: '08.10.2026', sinceFrom: 'src/features/shop/fxNorgesBank.ts',
  },
  {
    id: 'barcode', name: 'Barcode Detection API + ZXing', provider: 'Browser · ZXing', category: 'Food', official: true,
    docsUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Barcode_Detection_API',
    moreDocs: [{ label: 'ZXing browser', url: 'https://github.com/zxing-js/browser' }],
    purpose: 'Reads a product barcode with the camera before looking it up.',
    transports: ['browser'],
    connection: 'The native BarcodeDetector where available, else the dynamically loaded ZXing library (iOS). Runs on the device.',
    auth: 'none', direction: 'read', cadence: 'When you scan',
    usedIn: [{ label: 'Log food — scan', path: '/recipes' }],
    cost: 'free', caveats: ['Camera permission is asked per site; manual entry always works.'],
    since: '19.07.2026', sinceFrom: 'src/features/recipes/components/BarcodeScanner.tsx',
  },

  // ── Media ──────────────────────────────────────────────────────────────
  {
    id: 'tmdb', name: 'TMDB', provider: 'The Movie Database', category: 'Media', official: true,
    docsUrl: 'https://developer.themoviedb.org/docs',
    purpose: 'Movie and TV search, discovery, seasons, episodes and artwork.',
    transports: ['browser', 'cdn'],
    connection: 'Browser direct with TMDB\'s read-only API Read Access Token, sent as a Bearer header (never in a URL); images from TMDB\'s image CDN.',
    endpoints: ['api.themoviedb.org/3', 'image.tmdb.org/t/p'],
    auth: 'api-key', secrets: ['VITE_TMDB_READ_TOKEN (read-only, in the public bundle)'],
    direction: 'read', cadence: 'On open; discovery lists refresh manually (24 h)',
    usedIn: [{ label: 'Media', path: '/media' }, { label: 'Daily — watch next', path: '/daily' }],
    tables: ['movies', 'tv_series', 'user_movie_entries', 'user_tv_entries', 'user_tv_episodes', 'media_watches'],
    cost: 'free', caveats: ['TMDB\'s API terms ask for its logo and the notice on this card.'],
    // The terms' own sentence, with "application" from its list of words ("[website, program, service, application, product]").
    notice: 'This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.',
    noticeLogo: 'tmdb',
    since: H0, sinceFrom: 'src/integrations/tmdb/client.ts', sinceIsHistoryStart: true,
  },
  {
    id: 'trakt', name: 'Trakt', provider: 'Trakt.tv', category: 'Media', official: true,
    docsUrl: 'https://trakt.docs.apiary.io/',
    purpose: 'Watch history with play counts, ratings, watchlist, favorites, dropped shows, paused progress and your episode calendar.',
    transports: ['edge'],
    connection: 'Through trakt-api: OAuth code flow, tokens stored server-side in trakt_tokens (the client secret never reaches the browser).',
    edgeFunctions: ['trakt-api'], endpoints: ['api.trakt.tv', 'auth.trakt.tv/oauth'],
    auth: 'oauth', secrets: ['TRAKT_CLIENT_ID', 'TRAKT_CLIENT_SECRET', 'TRAKT_SYNC_SECRET', 'TMDB_READ_TOKEN'],
    direction: 'both', cadence: 'Every 30 min (cron), 4 s after a media change, and Sync now',
    usedIn: [{ label: 'Settings → Subscriptions', path: '/settings?tab=subscriptions' }, { label: 'Media → Lists, Continue watching, Coming soon', path: '/media' }],
    tables: ['trakt_tokens', 'trakt_sync_state', 'trakt_unmatched', 'trakt_manual_matches', 'trakt_outbox', 'movies', 'tv_series', 'user_movie_entries', 'user_tv_entries', 'user_tv_episodes', 'media_watches'],
    migrations: ['116', '117', '118', '200'],
    cost: 'paid', limits: 'Reads 500 per 5 minutes; writes 1 per second. Access tokens last 7 days and refresh automatically.',
    caveats: ['A free account has a small list / item / notes allowance (Trakt answers 420 over it).', 'Notes are not synced yet.', 'Titles without a TMDB id are listed as unmatched, never guessed.'],
    since: '30.09.2026', sinceFrom: 'supabase/functions/trakt-api/index.ts', hasIntegrationCard: true,
  },
  {
    id: 'mdblist', name: 'MDBList', provider: 'MDBList', category: 'Media', official: true,
    docsUrl: 'https://mdblist.docs.apiary.io/',
    purpose: 'Rotten Tomatoes (critics + audience), Metacritic, IMDb and Letterboxd scores, looked up by TMDB id.',
    transports: ['edge'],
    connection: 'Through trakt-api: the `ratings` action (one title, when its page opens) and a weekly refresh of library titles inside the Trakt sync.',
    edgeFunctions: ['trakt-api'], endpoints: ['api.mdblist.com'],
    auth: 'api-key', secrets: ['MDBLIST_API_KEY'],
    direction: 'read', cadence: 'Library titles at most weekly (≤ 200 per type per run); an opened title when its stored scores are older than a week',
    usedIn: [{ label: 'Media → title page, Library (Rotten Tomatoes sort)', path: '/media' }],
    tables: ['movies', 'tv_series'], migrations: ['116', '118'],
    caveats: ['The audience-score source name is not in the blueprint; both `popcorn` and `tomatoesaudience` are read.', 'The free daily limit is not published; a 429 stops the refresh until tomorrow.'],
    cost: 'free-tier',
    since: '30.09.2026', sinceFrom: 'supabase/functions/trakt-api/index.ts',
  },
  {
    id: 'espn', name: 'ESPN (football)', provider: 'ESPN', category: 'Media', official: false,
    docsUrl: 'https://github.com/Lasciviens/Project_Daily/blob/main/docs/integrations/espn.md',
    purpose: 'Football fixtures, results, tables, clubs, squads and match line-ups for the teams and tournaments you follow.',
    transports: ['browser'],
    connection: 'Browser direct: the undocumented endpoints espn.com\'s own pages use (no key, open CORS). Followed teams and planned matches are stored in the app.',
    endpoints: ['site.api.espn.com/apis/site/v2/sports/soccer', 'site.api.espn.com/apis/v2/sports/soccer', 'site.web.api.espn.com/apis/search/v2'],
    auth: 'none',
    direction: 'read', cadence: 'On open of Football; a live match every minute; the subscription on app open',
    usedIn: [{ label: 'Football', path: '/football' }],
    tables: ['football_follows', 'football_plans'], migrations: ['163', '168'],
    cost: 'free',
    caveats: ['Unofficial: a field or an endpoint can change without warning — the page then says the data isn\'t available.', 'Private, low-volume use only.', 'Times are UTC and shown in Norway\'s time; far-ahead fixtures have no fixed kick-off yet.'],
    since: '19.10.2026', sinceFrom: 'src/features/football/api/espnApi.ts',
  },

  // ── Games ──────────────────────────────────────────────────────────────
  {
    id: 'steam-web', name: 'Steam Web API', provider: 'Valve', category: 'Games', official: true,
    docsUrl: 'https://developer.valvesoftware.com/wiki/Steam_Web_API',
    moreDocs: [{ label: 'Get an API key', url: 'https://steamcommunity.com/dev/apikey' }],
    purpose: 'Your owned games, playtime, achievements, level and what you are playing now.',
    transports: ['edge'],
    connection: 'Through steam-api (Steam sends no CORS headers). No OAuth — a personal key and your SteamID64.',
    edgeFunctions: ['steam-api'], endpoints: ['api.steampowered.com'],
    auth: 'api-key', secrets: ['STEAM_API_KEY', 'STEAM_ID64'],
    direction: 'read', cadence: 'On open (library + profile); details when a game opens; shelf Sync',
    usedIn: [{ label: 'Games library', path: '/games' }, { label: 'Games → Steam', path: '/games?section=steam' }],
    tables: ['games'],
    cost: 'personal-key', caveats: ['No wishlist endpoint — deliberately not built.'],
    since: '15.09.2026', sinceFrom: 'supabase/functions/steam-api/index.ts', hasIntegrationCard: true,
  },
  {
    id: 'steam-store', name: 'Steam Store (appdetails)', provider: 'Valve', category: 'Games', official: false,
    docsUrl: 'https://wiki.teamfortress.com/wiki/User:RJackson/StorefrontAPI',
    purpose: 'Store metadata, genres, Metacritic, screenshots and review scores for Steam games.',
    transports: ['edge', 'cdn'],
    connection: 'steam-api fetches store pages and caches them in a shared table; capsule art comes from Steam\'s CDN.',
    edgeFunctions: ['steam-api'], endpoints: ['store.steampowered.com/api', 'cdn.akamai.steamstatic.com'],
    auth: 'none', direction: 'read', cadence: 'Cached: details 14 days, reviews 24 h',
    usedIn: [{ label: 'Games — Steam game', path: '/games' }],
    tables: ['steam_apps'], migrations: ['092'],
    cost: 'free', limits: 'About 200 requests per 5 minutes per IP — at most 20 live fetches per call.',
    caveats: ['Undocumented by Valve; a delisted game is cached as empty.'],
    since: '15.09.2026', sinceFrom: 'supabase/migrations/092_steam_apps.sql',
  },
  {
    id: 'psn', name: 'PlayStation Network (psn-api)', provider: 'Sony · community', category: 'Games', official: false,
    docsUrl: 'https://psn-api.achievements.app/',
    purpose: 'PlayStation playtime library, trophies and PS Plus provenance.',
    transports: ['edge'],
    connection: 'psn-api uses the community psn-api package: you paste an npsso cookie once, the function exchanges and refreshes tokens.',
    edgeFunctions: ['psn-api'],
    auth: 'cookie-token', authNote: 'npsso from a real browser login.',
    direction: 'read', cadence: 'On open; shelf Sync; trophies when a game opens',
    usedIn: [{ label: 'Games library', path: '/games' }, { label: 'Games → PlayStation', path: '/games?section=playstation' }],
    tables: ['psn_tokens', 'games'], migrations: ['091', '101'],
    cost: 'free',
    caveats: ['Sony has no public API — best-effort only.', 'Renew the npsso about every 2 months (Sony added a reCAPTCHA).', 'The purchased-games call breaks alone when Sony rotates a query hash.'],
    since: '15.09.2026', sinceFrom: 'supabase/functions/psn-api/index.ts', hasIntegrationCard: true,
  },
  {
    id: 'kobo', name: 'Kobo (KOReader)', provider: 'KOReader on a Kobo Clara BW', category: 'Device', official: true,
    docsUrl: 'https://specs.opds.io/opds-1.2',
    moreDocs: [{ label: 'KOReader OPDS', url: 'https://koreader.rocks/user_guide/#L1-opdscatalog' }, { label: 'Reference', url: 'https://github.com/Lasciviens/Project_Daily/blob/main/docs/kobo/REFERENCE.md' }],
    purpose: 'The Books page: reading time, progress and the library come from KOReader on the Kobo (our Lasci\'s Board plugin), and books sent from the app download to the Kobo by themselves.',
    transports: ['browser', 'edge', 'device', 'cron'],
    connection: 'The plugin (scripts/kobo/lascisboard.koplugin) posts KOReader statistics rows from a cursor plus the library (Nickel\'s database read-only, sidecars, statistics) to kobo-sync /sync whenever Wi-Fi comes on, and downloads the inbox (/inbox → 10-minute signed URLs → /deliveries/<id>/ack). The browser uploads to the private kobo-inbox bucket; an OPDS 1.2 feed is the fallback. A daily cron deletes files 24 h after download or 7 days unfetched. book-meta fills covers and pages from Nasjonalbiblioteket and Open Library.',
    edgeFunctions: ['kobo-sync', 'book-meta'], endpoints: ['/functions/v1/kobo-sync/sync', '/functions/v1/kobo-sync/inbox', '/functions/v1/kobo-sync/opds/<token>/'],
    auth: 'device-secret', authNote: 'The plugin sends x-kobo-secret (KOBO_SYNC_SECRET, stored in the plugin settings over SSH); the OPDS fallback uses a separate token in its path (KOBO_OPDS_TOKEN), which the cron also sends as x-kobo-token.',
    secrets: ['KOBO_SYNC_SECRET', 'KOBO_OPDS_TOKEN'],
    direction: 'both', cadence: 'Whenever the Kobo\'s Wi-Fi comes on (at most every 10 minutes) and when a book is closed while online; cleanup daily at 03:23 UTC',
    usedIn: [{ label: 'Books', path: '/books' }],
    tables: ['books', 'reading_page_events', 'reading_settings', 'book_deliveries', 'kobo_feed_state'], migrations: ['125', '126'],
    cost: 'free', limits: 'Supabase Free plan: ≤ 50 MB per file, ≤ 100 MB waiting in the inbox (with game media capped at 850 MB, covers 20 MB and sleep images 10 MB, the project stays under 1 GB).',
    caveats: ['Files are only held until the Kobo downloads them — the Kobo is the library, not Supabase.', 'Sync is late, never missing: a day the Kobo has not reported shows as unknown, not zero.', 'Only reading in KOReader is tracked; Nickel (the stock reader) is read for the library list only.'],
    since: '04.10.2026', sinceFrom: 'supabase/functions/kobo-sync/index.ts', hasIntegrationCard: true,
  },
  {
    id: 'igdb', name: 'IGDB', provider: 'Twitch (Amazon)', category: 'Games', official: true,
    docsUrl: 'https://api-docs.igdb.com/',
    moreDocs: [{ label: 'Make the Twitch app', url: 'https://dev.twitch.tv/console' }],
    purpose: 'How long each game takes (to finish, with extras, 100 %), member and critic scores, themes, modes, franchise, similar games and a link to its IGDB page — for retro, Steam and PlayStation games.',
    transports: ['edge', 'cdn'],
    connection: 'igdb-api exchanges a Twitch app\'s Client ID + Secret for an app token (client credentials) and calls IGDB (no CORS). Steam games match by app id; the rest by title, platform and year — exact matches save by themselves, the rest wait for a tick on Games → IGDB. Cover thumbnails come from images.igdb.com.',
    edgeFunctions: ['igdb-api'], endpoints: ['api.igdb.com/v4', 'id.twitch.tv/oauth2/token', 'images.igdb.com'],
    auth: 'api-key', authNote: 'Twitch app Client ID + Client Secret; the server gets and renews its own token.',
    secrets: ['IGDB_CLIENT_ID', 'IGDB_CLIENT_SECRET'],
    direction: 'read', cadence: 'When you press Match (25 games per request); Refresh scores and lengths on demand',
    usedIn: [{ label: 'Games → IGDB', path: '/games?section=igdb' }, { label: 'Games — game detail', path: '/games' }],
    tables: ['games'], migrations: ['121'],
    cost: 'free', limits: '4 requests per second, 8 open at once, 500 rows per query, 10 queries per multiquery.',
    caveats: ['Lengths and member scores are submitted by IGDB members — thin for obscure games.', 'Never overwrites a title, cover or description; only its own columns.'],
    since: '01.10.2026', sinceFrom: 'supabase/functions/igdb-api/index.ts',
  },
  {
    id: 'screenscraper', name: 'ScreenScraper', provider: 'screenscraper.fr', category: 'Games', official: true,
    docsUrl: 'https://www.screenscraper.fr/webapi2.php',
    purpose: 'Retro game metadata, box art, screenshots, manuals and videos, matched by name or ROM hash.',
    transports: ['edge'],
    connection: 'screenscraper-sync searches and saves (owner only); screenscraper-media streams "online" media through signed links so no credential reaches the browser.',
    edgeFunctions: ['screenscraper-sync', 'screenscraper-media'], endpoints: ['api.screenscraper.fr/api2'],
    auth: 'api-key', authNote: 'Developer pair + member pair; media links are HMAC-signed.',
    secrets: ['SCREENSCRAPER_DEVID', 'SCREENSCRAPER_DEVPASSWORD', 'SCREENSCRAPER_SSID', 'SCREENSCRAPER_SSPASSWORD', 'SCREENSCRAPER_MEDIA_KEY (optional)'],
    direction: 'read', cadence: 'Manual — one game or a batch of 10',
    usedIn: [{ label: 'Games — Scrape', path: '/games?section=scrape' }, { label: 'Games — Not scraped', path: '/games?section=unscraped' }],
    tables: ['screenscraper_systems', 'screenscraper_prefs', 'game_scrape_records', 'scrape_decisions'], migrations: ['094', '099', '104', '108', '109'],
    cost: 'paid', limits: 'Daily request and miss counters are account-wide; the app stops at 300 requests / 50 misses left. Copies stop at the storage budget (≤ 850 MB).',
    caveats: ['Media is CC BY-NC-SA — credit ScreenScraper.fr.', 'Their URLs carry credentials, so none is ever stored or shown.'],
    since: '16.09.2026', sinceFrom: 'supabase/functions/screenscraper-sync/index.ts',
  },
  {
    id: 'esde', name: 'ES-DE device sync (Odin 3)', provider: 'EmulationStation-DE · AYN Odin 3', category: 'Games', official: false,
    docsUrl: 'https://gitlab.com/es-de/emulationstation-de/-/blob/master/USERGUIDE.md',
    purpose: 'Imports the handheld\'s retro library (text only), play statistics, play sessions and favorites; sends the Play Queue back; logs each sync run.',
    transports: ['webhook-in', 'device'],
    connection: 'A Termux script on the handheld (when the screen turns off, or by hand) calls esde-sync: inventory, library batches, the Play Queue and a run report. No pictures are uploaded.',
    edgeFunctions: ['esde-sync'],
    auth: 'device-secret', secrets: ['ESDE_SYNC_SECRET', 'HEVY_USER_ID'],
    direction: 'both', cadence: 'Automatic when the handheld\'s screen turns off, plus manual',
    usedIn: [{ label: 'Games library', path: '/games' }, { label: 'Games — Stats', path: '/games?section=stats' }],
    tables: ['games', 'game_platforms', 'game_play_sessions', 'esde_play_baseline', 'esde_sync_runs'], migrations: ['089', '093', '240'],
    cost: 'free', limits: 'Up to 150 games per batch; run reports are kept 180 days.',
    caveats: ['Its own secret, separate from the iPhone\'s — revoking one never revokes the other.', 'Re-pushes only update play stats, never your edits.'],
    since: '15.09.2026', sinceFrom: 'supabase/functions/esde-sync/index.ts',
  },

  // ── Travel ─────────────────────────────────────────────────────────────
  {
    id: 'entur', name: 'EnTur Journey Planner + Geocoder + Vehicle Positions', provider: 'Entur (Ruter data)', category: 'Travel', official: true,
    docsUrl: 'https://developer.entur.no/docs/open-services/journey-planner',
    moreDocs: [{ label: 'Geocoder', url: 'https://developer.entur.no/docs/open-services/geocoder' }, { label: 'Vehicle Positions', url: 'https://developer.entur.no/docs/open-services/vehicle-positions' }],
    purpose: 'Departures, trip planning (incl. via stops), nearby stops and stop search for Norwegian public transport; where a departure\'s vehicle is, in the transit popup; the place search for an item\'s place (the Add sheet, 186).',
    transports: ['browser', 'edge'],
    connection: 'Browser direct GraphQL + geocoder; the claude function asks the same services for Ask AI\'s bus and train tool.',
    endpoints: ['api.entur.io/journey-planner/v3/graphql', 'api.entur.io/geocoder/v3', 'api.entur.io/realtime/v2/vehicles/graphql'],
    auth: 'none', authNote: 'Identified by an ET-Client-Name header.',
    direction: 'read', cadence: 'On open and on each search; vehicles every 30 s while the transit popup shows departures',
    usedIn: [{ label: 'Home — transit', path: '/home' }, { label: 'Places', path: '/settings?tab=places' }, { label: 'Add sheet — Place', path: '/daily' }],
    tables: ['user_transit_stops', 'transit_recent_searches', 'time_blocks', 'schedule_blocks'], migrations: ['049', '186'],
    cost: 'free', caveats: ['New GraphQL fields are verified live by introspection before use.', 'Norway only.', 'Place search uses geocoder v3 since 26.10.2026 (v1/v2 deprecated 12.06.2026) — docs/integrations/entur.md.', 'Open data under NLOD: the transit popup credits Entur.', 'Ruter sends Entur no vehicle positions: its departures show the last recorded stop with its time instead, only while the run still reports.', 'A 429 is never retried; with the phone\'s own position a search ranks nearby places first (the position cut to about a kilometre).'],
    since: '05.06.2026', sinceFrom: 'src/features/home/api/ruterApi.ts',
  },

  // ── Home ───────────────────────────────────────────────────────────────
  {
    id: 'met-norway', name: 'MET Norway Weather API', provider: 'Norwegian Meteorological Institute', category: 'Home', official: true,
    docsUrl: 'https://api.met.no/weatherapi/locationforecast/2.0/documentation',
    moreDocs: [
      { label: 'Nowcast', url: 'https://api.met.no/weatherapi/nowcast/2.0/documentation' },
      { label: 'MetAlerts', url: 'https://api.met.no/weatherapi/metalerts/2.0/documentation' },
      { label: 'Airqualityforecast', url: 'https://api.met.no/weatherapi/airqualityforecast/0.1/documentation' },
      { label: 'Terms of service', url: 'https://api.met.no/doc/TermsOfService' },
    ],
    purpose: 'Current weather, a 12-hour strip and a 5-day forecast for where you are — and, in Norway, rain in the next two hours (radar), weather warnings and the air quality index.',
    transports: ['browser'],
    connection: 'Browser direct, keyed by your location or Oslo: the forecast (compact product) on open; the radar nowcast, the warnings and the air quality forecast after Home has drawn.',
    endpoints: ['api.met.no/weatherapi/locationforecast/2.0/compact', 'api.met.no/weatherapi/nowcast/2.0/complete', 'api.met.no/weatherapi/metalerts/2.0/current.json', 'api.met.no/weatherapi/airqualityforecast/0.1/'],
    auth: 'none', authNote: 'A browser identifies itself to MET by its Origin; no key.', direction: 'read', cadence: 'On open (cached); the nowcast every 5 minutes while Home is open',
    usedIn: [{ label: 'Home — weather', path: '/home' }, { label: 'Daily brief', path: '/home' }],
    cost: 'free', limits: 'The same position: the forecast at most every 30 minutes in the Nordic region, every 3 hours elsewhere (MET\'s terms, 05.11.2026); the nowcast at most every 5 minutes, the warnings every 10, the air quality forecast once an hour — and never before an answer\'s Expires.',
    caveats: ['MET\'s terms ask for an identifying User-Agent (a browser sends its Origin instead) and caching.', 'CC BY 4.0: the forecast credits MET Norway.', 'The radar nowcast covers the Nordic area where a radar reaches; the warnings and the air quality forecast cover Norway. MetAlerts\' JSON output is marked beta and the air quality product is version 0.1 — docs/integrations/met.md.'],
    since: '05.06.2026', sinceFrom: 'src/features/home/api/weatherApi.ts',
  },
  {
    id: 'oxr', name: 'Open Exchange Rates', provider: 'Open Exchange Rates', category: 'Home', official: true,
    docsUrl: 'https://docs.openexchangerates.org/',
    purpose: 'NOK ⇄ TRY, EUR ⇄ USD and gold prices with day change.',
    transports: ['browser'],
    connection: 'Browser direct with the app id baked into the build.',
    endpoints: ['openexchangerates.org/api'],
    auth: 'api-key', secrets: ['VITE_OXR_APP_ID'],
    direction: 'read', cadence: 'On open, at most hourly',
    usedIn: [{ label: 'Home — currency', path: '/home' }],
    cost: 'free-tier', limits: 'Monthly request quota depends on the plan.',
    since: '05.06.2026', sinceFrom: 'src/features/home/api/currencyApi.ts',
  },
  {
    id: 'news-rss', name: 'News RSS feeds', provider: 'BBC · VG · CNN Türk · Tek.no · Ars Technica', category: 'Home', official: true,
    docsUrl: 'https://www.rssboard.org/rss-specification',
    purpose: 'Headlines on Home.',
    transports: ['edge'],
    connection: 'news-proxy fetches the feeds (and proxies feed images from trusted CDNs) because the browser can\'t read them under CORS.',
    edgeFunctions: ['news-proxy'], endpoints: ['feeds.bbci.co.uk', 'www.vg.no/rss', 'www.cnnturk.com/feed', 'www.tek.no/api/rss', 'feeds.arstechnica.com'],
    auth: 'none', direction: 'read', cadence: 'On open',
    usedIn: [{ label: 'Home — news', path: '/home' }],
    cost: 'free',
    since: '06.06.2026', sinceFrom: 'supabase/functions/news-proxy/index.ts',
  },

  // ── Device ─────────────────────────────────────────────────────────────
  {
    id: 'phone-gateway', name: 'iPhone gateway (Shortcuts · Scriptable)', provider: 'Apple Shortcuts · Scriptable', category: 'Device', official: true,
    docsUrl: 'https://support.apple.com/guide/shortcuts/welcome/ios',
    moreDocs: [{ label: 'Scriptable', url: 'https://docs.scriptable.app/' }],
    purpose: 'Log food, water and supplements, read today\'s tasks and nutrition, ask the AI and import scale reports from the phone.',
    transports: ['device', 'edge'],
    connection: 'Shortcuts and Scriptable widgets POST a flat { action } body to phone-gateway; AI actions forward to the claude function.',
    edgeFunctions: ['phone-gateway', 'claude'],
    auth: 'device-secret', secrets: ['PHONE_GATEWAY_SECRET', 'HEVY_USER_ID'],
    direction: 'both', cadence: 'When a Shortcut or widget runs',
    usedIn: [{ label: 'Food diary', path: '/recipes' }, { label: 'Health — Body', path: '/health?section=body' }],
    tables: ['food_log_entries', 'water_log_entries', 'body_composition_reports'], migrations: ['085'],
    cost: 'free', limits: 'Shortcuts time out at about 25 s, so AI answers are single-shot.',
    caveats: ['Widgets refresh about 40–70 times a day, as iOS decides.'],
    since: '22.07.2026', sinceFrom: 'supabase/functions/phone-gateway/index.ts',
  },
  {
    id: 'web-push', name: 'Web Push (VAPID)', provider: 'Browser push services', category: 'Device', official: true,
    docsUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Push_API',
    moreDocs: [{ label: 'VAPID (RFC 8292)', url: 'https://datatracker.ietf.org/doc/html/rfc8292' }],
    purpose: 'The morning brief on the lock screen while the app is closed.',
    transports: ['cron', 'edge'],
    connection: 'The browser subscribes (one saved subscription per install); pg_cron calls push-send, which signs a push to each signed-in mobile device (223: mobile devices only).',
    edgeFunctions: ['push-send'],
    auth: 'api-key', authNote: 'VAPID key pair; the cron authenticates with its own secret.',
    secrets: ['VITE_VAPID_PUBLIC_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'PUSH_CRON_SECRET'],
    direction: 'write', cadence: 'Cron daily 07:00 UTC',
    usedIn: [{ label: 'Notifications toggle', path: '/settings?tab=notifications' }],
    tables: ['push_subscriptions'], migrations: ['068', '140', '223'],
    cost: 'free', caveats: ['iOS: only the installed home-screen app, iOS 16.4+, and every push must show a notification.', 'Delivery is best-effort.', 'Only mobile devices get pushes (223): a computer stays in Settings → Notifications → Devices without one.'],
    since: '23.07.2026', sinceFrom: 'supabase/functions/push-send/index.ts',
  },
  {
    id: 'geolocation', name: 'Geolocation API', provider: 'Browser', category: 'Device', official: true,
    docsUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API',
    purpose: 'A local weather forecast and nearby transit stops.',
    transports: ['browser'],
    connection: 'Asked once per session on Home; falls back to Oslo when denied.',
    auth: 'none', direction: 'read', cadence: 'Once per session',
    usedIn: [{ label: 'Home', path: '/home' }],
    cost: 'free', caveats: ['The Oslo fallback is not a real fix — nearby stops only use a real one.'],
    since: '17.07.2026', sinceFrom: 'src/features/home/hooks/useGeolocation.ts',
  },
]

// ── Pure helpers ─────────────────────────────────────────────────────────

/** Case- and accent-insensitive search over the fields a person would type. */
export function matchesQuery(e: ApiEntry, query: string): boolean {
  const q = fold(query.trim())
  if (!q) return true
  const hay = fold([
    e.name, e.provider, e.category, e.purpose, e.connection,
    ...(e.edgeFunctions ?? []), ...(e.secrets ?? []), ...(e.tables ?? []),
    ...e.usedIn.map(u => u.label),
  ].join(' '))
  return q.split(/\s+/).every(w => hay.includes(w))
}

export function filterApis(list: readonly ApiEntry[], categories: readonly ApiCategory[], query: string): ApiEntry[] {
  return list.filter(e => (categories.length === 0 || categories.includes(e.category)) && matchesQuery(e, query))
}

/** Categories that actually have entries, in API_CATEGORIES order, with counts. */
export function categoryCounts(list: readonly ApiEntry[]): { category: ApiCategory; count: number }[] {
  return API_CATEGORIES
    .map(category => ({ category, count: list.filter(e => e.category === category).length }))
    .filter(c => c.count > 0)
}

function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}
