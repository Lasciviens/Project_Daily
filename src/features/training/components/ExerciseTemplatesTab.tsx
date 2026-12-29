import { useState, useMemo } from 'react'
import { useHevyExerciseTemplates } from '../hooks/useHevyExerciseTemplates'
import { ExerciseThumb, ExerciseGifPicker } from '../exerciseMedia'
import { exerciseTypeLabel, muscleLabel } from '../hevyEnums'
import { CreateExerciseModal } from './CreateExerciseModal'
import type { HevyExerciseTemplate } from '../types.hevy'
import { Dumbbell, Plus } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { Button, EmptyState, Skeleton, FoldArrow } from '../../../shared/ui'
import { ListSearch } from '../../../shared/components/ListBar'

// Friendly labels for Hevy's exercise types live in hevyEnums.ts (the
// New exercise form uses the same ones).
function TypeChip({ type }: { type: string }) {
  return (
    <span className="chip shrink-0">{exerciseTypeLabel(type)}</span>
  )
}

function TemplateCard({ t }: { t: HevyExerciseTemplate }) {
  const modal = useEntityModal()
  const muscles = t.secondary_muscle_groups ?? []
  return (
    <div className="card flex flex-col gap-2 p-4 sm:p-5">
      <div className="flex items-start gap-2.5">
        <ExerciseThumb title={t.title} templateId={t.id} size={64} />
        <div className="flex-1 min-w-0 flex items-start justify-between gap-2">
          {/* The name opens the exercise too, so one with no picture still has its popup (Hevy's history). */}
          <button type="button" onClick={() => modal.open({ kind: 'exercise', templateId: t.id, title: t.title })}
            className="min-w-0 text-left text-body font-semibold leading-snug text-fg hover:text-accent-600">
            {t.title}
          </button>
          <TypeChip type={t.type} />
        </div>
      </div>
      <ExerciseGifPicker templateId={t.id} title={t.title} />
      <div className="flex flex-wrap items-center gap-1">
        {t.primary_muscle_group && (
          <span className="chip border-transparent bg-surface-hover font-semibold text-fg">{muscleLabel(t.primary_muscle_group)}</span>
        )}
        {muscles.map(m => (
          <span key={m} className="chip text-fg-muted">{muscleLabel(m)}</span>
        ))}
      </div>
    </div>
  )
}

function MuscleGroup({ name, templates, forceOpen }: { name: string; templates: HevyExerciseTemplate[]; forceOpen?: boolean }) {
  const [open, setOpen] = useState(false)
  const isOpen = forceOpen || open

  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(o => !o)}
        className="flex min-h-[44px] w-full items-center justify-between px-4 py-2 transition-colors hover:bg-surface-hover"
      >
        <div className="flex items-center gap-2">
          <span className="text-body font-semibold text-fg">{muscleLabel(name)}</span>
          <span className="count-badge">{templates.length}</span>
        </div>
        <FoldArrow open={isOpen} />
      </button>
      {isOpen && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,22rem))] justify-start gap-2.5 border-t border-line bg-surface-2 p-2.5">
          {templates.map(t => (
            <TemplateCard key={t.id} t={t} />
          ))}
        </div>
      )}
    </div>
  )
}

// ─── ExerciseTemplatesTab ─────────────────────────────────────────────────────

export function ExerciseTemplatesTab() {
  const { data: templates = [], isLoading } = useHevyExerciseTemplates()
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)

  const filtered = useMemo(() => {
    if (!search.trim()) return templates
    const q = search.toLowerCase()
    return templates.filter(t => t.title.toLowerCase().includes(q))
  }, [templates, search])

  const grouped = useMemo(() => {
    const map = new Map<string, HevyExerciseTemplate[]>()
    for (const t of filtered) {
      const key = t.primary_muscle_group ?? 'Other'
      const bucket = map.get(key) ?? []
      bucket.push(t)
      map.set(key, bucket)
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [filtered])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <ListSearch value={search} onChange={setSearch} label="Search exercises" placeholder="Search exercises" name="exercise-search" className="min-w-0 flex-1 sm:max-w-md" />
        <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)} className="shrink-0">New exercise</Button>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} rounded="rounded-card" className="h-12" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          bordered
          icon={<Dumbbell />}
          title={search.trim() ? 'No exercises match' : 'No exercises yet'}
          description={search.trim() ? undefined : 'Sync your Hevy data first.'}
          action={search.trim() ? <Button size="sm" tip="Clear the search" onClick={() => setSearch('')}>Clear</Button> : undefined}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {grouped.map(([name, list]) => (
            <MuscleGroup key={name} name={name} templates={list} forceOpen={!!search.trim()} />
          ))}
        </div>
      )}
      <CreateExerciseModal open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}
