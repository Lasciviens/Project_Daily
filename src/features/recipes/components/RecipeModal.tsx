import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, Sparkles, X } from 'lucide-react'
import { toast } from '../../../app/store'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { FormFooter, Button, IconButton, SegmentedControl, SwitchLine } from '../../../shared/ui'
import { useCreateRecipe, useDeleteRecipe, useUpdateRecipe } from '../hooks/useRecipes'
import { useIngredientLibrary, useCreateIngredientLibraryItem } from '../hooks/useIngredientLibrary'
import { parseRecipeText, parseRecipeFromLink, estimateRecipeMacros, type ParsedRecipe } from '../../ai/claude/recipeJobs'
import { useReportAiSave } from '../../ai/claude/hooks/useReportAiSave'
import { forgetLearnCall, takeLearnCall } from '../../ai/claude/learnCalls'
import type { SaveReport } from '../../ai/claude/learnSave'
import { canComputeFromIngredients, cleanServingLabel, sumMacros } from '../api/recipesApi'
import { MacroWarningBadge } from './MacroWarningBadge'
import { checkMacroConsistency } from '../macroSanity'
import { combineEstimate, planMacroEstimate } from '../macroEstimate'
import type { RecipeWithIngredients, IngredientDraft, MacroMode, IngredientLibraryItem } from '../types'
import { DecimalInput } from './foodLogKit'
import { PortionWordSelect } from './PortionWordSelect'
import { wholePortions } from '../foodBasket'
import { RecipeModalFoodLink } from './RecipeModalFoodLink'
import type { RecipeDraft } from './RecipeBuilder'
import { Select } from '../../../shared/components/Select'
import { ownEnter } from '../../../shared/modals/ownEnter'
import { UnsavedRows, useHoldUnsaved, useUnsavedRows } from '../../../shared/modals/unsavedRows'
import { LINK_PROBLEM, linkIsBad } from '../../../shared/utils/linkProblem'

interface Props {
  /** Controlled callers pass it; the `recipe` entity modal omits it (always open). */
  open?: boolean
  onClose: () => void
  recipe?: RecipeWithIngredients   // present → edit mode
  /** Create mode: what the quick builder already has ("All fields"). */
  draft?: RecipeDraft
}

const EMPTY_ROW: IngredientDraft = { name: '', quantity: null, unit: null, note: null, library_ingredient_id: null }

function numOrNull(v: string): number | null {
  if (v.trim() === '') return null
  const n = Number(v.replace(',', '.'))
  return isNaN(n) ? null : n
}

// Live preview while editing, over an already-loaded library array (no DB
// round-trip) — uses the same summation as the authoritative save-time
// computation in recipesApi.computeMacrosFromIngredients.
function previewMacros(ingredients: IngredientDraft[], servings: number, library: IngredientLibraryItem[]) {
  const byId = new Map(library.map(l => [l.id, l]))
  const { contributed, skippedCount, totals } = sumMacros(ingredients, byId)
  const per = (v: number) => Math.round((v / Math.max(1, servings)) * 10) / 10
  return { contributed, skipped: skippedCount, ...Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, per(v)])) } as
    { contributed: boolean; skipped: number; calories: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; sugar_g: number }
}

export function RecipeModal({ open = true, onClose, recipe, draft }: Props) {
  const editMode = !!recipe
  const create = useCreateRecipe()
  const update = useUpdateRecipe()
  const remove = useDeleteRecipe()
  const { data: library = [] } = useIngredientLibrary()
  const createLibraryItem = useCreateIngredientLibraryItem()

  const [title,        setTitle]        = useState('')
  const [servings,     setServings]     = useState('1')
  const [servingLabel, setServingLabel] = useState('')
  const [ingredients,  setIngredients]  = useState<IngredientDraft[]>([{ ...EMPTY_ROW }])
  const [instructions, setInstructions] = useState('')
  const [description,  setDescription]  = useState('')
  const [macroMode,    setMacroMode]    = useState<MacroMode>('manual')
  const [category,     setCategory]     = useState<'' | 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'supplement'>('')
  const [calories,     setCalories]     = useState('')
  const [protein,      setProtein]      = useState('')
  const [carbs,        setCarbs]        = useState('')
  const [fat,          setFat]          = useState('')
  const [fiber,        setFiber]        = useState('')
  const [sugar,        setSugar]        = useState('')
  const [sourceUrl,    setSourceUrl]    = useState('')
  const [imageUrl,     setImageUrl]     = useState('')
  const [newIngredientRow, setNewIngredientRow] = useState<number | null>(null)
  const [pasteOpen,    setPasteOpen]    = useState(false)
  const [pasteMode,    setPasteMode]    = useState<'text' | 'url'>('text')
  const [pasteText,    setPasteText]    = useState('')
  const [urlInput,     setUrlInput]     = useState('')
  const [parsing,      setParsing]      = useState(false)
  const [estimating,   setEstimating]   = useState(false)
  const [isTemp,       setIsTemp]       = useState(false)
  // Enter in the last ingredient row adds the next one, and the cursor goes there.
  const [focusRow,     setFocusRow]     = useState<number | null>(null)
  const rows = useUnsavedRows()

  // Prefill when the modal opens or the edited recipe changes. Adjusting state
  // during render on a prop change is React's recommended pattern over a
  // setState-in-effect (matches AssignMealModal). The seed starts CLOSED: the
  // entity modal mounts this already open with its recipe, and a seed equal
  // to the props skipped the prefill — Edit recipe opened an empty form.
  const [seed, setSeed] = useState<{ open: boolean; recipe: RecipeWithIngredients | undefined }>({ open: false, recipe: undefined })
  if (open !== seed.open || recipe !== seed.recipe) {
    setSeed({ open, recipe })
    if (open) {
      if (recipe) {
        setTitle(recipe.title)
        setServings(String(recipe.servings))
        setServingLabel(recipe.serving_label ?? '')
        setIngredients(recipe.ingredients.length
          ? recipe.ingredients.map(i => ({ name: i.name, quantity: i.quantity, unit: i.unit, note: i.note, library_ingredient_id: i.library_ingredient_id }))
          : [{ ...EMPTY_ROW }])
        setInstructions(recipe.instructions ?? '')
        setDescription(recipe.description ?? '')
        // A manual recipe whose ingredients are all library-linked by weight came
        // from the logger's old "Save meal"; it edits as 'from_ingredients', so changing an ingredient changes the total.
        // Only a saved meal (temp) is switched — a Library recipe whose macros
        // were typed by hand keeps them (offered as a one-tap switch below).
        setMacroMode(recipe.macro_mode === 'manual' && recipe.is_temp && canComputeFromIngredients(recipe.ingredients)
          ? 'from_ingredients' : recipe.macro_mode)
        setIsTemp(recipe.is_temp)
        setCategory(recipe.category ?? '')
        setCalories(recipe.calories?.toString() ?? '')
        setProtein(recipe.protein_g?.toString() ?? '')
        setCarbs(recipe.carbs_g?.toString() ?? '')
        setFat(recipe.fat_g?.toString() ?? '')
        setFiber(recipe.fiber_g?.toString() ?? '')
        setSugar(recipe.sugar_g?.toString() ?? '')
        setSourceUrl(recipe.source_url ?? '')
        setImageUrl(recipe.image_url ?? '')
      } else {
        setTitle(draft?.title ?? ''); setServings(String(draft?.servings ?? 1)); setServingLabel('')
        setIngredients(draft?.ingredients.length ? draft.ingredients : [{ ...EMPTY_ROW }])
        setCategory(draft?.category ?? '')
        setInstructions(''); setDescription('')
        // The builder's rows are all library-linked by weight: their macros follow them.
        setMacroMode(draft?.ingredients.length ? 'from_ingredients' : 'manual')
        setCalories(''); setProtein(''); setCarbs(''); setFiber(''); setSugar(''); setFat(''); setSourceUrl(''); setImageUrl('')
      }
      setNewIngredientRow(null)
      setPasteOpen(false); setPasteMode('text'); setPasteText(''); setUrlInput('')
    }
  }

  // Counted from the filled-in form (never from the empty one of the first render); an added row with nothing in it is no change.
  const changed = useDirty({
    title, servings, servingLabel, instructions, description, macroMode, category, calories, protein, carbs, fat, fiber, sugar, sourceUrl, imageUrl, isTemp,
    rows: ingredients.filter(i => i.name || i.quantity != null || i.unit || i.library_ingredient_id),
  }, seed.open)
  const fromBuilder = !recipe && !!draft && (draft.title !== '' || draft.category !== '' || draft.ingredients.length > 0)
  const halfTyped = pasteText.trim() !== '' || urlInput.trim() !== '' || rows.unsaved
  const saving = create.isPending || update.isPending
  const close = useGuardedClose((changed || fromBuilder || halfTyped) && !saving, onClose)
  const imageBad = linkIsBad(imageUrl, recipe?.image_url)
  const sourceBad = linkIsBad(sourceUrl, recipe?.source_url)
  const problem = useFormProblem(!title.trim() ? 'Give it a name' : imageBad || sourceBad ? LINK_PROBLEM : null)

  function setRow(idx: number, patch: Partial<IngredientDraft>) {
    setIngredients(rows => rows.map((r, i) => i === idx ? { ...r, ...patch } : r))
  }
  function addRow()          { setFocusRow(ingredients.length); setIngredients(rows => [...rows, { ...EMPTY_ROW }]) }
  function removeRow(idx: number) { setIngredients(rows => rows.filter((_, i) => i !== idx)) }

  function handleLinkChange(idx: number, id: string | null) {
    const lib = id ? library.find(l => l.id === id) : undefined
    // Keep a unit the user typed ("2 pcs" must not silently become "2 g");
    // only an empty unit takes the food's own.
    const typed = ingredients[idx].unit?.trim()
    setRow(idx, { library_ingredient_id: id, unit: typed || lib?.unit || null, name: ingredients[idx].name || lib?.name || '' })
  }

  const preview = macroMode === 'from_ingredients' ? previewMacros(ingredients, wholePortions(servings), library) : null

  // The AI call a pasted recipe, or a link the model read, came from: its save is reported with it (Developer → AI → Learned).
  // A page read by code alone, or a hand-made recipe, has none.
  const learnCall = useRef<string | null>(null)
  const learn = useReportAiSave()
  // A recipe opened afresh: an Estimate made for another one is never reported with this save.
  useEffect(() => { forgetLearnCall('recipe_macros') }, [])

  function applyParsedRecipe(parsed: ParsedRecipe) {
    learnCall.current = parsed.callId ?? null
    setTitle(parsed.title)
    setServings(String(Math.max(1, parsed.servings || 1)))
    setInstructions(parsed.instructions ?? '')
    setIngredients(parsed.ingredients.length
      ? parsed.ingredients.map(i => ({ name: i.name, quantity: i.quantity, unit: i.unit, note: i.note, library_ingredient_id: null }))
      : [{ ...EMPTY_ROW }])
    if (parsed.macro_estimate) {
      setMacroMode('manual')
      setCalories(parsed.macro_estimate.calories?.toString() ?? '')
      setProtein(parsed.macro_estimate.protein_g?.toString() ?? '')
      setCarbs(parsed.macro_estimate.carbs_g?.toString() ?? '')
      setFat(parsed.macro_estimate.fat_g?.toString() ?? '')
      setFiber('')   // AI estimate doesn't include fiber — reset, don't carry a stale value
      setSugar(parsed.macro_estimate.sugar_g?.toString() ?? '')
    }
  }

  async function handleParsePaste() {
    if (!pasteText.trim()) return
    setParsing(true)
    const tid = toast.loading('Parsing recipe with AI…')
    try {
      applyParsedRecipe(await parseRecipeText(pasteText))
      toast.dismiss(tid); toast.success('Parsed — review before saving')
      setPasteOpen(false); setPasteText('')
    } catch (err) {
      toast.dismiss(tid); toast.error((err as Error).message ?? 'Failed to parse')
    } finally {
      setParsing(false)
    }
  }

  async function handleParseUrl() {
    if (!urlInput.trim()) return
    setParsing(true)
    const tid = toast.loading('Reading the page…')
    try {
      const parsed = await parseRecipeFromLink(urlInput.trim())
      applyParsedRecipe(parsed)
      setSourceUrl(urlInput.trim())
      // A page that carries its recipe as structured data is read without AI: say so.
      toast.dismiss(tid); toast.success(parsed.usedAi ? 'Parsed — review before saving' : 'Read from the page, no AI used — review before saving')
      setPasteOpen(false); setUrlInput('')
    } catch (err) {
      toast.dismiss(tid); toast.error((err as Error).message ?? 'Failed to fetch/parse URL')
    } finally {
      setParsing(false)
    }
  }

  async function handleEstimateMacros() {
    const named = ingredients.filter(i => i.name.trim())
    if (!named.length) { toast.error('Add at least one ingredient first'); return }
    setEstimating(true)
    const tid = toast.loading('Estimating macros…')
    try {
      // AI last: the library computes what it can; only the rest goes to the model (none left: no AI call).
      const portions = wholePortions(servings)
      const plan = planMacroEstimate(named, portions, library)
      const ai = plan.rest.length ? await estimateRecipeMacros(plan.rest, portions) : null
      const { values, summary } = combineEstimate(plan, ai)
      setCalories(values.calories?.toString() ?? '')
      setProtein(values.protein_g?.toString() ?? '')
      setCarbs(values.carbs_g?.toString() ?? '')
      setFat(values.fat_g?.toString() ?? '')
      setSugar(values.sugar_g?.toString() ?? '')
      toast.dismiss(tid); toast.success(`${summary} — adjust if needed`)
    } catch (err) {
      toast.dismiss(tid); toast.error((err as Error).message ?? 'Failed to estimate')
    } finally {
      setEstimating(false)
    }
  }

  async function handleSave() {
    if (saving || !problem.check()) return
    if (editMode && !changed && !halfTyped) { onClose(); return }
    const input = {
      title, description: description.trim() || null, servings: wholePortions(servings),
      serving_label: cleanServingLabel(servingLabel),
      instructions: instructions.trim() || null,
      macro_mode: macroMode,
      calories: numOrNull(calories), protein_g: numOrNull(protein), carbs_g: numOrNull(carbs),
      fat_g: numOrNull(fat), fiber_g: numOrNull(fiber), sugar_g: numOrNull(sugar),
      source_url: sourceUrl.trim() || null,
      image_url: imageUrl.trim() || null,
      category: category || null,
      ingredients: ingredients.filter(i => i.name.trim()),
      ...(editMode ? { is_temp: isTemp } : {}),
    }
    try {
      if (editMode && recipe) await update.mutateAsync({ id: recipe.id, input })
      else                    await create.mutateAsync(input)
      const reports: SaveReport[] = []
      if (learnCall.current) {
        // The fields the AI filled, as saved (the ingredient lines in the learning layer's own "amount unit name; …" form).
        const lines = input.ingredients.map(i => [i.quantity, i.unit, i.name.trim()].filter(x => x !== null && x !== undefined && x !== '').join(' ')).join('; ')
        reports.push({ callId: learnCall.current, saved: { title: input.title.trim(), servings: input.servings, ingredients: lines.slice(0, 2000) } })
        learnCall.current = null
      }
      // An Estimate of this recipe: kept when the values are saved by hand ("manual"), left when the owner chose another way.
      const macroCall = takeLearnCall('recipe_macros')
      if (macroCall) {
        reports.push(input.macro_mode === 'manual'
          ? { callId: macroCall, saved: { calories: input.calories, protein_g: input.protein_g, carbs_g: input.carbs_g, fat_g: input.fat_g, sugar_g: input.sugar_g } }
          : { callId: macroCall, saved: {}, dismissed: true })
      }
      if (reports.length) learn.mutate(reports)
      onClose()
    } catch { return }   // the hook already toasted + logged
  }

  async function handleDelete() {
    if (!recipe) return
    const what = recipe.is_temp ? 'saved meal' : 'recipe'
    const result = await remove.run([recipe.id], { title: `Delete “${recipe.title}”?`, message: `Days you ate this ${what} keep their totals.`, done: `${recipe.title} deleted` })
    if (result === 'deleted' || result === 'gone') onClose()
  }

  const warn = (text: string, check: NonNullable<ReturnType<typeof checkMacroConsistency>>) => (
    <div data-tone="warn" className="tone-text mt-2 flex items-center gap-1.5 text-meta">
      <MacroWarningBadge result={check} />
      <span>{text}</span>
    </div>
  )

  return (
    <ModalShell
      open={open}
      onClose={close}
      onSubmit={() => { void handleSave() }}
      title={editMode ? 'Edit recipe' : 'New recipe'}
      size="lg"
      dismissible={!saving}
      headerActions={
        <Button variant="ghost" size="sm" icon={<Sparkles />} onClick={() => setPasteOpen(o => !o)} aria-pressed={pasteOpen}>
          Paste recipe
        </Button>
      }
      footer={
        <FormFooter onCancel={close} busy={saving || remove.busy} problem={problem.shown} deleteLabel="Delete recipe"
          onDelete={editMode ? handleDelete : undefined}
          note={editMode && <SwitchLine dense on={!isTemp} onChange={on => setIsTemp(!on)} label="Show in Library" />}>
          <Button variant="primary" onClick={() => { void handleSave() }} loading={saving}>
            {editMode ? 'Save' : 'Add'}
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-4">
        {pasteOpen && (
          <PasteBox onSave={() => { void (pasteMode === 'text' ? handleParsePaste() : handleParseUrl()) }} onFold={() => setPasteOpen(false)}>
            <SegmentedControl<'text' | 'url'>
              size="sm" value={pasteMode} onChange={setPasteMode}
              options={[{ value: 'text', label: 'Paste text' }, { value: 'url', label: 'From URL' }]}
            />
            {pasteMode === 'text' ? (
              <>
                <p className="text-meta text-accent-700">Paste a recipe (from anywhere) — AI fills in the title, servings, ingredients, instructions and a rough macro estimate (translated to Turkish).</p>
                <textarea value={pasteText} onChange={e => setPasteText(e.target.value)} rows={5} placeholder="Paste recipe text here"
                  aria-label="Recipe text" className="input resize-none" />
                <div className="flex gap-2">
                  <Button variant="ghost" block onClick={() => setPasteOpen(false)}>Cancel</Button>
                  <Button variant="primary" block onClick={handleParsePaste} loading={parsing} disabled={!pasteText.trim()} tip="Parse it with AI">Parse</Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-meta text-accent-700">Paste a recipe page link — AI fetches it, extracts the recipe and translates everything to Turkish.</p>
                <input value={urlInput} onChange={e => setUrlInput(e.target.value)} type="url" placeholder="https://…" aria-label="Recipe URL" className="input" />
                <div className="flex gap-2">
                  <Button variant="ghost" block onClick={() => setPasteOpen(false)}>Cancel</Button>
                  <Button variant="primary" block onClick={handleParseUrl} loading={parsing} disabled={!urlInput.trim()} tip="Fetch the page and parse it">Fetch</Button>
                </div>
              </>
            )}
          </PasteBox>
        )}

        <div className="flex items-center gap-2">
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Recipe title" aria-label="Recipe title" autoFocus={!editMode} data-autofocus={!editMode || undefined}
            aria-invalid={!!problem.shown && !title.trim()} className="input flex-1" />
          <Select value={category} onChange={e => setCategory(e.target.value as typeof category)} aria-label="Category"
            className="select w-auto shrink-0 capitalize">
            <option value="">Category</option>
            {(['breakfast', 'lunch', 'dinner', 'snack', 'supplement'] as const).map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>

        <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Short description (optional)" rows={2}
          aria-label="Description" className="input resize-none" />

        <div className="flex items-center gap-3">
          <label htmlFor="rm-servings" className="field-label !mb-0">Base servings</label>
          <input id="rm-servings" type="number" min="1" step="1" value={servings} onChange={e => setServings(e.target.value)} className="input w-24 text-center tabular-nums" />
          {/* One name per recipe (owner decision 6): what ONE serving is called. */}
          <PortionWordSelect value={servingLabel} emptyWord="portion" onChange={setServingLabel} ariaLabel="What one serving is called" className="w-32 min-w-0" />
        </div>

        <section>
          <h3 className="field-label">Ingredients</h3>
          <div className="flex flex-col gap-1.5">
            {ingredients.map((row, i) => (
              <div key={i} className="flex flex-col gap-1">
                <div {...ownEnter(addRow, undefined, true)} className="flex items-center gap-1.5">
                  <DecimalInput value={row.quantity} onValue={v => setRow(i, { quantity: v })} placeholder="Qty" aria-label="Quantity" autoFocus={i === focusRow}
                    className="input w-14 px-2 text-center tabular-nums" />
                  <input value={row.unit ?? ''} onChange={e => setRow(i, { unit: e.target.value })} placeholder="Unit" aria-label="Unit"
                    className="input w-16 px-2" />
                  <input value={row.name} onChange={e => setRow(i, { name: e.target.value })} placeholder="Ingredient" aria-label="Ingredient"
                    className="input min-w-0 flex-1 px-2" />
                  <IconButton label="Remove ingredient" onClick={() => removeRow(i)} className="text-fg-faint hover:text-danger"><X /></IconButton>
                </div>
                {macroMode === 'from_ingredients' && (
                  <div className="ml-[3.75rem] mr-11">
                    <RecipeModalFoodLink value={row.library_ingredient_id} rowName={row.name} library={library}
                      onChange={id => handleLinkChange(i, id)} onNew={() => setNewIngredientRow(i)} />
                  </div>
                )}
                {newIngredientRow === i && (
                  <UnsavedRows.Provider value={rows.hold}>
                    <NewIngredientInline
                      defaultName={row.name}
                      onCancel={() => setNewIngredientRow(null)}
                      onCreate={async draft => {
                        const created = await createLibraryItem.mutateAsync(draft)
                        setRow(i, { library_ingredient_id: created.id, unit: row.unit?.trim() || created.unit, name: row.name || created.name })
                        setNewIngredientRow(null)
                      }}
                    />
                  </UnsavedRows.Provider>
                )}
              </div>
            ))}
          </div>
          <Button variant="ghost" size="sm" className="mt-2 text-accent-600" icon={<Plus />} onClick={addRow}>Add ingredient</Button>
        </section>

        <div>
          <label htmlFor="rm-instructions" className="field-label">Instructions</label>
          <textarea id="rm-instructions" value={instructions} onChange={e => setInstructions(e.target.value)} placeholder="One step per line" rows={4}
            className="input resize-none" />
        </div>

        <section>
          {/* Label above the switch on a phone; side by side it cut the label off. */}
          <div className="mb-1.5 flex flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
            <h3 className="field-label mb-0">Macros (per serving)</h3>
            <SegmentedControl<MacroMode>
              size="sm" value={macroMode} onChange={setMacroMode}
              options={[{ value: 'manual', label: 'Manual' }, { value: 'from_ingredients', label: 'From ingredients' }]}
            />
          </div>

          {macroMode === 'manual' ? (
            <div>
              {canComputeFromIngredients(ingredients) && (
                <p className="mb-2 flex flex-wrap items-center gap-2 text-meta text-fg-muted">
                  Every ingredient is linked by weight, so the macros can follow them.
                  <Button size="sm" variant="ghost" onClick={() => setMacroMode('from_ingredients')} tip="Calculate from the ingredients">Calculate</Button>
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { v: calories, set: setCalories, label: 'Calories (kcal)' },
                  { v: protein,  set: setProtein,  label: 'Protein (g)' },
                  { v: carbs,    set: setCarbs,    label: 'Carbs (g)' },
                  { v: fat,      set: setFat,      label: 'Fat (g)' },
                  { v: fiber,    set: setFiber,    label: 'Fiber (g)' },
                  { v: sugar,    set: setSugar,    label: 'Sugar (g)' },
                ].map(m => (
                  <label key={m.label} className="block">
                    <span className="field-label">{m.label}</span>
                    <input value={m.v} onChange={e => m.set(e.target.value)} inputMode="decimal" className="input px-2 text-center tabular-nums" />
                  </label>
                ))}
              </div>
              {(() => {
                const num = (v: string) => (v.trim() === '' ? null : Number(v))
                const check = checkMacroConsistency(num(calories), num(protein), num(carbs), num(fat))
                return check?.inconsistent ? warn(`Calories don't match protein/carbs/fat — ${check.deltaPct}% off. Tap the badge for details.`, check) : null
              })()}
              <Button variant="ghost" size="sm" className="mt-2 text-accent-600" icon={<Sparkles />} onClick={handleEstimateMacros} loading={estimating}>
                Estimate
              </Button>
            </div>
          ) : (
            <div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { label: 'Calories (kcal)', v: preview?.calories },
                  { label: 'Protein (g)',     v: preview?.protein_g },
                  { label: 'Carbs (g)',       v: preview?.carbs_g },
                  { label: 'Fat (g)',         v: preview?.fat_g },
                  { label: 'Fiber (g)',       v: preview?.fiber_g },
                  { label: 'Sugar (g)',       v: preview?.sugar_g },
                ].map(m => (
                  <div key={m.label} className="rounded-row bg-surface-2 py-2 text-center">
                    <div className="text-ui font-bold text-fg tabular-nums">{preview?.contributed ? m.v : '—'}</div>
                    <div className="text-micro text-fg-muted">{m.label}</div>
                  </div>
                ))}
              </div>
              <p className="mt-1.5 text-meta text-fg-muted">
                {preview?.contributed
                  ? preview.skipped > 0 ? `Computed from linked ingredients — ${preview.skipped} skipped (link them and use g/ml to include).` : 'Computed live from linked ingredients.'
                  : 'Link ingredients above to a food (with a g/ml quantity) to compute macros automatically.'}
              </p>
              {(() => {
                if (!preview?.contributed) return null
                const check = checkMacroConsistency(preview.calories, preview.protein_g, preview.carbs_g, preview.fat_g)
                return check?.inconsistent ? warn(`These totals don't add up cleanly — ${check.deltaPct}% off. Likely one linked ingredient has bad source data.`, check) : null
              })()}
            </div>
          )}
        </section>

        <div>
          <label htmlFor="rm-image" className="field-label">Image URL (optional)</label>
          <div className="flex items-center gap-2">
            {imageUrl.trim() && (
              <img src={imageUrl} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-line object-cover" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
            )}
            <input id="rm-image" value={imageUrl} onChange={e => setImageUrl(e.target.value)} type="url" placeholder="https://…"
              aria-invalid={!!problem.shown && imageBad} className="input" />
          </div>
        </div>

        <input value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} placeholder="Source link (optional)" aria-label="Source link"
          aria-invalid={!!problem.shown && sourceBad} className="input" />
      </div>
    </ModalShell>
  )
}

/** The "Paste recipe" part: Enter reads the link, Ctrl/Cmd+Enter the text; the recipe itself is not saved by it. */
function PasteBox({ onSave, onFold, children }: { onSave: () => void; onFold: () => void; children: ReactNode }) {
  return <div {...ownEnter(onSave, onFold)} className="flex flex-col gap-2 rounded-card border border-accent-500/25 bg-accent-50 p-3">{children}</div>
}

// Inline "create a new library ingredient" form — appears under an ingredient
// row when the user picks "+ New library ingredient…" from the link select.
function NewIngredientInline({ defaultName, onCancel, onCreate }: {
  defaultName: string
  onCancel: () => void
  onCreate: (draft: { name: string; unit: string; calories: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null; fiber_g: number | null; sugar_g: number | null }) => Promise<void>
}) {
  const [name,     setName]     = useState(defaultName)
  const [unit,     setUnit]     = useState('g')
  const [calories, setCalories] = useState('')
  const [protein,  setProtein]  = useState('')
  const [carbs,    setCarbs]    = useState('')
  const [fat,      setFat]      = useState('')
  const [fiber,    setFiber]    = useState('')
  const [sugar,    setSugar]    = useState('')
  const [saving,   setSaving]   = useState(false)
  const problem = useFormProblem(!name.trim() ? 'Give it a name' : null)
  useHoldUnsaved(useDirty([name, unit, calories, protein, carbs, fat, fiber, sugar]))

  async function handleCreate() {
    if (saving || !problem.check()) return
    setSaving(true)
    try {
      await onCreate({
        name: name.trim(), unit: unit.trim() || 'g',
        calories: numOrNull(calories), protein_g: numOrNull(protein),
        carbs_g: numOrNull(carbs), fat_g: numOrNull(fat), fiber_g: numOrNull(fiber), sugar_g: numOrNull(sugar),
      })
    } catch {
      // The create hook (useMutationWithFeedback) already toasted + logged.
    } finally {
      setSaving(false)
    }
  }

  return (
    <div {...ownEnter(() => { void handleCreate() }, onCancel)} className="ml-[3.75rem] flex flex-col gap-1.5 rounded-row border border-accent-500/25 bg-accent-50 p-2.5">
      <p className="text-meta font-semibold text-accent-700">New food — macros per 100 {unit || 'g'}</p>
      <div className="flex gap-1.5">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Name" aria-label="Name" autoFocus
          aria-invalid={!!problem.shown} className="input flex-1 px-2" />
        <input value={unit} onChange={e => setUnit(e.target.value)} placeholder="Unit" aria-label="Unit" className="input w-14 px-2 text-center" />
      </div>
      <div className="grid grid-cols-3 gap-1 sm:grid-cols-6">
        {[
          { v: calories, set: setCalories, ph: 'kcal' },
          { v: protein,  set: setProtein,  ph: 'Protein' },
          { v: carbs,    set: setCarbs,    ph: 'Carbs' },
          { v: fat,      set: setFat,      ph: 'Fat' },
          { v: fiber,    set: setFiber,    ph: 'Fiber' },
          { v: sugar,    set: setSugar,    ph: 'Sugar' },
        ].map(m => (
          <input key={m.ph} value={m.v} onChange={e => m.set(e.target.value)} placeholder={m.ph} aria-label={m.ph} inputMode="decimal"
            className="input px-1 text-center tabular-nums" />
        ))}
      </div>
      {(() => {
        const num = (v: string) => (v.trim() === '' ? null : Number(v))
        const check = checkMacroConsistency(num(calories), num(protein), num(carbs), num(fat))
        return check?.inconsistent ? (
          <div data-tone="warn" className="tone-text flex items-center gap-1.5 text-meta">
            <MacroWarningBadge result={check} />
            <span>Calories don't match protein/carbs/fat — {check.deltaPct}% off.</span>
          </div>
        ) : null
      })()}
      {problem.shown && <p role="alert" className="text-meta font-medium text-danger">{problem.shown}</p>}
      <div className="mt-0.5 flex gap-1.5">
        <Button variant="ghost" size="sm" block onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" block onClick={() => { void handleCreate() }} loading={saving}>Add</Button>
      </div>
    </div>
  )
}
