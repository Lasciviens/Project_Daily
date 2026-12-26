// The tight task row (look a / b; src/shared/look.ts), shared by the To do row and the day list's other rows so they line
// up: the ring and the ⋯ stand on the title's first line and take less width; both are still tapped over the row's whole
// height, out to the list's edge. The list reaches 12px into its card's padding (LIST), so the ring stands under the
// heading's first letter and the ⋯ ends at the card's own margin.
export const TIGHT_LIST = '-mx-3'
/** The ring's column; a list with a time column in front sets a narrower `--tick-w`. */
const LEAD_BOX = '-my-1.5 flex w-[var(--tick-w,40px)] shrink-0 self-stretch !items-start !justify-end'
export const TIGHT_ROW = {
  row: 'group relative flex min-h-10 cursor-pointer items-start rounded-row py-1.5 transition-colors duration-150 press-feedback',
  tick: `${LEAD_BOX} pr-2 pt-[5px]`,
  /** An icon in the ring's place (16px, on the ring's centre). */
  mark: `${LEAD_BOX} pr-2.5 pt-[7px]`,
  menu: '-my-1.5 flex shrink-0 items-stretch self-stretch [&_button]:!h-full [&_button]:!w-[35px] [&_button]:!items-start [&_button]:!justify-items-end [&_button]:!rounded-row [&_button]:!pr-3 [&_button]:!pt-1.5',
}
