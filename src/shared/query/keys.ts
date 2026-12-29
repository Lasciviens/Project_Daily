// ─────────────────────────────────────────────────────────────────────────────
//  Query keys — the ONE place key arrays are written (THEME.md §10).
//
//  Each namespace has an `all` root: invalidating the root refreshes every
//  query below it (TanStack prefix match). Builders return the exact values
//  the app already used, so moving a call site onto `qk` changes nothing at
//  runtime. New queries MUST add their key here, never inline a literal.
// ─────────────────────────────────────────────────────────────────────────────

export const qk = {
  /** One item (tasks + slots + repeating plans as one concept, migration 155). */
  items: {
    all: ['items'] as const,
    convertPreview: () => ['items', 'convert-preview'] as const,
    /** What earlier items' details hold (215): the item screen's suggestions — under items, so every save refreshes it. */
    earlierDetails: () => ['items', 'earlier-details'] as const,
    /** Earlier items that fit the words typed so far (256) — gone at once and never kept on the device (gcTime 0). */
    similar: (words: string) => ['items', 'similar', words] as const,
  },
  tasks: {
    all: ['tasks'] as const,
    list: () => ['tasks', 'all'] as const,
    section: (section: string) => ['tasks', 'section', section] as const,
    trainingOpen: () => ['tasks', 'training-session-open'] as const,
    /** When a task that repeats after done was last done, and the day it is back on (256). */
    afterDone: (id: string) => ['tasks', 'after-done', id] as const,
    /** One day's list; `today` in the key so midnight starts a fresh read. */
    day: (date: string, today: string) => ['tasks', 'day', date, today] as const,
    week: (from: string, to: string) => ['tasks', 'week', from, to] as const,
    month: (from: string, to: string) => ['tasks', 'month', from, to] as const,
    work: () => ['tasks', 'work'] as const,
    byId: (id: string) => ['tasks', 'by-id', id] as const,
    /** A repeat's day's task (156), read for its sheet's This day (222: its work log) — under tasks, so every task write refreshes it. */
    repeatDay: (planId: string, date: string) => ['tasks', 'repeat-day', planId, date] as const,
    byIds: (ids: readonly string[]) => ['tasks', 'by-ids', [...ids].sort().join(',')] as const,
    subtasks: (parentId: string) => ['tasks', 'subtasks', parentId] as const,
    /** The owner's own labels (migration 180) — under tasks, so a task's save refreshes them. */
    labels: () => ['tasks', 'labels'] as const,
    /** Every project's tasks (migration 162) — under tasks, so every task action refreshes them. */
    projects: () => ['tasks', 'projects'] as const,
    /** A training session's first day (167) — the Move popup's "more than 7 days" note. */
    firstPlanDay: (id: string) => ['tasks', 'first-plan-day', id] as const,
    /** A thing's open plan (211, `items/linkApi.fetchOpenPlan`) — under tasks, so every task action refreshes it. */
    openPlan: (kind: string, id: string) => ['tasks', 'open-plan', kind, id] as const,
    /** The thing a task plans, for the item screen's Linked chip (211). */
    linkedThing: (kind: string, id: string) => ['tasks', 'linked-thing', kind, id] as const,
  },
  /** Server-written notices (211/212's notifications): the bell, the Notifications page, Shop's Needs a look. */
  notifications: {
    all: ['notifications'] as const,
    /** The newest notices of a tab (unread or archive) and type: the center's list (the bell and the page), or Shop's
     *  (its kinds, unread); `size` is the page size (the bell's first page is shorter). `v2`: the list's pages carry
     *  their own cursor (`{ rows, next }`, 09.12.2026) — a copy kept on the device from before (`Notice[][]`) sits
     *  under the old key and is never read as one. */
    feed: (scope: 'list' | 'shop', tab: 'unread' | 'archive', group: string, size: number) => ['notifications', 'feed', 'v2', scope, tab, group, size] as const,
    /** Every cached list of the center and Shop's (the prefix of `feed`). */
    feeds: () => ['notifications', 'feed'] as const,
    /** The unread count: every kind (the bell), or one type of the center's filter. */
    unread: (group = 'all') => ['notifications', 'unread', group] as const,
    /** Each type's count in one tab (the center's type headings); no tab: both tabs' (their prefix). */
    groupCounts: (tab?: 'unread' | 'archive') => (tab ? ['notifications', 'group-counts', tab] as const : ['notifications', 'group-counts'] as const),
    /** The unread count of one kind (the missed doses' collapsed row). */
    unreadKind: (kind: string) => ['notifications', 'unread-kind', kind] as const,
    /** One notice's kind, by its id (an older push's landing on Settings). */
    kindOf: (id: string) => ['notifications', 'kind-of', id] as const,
    /** One notice by its id, read or not (the notice a push landed on in the center, 21.12.2026). */
    one: (id: string) => ['notifications', 'one', id] as const,
    /** What a morning push or a digest said (217's notification_deliveries), by its notice. */
    delivery: (noticeId: string) => ['notifications', 'delivery', noticeId] as const,
    /** The morning push's own lines (217's notification_morning_lines). */
    morningLines: () => ['notifications', 'morning-lines'] as const,
    /** Where each kind goes (212's notification_prefs). */
    prefs: () => ['notifications', 'prefs'] as const,
    /** The Claude API key's dates (212's integration_expiry). */
    keyDates: () => ['notifications', 'key-dates'] as const,
  },
  /** Push devices (223): the account's list (push_devices, Settings → Notifications), this device's kind (only mobile
   *  devices get pushes) and whether this browser holds a subscription (every push switch reads it). Their own root: a
   *  notice's change never refreshes them; a save, a removal or the app's start refreshes all three. */
  pushDevices: {
    all: ['push-devices'] as const,
    list: () => ['push-devices', 'list'] as const,
    kind: () => ['push-devices', 'kind'] as const,
    subscription: () => ['push-devices', 'subscription'] as const,
  },
  googleTaskLists: { all: ['google-task-lists'] as const },
  googleTasks: {
    all: ['google-tasks'] as const,
    /** google_tasks_sync_state: the server's last sync run. */
    syncState: () => ['google-tasks', 'sync-state'] as const,
    /** google_tasks_outbox: the change that has waited longest. */
    waiting: () => ['google-tasks', 'waiting'] as const,
  },
  schedule: {
    all: ['schedule'] as const,
    day: (date: string) => ['schedule', 'day', date] as const,
    trainingRange: (from: string, to: string) => ['schedule', 'training-range', from, to] as const,
    /** Every slot in a range, narrow columns (the month calendar's plans line). */
    range: (from: string, to: string) => ['schedule', 'range', from, to] as const,
    /** A training repeat's days that are tasks on their day (156), in a range. */
    trainingDays: (from: string, to: string) => ['schedule', 'training-days', from, to] as const,
    templates: () => ['schedule', 'blocks'] as const,
    block: (id: string) => ['schedule', 'block', id] as const,
    byTask: (taskId: string) => ['schedule', 'by-task', taskId] as const,
    /** The one-off block a day of a weekly plan became (migration 142). */
    occurrence: (templateId: string, date: string) => ['schedule', 'occurrence', templateId, date] as const,
    /** iPhone events over several days that started before a day and cover it (220, D9). */
    spans: (date: string) => ['schedule', 'spans', date] as const,
    /** The last day of each span still on from a day (220, D9): its task isn't overdue while it lasts. */
    openSpans: (today: string) => ['schedule', 'open-spans', today] as const,
  },

  /** Meal names (meal_names, migration 229): a sitting's name by the night's AI or the owner, for a range of days. */
  mealNames: {
    all: ['meal-names'] as const,
    range: (from: string, to: string) => ['meal-names', from, to] as const,
  },

  // Food: the diary (food_log_entries) is read under two roots today.
  foodLog: {
    all: ['food-log'] as const,
    day: (date: string) => ['food-log', date] as const,
    range: (from: string, to: string) => ['food-log', 'range', from, to] as const,
    /** Only what each eaten row added up to ("Last N days") / which food it was (the 90-day usage counts). */
    macros: (from: string, to: string) => ['food-log', 'macros', from, to] as const,
    usage: (from: string, to: string) => ['food-log', 'usage', from, to] as const,
    recents: () => ['food-log', 'recent-foods'] as const,
    recentSupplements: () => ['food-log', 'recent-supplements'] as const,
    favorites: () => ['food-log', 'favorites'] as const,
    loggedDates: (date: string) => ['food-log', 'logged-dates', date] as const,
    entry: (id: string) => ['food-log', 'entry', id] as const,
    /** The rows of one dish (a meal_group_id) — Edit meal's basket. */
    group: (groupId: string) => ['food-log', 'group', groupId] as const,
  },
  mealPlan: {
    all: ['meal-plan'] as const,
    dayNutrition: (date: string) => ['meal-plan', 'day-nutrition', date] as const,
    week: (from: string, to: string) => ['meal-plan', from, to] as const,
    entry: (id: string) => ['meal-plan', 'entry', id] as const,
  },
  water: { all: ['water'] as const, day: (date: string) => ['water', date] as const },
  dayTargets: { all: ['day-targets'] as const, profiles: ['day-target-profiles'] as const },
  recipes: { all: ['recipes'] as const },
  ingredients: { all: ['recipe-ingredient-library'] as const },
  /** Food · Today's Quick guess presets (quick_guess_items, migration 152). */
  quickGuess: { all: ['quick-guess-items'] as const, list: () => ['quick-guess-items', 'list'] as const },
  /** Supplement schedules and their doses (migration 160). */
  supplements: {
    all: ['supplements'] as const,
    schedules: () => ['supplements', 'schedules'] as const,
    schedule: (id: string) => ['supplements', 'schedule', id] as const,
    /** Taken lines and dose states from `from` to `to`. */
    facts: (from: string, to: string) => ['supplements', 'facts', from, to] as const,
    /** The lines a schedule's doses wrote since its stock was counted (its own word: `stock` was a number until 29.12.2026,
     *  and a device may still keep one). */
    stockLines: (id: string, since: string) => ['supplements', 'stock-lines', id, since] as const,
  },
  shop: {
    all: ['shop'] as const,
    categories: () => ['shop', 'categories'] as const,
    items: () => ['shop', 'items'] as const,
    /** Daily's Shopping card: the open quick-list, errand and deal rows (named columns) — under items, so every item write refreshes it. */
    quick: () => ['shop', 'items', 'quick'] as const,
    /** Money links, extra costs and the price watch (migration 137). */
    links: () => ['shop', 'links'] as const,
    costs: () => ['shop', 'costs'] as const,
    /** Personal → Month's Money line: the things bought or gone in a range, and the costs spent in it (each under
     *  its own list's key, so an item or a cost write refreshes it). */
    itemsSpent: (from: string, to: string) => ['shop', 'items', 'spent', from, to] as const,
    costsSpent: (from: string, to: string) => ['shop', 'costs', 'spent', from, to] as const,
    watches: () => ['shop', 'watches'] as const,
    points: (itemId: string) => ['shop', 'points', itemId] as const,
    /** Needs a look (migration 190): what the owner snoozed or said Got it to, and the deal days. */
    signals: () => ['shop', 'signals'] as const,
    dealDays: () => ['shop', 'deal-days'] as const,
    /** Each deal day with the owner's own version (migration 191) — under dealDays, so one refresh reaches both. */
    dealDayRows: () => ['shop', 'deal-days', 'rows'] as const,
    /** Stores, marketplaces and their rules (migration 191), Norway's law, the sites apps may not read (188). */
    stores: () => ['shop', 'stores'] as const,
    storeRules: () => ['shop', 'store-rules'] as const,
    lawRules: () => ['shop', 'law-rules'] as const,
    sitePolicies: () => ['shop', 'site-policies'] as const,
    /** Which sites gave a product's picture (migration 203): ranks the pages a receipt line offers, listed under Stores and rules. */
    pictureSources: () => ['shop', 'picture-sources'] as const,
    /** The price figures of many things in one call (ids joined, sorted); the root refreshes every list of them. */
    priceStatsAll: ['shop', 'price-stats'] as const,
    priceStats: (ids: string) => ['shop', 'price-stats', ids] as const,
    /** Norges Bank's rates of given days, for a chain being built (pairs joined, sorted). */
    dayRates: (pairs: string) => ['shop', 'day-rates', pairs] as const,
    /** Kassalapp prices per chain for the quick list's matched products. */
    grocery: (eans: string) => ['shop', 'grocery', eans] as const,
    grocerySearch: (q: string) => ['shop', 'grocery-search', q] as const,
    /** A scanned barcode's product (Kassalapp's /products/ean). */
    groceryEan: (ean: string) => ['shop', 'grocery-ean', ean] as const,
    /** Resale and selling (migration 192): ad notes, trade-in quotes, listings, ad templates, hand-over checklists. */
    resale: () => ['shop', 'resale'] as const,
    adNotes: () => ['shop', 'resale', 'ad-notes'] as const,
    tradeIns: () => ['shop', 'resale', 'trade-ins'] as const,
    listings: () => ['shop', 'resale', 'listings'] as const,
    adTemplates: () => ['shop', 'resale', 'ad-templates'] as const,
    handovers: () => ['shop', 'resale', 'handovers'] as const,
    /** Every "Could sell for" with its day (192) — under items: a value edit is an item write, so it refreshes this too. */
    valueHistory: () => ['shop', 'items', 'value-history'] as const,
  },
  media: {
    movies: ['movies'] as const,
    tv: ['tv'] as const,
    userMovies: () => ['movies', 'user'] as const,
    cinemaVisits: () => ['movies', 'cinema'] as const,
    smartList: (kind: string, id: number) => ['tmdb', 'smart-list', kind, id] as const,
    userTv: () => ['tv', 'user'] as const,
    watched: (tvEntryId: string) => ['watched-episodes', tvEntryId] as const,
    watchedAll: ['watched-episodes'] as const,
    episodeTally: () => ['watched-episodes', 'tally'] as const,
    episodeRows: () => ['watched-episodes', 'rows'] as const,
    /** Every dated watch in a range (Personal → Month's Media line): under 'watched-episodes', so a watch change
     *  of either kind refreshes it (the media and episodeWatched groups). */
    watchRange: (from: string, to: string) => ['watched-episodes', 'range', from, to] as const,
    nextEpisode: (tvEntryId: string) => ['next-episode', tvEntryId] as const,
    nextEpisodeAll: ['next-episode'] as const,
    recent: () => ['recent-media'] as const,
    tmdb: ['tmdb'] as const,
    /** A TMDB read: ['tmdb', 'trending', 'movie', 'day'] etc. */
    tmdbQuery: (...parts: readonly unknown[]) => ['tmdb', ...parts] as const,
  },
  trakt: {
    all: ['trakt'] as const,
    status: () => ['trakt', 'status'] as const,
    preview: () => ['trakt', 'preview'] as const,
    playback: () => ['trakt', 'playback'] as const,
    calendar: () => ['trakt', 'calendar'] as const,
    lists: () => ['trakt', 'lists'] as const,
    unmatched: () => ['trakt', 'unmatched'] as const,
    matches: () => ['trakt', 'matches'] as const,
    listItems: (id: string | number) => ['trakt', 'lists', 'items', String(id)] as const,
  },
  mediaScores: (type: string, tmdbId: number) => ['media-scores', type, tmdbId] as const,
  mediaReminder: (type: string, tmdbId: number) => ['media-reminder', type, tmdbId] as const,
  /** Film bookmarks for the weekly report (218). */
  mediaBookmarks: {
    all: ['media-bookmarks'] as const,
    list: () => ['media-bookmarks', 'list'] as const,
  },
  /** The daily check's last look at titles (218's media_title_state, server-written). */
  mediaTitleState: (type: string, tmdbIds: readonly number[]) => ['media-title-state', type, [...tmdbIds].sort((a, b) => a - b).join(',')] as const,
  /** …and what it knows of every title's streaming services: one read for the whole library. */
  mediaTitleServices: () => ['media-title-state', 'services'] as const,
  mediaFollows: { all: ['media-follows'] as const, list: () => ['media-follows', 'list'] as const, events: () => ['media-follows', 'events'] as const },
  wishes: { all: ['wish-items'] as const },
  /** Birthdays, anniversaries and other yearly days (important_dates, 254): one read for every surface. */
  dates: { all: ['important-dates'] as const },
  /** A year's goals with their figures (goals_progress, migration 255). */
  goals: { all: ['goals'] as const, year: (year: number) => ['goals', year] as const },
  books: {
    all: ['books'] as const,
    deliveries: () => ['books', 'deliveries'] as const,
    koboState: () => ['books', 'kobo-state'] as const,
    library: () => ['books', 'library'] as const,
    events: (fromIso: string) => ['books', 'events', fromIso] as const,
    bookEvents: (bookId: string) => ['books', 'book-events', bookId] as const,
    settings: () => ['books', 'reading-settings'] as const,
    koboConfig: () => ['books', 'kobo-config'] as const,
    koboDevice: () => ['books', 'kobo-device'] as const,
    sleepImages: () => ['books', 'sleep-images'] as const,
    aiNotes: (bookId?: string) => ['books', 'ai-notes', bookId ?? 'all'] as const,
  },
  devRequests: { all: ['dev-requests'] as const },
  projects: {
    all: ['projects'] as const,
    list: () => ['projects', 'list'] as const,
    /** Every project's phases (the list counts them; a project page takes its own). */
    phases: () => ['projects', 'phases'] as const,
    blocks: (projectId: string) => ['projects', 'blocks', projectId] as const,
    entries: (projectId: string) => ['projects', 'entries', projectId] as const,
    /** Every project's open questions, for the list. */
    openQuestions: () => ['projects', 'open-questions'] as const,
  },
  /** Football (163): the owner's follows and plans, and ESPN's answers (never stored). */
  football: {
    all: ['football'] as const,
    follows: () => ['football', 'follows'] as const,
    plans: () => ['football', 'plans'] as const,
    espn: ['football', 'espn'] as const,
    fixtures: (teamId: string) => ['football', 'espn', 'fixtures', teamId] as const,
    results: (teamId: string) => ['football', 'espn', 'results', teamId] as const,
    month: (league: string, month: string) => ['football', 'espn', 'month', league, month] as const,
    standings: (league: string) => ['football', 'espn', 'standings', league] as const,
    team: (teamId: string) => ['football', 'espn', 'team', teamId] as const,
    roster: (league: string, teamId: string) => ['football', 'espn', 'roster', league, teamId] as const,
    match: (league: string, eventId: string) => ['football', 'espn', 'match', league, eventId] as const,
    search: (q: string) => ['football', 'espn', 'search', q] as const,
  },
  work: {
    all: ['work'] as const,
    note: () => ['work', 'note'] as const,
    links: () => ['work', 'links'] as const,
    goals: (weekStart: string) => ['work', 'goals', weekStart] as const,
    goalsAll: ['work', 'goals'] as const,
  },
  memory: { all: ['ai-memory'] as const },
  /** The Claude layer (Developer → AI): what the function says about itself, this month's usage, the owner's settings. */
  claude: {
    all: ['claude'] as const,
    describe: () => ['claude', 'describe'] as const,
    usageAll: ['claude', 'usage'] as const,
    usage: (from: string, to: string) => ['claude', 'usage', from, to] as const,
    settings: () => ['claude', 'settings'] as const,
    jobSettings: () => ['claude', 'job-settings'] as const,
    toolSettings: () => ['claude', 'tool-settings'] as const,
    chatInstructions: () => ['claude', 'chat-instructions'] as const,
  },
  /** The ledger's rows (ai_calls) and a call's text. Their own root: never kept on the device (persistRules.NEVER_KEPT). */
  aiCalls: {
    all: ['ai-calls'] as const,
    page: (filter: object, page: number) => ['ai-calls', 'page', filter, page] as const,
    call: (id: string) => ['ai-calls', 'call', id] as const,
    /** An error's "Explain" answer, kept while the app is open (one paid call per error unless the owner asks again). */
    explain: (errorId: string) => ['ai-calls', 'explain', errorId] as const,
  },
  /** Ask AI's chats (ai_conversations / ai_messages / ai_chat_proposals, migration 197): what the owner asked and was answered. Their own root: never kept on the device (persistRules.NEVER_KEPT). */
  aiChat: {
    all: ['ai-chat'] as const,
    conversations: () => ['ai-chat', 'conversations'] as const,
    turns: (id: string) => ['ai-chat', 'turns', id] as const,
    callMeta: (callId: string) => ['ai-chat', 'call-meta', callId] as const,
    runCalls: (runId: string) => ['ai-chat', 'run-calls', runId] as const,
  },
  /** The weekly reports (ai_reports, migration 196): their text is the owner's own week. Their own root: never kept on the device. */
  /** The suggestions (ai_suggestions, migration 199): ideas for needing AI less, written by a model. Their own root: never kept on the device. */
  aiSuggestions: {
    all: ['ai-suggestions'] as const,
    list: () => ['ai-suggestions', 'list'] as const,
    runs: () => ['ai-suggestions', 'runs'] as const,
  },
  /** What the AI learned (migration 204): corrections, rules, cases, notes, the self-test, sites. Their own root: never kept on the device. */
  aiLearn: {
    all: ['ai-learn'] as const,
    corrections: () => ['ai-learn', 'corrections'] as const,
    rules: () => ['ai-learn', 'rules'] as const,
    cases: () => ['ai-learn', 'cases'] as const,
    lessons: () => ['ai-learn', 'lessons'] as const,
    evalRuns: () => ['ai-learn', 'eval-runs'] as const,
    jobs: () => ['ai-learn', 'jobs'] as const,
    sources: () => ['ai-learn', 'sources'] as const,
  },
  aiReports: {
    all: ['ai-reports'] as const,
    list: () => ['ai-reports', 'list'] as const,
    one: (id: string) => ['ai-reports', 'one', id] as const,
    /** The newest finished report of the newest week (Home's card). */
    latest: () => ['ai-reports', 'latest'] as const,
    /** The ledger cost of the listed reports, by their call ids. */
    costs: (ids: string) => ['ai-reports', 'costs', ids] as const,
  },
  /** The Diary's day stories (ai_day_stories, migration 226): the owner's day, written out. Their own root: never kept on the device. */
  aiDayStories: {
    all: ['ai-day-stories'] as const,
    day: (day: string) => ['ai-day-stories', 'day', day] as const,
    /** Developer → AI → Batches: the newest stories. */
    list: () => ['ai-day-stories', 'list'] as const,
    /** The ledger cost of the stories, by their call ids. */
    costs: (ids: string) => ['ai-day-stories', 'costs', ids] as const,
  },
  athlete: {
    profile: ['athlete-profile'] as const,
    limitations: ['athlete-limitations'] as const,
    musclePrefs: ['athlete-muscle-preferences'] as const,
  },
  hevy: {
    all: ['hevy'] as const,
    workouts: (opts: object) => ['hevy', 'workouts', opts] as const,
    workoutsAll: ['hevy', 'workouts'] as const,
    /** Every workout on the local days [from, to] (calendar, week counts). */
    workoutsRange: (from: string, to: string) => ['hevy', 'workouts', 'range', from, to] as const,
    workout: (id: string) => ['hevy', 'workout', id] as const,
    syncStatus: () => ['hevy', 'sync-status'] as const,
    syncCursor: () => ['hevy', 'sync-cursor'] as const,
    routines: () => ['hevy', 'routines'] as const,
    routineFolders: () => ['hevy', 'routine-folders'] as const,
    templates: () => ['hevy', 'templates'] as const,
    /** One exercise template with its secondary muscles (the exercise popup). */
    template: (id: string) => ['hevy', 'template', id] as const,
    /** template id → Hevy's picture (migration 154), for every thumbnail. */
    thumbnails: () => ['hevy', 'thumbnails'] as const,
    /** hevy_account (154) and the stored workouts its count is compared with. */
    account: () => ['hevy', 'account'] as const,
    /** The notes pinned to one exercise in Hevy (migration 243), for the exercise popup. */
    pinnedNotes: (templateId: string) => ['hevy', 'pinned-notes', templateId] as const,
    /** One workout's picture addresses (243), read through hevy-api. Its own root: never kept on the device (persistRules NEVER_KEPT). */
    workoutPicturesAll: ['hevy-workout-pictures'] as const,
    workoutPictures: (workoutId: string) => ['hevy-workout-pictures', workoutId] as const,
    /** Hevy's own history of one exercise, read live through hevy-api. */
    exerciseHistory: (templateId: string, range: string) => ['hevy', 'exercise-history', templateId, range] as const,
    prs: () => ['hevy', 'prs'] as const,
    measurements: (limit?: number) => ['hevy', 'measurements', limit] as const,
    measurementsAll: ['hevy', 'measurements'] as const,
    /** What is stored for one date (the measurement form's fresh read). */
    measurementForDate: (date: string) => ['hevy', 'measurements', 'date', date] as const,
    muscleVolume: (from: string, to: string) => ['hevy', 'muscle-volume', from, to] as const,
    trainingHistory: (from: string) => ['hevy', 'training-history', from] as const,
  },
  strava: { all: ['strava'] as const, activities: (opts: object) => ['strava', 'activities', opts] as const },
  training: {
    all: ['training'] as const,
    stravaStatus: () => ['training', 'strava-status'] as const,
    ptAssessments: ['pt-assessments'] as const,
    exerciseGifDb: ['exercise-gif-db'] as const,
    exerciseGifOverrides: ['exercise-gif-overrides'] as const,
    currentProgram: ['current-program-routines'] as const,
    exerciseTargets: ['exercise-target-overrides'] as const,
    /** Skipped current-program sessions (migration 112), by the first due week read. */
    skipsAll: ['training', 'skips'] as const,
    skips: (fromWeek: string) => ['training', 'skips', fromWeek] as const,
    /** The newest review of the last 8 weeks (migration 250). */
    lastReview: () => ['training', 'last-review'] as const,
  },
  health: {
    all: ['health'] as const,
    /** Workout rows without the heavy `raw` payload, for a date window. */
    workoutSummaries: (from: string, to: string) => ['health', 'workouts', 'summaries', from, to] as const,
    /** One workout with its `raw` payload (HR curve, route) — loaded on open. */
    workout: (id: string) => ['health', 'workouts', 'detail', id] as const,
    /** Raw points of one metric; every daily/hourly view of it shares this read. */
    metricSeries: (metric: string, from: string, to: string) => ['health', 'metric-series', metric, from, to] as const,
    metricSeriesAll: (metric: string) => ['health', 'metric-series', metric] as const,
    /** Several metrics in ONE request (the mini-card grids). */
    metricBatch: (metrics: readonly string[], from: string, to: string) =>
      ['health', 'metric-batch', [...metrics].sort().join(','), from, to] as const,
    /** Newest reading ever of one metric, on or before a day ('now' = no upper bound). */
    latest: (metric: string, onOrBefore?: string) => ['health', 'latest', metric, onOrBefore ?? 'now'] as const,
    /** The same for several metrics in one query (a different cached shape). */
    latestMany: (metrics: readonly string[], onOrBefore?: string) =>
      ['health', 'latest-many', [...metrics].sort().join(','), onOrBefore ?? 'now'] as const,
    bodyweightAll: ['health', 'bodyweight'] as const,
    bodyweight: (from: string, to: string) => ['health', 'bodyweight', from, to] as const,
    bodyweightLatest: (onOrBefore?: string) => ['health', 'bodyweight', 'latest', onOrBefore ?? 'now'] as const,
    bodyComposition: ['health', 'body-composition-reports'] as const,
    /** Wake days of the sleep nights the owner confirmed complete (migration 164). */
    sleepConfirmations: ['health', 'sleep-confirmations'] as const,
    /** Eaten diary totals (date, kcal, protein) for Health → Goal progress (was the cut report). */
    cutDiaryAll: ['health', 'cut-diary'] as const,
    cutDiary: (from: string, to: string) => ['health', 'cut-diary', from, to] as const,
  },
  games: { all: ['games'] as const, // Settings live outside ['games'] so a status edit never refetches them.
    prefs: ['games-prefs'] as const,
    /** The game played last up to a day (Personal's Play next card). */
    lastPlayed: (day: string) => ['games', 'last-played', day] as const,
    /** The copies of a merge, whole rows read by id (under ['games']: any library change refreshes them). */
    mergeCopies: (ids: readonly string[]) => ['games', 'merge-copies', ...ids] as const,
    /** The merges that can still be undone (migration 246's journal). */
    merges: ['game-merges'] as const,
    /** A running "Merge all": how far it is (written by the run, read by the list — it outlives the list's component). */
    mergeRun: ['game-merge-run'] as const },
  logs: {
    errors: () => ['error-logs'] as const,
    audit: (filter?: object) => (filter ? ['audit-logs', filter] as const : ['audit-logs'] as const),
    /** What undoing one save (an audit transaction) would do — migration 150. */
    undoPlan: (txId: number) => ['audit-logs', 'undo-plan', txId] as const,
  },
  /** Signed links to private files. Their own root: never kept on the device (persistRules.NEVER_KEPT). */
  signedUrls: {
    koboSleep: (paths: string) => ['signed-urls', 'kobo-sleep', paths] as const,
  },
  external: {
    weather: (lat: number, lon: number) => ['weather', lat.toFixed(2), lon.toFixed(2)] as const,
    /** MET's rain radar, warnings and air quality for a position. The `weather` root: never kept on the device. */
    weatherExtras: (lat: number, lon: number) => ['weather', 'extras', lat, lon] as const,
    currency: () => ['currency'] as const,
    news: (source: string) => ['news', source] as const,
    newsArticle: (url: string) => ['news-article', url] as const,
    geolocation: () => ['geolocation'] as const,
    nearbyStops: (lat: number, lon: number) => ['nearby-stops', lat, lon] as const,
    departures: (stopId: string) => ['departures', stopId] as const,
    /** `near`: the coarse position the search ranks from ("59.91,10.75"), or '' without one. */
    stopSearch: (query: string, near = '') => ['stopSearch', query, near] as const,
    stopDirections: (stopId: string) => ['stop-directions', stopId] as const,
    stopPosition: (stopId: string) => ['stop-position', stopId] as const,
    trip: (parts: readonly unknown[]) => ['trip', ...parts] as const,
    tripVia: (parts: readonly unknown[]) => ['trip-via', ...parts] as const,
    /** Where the vehicles of these runs are now (Entur's Vehicle Positions); `runs` is the sorted list of "id|date". */
    vehicles: (runs: string) => ['vehicles', runs] as const,
  },
  // The user's own saved transit data (user_transit_stops / _routes / recent searches).
  transit: {
    all: ['transit'] as const,
    stops: () => ['transit', 'stops'] as const,
    routes: () => ['transit', 'routes'] as const,
    recentSearches: () => ['transit', 'recent-searches'] as const,
  },
  // Settings → Subscriptions → Apple Calendar (iCloud), Phase 1 (171).
  icloud: {
    all: ['icloud'] as const,
    status: () => ['icloud', 'status'] as const,
    /** Settings → Calendar's move preview (2b-2): how many items each switched area moves. */
    movePreview: (switches: string, from: string) => ['icloud', 'move-preview', switches, from] as const,
    /** Whether this session signed in recently enough to connect (the token's sign-in time). */
    freshSignIn: () => ['icloud', 'fresh-sign-in'] as const,
    /** The item screen's red dot: what the queue did with one item's row, asked once per version of the row. */
    itemSend: (entity: string, id: string, version: string) => ['icloud', 'item-send', entity, id, version] as const,
    /** The invite test's event as iCloud had it at the last action (only ever set by an action's answer, never fetched). */
    inviteTest: () => ['icloud', 'invite-test'] as const,
    /** iPhone calendars in the app (P5): the picker's calendars, the repeats seen and the held deletes. */
    importList: () => ['icloud', 'import-list'] as const,
    /** Which items are iPhone events (app_icloud_import_marks, 220): for the item screen and the lists. */
    importMarks: () => ['icloud', 'import-marks'] as const,
  },
  // Settings → Calendar: the app's calendars per area (calendar_prefs, 172).
  calendarPrefs: ['calendar-prefs'] as const,
  // Personal → Diary: the day's own words (diary_entries, migration 170).
  diary: {
    all: ['diary'] as const,
    day: (day: string) => ['diary', 'day', day] as const,
    /** Check your day's stored answers (diary_checks, migration 224). */
    checksAll: ['diary', 'checks'] as const,
    checks: (from: string, to: string) => ['diary', 'checks', from, to] as const,
  },
  /** When each watched connection last worked (248's connections_status): Settings → Subscriptions' cards. */
  connections: {
    all: ['connections'] as const,
    watch: () => ['connections', 'watch'] as const,
  },
  /** "Search everything" (257's app_search), one per search. Never kept on the device (persistRules.NEVER_KEPT): what the owner looked for. */
  search: {
    everything: (query: string, today: string) => ['app-search', query, today] as const,
  },
  // Settings → Subscriptions (service_subscriptions, migration 115).
  subscriptions: {
    all: ['subscriptions'] as const,
    list: () => ['subscriptions', 'list'] as const,
  },
} as const
