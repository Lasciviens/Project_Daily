import { useMemo, useState, type ReactNode } from 'react'
import { History } from 'lucide-react'
import { Button, EmptyState, PageBoard, Skeleton, useBoardStep } from '../../../shared/ui'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useAuditLogs, useClearAuditLogs, type AuditLog } from '../hooks/useLogs'
import { CascadeBlock, LogRow } from './ActivityLogRows'
import { ActivityLogDetail } from './ActivityLogDetail'
import { ActivityLogFilters, type ActivityFilterState } from './ActivityLogFilters'
import { openUndoSave } from '../hooks/useUndoSave'
import { DETAIL_PANE_FROM, LIST_DETAIL_BOARD, paneSelection, type ListDetailSection } from '../developerBoards'
import { confirmDelete } from '../../../shared/modals'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'

// CRUD audit trail as a readable timeline. Range is a preset (incl. 1h) OR an
// explicit from/to window; type/operation/actor filter the loaded rows. On a
// wide page the picked change opens in a pane beside the list
// (developerBoards.ts → LIST_DETAIL_BOARD); on phones it opens in place.
// Any save (a transaction) can be undone from here: a preview first (the
// `undo-save` popup, UndoSaveSheet), then one database transaction
// (migrations 150/151).

function Timeline({ groups, expanded, onToggle, picked, onPick, onUndo }: {
  groups: AuditLog[][]
  expanded: string | null
  onToggle: (id: string) => void
  picked: string | null
  onPick: (id: string) => void
  onUndo: (txId: number) => void
}) {
  const paneMode = useBoardStep() >= DETAIL_PANE_FROM
  return (
    <div className="flex flex-col gap-2">
      {groups.map(group => (
        group.length === 1
          ? paneMode
            ? <LogRow key={group[0].id} log={group[0]} onSelect={() => onPick(group[0].id)} selected={picked === group[0].id} />
            : <LogRow key={group[0].id} log={group[0]} expanded={expanded === group[0].id} onToggle={() => onToggle(group[0].id)} onUndo={onUndo} />
          : paneMode
            ? <CascadeBlock key={group[0].id} group={group} selectedId={picked} onSelect={onPick} onUndo={onUndo} />
            : <CascadeBlock key={group[0].id} group={group} expandedId={expanded} onToggle={onToggle} onUndo={onUndo} />
      ))}
    </div>
  )
}

export function ActivityLogTab() {
  const [filters, setFilters] = useState<ActivityFilterState>({
    rangeHours: 168, customFrom: '', customTo: '', tableFilter: 'all', opFilter: 'all', actorFilter: 'all',
  })
  const { rangeHours, customFrom, customTo, tableFilter, opFilter, actorFilter } = filters
  const [expanded, setExpanded] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)

  const { data: logs = [], isLoading, isFetching, error, refetch } = useAuditLogs({ rangeHours, customFrom, customTo })
  const clearLogs = useClearAuditLogs()
  // Clear all comes with a log: while it loads, its room is kept only when the log had entries last time on this
  // device (an empty log's bar lost it when the data landed: THEME.md §5).
  const clearRoom = useRememberedFlag('developer:log', logs.length > 0, !isLoading && !error) && isLoading

  const filtered = useMemo(() => logs.filter(l =>
    (tableFilter === 'all' || l.table_name === tableFilter) &&
    (opFilter === 'all' || l.operation === opFilter) &&
    (actorFilter === 'all' || l.actor === actorFilter)
  ), [logs, tableFilter, opFilter, actorFilter])

  const groups = useMemo(() => {
    const out: AuditLog[][] = []
    for (const log of filtered) {
      const last = out[out.length - 1]
      if (last && last[0].tx_id === log.tx_id) last.push(log)
      else out.push([log])
    }
    return out
  }, [filtered])

  const shownId = paneSelection(filtered.map(l => l.id), picked)
  const shown = filtered.find(l => l.id === shownId) ?? null
  const linkedCount = shown ? (groups.find(g => g.some(l => l.id === shown.id))?.length ?? 1) : 0

  function handleClear() {
    void confirmDelete({ title: 'Clear the activity log?', message: 'The deleted-row snapshots it keeps go with it, and its saves can no longer be undone.', confirmLabel: 'Clear all', remove: () => clearLogs.mutateAsync(), done: 'Activity log cleared' })
  }

  let list: ReactNode
  if (isLoading) {
    list = (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} rounded="rounded-card" className="h-11" />)}
      </div>
    )
  } else if (error) {
    list = <FailedRead what="the activity log" error={error} onRetry={() => { void refetch() }} retrying={isFetching} />
  } else if (filtered.length === 0) {
    list = logs.length > 0
      ? <EmptyState bordered icon={<History />} title="No entries match"
          action={<Button size="sm" tip="Clear the filters" onClick={() => setFilters(f => ({ ...f, tableFilter: 'all', opFilter: 'all', actorFilter: 'all' }))}>Clear</Button>} />
      : <EmptyState bordered icon={<History />} title="No activity in this window" />
  } else {
    list = <Timeline groups={groups} expanded={expanded} onToggle={id => setExpanded(e => e === id ? null : id)} picked={shownId} onPick={setPicked} onUndo={openUndoSave} />
  }

  const sections: Record<ListDetailSection, ReactNode> = {
    toolbar: (
      <ActivityLogFilters
        {...filters}
        set={patch => setFilters(f => ({ ...f, ...patch }))}
        logs={logs}
        shown={filtered.length}
        hasLogs={logs.length > 0}
        clearRoom={clearRoom}
        isFetching={isFetching}
        onRefresh={() => { void refetch() }}
        onClear={() => { void handleClear() }}
        clearing={clearLogs.isPending}
      />
    ),
    list: (
      <div>
        {list}
        <p className="mt-3 text-meta tabular-nums text-fg-muted">{filtered.length} / {logs.length} entries · retention 30 days</p>
      </div>
    ),
    // Nothing listed → no pane: the list's own empty state already says so.
    detail: isLoading || error || !shown ? null : <ActivityLogDetail log={shown} linkedCount={linkedCount} onUndo={openUndoSave} />,
  }

  return <PageBoard sections={sections} layout={LIST_DETAIL_BOARD} stackGap="gap-3" stackClassName="max-w-4xl" />
}
