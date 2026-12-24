import { lazyPart } from '../../../shared/utils/lazyPage'
import { QUEUE_PART } from './queuePart'

// No part of the page's first download (most visits open on the overview), there before the first tap.
/** The library with its bar, its grid and their lists. */
export const LazyLibraryView = lazyPart('media-library', () => import('./LibraryView').then(m => m.LibraryView))
/** …and its filters. */
export const LazyLibraryFilters = lazyPart('media-library-filters', () => import('./LibraryFilterSheet').then(m => m.LibraryFilterSheet))
/** What to watch?, the picker behind its button. */
export const LazyTonightPicker = lazyPart('media-tonight', () => import('./TonightPicker').then(m => m.TonightPicker))
/** What Media loads once it is drawn (useIdlePreload). */
export const MEDIA_PARTS = [LazyLibraryView, LazyLibraryFilters, LazyTonightPicker, ...QUEUE_PART] as const
