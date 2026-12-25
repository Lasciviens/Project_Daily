// What the owner last saw of a value that arrives by itself (Arrived.tsx), on this device: a short mark of it, not the
// value as it is (whoever has the unlocked device could still work a weight out from its mark). Cleared at sign-out (security/accountState.ts, by its key).

const STORE_KEY = 'lasci.lastSeen'
const MAX_ENTRIES = 200
let memory: Map<string, number> | null = null

function load(): Map<string, number> {
  if (memory) return memory
  memory = new Map()
  try {
    // Device storage is input: only [short string, number] pairs are read back.
    const raw: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]')
    if (Array.isArray(raw)) {
      for (const e of raw.slice(-MAX_ENTRIES)) if (Array.isArray(e) && typeof e[0] === 'string' && e[0].length < 100 && Number.isFinite(e[1])) memory.set(e[0], e[1])
    }
  } catch { /* unreadable: start empty */ }
  return memory
}

/** A number that stands for the text (FNV-1a): enough to tell another value from the same one. No secret-keeping. */
export function markOf(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return h
}

/** Notes that `text` is on screen now. Answers whether another one was the last time (never on a first look). */
export function seeNow(id: string, text: string): boolean {
  const m = load(), mark = markOf(text), was = m.get(id)
  if (was === mark) return false
  m.delete(id)
  m.set(id, mark)
  while (m.size > MAX_ENTRIES) m.delete(m.keys().next().value!)
  try { localStorage.setItem(STORE_KEY, JSON.stringify([...m])) } catch { /* full or blocked: kept for this visit only */ }
  return was !== undefined
}

/** Looked at is on screen: a value below the fold waits, untinted and unnoted, until it is scrolled to. Answers how to stop. */
export function watchArrival(el: HTMLElement, id: string, value: string, news: () => boolean): () => void {
  const seen = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return
    seen.disconnect()
    const own = !news()
    if (!seeNow(id, value) || own) return
    el.classList.add('just-arrived')
    el.addEventListener('animationend', () => el.classList.remove('just-arrived'), { once: true })
  }, { threshold: 1 })
  seen.observe(el)
  return () => seen.disconnect()
}
