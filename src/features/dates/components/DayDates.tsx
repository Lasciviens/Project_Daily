import { TonePill, Truncate } from '../../../shared/ui'
import { useEntityModal } from '../../../shared/modals'
import { holidayShort } from '../../shop/norwayHolidays'
import { DATE_EMOJI, dateLine, datesOn } from '../dateRules'
import { useImportantDates } from '../hooks/useImportantDates'

/**
 * What a day is, over its plan: a public holiday by name and the important dates that fall on it (a tap opens one). One
 * line on every way to a day — Home's card, Personal's day and the Month's picked day — and nothing at all on a day with
 * neither. Never a row of the plan: it counts nowhere (NEVER_HIDES).
 */
export function DayDates({ day, className = '' }: { day: string; className?: string }) {
  const modal = useEntityModal()
  const { data } = useImportantDates()
  const holiday = holidayShort(day)
  const dates = datesOn(data ?? [], day)
  if (!holiday && dates.length === 0) return null
  return (
    <div aria-label="This day" role="group" className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`}>
      {holiday && <TonePill tone="danger">{holiday} · shops closed</TonePill>}
      {dates.map(d => (
        <button key={d.id} type="button" onClick={() => modal.open({ kind: 'important-date', id: d.id })} className="chip press-feedback h-[22px] hover:bg-surface-hover">
          <span aria-hidden>{DATE_EMOJI[d.kind]}</span><Truncate className="min-w-0">{dateLine(d, day)}</Truncate>
        </button>
      ))}
    </div>
  )
}
