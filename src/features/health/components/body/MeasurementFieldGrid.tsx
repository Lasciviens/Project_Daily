import type { FieldDef, MeasKey, MeasurementValues } from '../../../training/bodyMeasurementFields'

export function MeasurementFieldGrid({ label, fields, values, onChange, withUnit, autoFocus, invalid }: {
  label: string
  fields: FieldDef[]
  values: MeasurementValues
  onChange: (key: MeasKey, val: string) => void
  withUnit?: boolean
  /** The cursor starts in the first field (a new measurement). */
  autoFocus?: boolean
  /** Nothing usable is typed: the first field takes the focus. */
  invalid?: boolean
}) {
  return (
    <fieldset>
      <legend className="field-label">{label}</legend>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {fields.map((f, i) => (
          <label key={f.key} className="block">
            <span className="field-label">{f.label}{withUnit ? ` (${f.unit})` : ''}</span>
            <input
              type="text"
              inputMode="decimal"
              value={values[f.key]}
              onChange={e => onChange(f.key, e.target.value)}
              placeholder="—"
              autoFocus={autoFocus && i === 0} data-autofocus={(autoFocus && i === 0) || undefined}
              aria-invalid={(invalid && i === 0) || undefined}
              className="input w-full"
            />
          </label>
        ))}
      </div>
    </fieldset>
  )
}
