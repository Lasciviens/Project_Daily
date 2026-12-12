/** What tapping a "What happened" row opens (HappenedList): the media popup by TMDB id, a Shop thing, a Hevy
 *  workout's session. The same for Personal → Diary and the Month tab's picked day. */
export type HappenedOpen =
  | { kind: 'media'; tmdbId: number; mediaType: 'movie' | 'tv' }
  | { kind: 'shop-item'; id: string }
  | { kind: 'workout'; id: string }
