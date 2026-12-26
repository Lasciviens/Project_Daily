import { useState } from 'react'
import { ExternalLink, Plus, Trash2 } from 'lucide-react'
import { Button, RowList } from '../../../shared/ui'
import { useFormProblem } from '../../../shared/modals'
import { LINK_PROBLEM, linkIsBad } from '../../../shared/utils/linkProblem'
import { ownEnter } from '../../../shared/modals/ownEnter'
import { usePinnedLinks, useCreatePinnedLink, useDeletePinnedLink } from '../hooks/useWork'

const MAX_LINKS = 10

// Rendered inside WorkSidebar's rail card (no chrome of its own).
export default function PinnedLinksWidget() {
  const { data: links = [] } = usePinnedLinks()
  const createLink = useCreatePinnedLink()
  const deleteLink = useDeletePinnedLink()

  const [showAdd, setShowAdd] = useState(false)
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const noTitle = !title.trim()
  const badUrl = !url.trim() || linkIsBad(url, null)
  const problem = useFormProblem(noTitle ? 'Give it a name' : badUrl ? LINK_PROBLEM : null)

  function resetForm() {
    setTitle('')
    setUrl('')
    setShowAdd(false)
  }

  async function handleAdd() {
    if (createLink.isPending || !problem.check()) return
    try {
      await createLink.mutateAsync({ title: title.trim(), url: url.trim() })
      resetForm()
    } catch { /* toasted by the hook; keep the form so nothing typed is lost */ }
  }

  const canAdd = links.length < MAX_LINKS

  return (
    <div className="flex flex-col gap-2">
      {/* There also without links, so the last one can leave. */}
      <RowList as="ul" className="flex flex-wrap gap-2 empty:hidden">
        {links.map(link => (
          <li key={link.id} className="group flex min-h-[40px] items-center rounded-full border border-line bg-surface-2 pl-3 [@media(pointer:coarse)]:min-h-[44px]">
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 whitespace-nowrap text-body font-medium text-fg-2 [@media(hover:hover)]:hover:text-accent-600"
            >
              {link.title} <ExternalLink aria-hidden className="h-3 w-3 text-fg-faint" />
            </a>
            <button
              type="button"
              onClick={() => void deleteLink.run([link.id], { title: `Delete “${link.title}”?`, done: 'Link deleted' })}
              aria-label={`Delete ${link.title}`} title={`Delete ${link.title}`}
              className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full text-fg-faint transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:hover:text-danger focus-visible:opacity-100 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px]"
            >
              <Trash2 aria-hidden className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </RowList>

      {showAdd ? (
        <div {...ownEnter(() => { void handleAdd() }, resetForm)} className="flex flex-col gap-2">
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            aria-invalid={!!problem.shown && noTitle}
            placeholder="Title (e.g. Jira)"
            aria-label="Link title"
            className="input"
            autoFocus
          />
          <div className="flex flex-col gap-1">
            <input
              type="url"
              value={url}
              onChange={e => setUrl(e.target.value)}
              placeholder="https://…"
              aria-label="Link URL"
              aria-invalid={!!problem.shown && badUrl}
              className="input"
            />
            {problem.shown && <span role="alert" className="px-1 text-meta font-medium text-danger">{problem.shown}</span>}
          </div>
          <div className="flex gap-2">
            <Button variant="primary" size="sm" className="flex-1" onClick={() => void handleAdd()} loading={createLink.isPending}>Add link</Button>
            <Button variant="ghost" size="sm" onClick={resetForm} disabled={createLink.isPending}>Cancel</Button>
          </div>
        </div>
      ) : canAdd ? (
        <Button variant="ghost" size="sm" icon={<Plus />} onClick={() => setShowAdd(true)} className="self-start">Add link</Button>
      ) : null}
    </div>
  )
}
