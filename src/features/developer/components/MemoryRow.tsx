import { MenuItem, MenuItems } from '@headlessui/react'
import { Pencil, Trash2 } from 'lucide-react'
import { TonePill, Truncate, cx } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { relativeTime } from '../../../shared/utils/relativeTime'
import { KIND_LABEL, KIND_TONE, SOURCE_LABEL } from './memoryMeta'
import type { AiMemory } from '../../ai/api/memoryApi'

interface Props {
  memory: AiMemory
  onEdit: () => void
  onDelete: () => void
  /** Pane mode (wider pages): the whole row picks the memory for the editor beside the list. */
  onSelect?: () => void
  selected?: boolean
}

function Body({ memory }: { memory: AiMemory }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-1.5">
        <TonePill tone={KIND_TONE[memory.kind]}>{KIND_LABEL[memory.kind]}</TonePill>
        <Truncate className="text-body font-semibold text-fg">{memory.title}</Truncate>
      </span>
      <Truncate lines={2} className="text-body text-fg-2">{memory.content}</Truncate>
      <span className="text-meta text-fg-muted">
        {SOURCE_LABEL[memory.source]} · {relativeTime(memory.updated_at)}
      </span>
    </>
  )
}

// A tap opens the edit sheet, and one ⋯ at every width (Edit, Delete). Pane mode has none: the editor beside the list holds Save and Delete.
export function MemoryRow({ memory, onEdit, onDelete, onSelect, selected = false }: Props) {
  if (onSelect) {
    return (
      <li>
        <button
          type="button"
          onClick={onSelect}
          aria-current={selected ? 'true' : undefined}
          className={cx(
            'flex min-h-[44px] w-full flex-col gap-1 py-3 pl-4 pr-3 text-left transition-colors',
            selected ? 'bg-accent-50' : '[@media(hover:hover)]:hover:bg-surface-hover',
          )}
        >
          <Body memory={memory} />
        </button>
      </li>
    )
  }
  return (
    <li className="flex min-h-[44px] items-start pr-2 transition-colors [@media(hover:hover)]:hover:bg-surface-hover">
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-col gap-1 py-3 pl-4 pr-2.5 text-left">
        <Body memory={memory} />
      </button>

      <RowMenu label={`More for ${memory.title}`} className="shrink-0 py-3">
        {() => (
          <MenuItems anchor="bottom end" className="menu w-40 [--anchor-gap:4px]">
            <MenuItem>
              <button type="button" onClick={onEdit} className="menu-item"><Pencil aria-hidden className="h-4 w-4" /> Edit</button>
            </MenuItem>
            <div className="menu-sep" />
            <MenuItem>
              <button type="button" onClick={onDelete} className="menu-item is-danger"><Trash2 aria-hidden className="h-4 w-4" /> Delete</button>
            </MenuItem>
          </MenuItems>
        )}
      </RowMenu>
    </li>
  )
}
