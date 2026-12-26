import { useState, type ReactNode } from 'react'
import { MenuItem, MenuItems } from '@headlessui/react'
import { ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { FieldSelect } from '../../../shared/components/FieldSelect'
import { EntityModalPending, ModalShell, useEntityModal } from '../../../shared/modals'
import { Button, Truncate, cx } from '../../../shared/ui'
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

/** The system, the emulator and how well it runs; `platform` absent: a new copy. */
function Editor({ platform, busy, onSave, onCancel }: { platform?: GamePlatform; busy: boolean; onSave: (v: GamePlatformInput) => void; onCancel: () => void }) {
  const [system, setSystem] = useState(platform?.system ?? '')
  const [emulator, setEmulator] = useState(platform?.emulator ?? '')
  const [performance, setPerformance] = useState<string>(platform?.performance ?? '')
  const field = (label: string, el: ReactNode) => <label className="block min-w-0"><span className="field-label">{label}</span>{el}</label>
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {field('System', <input value={system} onChange={e => setSystem(e.target.value)} placeholder="PS2" autoComplete="off" autoFocus={!platform} className="input w-full" />)}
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
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button
          size="sm" variant="primary" loading={busy} disabled={!system.trim()}
          onClick={() => onSave({ system: system.trim(), emulator: emulator.trim() || null, ...(platform && { performance: (performance || null) as GamePlatformInput['performance'] }) })}
        >
          {platform ? 'Save' : 'Add'}
        </Button>
      </div>
    </div>
  )
}

function Copy({ platform: p, gameId }: { platform: GamePlatform; gameId: string }) {
  const [editing, setEditing] = useState(false)
  const update = useUpdatePlatform()
  const del = useDeletePlatform()
  const primary = useSetPrimaryVariant()
  const modal = useEntityModal()
  const remove = async () => {
    if (await modal.confirm({ title: 'Delete this platform?', message: `Deletes ${p.system} from this game — the game itself stays.`, confirmLabel: 'Delete', destructive: true })) {
      void del.run([p.id], { title: '', ask: false, done: 'Platform deleted' })
    }
  }
  const name = systemMeta(p.system).label
  return (
    <li className={cx('flex flex-col gap-2 p-3', p.is_primary_variant ? 'rounded-row border border-accent-500 bg-accent-50/40' : 'group-box')}>
      {editing ? (
        <Editor platform={p} busy={update.isPending} onCancel={() => setEditing(false)} onSave={patch => update.mutate({ id: p.id, patch }, { onSuccess: () => setEditing(false) })} />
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
  const game = q.data
  if (!game) return <EntityModalPending query={q} what="game" onClose={onClose} />
  return (
    <ModalShell onClose={onClose} title="Platforms" subtitle={game.title}>
      <ul className="flex flex-col gap-2">{game.platforms.map(p => <Copy key={p.id} platform={p} gameId={game.id} />)}</ul>
      {adding ? (
        <div className="mt-2 group-box p-3">
          <Editor busy={add.isPending} onCancel={() => setAdding(false)} onSave={input => add.mutate({ gameId: game.id, input }, { onSuccess: () => setAdding(false) })} />
        </div>
      ) : <Button block className="mt-2" icon={<Plus />} tip="Add a platform" onClick={() => setAdding(true)}>Add</Button>}
    </ModalShell>
  )
}
