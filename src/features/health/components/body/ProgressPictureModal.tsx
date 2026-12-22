import { ModalShell } from '../../../../shared/modals'
import { Button, Skeleton } from '../../../../shared/ui'
import { useHevyProgressPicture } from '../../../training/hooks/useHevyBodyMeasurements'
import { fmtMeasDate } from '../../../training/bodyMeasurementFields'
import { HevyPicture } from '../../../training/components/HevyPicture'

/**
 * The progress picture of one Hevy body measurement (migration 242), opened from its camera button on Health →
 * Body. The picture is only asked for while this popup is open: its address comes through hevy-api (the database
 * never hands it to the browser), is checked before it is drawn (HevyPicture) and is forgotten when the popup
 * closes. Read-only: a picture is added, replaced and removed in the Hevy app and follows with the next Sync.
 */
export function ProgressPictureModal({ date, onClose }: { date: string; onClose: () => void }) {
  const picture = useHevyProgressPicture(date)
  return (
    <ModalShell onClose={onClose} size="md" title="Progress picture" subtitle={`${fmtMeasDate(date)} · from Hevy`}>
      {picture.isPending ? (
        <HevyPicture url={null} alt="" shape="portrait"><Skeleton rounded="rounded-none" className="h-full w-full" /></HevyPicture>
      ) : picture.isError ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-fg-2">Couldn’t load the picture.</p>
          <Button size="sm" onClick={() => { void picture.refetch() }}>Try again</Button>
        </div>
      ) : picture.data ? (
        <HevyPicture url={picture.data} alt={`Progress picture of ${fmtMeasDate(date)}`} shape="portrait" />
      ) : (
        <p className="text-body text-fg-2">No picture is stored for this day. If you added one in Hevy, Sync brings it here.</p>
      )}
    </ModalShell>
  )
}
