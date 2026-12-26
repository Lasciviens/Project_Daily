// The phone's task row (owner, 26.12.2026: "B both"; THEME §5 "One look per job"): one geometry for every list a task is a
// row of — the day list (tasks, repeats, sessions, slots), Personal → Tasks, Work's list, a project's tasks. The ring and
// the ⋯ stand on the title's first line and take less width than a 44px box; both are still tapped over the row's whole
// height. A laptop and a tablet keep their own row.

/** A list in a card's 16px padding reaches 12px into it: the ring stands under the heading's first letter and the ⋯ ends
 *  at the card's margin, their tap areas in the padding. */
export const PHONE_LIST = '-mx-3'
/** The ring's column: 40px; a list with a time column in front sets a narrower `--tick-w`. */
const LEAD = '-my-1.5 flex w-[var(--tick-w,40px)] shrink-0 self-stretch !items-start !justify-end'
export const PHONE_ROW = {
  row: 'group relative flex min-h-10 cursor-pointer items-start rounded-row py-1.5 transition-colors duration-150 press-feedback',
  tick: `${LEAD} pr-2 pt-[5px]`,
  /** An icon in the ring's place (16px, on the ring's centre). */
  mark: `${LEAD} pr-2.5 pt-[7px]`,
  menu: '-my-1.5 flex shrink-0 items-stretch self-stretch [&_button]:!h-full [&_button]:!w-[35px] [&_button]:!items-start [&_button]:!justify-items-end [&_button]:!rounded-row [&_button]:!pr-3 [&_button]:!pt-1.5',
}
