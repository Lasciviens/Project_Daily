// A uuid a notice's address may carry — kept apart from notificationKinds.ts (32 kB) so a page that only checks an id
// (the iPhone import's `series=`, importCardRules) doesn't load every notice kind. The pattern is notificationKinds'
// NOTICE_UUID, which push-send copies verbatim; verify-icloud-import-card holds the two the same.
const NOTICE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A uuid a notice's address may carry: the pages that read one back check it with this (Settings' `series=`, 221). */
export const isNoticeUuid = (x: unknown): x is string => typeof x === 'string' && NOTICE_UUID_PATTERN.test(x)
