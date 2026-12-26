import { Clock, X } from 'lucide-react'
import { TimeInput } from '../../../shared/components/TimeField'
import { chipClass } from '../../../shared/components/plan-modal/fieldStyles'

/** A time of day as a sheet chip ("08:00"): tap for the wheel; × takes it off. */
export function TimeChip({ value, onChange, onRemove, label }: {
  value: string
  onChange: (t: string) => void
  onRemove?: () => void
  /** Accessible name ("Dose time", "Remind until"). */
  label: string
}) {
  return (
    <span className="inline-flex items-center">
      <TimeInput label={label} value={value} onChange={onChange} className={chipClass('set', onRemove ? 'rounded-r-none pr-1.5' : undefined)}>
        {t => <><Clock aria-hidden />{t}</>}
      </TimeInput>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${value}`}
          className={chipClass('set', 'rounded-l-none !px-1.5 text-fg-muted hover:text-danger')}>
          <X aria-hidden />
        </button>
      )}
    </span>
  )
}
