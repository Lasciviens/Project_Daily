// Where a field goes, as its mark (Apple, Google Tasks, the app) — its own file so a list's iPhone badge (ImportMark)
// doesn't load the item screen's rules with FieldMark (WorkPage's first download, 14.12.2026).
import appleMark from '../../../assets/marks/apple.svg'
import googleMark from '../../../assets/marks/google.svg'
import { cx } from '../../ui'
import type { FieldGoes } from './itemScreenRules'

const appMark = `${import.meta.env.BASE_URL}logo.svg`

/** The picture alone (a list of where things go, the Calendar row's choices). Apple's logo is drawn in the text colour
 *  (`bg-fg`); `tint` gives it another (`bg-current`: the colour of the text around it, as an iPhone event's quiet mark). */
export function MarkIcon({ goes, tint = 'bg-fg' }: { goes: FieldGoes; tint?: string }) {
  if (goes === 'apple') {
    // Quoted: a build inlines the small SVG as a data URI with ' in it, which an unquoted url() can't hold (the mask
    // was dropped and the mark drew as a square).
    const mask = `url("${appleMark}")`
    return <span aria-hidden className={cx('h-full w-full', tint)} style={{ maskImage: mask, WebkitMaskImage: mask, maskSize: 'contain', WebkitMaskSize: 'contain', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat' }} />
  }
  return <img src={goes === 'app' ? appMark : googleMark} alt="" aria-hidden className="h-full w-full" draggable={false} />
}
