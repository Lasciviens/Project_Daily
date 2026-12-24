import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button } from '../../../shared/ui'
import { filterCount, type FilterGroup, type FilterKind, type LibraryFilters } from '../libraryFilters'

const CHIP = 'pill-tab !gap-1.5 !px-3 border border-line [&[aria-pressed=true]]:border-transparent'

/** The library's filters beside its status: chips to tick, several at once. They act at once; the button only closes. */
export function LibraryFilterSheet({ groups, filters, shown, onToggle, onReset, onClose }: {
  groups: FilterGroup[]; filters: LibraryFilters; shown: number
  onToggle: (kind: FilterKind, value: string) => void; onReset: () => void; onClose: () => void
}) {
  return (
    <ModalShell
      onClose={onClose} title="Filters"
      headerActions={filterCount(filters) > 0 && <Button size="sm" variant="ghost" tip="Take every filter off" onClick={onReset}>Reset</Button>}
      footer={<Button variant="primary" block onClick={onClose}>{`Show ${shown.toLocaleString('en-GB')}`}</Button>}
    >
      <div className="flex flex-col gap-5">
        {groups.map(g => (
          <section key={g.kind}>
            <h3 className="section-label mb-2">{g.label}</h3>
            <div role="group" aria-label={g.label} className="flex flex-wrap gap-2">
              {g.choices.map(c => (
                <button key={c.value} type="button" aria-pressed={(filters[g.kind] as string[]).includes(c.value)} onClick={() => onToggle(g.kind, c.value)} className={CHIP}>
                  {c.label}<span className="tabular-nums opacity-70">{c.count.toLocaleString('en-GB')}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </ModalShell>
  )
}
