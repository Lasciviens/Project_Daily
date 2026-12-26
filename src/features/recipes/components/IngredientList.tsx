import { useMemo, useState } from 'react'
import { MenuItem, MenuItems } from '@headlessui/react'
import { Apple, Pencil, SearchX, Trash2 } from 'lucide-react'
import { Button, Card, EmptyState, MetaLine, RowList, ShowMore, SkeletonText, TonePill, Truncate, cx } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { ListSearch, SortPick } from '../../../shared/components/ListBar'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useRecipes } from '../hooks/useRecipes'
import { USAGE_DAYS, useFoodUsage } from '../hooks/useFoodUsage'
import {
  FOOD_FLAGS, FOOD_SORTS, filterFoods, foodCategoryOptions, isHighProteinFood, portionMacros, proteinDensity, recipeUseCounts,
  sortFoods, usageKey, type FoodFlag, type FoodSort,
} from '../foodLibraryModel'
import { checkMacroConsistency } from '../macroSanity'
import type { IngredientLibraryItem } from '../types'
import { FoodThumb } from './foodLogKit'
import { MacroLine } from './MacroLine'
import { MacroWarningBadge } from './MacroWarningBadge'
import { TabTrack } from '../../../shared/components/TabTrack'

const SOURCE_LABEL: Record<string, string> = {
  openfoodfacts: 'Open Food Facts', kassalapp: 'Kassalapp', dsld: 'NIH DSLD', matvaretabellen: 'Matvaretabellen',
}
const PAGE = 120

/**
 * "Your foods": every library food with its macros per 100 g, what one portion
 * gives you, how often you ate it lately and how many recipes use it — sorted
 * and filtered by what matters when building a day (protein per kcal, most eaten…).
 */
export function IngredientList({ library, isLoading, onEdit, onDelete, editingId }: {
  library: IngredientLibraryItem[]
  isLoading: boolean
  onEdit: (ing: IngredientLibraryItem) => void
  onDelete: (ing: IngredientLibraryItem, usedIn: number) => void
  editingId: string | null
}) {
  const { data: recipes = [] } = useRecipes()
  const { usage } = useFoodUsage()
  const recipeUse = useMemo(() => recipeUseCounts(recipes), [recipes])
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<string | null>(null)
  const [flags, setFlags] = useState<FoodFlag[]>([])
  const [sort, setSort] = useState<FoodSort>('az')
  const [limit, setLimit] = useState(PAGE)

  // The built-in groups in their order, then the owner's own categories (A–Z) — those a food has.
  const presentGroups = useMemo(() => {
    const s = new Set<string>()
    let hasOther = false
    for (const i of library) { if (i.food_group) s.add(i.food_group); else hasOther = true }
    return { ordered: foodCategoryOptions([...s]).filter(g => s.has(g)), hasOther }
  }, [library])

  const shown = useMemo(
    () => sortFoods(filterFoods(library, { query, group, flags }, usage, recipeUse), sort, usage),
    [library, query, group, flags, sort, usage, recipeUse],
  )
  const narrowed = query.trim() !== '' || group !== null || flags.length > 0
  const toggle = (f: FoodFlag) => { setLimit(PAGE); setFlags(fs => (fs.includes(f) ? fs.filter(x => x !== f) : [...fs, f])) }
  const pickGroup = (g: string | null) => { setLimit(PAGE); setGroup(g) }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {(presentGroups.ordered.length > 0 || presentGroups.hasOther) && (
        <TabTrack role="tablist" aria-label="Food group">
          <button type="button" role="tab" aria-selected={group === null} className="pill-tab shrink-0" onClick={() => pickGroup(null)}>All</button>
          {presentGroups.ordered.map(g => (
            <button key={g} type="button" role="tab" aria-selected={group === g} className="pill-tab shrink-0" onClick={() => pickGroup(g)}>{g}</button>
          ))}
          {presentGroups.hasOther && <button type="button" role="tab" aria-selected={group === '__other'} className="pill-tab shrink-0" onClick={() => pickGroup('__other')}>Other</button>}
        </TabTrack>
      )}
      <div className="scroll-x -mx-1 flex gap-1.5 px-1" aria-label="Show only">
        {FOOD_FLAGS.map(f => (
          <button key={f.value} type="button" aria-pressed={flags.includes(f.value)} onClick={() => toggle(f.value)}
            className="pill-tab min-h-[44px] shrink-0 sm:min-h-0">{f.label}</button>
        ))}
      </div>

      <Card padded={false} className="@container overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <p className="mr-auto text-lead font-semibold text-fg">Your foods <span className="count-badge ml-1">{shown.length}{narrowed ? ` / ${library.length}` : ''}</span></p>
          {/* Narrow card: label + sort on one row, search under them at full width. */}
          <ListSearch value={query} onChange={q => { setLimit(PAGE); setQuery(q) }} label="Search your foods" placeholder="Search" name="your-foods" className="order-last w-full @[30rem]:order-none @[30rem]:w-52" />
          <SortPick value={sort} options={FOOD_SORTS} onChange={setSort} label="Sort foods" />
        </header>
        {isLoading ? (
          <div className="p-4"><SkeletonText lines={5} /></div>
        ) : shown.length === 0 ? (
          <div className="p-3">
            <EmptyState bordered icon={narrowed ? <SearchX /> : <Apple />} title={narrowed ? 'No foods match' : 'No foods yet'}
              description={narrowed ? undefined : 'Add your basics (chicken, rice, oats, whey…) with the form.'}
              action={narrowed ? <Button onClick={() => { setQuery(''); setGroup(null); setFlags([]); setLimit(PAGE) }}>Clear</Button> : undefined} />
          </div>
        ) : (
          // CSS columns, not a grid, so the order reads DOWN each column.
          <RowList as="ul" scope={JSON.stringify([query, group, flags, sort, limit])} className="-mb-px @[68rem]:columns-2 @[68rem]:gap-x-6 @[100rem]:columns-3">
            {shown.slice(0, limit).map(ing => (
              <FoodRow key={ing.id} ing={ing} editing={ing.id === editingId}
                eaten={usage.get(usageKey.ingredient(ing.id))} usedIn={recipeUse.get(ing.id) ?? 0}
                onEdit={() => onEdit(ing)} onDelete={() => onDelete(ing, recipeUse.get(ing.id) ?? 0)} />
            ))}
          </RowList>
        )}
        {shown.length > limit && (
          <div className="flex justify-center border-t border-line py-1">
            <ShowMore onMore={() => setLimit(l => l + PAGE)} left={shown.length - limit} what="foods" />
          </div>
        )}
      </Card>
      <p className="max-w-2xl text-meta text-fg-muted">
        Macros are per 100 g (100 ml for drinks); a portion line shows what one portion gives you. "Eaten" counts the last {USAGE_DAYS} days of your diary.
        Editing a food updates every meal made from it, past days included. Nutrition data: Matvaretabellen (Mattilsynet), NLOD; Open Food Facts, ODbL.
      </p>
    </div>
  )
}

function FoodRow({ ing, eaten, usedIn, editing, onEdit, onDelete }: {
  ing: IngredientLibraryItem
  eaten: { count: number; lastDate: string } | undefined
  usedIn: number
  editing: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const check = checkMacroConsistency(ing.calories, ing.protein_g, ing.carbs_g, ing.fat_g)
  const density = proteinDensity(ing.calories, ing.protein_g)
  const portion = portionMacros(ing)
  const per = ing.unit?.trim().toLowerCase() === 'ml' ? '100 ml' : '100 g'

  return (
    // A tap anywhere on the row opens it in the form; the name is the keyboard's way in.
    <li onClick={onEdit} className={cx('flex cursor-pointer break-inside-avoid items-start gap-3 border-b border-line py-2 pl-3 pr-1.5 text-body transition-colors', editing ? 'bg-accent-50' : 'hover:bg-surface-hover')}>
      <FoodThumb name={ing.name} group={ing.food_group} imageUrl={ing.image_url} size={40} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button type="button" onClick={e => { e.stopPropagation(); onEdit() }} aria-label={`Edit ${ing.name}`} className="min-w-0 text-left"><Truncate className="font-medium text-fg">{ing.name}</Truncate></button>
          <span className="contents" onClick={e => e.stopPropagation()}><MacroWarningBadge result={check} /></span>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-meta tabular-nums text-fg-2"><strong className="font-semibold text-fg">{ing.calories ?? '—'}</strong> kcal / {per}</span>
          <MacroLine protein={ing.protein_g} carbs={ing.carbs_g} fat={ing.fat_g} />
          {isHighProteinFood(ing)
            ? <TonePill tone="success">{density != null ? `${density} g P / 100 kcal` : 'High protein'}</TonePill>
            : density != null && <span className="text-micro tabular-nums text-fg-faint" title="Grams of protein per 100 kcal">{density} g P / 100 kcal</span>}
        </div>
        {portion && (
          <MetaLine className="text-micro tabular-nums text-fg-muted" items={[
            `${ing.serving_label || 'Portion'} (${Math.round(portion.grams)} g): ${portion.calories ?? '—'} kcal`,
            `${portion.protein_g ?? '—'} g protein`,
          ]} />
        )}
        <MetaLine className="text-micro tabular-nums text-fg-muted" items={[
          ing.food_group,
          (ing.source && SOURCE_LABEL[ing.source]) || 'Your own',
          eaten && `Eaten ${eaten.count}×`,
          eaten && `last ${formatDate(eaten.lastDate)}`,
          usedIn > 0 && `in ${usedIn} recipe${usedIn === 1 ? '' : 's'}`,
        ]} />
      </div>
      <RowMenu label={`More for ${ing.name}`} className="shrink-0">
        {() => (
          <MenuItems anchor={{ to: 'bottom end', gap: 4, padding: 12 }} className="menu w-40">
            <MenuItem><button type="button" className="menu-item" onClick={onEdit}><Pencil aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />Edit</button></MenuItem>
            <div className="menu-sep" />
            <MenuItem><button type="button" className="menu-item is-danger" onClick={onDelete}><Trash2 aria-hidden className="h-4 w-4 shrink-0" />Delete</button></MenuItem>
          </MenuItems>
        )}
      </RowMenu>
    </li>
  )
}
