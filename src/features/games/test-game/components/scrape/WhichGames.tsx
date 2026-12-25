import { useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { FieldSelect, type FieldChoice } from '../../../../../shared/components/FieldSelect'
import { Truncate } from '../../../../../shared/ui'
import { primaryVariant } from './tgScrapeModel'
import { FILTER_LABEL, batchMatches, type BatchFilter } from './tgScrapeQueueModel'

const PICK = 'input input-bar flex min-w-0 flex-1 items-center justify-between gap-1.5 font-medium @[40rem]:max-w-[16rem]'
const FILTERS = Object.keys(FILTER_LABEL) as BatchFilter[]
const ALL = 'all'
const Chevron = () => <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />

/** Which games Fix all and the by-hand Find work through: what they lack, and one console or every one. */
export function WhichGames({ games }: { games: TgGame[] }) {
  const { filter, system } = useTestGameStore(s => s.scrapeBatch)
  const update = useTestGameStore(s => s.updateScrapeBatch)
  const filters = useMemo(() => FILTERS.map((f): FieldChoice<BatchFilter> => ({ value: f, label: FILTER_LABEL[f], count: games.filter(g => batchMatches(g, f)).length })), [games])
  const systems = useMemo(() => {
    const m = new Map<string, number>()
    for (const g of games) { const s = primaryVariant(g)?.esde_system; if (s) m.set(s, (m.get(s) ?? 0) + 1) }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([s, n]): FieldChoice<string> => ({ value: s, label: platformInfo(s).name === s ? s : `${platformInfo(s).name} (${s})`, count: n }))
  }, [games])
  return (
    <div className="flex min-w-0 items-center gap-2">
      <FieldSelect value={filter} options={filters} onChange={v => update({ filter: v })} label="Which games" align="start" buttonClassName={PICK}>
        {shown => <><Truncate>{shown?.label}</Truncate><Chevron /></>}
      </FieldSelect>
      <FieldSelect value={system || ALL} options={[{ value: ALL, label: 'All systems', count: games.length }, ...systems]} onChange={v => update({ system: v === ALL ? '' : v })} label="System" align="end" long buttonClassName={PICK}>
        {shown => <><Truncate>{system ? platformInfo(system).name : shown?.label}</Truncate><Chevron /></>}
      </FieldSelect>
    </div>
  )
}
