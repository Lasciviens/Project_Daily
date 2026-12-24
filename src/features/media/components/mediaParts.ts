import { lazyPart } from '../../../shared/utils/lazyPage'
import { QUEUE_PART } from './queuePart'

// No part of the page's first download (most visits open on the overview), there before the first tap.
/** The library with its bar, its grid and their lists. */
export const LazyLibraryView = lazyPart('media-library', () => import('./LibraryView').then(m => m.LibraryView))
/** …and its filters. */
export const LazyLibraryFilters = lazyPart('media-library-filters', () => import('./LibraryFilterSheet').then(m => m.LibraryFilterSheet))
/** …and what can be done with several titles at once. */
export const LazySelectionBar = lazyPart('media-selection', () => import('./SelectionBar').then(m => m.SelectionBar))
/** The results that take the overview's place while searching. */
export const LazySearchResults = lazyPart('media-search', () => import('./MediaSearchResults').then(m => m.MediaSearchResults))
/** Stats: its year review and charts. */
export const LazyMediaStats = lazyPart('media-stats', () => import('./stats/MediaStatsView').then(m => m.MediaStatsView))
/** What to watch?, the picker behind its button. */
export const LazyTonightPicker = lazyPart('media-tonight', () => import('./TonightPicker').then(m => m.TonightPicker))
/** What Media loads once it is drawn (useIdlePreload). */
export const MEDIA_PARTS = [LazySearchResults, LazyLibraryView, LazyLibraryFilters, LazySelectionBar, LazyTonightPicker, LazyMediaStats, ...QUEUE_PART] as const
