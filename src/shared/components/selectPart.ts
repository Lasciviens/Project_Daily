import { lazyPart } from '../utils/lazyPage'

/** The code of `Select`'s glass list; the shell loads it once the page has drawn (shellParts.ts). */
export const SELECT_PART = lazyPart('select-menu', () => import('./SelectMenu').then(m => m.SelectMenu))
