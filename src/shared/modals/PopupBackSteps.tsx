import { useHistoryDismiss } from '../hooks/useHistoryDismiss'

function BackStep({ onBack }: { onBack: () => void }) {
  useHistoryDismiss(true, onBack)
  return null
}

/** One history entry per thing opened inside a popup (usePopupSteps), so Back returns to the previous one. */
export function PopupBackSteps({ count, onBack }: { count: number; onBack: () => void }) {
  return <>{Array.from({ length: count }, (_, i) => <BackStep key={i} onBack={onBack} />)}</>
}
