import { useMemo, useState } from 'react'
import { useHevyRoutines } from '../hooks/useHevyRoutines'
import { useHevyExerciseTemplates } from '../hooks/useHevyExerciseTemplates'
import { CalendarPlus, ChevronDown, ClipboardList, FolderPlus, Pencil, Plus } from 'lucide-react'
import { Button, Card, EmptyState, IconButton, RowList, Skeleton, TonePill } from '../../../shared/ui'
import { SET_TYPE_META } from '../setTypeMeta'
import { formatSet } from '../setFormat'
import { usePlanThis } from '../../items/usePlanThis'
import { NewRoutineModal, EditRoutineModal } from './RoutineModals'
import { CreateRoutineFolderModal } from './CreateRoutineFolderModal'
import { ExerciseThumb } from '../exerciseMedia'
import type { HevyRoutine, HevyRoutineSet } from '../types.hevy'

// ─── Set chip display ─────────────────────────────────────────────────────────

function SetChip({ s, exerciseType }: { s: HevyRoutineSet; exerciseType?: string }) {
  const label = formatSet(s, exerciseType)
  if (s.type === 'normal' || !SET_TYPE_META[s.type]) return <span className="chip tabular-nums">{label}</span>
  const meta = SET_TYPE_META[s.type]
  return <TonePill tone={meta.tone} className="tabular-nums"><span className="sr-only">{meta.label}: </span>{label}</TonePill>
}

// ─── Exercise notes (collapsed by default — they can be long) ────────────────

function ExerciseNotes({ notes }: { notes: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className="-ml-1 inline-flex min-h-[44px] items-center gap-1 px-1 text-meta font-medium text-fg-muted"
      >
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        {open ? 'Hide notes' : 'Notes'}
      </button>
      {open && <p className="whitespace-pre-line text-meta italic text-fg-muted">{notes}</p>}
    </div>
  )
}

// ─── Routine Card ─────────────────────────────────────────────────────────────

const EXERCISES_PREVIEW = 5

function RoutineCard({ routine, typeById, onEdit }: { routine: HevyRoutine; typeById: Map<string, string>; onEdit: (r: HevyRoutine) => void }) {
  const plan = usePlanThis()
  const [expanded, setExpanded] = useState(false)
  const [showAllExercises, setShowAllExercises] = useState(false)

  const exerciseCount = routine.exercises?.length ?? 0
  const setCount      = routine.exercises?.reduce((acc, ex) => acc + (ex.sets?.length ?? 0), 0) ?? 0

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="flex items-start gap-2 py-2 pl-4 pr-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(o => !o)}
          className="flex min-h-[44px] min-w-0 flex-1 flex-col items-start justify-center gap-1 text-left"
        >
          <span className="text-lead font-semibold leading-tight text-fg">{routine.title}</span>
          <span className="flex flex-wrap items-center gap-2">
            {routine.folder?.title && <span className="chip">{routine.folder.title}</span>}
            <span className="text-meta tabular-nums text-fg-muted">
              {exerciseCount} exercise{exerciseCount !== 1 ? 's' : ''} · {setCount} sets
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button size="sm" icon={<CalendarPlus />} onClick={() => { void plan({ kind: 'training', routine }) }}>Plan</Button>
          <IconButton label="Edit routine" onClick={() => onEdit(routine)}><Pencil /></IconButton>
          <IconButton label={expanded ? 'Collapse' : 'Expand'} onClick={() => setExpanded(o => !o)}>
            <ChevronDown className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </IconButton>
        </div>
      </div>

      {expanded && (
        <div className="flex flex-col gap-2 border-t border-line px-3 py-3">
          {exerciseCount === 0 ? (
            <p className="text-meta italic text-fg-muted">No exercises</p>
          ) : (
            <>
              {(routine.exercises ?? [])
                .slice(0, showAllExercises ? undefined : EXERCISES_PREVIEW)
                .map((ex, exIdx) => (
                  <div key={ex.id} className="flex items-start gap-2.5 rounded-row border border-line bg-surface-2 px-2.5 py-2">
                    <ExerciseThumb title={ex.title} templateId={ex.exercise_template_id} size={52} />
                    <div className="min-w-0 flex-1">
                      <p className="text-body font-semibold leading-snug text-fg">
                        <span className="mr-1 tabular-nums text-fg-faint">{exIdx + 1}.</span>
                        {ex.title}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {(ex.sets ?? []).map((s, i) => <SetChip key={s.id ?? i} s={s} exerciseType={typeById.get(ex.exercise_template_id)} />)}
                      </div>
                      {ex.notes?.trim() && <ExerciseNotes notes={ex.notes.trim()} />}
                    </div>
                  </div>
                ))}
              {exerciseCount > EXERCISES_PREVIEW && (
                <button
                  type="button"
                  onClick={() => setShowAllExercises(o => !o)}
                  className="flex min-h-[44px] items-center gap-1 text-left text-meta font-semibold text-accent-600"
                >
                  <ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform ${showAllExercises ? 'rotate-180' : ''}`} />
                  {showAllExercises ? 'Show less' : `All · ${exerciseCount}`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  )
}

// ─── RoutinesTab ──────────────────────────────────────────────────────────────

// As many ≥ 24rem columns as fit, sharing the width: two on a laptop, five
// on a big monitor — never two cards stretched across the whole page.
const ROUTINE_GRID = 'grid grid-cols-1 items-start gap-3 sm:grid-cols-[repeat(auto-fill,minmax(24rem,1fr))]'

export function RoutinesTab() {
  const { data: routines = [], isLoading } = useHevyRoutines()
  const { data: templates = [] } = useHevyExerciseTemplates()
  const typeById = useMemo(() => new Map(templates.map(t => [t.id, t.type])), [templates])
  const [newOpen,       setNewOpen]       = useState(false)
  const [folderOpen,    setFolderOpen]    = useState(false)
  const [editingRoutine, setEditingRoutine] = useState<HevyRoutine | null>(null)

  if (isLoading) {
    return (
      <div className={ROUTINE_GRID}>
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} rounded="rounded-card" className="h-[72px]" />)}
      </div>
    )
  }

  return (
    <>
      <div className="mb-1 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-lead font-semibold text-fg">Routines</h3>
          <p className="text-meta tabular-nums text-fg-muted">{routines.length} routine{routines.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button icon={<FolderPlus />} onClick={() => setFolderOpen(true)}>New folder</Button>
          <Button variant="primary" icon={<Plus />} onClick={() => setNewOpen(true)}>New routine</Button>
        </div>
      </div>
      {/* Hevy's API can create and edit routines but has no delete. */}
      <p className="mb-3 max-w-xl text-meta text-fg-muted">To delete a routine, delete it in the Hevy app — it disappears here on the next Sync.</p>

      {routines.length === 0 ? (
        <EmptyState bordered icon={<ClipboardList />} title="No routines yet" description="Sync from Hevy or create one here." />
      ) : (
        <RowList className={ROUTINE_GRID}>
          {routines.map(r => <RoutineCard key={r.id} routine={r} typeById={typeById} onEdit={setEditingRoutine} />)}
        </RowList>
      )}

      <NewRoutineModal isOpen={newOpen} onClose={() => setNewOpen(false)} />
      <CreateRoutineFolderModal open={folderOpen} onClose={() => setFolderOpen(false)} />
      <EditRoutineModal routine={editingRoutine} onClose={() => setEditingRoutine(null)} />
    </>
  )
}
