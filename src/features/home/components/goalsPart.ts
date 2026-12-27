import { lazyPart } from '../../../shared/utils/lazyPage'

/** What the Goals card's room is remembered under: kept while its code loads, and while its goals do. */
export const GOALS_ROOM = 'home:goals'

/** Home's Goals card, its code on demand: Home's first download holds none of it. */
export const GOALS_CARD = lazyPart('home-goals', () => import('./GoalsHomeCard').then(m => m.GoalsHomeCard))
