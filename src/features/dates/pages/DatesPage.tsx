import { useMemo } from 'react'
import { Cake, Plus } from 'lucide-react'
import { Button, Card, EmptyState, PageBoard, PageContainer, PageHeader, RowList, Skeleton } from '../../../shared/ui'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useEntityModal } from '../../../shared/modals'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { useNoticeThingLanding } from '../../notifications/hooks/useNoticeThingLanding'
import { useImportantDates } from '../hooks/useImportantDates'
import { comingUp } from '../dateRules'
import { DATE_BOARD } from '../datesBoard'
import { DateRow } from '../components/DateRow'
import { DatesHeroArt } from '../components/DatesHeroArt'

const GRID = 'grid grid-cols-1 gap-x-6 @[44rem]:grid-cols-2 @[70rem]:grid-cols-3'

/** Important dates (/dates): birthdays, anniversaries and other yearly days, by what comes next, each with its countdown. */
export function DatesPage() {
  const today = useTodayStr()
  const modal = useEntityModal()
  const { data: dates, isLoading, isError, isFetching, refetch } = useImportantDates()
  const rows = useMemo(() => comingUp(dates ?? [], today), [dates, today])
  useNoticeThingLanding('date', id => modal.open({ kind: 'important-date', id }))
  const add = () => modal.open({ kind: 'important-date' })

  const list = isLoading ? (
    <Card><div className={GRID}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} rounded="rounded-row" className="my-1 h-12" />)}</div></Card>
  ) : isError && !dates ? (
    <Card><FailedRead what="your important dates" onRetry={() => { void refetch() }} retrying={isFetching} /></Card>
  ) : rows.length === 0 ? (
    <EmptyState bordered className="max-w-md" icon={<Cake />} title="No dates yet" description="A birthday or an anniversary counts down here and reminds you on your phone."
      action={<Button variant="primary" icon={<Plus />} onClick={add}>Add date</Button>} />
  ) : (
    <Card className="@container">
      <RowList className={GRID}>
        {rows.map(({ row, day, left }) => <DateRow key={row.id} date={row} day={day} left={left} onOpen={() => modal.open({ kind: 'important-date', id: row.id })} />)}
      </RowList>
    </Card>
  )

  return (
    <PageContainer>
      <PageHeader
        title="Dates"
        art={<DatesHeroArt />}
        actions={<Button variant="primary" icon={<Plus />} onClick={add} tip="Add — a birthday, an anniversary or another yearly day">Add</Button>}
      />
      <PageBoard layout={DATE_BOARD} sections={{ list }} />
    </PageContainer>
  )
}
