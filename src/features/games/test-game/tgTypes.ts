import type { TgGame } from './testGameModel'

/** Things any component may ask the shell to open. The shell owns every
 *  modal so two components can never stack two copies of the same dialog. */
export interface TgActions {
  /** The full edit form (existing GameDetailModal, opened in edit mode). */
  openEdit: (id: string) => void
  /** The full record: platforms, plan session, rescrape, delete (existing modal). */
  openFull: (id: string) => void
  /** Steam achievements/store page or PlayStation trophies (existing modals). */
  openProvider: (game: TgGame) => void
  /** Plan a play session in the calendar (the app's shared planner). */
  planSession: (game: TgGame) => void
}
