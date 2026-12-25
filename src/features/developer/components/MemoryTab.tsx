import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Brain, Plus } from 'lucide-react'
import { entityModal } from '../../../shared/modals'
import { Button, EmptyState, PageBoard, RowList, Skeleton, useBoardStep } from '../../../shared/ui'
import { useMemories, useCreateMemory, useDeleteMemory } from '../../ai/hooks/useMemory'
import { MemoryRow } from './MemoryRow'
import { MemoryDetail } from './MemoryDetail'
import { KIND_LABEL, KINDS } from './memoryMeta'
import type { AiMemory } from '../../ai/api/memoryApi'
import { DETAIL_PANE_FROM, LIST_DETAIL_BOARD, paneSelection, type ListDetailSection } from '../developerBoards'
import { Select } from '../../../shared/components/Select'
import { TabTrack } from '../../../shared/components/TabTrack'

// Durable ai_memory rows (migration 064): the notes about the owner that Ask AI reads with its `get_about_me` tool
// (it never writes them: the old chat's save_memory is gone). The one place to see, add, correct or delete them. On a wide page the
// picked memory is edited in a pane beside the list (developerBoards.ts); on
// phones a row opens the edit sheet.

function QuickAdd() {
  const create = useCreateMemory()
  const [kind, setKind] = useState<AiMemory['kind']>('fact')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || !content.trim()) return
    create.mutate(
      { kind, title: title.trim(), content: content.trim() },
      { onSuccess: () => { setTitle(''); setContent('') } },
    )
  }

  return (
    <form onSubmit={handleSubmit} className="card flex flex-col gap-2 p-3 sm:flex-row">
      <Select value={kind} onChange={e => setKind(e.target.value as AiMemory['kind'])} aria-label="Kind" className="select sm:w-36">
        {KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
      </Select>
      <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" aria-label="Title" className="input sm:flex-1" />
      <input value={content} onChange={e => setContent(e.target.value)} placeholder="What should the AI remember?" aria-label="Content" className="input sm:flex-[2]" />
      <Button type="submit" variant="primary" icon={<Plus />} loading={create.isPending} disabled={!title.trim() || !content.trim()}>
        Add memory
      </Button>
    </form>
  )
}

function MemoryList({ memories, kind, picked, onPick, onDelete }: {
  memories: AiMemory[]
  /** The kind the list is filtered to. */
  kind: string
  picked: string | null
  onPick: (id: string) => void
  onDelete: (memory: AiMemory) => void
}) {
  const paneMode = useBoardStep() >= DETAIL_PANE_FROM
  return (
    <RowList as="ul" scope={kind} className="card divide-y divide-line overflow-hidden">
      {memories.map(memory => (
        <MemoryRow
          key={memory.id}
          memory={memory}
          onEdit={() => entityModal.open({ kind: 'memory', id: memory.id })}
          onDelete={() => onDelete(memory)}
          onSelect={paneMode ? () => onPick(memory.id) : undefined}
          selected={paneMode && picked === memory.id}
        />
      ))}
    </RowList>
  )
}

export function MemoryTab() {
  const { data: memories = [], isLoading, error, refetch } = useMemories()
  const deleteMemory = useDeleteMemory()
  const [kindFilter, setKindFilter] = useState<AiMemory['kind'] | 'all'>('all')
  const [picked, setPicked] = useState<string | null>(null)

  const filtered = useMemo(
    () => kindFilter === 'all' ? memories : memories.filter(m => m.kind === kindFilter),
    [memories, kindFilter],
  )
  const shownId = paneSelection(filtered.map(m => m.id), picked)
  const shown = filtered.find(m => m.id === shownId) ?? null

  // An unsaved edit in the pane. While there is one the pane is pinned to
  // that memory (a new memory added on top can't take the pane over), and
  // anything that would swap it out asks first — the pane is keyed by id,
  // so a swap drops the draft (the phone's sheet is modal and can't).
  const dirtyRef = useRef(false)
  const handleDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty
    if (dirty && shownId) setPicked(p => p ?? shownId)
  }, [shownId])
  async function mayLeave(nextShownId: string | null): Promise<boolean> {
    if (!dirtyRef.current || nextShownId === shownId) return true
    return entityModal.confirm({
      title: 'Discard your changes?',
      message: shown ? `Your edit to "${shown.title}" hasn't been saved.` : undefined,
      confirmLabel: 'Discard',
      destructive: true,
    })
  }
  async function pick(id: string) {
    if (await mayLeave(id)) setPicked(id)
  }
  async function changeKind(next: AiMemory['kind'] | 'all') {
    const nextIds = (next === 'all' ? memories : memories.filter(m => m.kind === next)).map(m => m.id)
    if (await mayLeave(paneSelection(nextIds, picked ?? shownId))) setKindFilter(next)
  }

  async function handleDelete(memory: AiMemory) {
    await deleteMemory.run([memory.id], { title: `Delete "${memory.title}"?`, done: 'Memory deleted' })
  }

  let list: ReactNode
  if (isLoading) {
    list = (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} rounded="rounded-row" className="h-20" />)}
      </div>
    )
  } else if (error) {
    list = (
      <EmptyState
        bordered
        icon={<AlertTriangle />}
        title="Couldn't load memories"
        description={(error as Error).message}
        action={<Button size="sm" onClick={() => { void refetch() }}>Try again</Button>}
      />
    )
  } else if (filtered.length === 0) {
    list = (
      <EmptyState
        bordered
        icon={<Brain />}
        title={memories.length === 0 ? 'Nothing remembered yet' : 'No memories of this kind'}
        description={memories.length === 0
          ? 'Facts, preferences and summaries about you. Add one above: Ask AI reads them with its About me tool when an answer depends on who you are.'
          : undefined}
      />
    )
  } else {
    list = <MemoryList memories={filtered} kind={kindFilter} picked={shownId} onPick={id => { void pick(id) }} onDelete={m => { void handleDelete(m) }} />
  }

  const sections: Record<ListDetailSection, ReactNode> = {
    toolbar: (
      <div className="flex flex-col gap-4">
        <p className="text-meta text-fg-muted">These are the notes Ask AI reads about you, with its “About me” tool. It only reads them: you add, correct and delete them here. The tool can be switched off in Settings.</p>
        <QuickAdd />
        <TabTrack role="tablist" aria-label="Filter by kind">
          <button type="button" role="tab" aria-selected={kindFilter === 'all'} onClick={() => { void changeKind('all') }} className="pill-tab">
            All <span className="count-badge">{memories.length}</span>
          </button>
          {KINDS.map(k => {
            const count = memories.filter(m => m.kind === k).length
            if (count === 0) return null
            return (
              <button key={k} type="button" role="tab" aria-selected={kindFilter === k} onClick={() => { void changeKind(kindFilter === k ? 'all' : k) }} className="pill-tab">
                {KIND_LABEL[k]} <span className="count-badge">{count}</span>
              </button>
            )
          })}
        </TabTrack>
      </div>
    ),
    list,
    detail: shown ? <MemoryDetail key={shown.id} memory={shown} onDelete={() => { void handleDelete(shown) }} onDirtyChange={handleDirty} /> : null,
  }

  return <PageBoard sections={sections} layout={LIST_DETAIL_BOARD} stackGap="gap-3" stackClassName="max-w-4xl" />
}
