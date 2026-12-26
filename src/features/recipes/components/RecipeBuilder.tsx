import { useMemo, useState } from 'react'
import { ListPlus, Plus } from 'lucide-react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { UnsavedRows, useUnsavedRows } from '../../../shared/modals/unsavedRows'
import { Button, RowList, cx } from '../../../shared/ui'
import { useIngredientLibrary } from '../hooks/useIngredientLibrary'
import { useAddFoodFavorite, useFoodFavorites, useRemoveFoodFavorite } from '../hooks/useFoodFavorites'
import { useRecentFoods } from '../hooks/useFoodLog'
import { useCreateRecipe } from '../hooks/useRecipes'
import { parseQuickAdd, rankMatches } from '../foodSearch'
import {
  basketToIngredients, basketTotals, lastGrams, perPortion, wholePortions, type BasketItem,
} from '../foodBasket'
import { proteinDensity } from '../foodLibraryModel'
import { BasketRow, FoodMatchRow, FoodTile } from './foodLogKit'
import { sanitizeDecimal } from './foodLogUtils'
import { FoodSearchField } from './FoodSearchField'
import { NewFoodForm, type NewFoodSeed } from './NewFoodForm'
import type { FoodCategory, IngredientDraft, IngredientLibraryItem } from '../types'
import { Select } from '../../../shared/components/Select'

/** What the builder hands to the full recipe form ("All fields"). */
export interface RecipeDraft {
  title: string
  servings: number
  category: FoodCategory | ''
  ingredients: IngredientDraft[]
}

const CATEGORIES: FoodCategory[] = ['breakfast', 'lunch', 'dinner', 'snack', 'supplement']
const TILE_LIMIT = 12

/**
 * The fast way to make a recipe (owner, 13.10.2026: "creating a meal is tons
 * of work in Library"): the logger's basket — search your foods (or scan /
 * search online), tap to add, type grams, watch kcal / protein / carbs / fat
 * per portion, save. Every row is library-linked by weight, so the recipe is
 * 'from_ingredients' and its macros follow its foods. Instructions, a photo
 * or AI paste live in the full form ("All fields").
 */
export function RecipeBuilder({ onClose, onMoreFields }: {
  onClose: () => void
  onMoreFields: (draft: RecipeDraft) => void
}) {
  const { data: library = [] } = useIngredientLibrary()
  const { data: recents = [] } = useRecentFoods()
  const { data: favorites = [] } = useFoodFavorites()
  const addFavorite = useAddFoodFavorite()
  const removeFavorite = useRemoveFoodFavorite()
  const create = useCreateRecipe()

  const [name, setName] = useState('')
  const [category, setCategory] = useState<FoodCategory | ''>('')
  const [portionsText, setPortionsText] = useState('1')
  const [basket, setBasket] = useState<BasketItem[]>([])
  const [query, setQuery] = useState('')
  const [newFood, setNewFood] = useState<NewFoodSeed | null>(null)
  const [newFoodKey, setNewFoodKey] = useState(0)
  const rows = useUnsavedRows()

  const portions = wholePortions(portionsText)
  const quick = useMemo(() => parseQuickAdd(query), [query])
  const matches = useMemo(() => rankMatches(library, quick.title, i => i.name, 20), [library, quick.title])
  const searching = quick.title.trim() !== ''

  // Your foods to tap in: favourites first, then recently eaten — library foods only.
  const tiles = useMemo(() => {
    const byId = new Map(library.map(l => [l.id, l]))
    const favKeys = new Set(favorites.map(f => f.key))
    const seen = new Set<string>()
    return [...favorites, ...recents]
      .filter(r => r.library_ingredient_id && byId.has(r.library_ingredient_id) && !seen.has(r.key) && seen.add(r.key))
      .slice(0, TILE_LIMIT)
      .map(r => ({ r, food: byId.get(r.library_ingredient_id!)!, favorite: favKeys.has(r.key) }))
  }, [library, favorites, recents])

  const totals = basketTotals(basket)
  const each = perPortion(totals, portions)
  const density = proteinDensity(each.kcal, each.protein)

  function add(food: IngredientLibraryItem, grams?: number) {
    setBasket(b => [...b, { ingredient: food, grams: grams ?? food.serving_grams ?? 100 }])
    setQuery('')
  }
  function setGrams(idx: number, raw: string) {
    const n = Number(sanitizeDecimal(raw))
    setBasket(b => b.map((it, i) => (i === idx ? { ...it, grams: Number.isFinite(n) ? n : 0 } : it)))
  }
  const openNewFood = (seed: NewFoodSeed) => { setNewFood(seed); setNewFoodKey(k => k + 1) }

  const draft = (): RecipeDraft => ({ title: name.trim(), servings: portions, category, ingredients: basketToIngredients(basket) })

  const changed = useDirty([name, category, portionsText, basket.map(it => [it.ingredient.id, it.grams])])
  const close = useGuardedClose((changed || rows.unsaved) && !create.isPending, onClose)
  const problem = useFormProblem(!name.trim() ? 'Give it a name' : basket.length === 0 ? 'Add a food first'
    : basket.some(it => !(it.grams > 0)) ? 'Enter an amount for every item' : null)

  async function handleSave() {
    if (create.isPending || !problem.check()) return
    try {
      await create.mutateAsync({
        title: name.trim(), servings: portions, macro_mode: 'from_ingredients', is_temp: false,
        category: category || null, ingredients: basketToIngredients(basket),
      })
      onClose()
    } catch { return }   // the hook already toasted + logged
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={() => { void handleSave() }}
      title="New recipe"
      size="lg"
      mobile="fullscreen"
      dismissible={!create.isPending}
      panelClassName="sm:!h-[min(780px,88dvh)]"
      bodyClassName="flex flex-col gap-3 px-4 pb-4"
      headerActions={
        <Button variant="ghost" size="sm" icon={<ListPlus />} onClick={() => onMoreFields(draft())}
          title="All fields — instructions, photo, typed macros or paste a recipe with AI">
          All fields
        </Button>
      }
      footer={
        <div className="flex flex-col gap-2">
          {basket.length > 0 && (
            // At most 30 % of the height, so a sideways phone keeps room for the search results.
            <div className="-mx-4 -mt-3 max-h-[min(14rem,30dvh)] overflow-y-auto border-b border-line bg-surface-2 px-4 py-2 sm:-mx-5 sm:px-5">
              <div className="flex min-h-[32px] items-center justify-between gap-2">
                <p className="section-label flex shrink-0 items-center gap-1.5">Ingredients <span className="count-badge">{basket.length}</span></p>
                <label className="flex shrink-0 items-center gap-1.5 text-meta text-fg-muted" title="How many portions this batch makes — the Library shows one portion">
                  Makes
                  <input value={portionsText} onChange={e => setPortionsText(sanitizeDecimal(e.target.value).replace('.', ''))} inputMode="numeric"
                    aria-label="Portions this recipe makes" className="input h-8 min-h-0 w-12 px-1 text-center tabular-nums" />
                  {portions === 1 ? 'portion' : 'portions'}
                </label>
              </div>
              {basket.map((it, i) => (
                <BasketRow key={`${it.ingredient.id}-${i}`} item={it} showProtein onGrams={raw => setGrams(i, raw)}
                  onRemove={() => setBasket(b => b.filter((_, j) => j !== i))} />
              ))}
            </div>
          )}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 leading-tight">
              <p className="text-ui font-bold text-fg tabular-nums">
                {Math.round(each.kcal)} <span className="font-normal text-fg-muted">kcal</span>
                <span className="font-normal text-fg-faint"> · </span>
                {Math.round(each.protein)} <span className="font-normal text-fg-muted">g protein{portions > 1 ? ' a portion' : ''}</span>
              </p>
              {/* One line on a phone: protein per 100 kcal joins from `sm`. What is missing stands here once Add was tapped. */}
              <p role={problem.shown ? 'alert' : undefined} className={cx('text-meta tabular-nums', problem.shown ? 'font-medium text-danger' : 'text-fg-muted')}>
                {problem.shown ? problem.shown : basket.length > 0 ? <>
                  {Math.round(each.carbs)} g carbs · {Math.round(each.fat)} g fat
                  {density != null && <span className="max-sm:hidden"> · {density} g protein / 100 kcal</span>}
                </> : 'Add foods to see the macros'}
              </p>
            </div>
            <Button variant="primary" onClick={() => { void handleSave() }} loading={create.isPending} className="shrink-0">
              Add
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex items-center gap-2 pt-3">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Recipe name" aria-label="Recipe name"
          autoFocus data-autofocus aria-invalid={!!problem.shown && !name.trim()} className="input min-w-0 flex-1" />
        <Select value={category} onChange={e => setCategory(e.target.value as FoodCategory | '')} aria-label="Category"
          className={cx('select w-auto shrink-0 capitalize', !category && 'text-fg-muted')}>
          <option value="">Category</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
      </div>

      <FoodSearchField query={query} onQuery={setQuery} library={library} stickyClassName="!pt-1"
        placeholder="Add a food — e.g. chicken 150g" invalid={!!problem.shown && !!name.trim() && basket.length === 0}
        onExisting={food => add(food)} onProduct={product => openNewFood({ name: product.name, product })} />

      {newFood && (
        <UnsavedRows.Provider value={rows.hold}>
          <NewFoodForm key={newFoodKey} seed={newFood} submitLabel="Add to recipe" onCancel={() => setNewFood(null)}
            onCreated={created => { add(created); setNewFood(null) }} />
        </UnsavedRows.Provider>
      )}

      {searching ? (
        <div className="flex flex-col">
          {matches.map(food => (
            <FoodMatchRow key={food.id} food={food} showProtein onAdd={() => add(food, quick.grams ?? undefined)} />
          ))}
          {matches.length === 0 && (
            <p className="px-1 py-2 text-meta text-fg-muted">Not in your foods yet — search online or scan it above, or save it here.</p>
          )}
          <button type="button" onClick={() => openNewFood({ name: quick.title })} className="row row-interactive min-h-[52px] px-1 text-left">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-dashed border-accent-500/50 text-accent-600"><Plus className="h-4 w-4" aria-hidden /></span>
            <span className="text-body text-accent-700">Save “{quick.title}” as a food (per 100 g)</span>
          </button>
        </div>
      ) : tiles.length > 0 ? (
        <section>
          <p className="section-label mb-2">Your foods</p>
          <RowList className="grid grid-cols-3 content-start gap-2 sm:grid-cols-4">
            {tiles.map(({ r, food, favorite }) => (
              <FoodTile key={r.key} title={food.name} group={food.food_group} imageUrl={food.image_url}
                calories={r.calories} sizeClass="w-9 h-9 sm:w-11 sm:h-11"
                isFavorite={favorite} onAdd={() => add(food, lastGrams(r))}
                onToggleFavorite={() => (favorite ? removeFavorite.mutate(r.key) : addFavorite.mutate(r))} />
            ))}
          </RowList>
        </section>
      ) : (
        <p className="py-8 text-center text-body text-fg-muted">Search a food above, scan a barcode or search online.</p>
      )}
    </ModalShell>
  )
}
