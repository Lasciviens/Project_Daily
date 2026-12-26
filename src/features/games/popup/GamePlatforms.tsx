import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MenuItem, MenuItems } from '@headlessui/react'
import { ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { FieldSelect } from '../../../shared/components/FieldSelect'
import { EntityModalPending, ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, Truncate, cx } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { formatPlaytimeFromSeconds } from '../gameStats'
import { PERFORMANCE_COLOR, ROM_STATUS_COLOR } from '../gamesMeta'
import { useAddPlatform, useDeletePlatform, useGameDetail, useSetPrimaryVariant, useUpdatePlatform } from '../hooks/useGames'
import { systemMeta } from '../systemMeta'
import { formatDay } from '../test-game/testGameModel'
import type { GamePlatform, GamePlatformInput } from '../types'
import { PhotoViewer } from './PhotoViewer'

const PERFORMANCE = [{ value: '', label: 'No note' }, { value: 'good', label: 'Good' }, { value: 'warn', label: 'Some issues' }, { value: 'bad', label: 'Poor' }]
const MARK = 'rounded-full px-1.5 py-px text-micro font-medium'

/** One copy of the game: its own play figures (the popup shows the sum over all copies), its file, its pictures. */
function Facts({ p }: { p: GamePlatform }) {
  const [zoom, setZoom] = useState<number | null>(null)
  const played = formatPlaytimeFromSeconds(p.esde_playtime_seconds)
  const bits = [
    p.esde_playcount != null && p.esde_playcount > 0 && `Launched ${p.esde_playcount}×`, played && `Played ${played}`,
    p.esde_last_played && `Last played ${formatDay(p.esde_last_played)}`, p.release_date && `Released ${formatDay(p.release_date)}`,
  ].filter(Boolean)
  const pictures = [...new Set([p.box_url, p.wheel_url, p.cover_url].filter((u): u is string => !!u))]
  return (
    <>
      {bits.length > 0 && <p className="text-meta tabular-nums text-fg-muted">{bits.join(' · ')}</p>}
      {p.performance_notes && <p className="text-meta text-fg-muted">{p.performance_notes}</p>}
      {p.esde_path && <Truncate as="p" fullText={`ROM file: ${p.esde_path}`} className="text-micro text-fg-muted">ROM file: <span className="font-mono">{p.esde_path}</span></Truncate>}
      {pictures.length > 0 && (
        <div className="flex gap-1.5">
          {pictures.map((u, i) => (
            <button key={u} type="button" onClick={() => setZoom(i)} aria-label={`Open picture ${i + 1} of this copy`} className="h-12 w-12 overflow-hidden rounded-control border border-line bg-surface-2">
              <img src={u} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain" />
            </button>
          ))}
        </div>
      )}
      <PhotoViewer images={pictures} index={zoom} onClose={() => setZoom(null)} onIndex={setZoom} />
    </>
  )
}

/** `1` when an editor in the popup holds something unsaved, `-1` when it no longer does. */
type Unsaved = (change: 1 | -1) => void

/** The system, the emulator and how well it runs; `platform` absent: a new copy. */
function Editor({ platform, busy, onSave, onCancel, onUnsaved }: { platform?: GamePlatform; busy: boolean; onSave: (v: GamePlatformInput) => void; onCancel: () => void; onUnsaved: Unsaved }) {
  const [system, setSystem] = useState(platform?.system ?? '')
  const [emulator, setEmulator] = useState(platform?.emulator ?? '')
  const [performance, setPerformance] = useState<string>(platform?.performance ?? '')
  const dirty = useDirty({ system, emulator, performance })
  useEffect(() => { if (!dirty) return; onUnsaved(1); return () => onUnsaved(-1) }, [dirty, onUnsaved])
  const problem = useFormProblem(system.trim() ? null : 'Say which system')
  const save = () => {
    if (busy || !problem.check()) return
    if (platform && !dirty) { onCancel(); return }
    onSave({ system: system.trim(), emulator: emulator.trim() || null, ...(platform && { performance: (performance || null) as GamePlatformInput['performance'] }) })
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return
    if (e.key === 'Escape') { e.preventDefault(); onCancel() }
    else if (e.key === 'Enter' && (e.target as Element).tagName === 'INPUT') { e.preventDefault(); save() }
  }
  const field = (label: string, el: ReactNode) => <label className="block min-w-0"><span className="field-label">{label}</span>{el}</label>
  return (
    <div data-own-enter="" onKeyDown={onKeyDown} className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {field('System', <input value={system} onChange={e => setSystem(e.target.value)} placeholder="PS2" autoComplete="off" autoFocus={!platform} aria-invalid={!!problem.shown || undefined} className="input w-full" />)}
        {field('Emulator', <input value={emulator} onChange={e => setEmulator(e.target.value)} placeholder="Optional" autoComplete="off" className="input w-full" />)}
        {platform && (
          <div className="min-w-0">
            <span className="field-label">Runs</span>
            <FieldSelect value={performance} options={PERFORMANCE} onChange={setPerformance} label="Runs" align="start" buttonClassName="input flex w-full items-center justify-between text-left">
              {shown => <><span className="truncate">{shown?.label}</span><ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" /></>}
            </FieldSelect>
          </div>
        )}
      </div>
      <FormFooter small onCancel={onCancel} busy={busy} problem={problem.shown}>
        <Button size="sm" variant="primary" loading={busy} onClick={save}>{platform ? 'Save' : 'Add'}</Button>
      </FormFooter>
    </div>
  )
}

function Copy({ platform: p, gameId, onUnsaved }: { platform: GamePlatform; gameId: string; onUnsaved: Unsaved }) {
  const [editing, setEditing] = useState(false)
  const update = useUpdatePlatform()
  const del = useDeletePlatform()
  const primary = useSetPrimaryVariant()
  const name = systemMeta(p.system).label
  const remove = () => del.run([p.id], { title: `Delete “${name}”?`, message: 'Only this copy goes — the game itself stays.', done: 'Platform deleted' })
  return (
    <li className={cx('flex flex-col gap-2 p-3', p.is_primary_variant ? 'rounded-row border border-accent-500 bg-accent-50/40' : 'group-box')}>
      {editing ? (
        <Editor platform={p} busy={update.isPending} onUnsaved={onUnsaved} onCancel={() => setEditing(false)} onSave={patch => update.mutate({ id: p.id, patch }, { onSuccess: () => setEditing(false) })} />
      ) : (
        <>
          <div className="flex items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 pt-1.5">
              <span className="text-body font-semibold text-fg">{name}</span>
              {[p.version_title, p.emulator && `${p.emulator}${p.emulator_type === 'retroarch_core' ? ' (core)' : ''}`].filter(Boolean).map(x => <span key={x as string} className="text-meta text-fg-muted">{x}</span>)}
              {p.region && <span className={`${MARK} bg-surface-2 text-fg-muted`}>{p.region}</span>}
              {p.performance && <span className={`${MARK} border ${PERFORMANCE_COLOR[p.performance] ?? ''}`}>{p.performance}</span>}
              {p.rom_status && <span className={`${MARK} ${ROM_STATUS_COLOR[p.rom_status] ?? 'bg-surface-2 text-fg-muted'}`}>{p.rom_status.replace('_', ' ')}</span>}
              {p.is_primary_variant
                ? <span className={`${MARK} bg-accent-500 text-on-accent`}>Primary</span>
                : <button type="button" title="Make primary — the copy the library shows" disabled={primary.isPending} onClick={() => primary.mutate({ gameId, platformId: p.id })} className="min-h-[28px] text-meta font-semibold text-accent-600">Make primary</button>}
            </div>
            <RowMenu label={`More for ${name}`} className="-mr-2 -mt-1.5 shrink-0">{() => (
              <MenuItems anchor="bottom end" className="menu w-40 [--anchor-gap:4px]">
                <MenuItem><button type="button" title={`Edit ${name}`} onClick={() => setEditing(true)} className="menu-item"><Pencil aria-hidden className="h-4 w-4" />Edit</button></MenuItem>
                <div className="menu-sep" />
                <MenuItem><button type="button" title={`Delete ${name}`} onClick={() => { void remove() }} className="menu-item is-danger"><Trash2 aria-hidden className="h-4 w-4" />Delete</button></MenuItem>
              </MenuItems>
            )}</RowMenu>
          </div>
          <Facts p={p} />
        </>
      )}
    </li>
  )
}

/** A retro game's copies: add one, change its emulator, choose the primary, delete one. Over the game's popup. */
export default function GamePlatforms({ gameId, onClose }: { gameId: string; onClose: () => void }) {
  const q = useGameDetail(gameId)
  const add = useAddPlatform()
  const [adding, setAdding] = useState(false)
  const [unsaved, setUnsaved] = useState(0)
  const onUnsaved = useCallback<Unsaved>(change => setUnsaved(n => n + change), [])
  const close = useGuardedClose(unsaved > 0, onClose)
  const game = q.data
  if (!game) return <EntityModalPending query={q} what="game" onClose={onClose} />
  return (
    <ModalShell onClose={close} title="Platforms" subtitle={game.title}>
      <ul className="flex flex-col gap-2">{game.platforms.map(p => <Copy key={p.id} platform={p} gameId={game.id} onUnsaved={onUnsaved} />)}</ul>
      {adding ? (
        <div className="mt-2 group-box p-3">
          <Editor busy={add.isPending} onUnsaved={onUnsaved} onCancel={() => setAdding(false)} onSave={input => add.mutate({ gameId: game.id, input }, { onSuccess: () => setAdding(false) })} />
        </div>
      ) : <Button block className="mt-2" icon={<Plus />} tip="Add a platform" onClick={() => setAdding(true)}>Add</Button>}
    </ModalShell>
  )
}
