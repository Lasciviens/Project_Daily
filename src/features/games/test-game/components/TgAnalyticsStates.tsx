import { CalendarX2 } from 'lucide-react'
import { Button, Card, EmptyState, PageBoard, SkeletonText } from '../../../../shared/ui'
import { OVERVIEW_BOARD_NO_IDLE } from './tgStatsBoards'

function CardBones({ rows = 5, chart = false }: { rows?: number; chart?: boolean }) {
  return (
    <Card>
      <div className="skeleton mb-4 h-4 w-28" />
      {chart ? (
        <div className="flex h-48 items-end gap-2">
          {[38, 62, 45, 80, 30, 55, 70, 42, 90, 50, 64, 36].map((h, i) => <div key={i} className="skeleton flex-1" style={{ height: `${h}%` }} />)}
        </div>
      ) : <SkeletonText lines={rows} />}
    </Card>
  )
}

/** The screen's own shape while the library loads: the control row, the tiles and the cards, no jump when it lands. */
export function TgAnalyticsSkeleton() {
  return (
    <div aria-busy aria-label="Loading stats" className="flex flex-col gap-3 sm:gap-4">
      <div className="flex flex-col gap-2 @[40rem]:flex-row @[40rem]:gap-3">
        <div className="skeleton h-9 w-full rounded-row @[40rem]:w-96" />
        <div className="skeleton h-9 w-full rounded-input @[40rem]:w-80" />
      </div>
      <PageBoard
        layout={OVERVIEW_BOARD_NO_IDLE}
        sections={{
          tiles: (
            <div className="grid grid-cols-2 gap-2 sm:gap-3 @[40rem]:grid-cols-3 @[62rem]:grid-cols-6">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="card p-4 sm:p-5">
                  <div className="skeleton h-3 w-16" /><div className="skeleton mt-3 h-6 w-20" /><div className="skeleton mt-2 h-3 w-24" />
                </div>
              ))}
            </div>
          ),
          activity: <CardBones chart />, status: <CardBones />, recent: <CardBones rows={4} />, facts: <CardBones rows={4} />, idle: null,
        }}
      />
    </div>
  )
}

/** A window (or a library in it) with nothing to count. */
export function TgAnalyticsScopeEmpty({ range, windowed, filtered, onAllTime, onAllLibraries }: {
  range: string
  windowed: boolean
  filtered: boolean
  onAllTime: () => void
  onAllLibraries: () => void
}) {
  return (
    <Card>
      <EmptyState
        icon={<CalendarX2 />} title={`Nothing played ${range}`}
        description="No game in this view was played, started or finished in this period. A longer window, or every library, will have numbers to show."
        action={(
          <div className="flex flex-wrap justify-center gap-2">
            {windowed && <Button variant="primary" onClick={onAllTime}>All time</Button>}
            {filtered && <Button onClick={onAllLibraries}>All libraries</Button>}
          </div>
        )}
      />
    </Card>
  )
}
