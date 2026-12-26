import { keptToggle } from '../features/todo/hooks/keptTaskWrites'
import type { KeptWrites } from '../shared/outbox/door'

/**
 * The taps that are never lost (shared/outbox): sent later when there is no connection, also after the app was closed.
 * Each is loaded only when one waits. A write belongs here only when the same tap sent twice counts once and its input is
 * read field by field (KeptWrite.read) — verify-outbox checks the list.
 */
export const KEPT_WRITES: KeptWrites = {
  toggle_task: () => Promise.resolve(keptToggle),
  shop_tick: () => import('../features/shop/keptShopWrites').then(m => m.keptShopTick),
  shop_quick_add: () => import('../features/shop/keptShopWrites').then(m => m.keptQuickAdd),
  quick_add_item: () => import('../features/items/keptQuickAdd').then(m => m.keptQuickAdd),
  log_food: () => import('../features/recipes/hooks/keptFoodLog').then(m => m.keptFoodLog),
  add_water: () => import('../features/daily/hooks/keptWater').then(m => m.keptWater),
  take_supplement: () => import('../features/supplements/hooks/keptDoses').then(m => m.keptTake),
  skip_supplement: () => import('../features/supplements/hooks/keptDoses').then(m => m.keptSkip),
  unskip_supplement: () => import('../features/supplements/hooks/keptDoses').then(m => m.keptUnskip),
  repeat_day: () => import('../features/items/keptRepeatDay').then(m => m.keptRepeatDay),
}
