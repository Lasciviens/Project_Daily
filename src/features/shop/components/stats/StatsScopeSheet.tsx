import { useMemo, useState } from 'react'
import { FilterSheet } from '../../../../shared/components/FilterSheet'
import { ListSearch } from '../../../../shared/components/ListBar'
import { NO_SCOPE, scopeActive, toggleScope, type ScopeSection, type StatsScope } from '../../statsModel'
import { filterThingOptions, type ScopeOptions } from './statsScopeOptions'
import { ScopeChecklist } from './ScopeChecklist'

/**
 * The Stats screen's top filter: categories, money chains, things and stores.
 * Any pick inside a section will do; every section with picks must match.
 * Each tap applies at once (the screen behind follows).
 */
export function StatsScopeSheet({ open, onClose, scope, options, onChange, matching }: {
  open: boolean; onClose: () => void; scope: StatsScope; options: ScopeOptions; onChange: (s: StatsScope) => void
  /** Things the picks leave. */
  matching: number
}) {
  const [query, setQuery] = useState('')
  const active = scopeActive(scope)
  const things = useMemo(() => filterThingOptions(options.things, query), [options.things, query])
  const props = (section: ScopeSection) => ({
    picked: scope[section],
    onToggle: (key: string) => onChange(toggleScope(scope, section, key)),
    onClear: () => onChange({ ...scope, [section]: [] }),
  })
  if (!open) return null
  return (
    <FilterSheet shown={matching} picked={active} resetTip="Reset — clear the filters" onReset={() => onChange(NO_SCOPE)} onClose={onClose}>
      <p className="px-1 text-meta text-fg-muted">Any pick inside a section counts; picks in different sections must all match.</p>
      <ScopeChecklist title="Categories" note="A category takes its subcategories along; accessories follow their item." options={options.categories} {...props('categories')} />
      {options.chains.length > 0 && <ScopeChecklist title="Money chains" note="Every thing in the chain, with its accessories." options={options.chains} {...props('chains')} />}
      <ScopeChecklist title="Things" note="A thing takes its accessories along." options={things} cap={query ? undefined : 10} noun="things" empty={query ? 'No thing matches.' : undefined} {...props('things')}>
        <ListSearch value={query} onChange={setQuery} label="Search things" placeholder="Search things" name="stats-things" slash={false} className="max-w-md" />
      </ScopeChecklist>
      {options.stores.length > 0 && <ScopeChecklist title="Stores" options={options.stores} cap={8} noun="stores" {...props('stores')} />}
    </FilterSheet>
  )
}
