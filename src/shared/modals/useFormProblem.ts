import { useEffect, useState } from 'react'

/**
 * What is missing, said when Save is tapped and not before (THEME §8): Save is never grey without a word. `check()` in the
 * save: false when something is missing; the words then stand in the footer (`FormFooter problem`) and the first field marked
 * `aria-invalid` takes the focus. They go by themselves when the problem does.
 */
export function useFormProblem(problem: string | null): { shown: string | null; check: () => boolean } {
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (!asked) return
    const top = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document
    top.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [asked])
  return { shown: asked ? problem : null, check: () => { if (!problem) return true; setAsked(n => n + 1); return false } }
}
