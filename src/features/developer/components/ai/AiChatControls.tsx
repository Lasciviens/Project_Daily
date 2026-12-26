import { useState } from 'react'

import { Button, Card, SectionLabel, Switch, FoldArrow } from '../../../../shared/ui'
import { useSaveChatInstructions, useSaveToolSetting } from '../../../ai/claude/hooks/useClaude'
import type { ToolMode } from '../../../ai/claude/ledgerApi'
import { chatToolModes } from '../../../ai/claude/ledgerRules'
import type { Describe, DescribeChatTool } from '../../../ai/claude/types'
import { TOOL_LABELS } from '../../../ai/chat/chatRules'
import { Select } from '../../../../shared/components/Select'

// Developer → AI → Settings: what Ask AI may do (a mode for each tool) and the owner's own words for it. Both are saved
// where the browser can write, so the function treats them as input: it takes only the tools and modes it knows, never
// lets a write tool be "allowed", cleans the words, and copies both into a NEW chat (a chat keeps what it started with).

const USED_BY: Record<string, string> = { chat: 'Ask AI', coach: 'Coach', phone: 'Phone' }

/** A read tool is on or off (a switch); a write tool asks first or is off (a choice): one control each, plain words. Each saves
 *  on the tap, by itself (THEME §8). */
function ToolRow({ tool, stored }: { tool: DescribeChatTool; stored: ToolMode }) {
  const save = useSaveToolSetting()
  const label = TOOL_LABELS[tool.name]?.label ?? tool.name
  const mode = save.isPending ? save.variables.mode : stored
  const onChange = (next: ToolMode) => save.mutate({ tool: tool.name, mode: next, label })
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-fg">{label}</p>
        <p className="text-meta text-fg-muted">{TOOL_LABELS[tool.name]?.what ?? tool.what}</p>
        <p className="text-meta text-fg-faint">Used by: {tool.chats.map(c => USED_BY[c]).filter(Boolean).join(', ')}</p>
      </div>
      {tool.kind === 'write' ? (
        <Select value={mode} disabled={save.isPending} onChange={e => onChange(e.target.value === 'off' ? 'off' : 'ask')} aria-label={`${label}: mode`} className="select w-36 shrink-0">
          <option value="ask">Ask first</option>
          <option value="off">Off</option>
        </Select>
      ) : (
        <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-meta font-medium text-fg-2">
          {mode === 'off' ? 'Off' : 'On'}
          <Switch on={mode !== 'off'} disabled={save.isPending} onChange={v => onChange(v ? 'on' : 'off')} label={`${label}: switched on`} />
        </span>
      )}
    </li>
  )
}

export function ChatToolsCard({ about, stored }: { about: Describe; stored: readonly { tool: string; mode: string }[] }) {
  const tools = about.chat.tools
  const saved = chatToolModes(tools, stored)
  const [open, setOpen] = useState(false)
  const onCount = tools.filter(t => saved[t.name] !== 'off').length
  return (
    <Card className="flex flex-col gap-3">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="flex items-center gap-1.5"><SectionLabel>Chat tools</SectionLabel><span className="count-badge">{onCount}<span className="sr-only"> on</span></span></span>
        <FoldArrow open={open} />
      </button>
      <p className="text-meta text-fg-muted">
        What Ask AI, the coach and the phone’s question may look up or propose. Off stops a tool at once, even in a chat that is already open.
        Anything else you change reaches the chats you start afterwards: a chat keeps the tools it began with.
      </p>
      {open && (
        <>
          <ul className="divide-y divide-line">
            {tools.map(t => <ToolRow key={t.name} tool={t} stored={saved[t.name]} />)}
          </ul>
          <p className="text-meta text-fg-muted">
            Reading changes nothing, so a tool that only reads has no “ask first”: it is on, and Off stops it. A tool that proposes something can only Ask first
            (nothing is saved until you tap Confirm) or be Off. The phone never writes and never takes photos: it uses only the read tools marked for it.
            The model cannot change any of this.
          </p>
        </>
      )}
    </Card>
  )
}

export function ChatInstructionsCard({ about, stored }: { about: Describe; stored: string }) {
  const save = useSaveChatInstructions()
  const max = about.chat.limits.ownerInstructionsMax
  const [text, setText] = useState(stored)
  return (
    <Card className="flex flex-col gap-3">
      <div>
        <SectionLabel>Your instructions</SectionLabel>
        <p className="text-meta text-fg-muted">
          Your own words for Ask AI, the coach and the phone’s answers, for example “answer in short sentences” or “I train in the mornings”. Every new chat starts with them,
          saved exactly as you type them. They change how it talks, never its safety rules: they cannot let it save anything without your Confirm tap.
          A chat keeps the words it started with.
        </p>
      </div>
      <div>
        <textarea value={text} onChange={e => setText(e.target.value.slice(0, max))} rows={3} aria-label="Your instructions for Ask AI" placeholder="Nothing yet" className="input w-full resize-y" />
        <p className="mt-1 text-meta tabular-nums text-fg-faint">{[...text].length} / {max}</p>
      </div>
      <div className="flex justify-end">
        <Button size="sm" disabled={text === stored} loading={save.isPending} onClick={() => save.mutate(text)}>Save</Button>
      </div>
    </Card>
  )
}
