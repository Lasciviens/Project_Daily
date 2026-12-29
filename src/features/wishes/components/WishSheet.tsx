import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter } from '../../../shared/ui'
import { useDeleteWish, useUpdateWish } from '../hooks/useWishes'
import { linkBad } from '../wishRules'
import { WishForm, type WishDraft } from './WishForm'
import type { WishItem } from '../types'
import { changedOnly } from '../../../shared/utils/changedOnly'

function draftOf(w: WishItem): WishDraft {
  return {
    title:        w.title,
    notes:        w.notes ?? '',
    kind:         w.kind,
    priority:     w.priority,
    status:       w.status,
    city:         w.city ?? '',
    country:      w.country ?? '',
    url:          w.url ?? '',
    period_start: w.period_start,
    period_end:   w.period_end,
    period_label: w.period_label,
  }
}

// Mounted only while editing (keyed by the row's id at the call site), so the
// draft is seeded exactly once — a background refetch of ['wish-items'] can
// never overwrite what is being typed.
export function WishSheet({ wish, onClose }: { wish: WishItem; onClose: () => void }) {
  const update = useUpdateWish()
  const remove = useDeleteWish()
  const [draft, setDraft] = useState<WishDraft>(() => draftOf(wish))
  const [opened] = useState(wish)
  const dirty = useDirty(draft)
  const busy = update.isPending || remove.busy
  const close = useGuardedClose(dirty && !busy, onClose)
  const missing = !draft.title.trim() ? 'title' : linkBad(draft.url, wish.url) ? 'url' : null
  const problem = useFormProblem(missing === 'title' ? 'Give it a name' : missing ? 'Use a link that starts with https://' : null)

  function save() {
    if (!problem.check()) return
    if (!dirty) { onClose(); return }
    // Only what was changed here: the rest may have been written elsewhere since this window opened.
    const patch = changedOnly({
      title:        draft.title.trim(),
      notes:        draft.notes.trim() || null,
      kind:         draft.kind,
      priority:     draft.priority,
      status:       draft.status,
      city:         draft.city.trim() || null,
      country:      draft.country.trim() || null,
      url:          draft.url.trim() || null,
      period_start: draft.period_start,
      period_end:   draft.period_end,
      period_label: draft.period_label,
    }, opened, ['period_start', 'period_end', 'period_label'])
    if (!Object.keys(patch).length) { onClose(); return }
    update.mutate({ id: wish.id, patch }, { onSuccess: onClose })
  }

  async function del() {
    const result = await remove.run([wish.id], { title: `Delete “${wish.title}”?`, done: 'Wish deleted' })
    if (result === 'deleted' || result === 'gone') onClose()
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={save}
      title="Edit wish"
      size="md"
      dismissible={!busy}
      footer={
        <FormFooter onCancel={close} onDelete={() => { void del() }} busy={busy} problem={problem.shown}>
          <Button variant="primary" onClick={save} loading={update.isPending}>Save</Button>
        </FormFooter>
      }
    >
      <WishForm draft={draft} onChange={patch => setDraft(d => ({ ...d, ...patch }))} missing={problem.shown ? missing : null} />
    </ModalShell>
  )
}
