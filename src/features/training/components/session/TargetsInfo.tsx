import { InfoBubble } from '../../../../shared/components/InfoBubble'
import { SourceNote } from '../program/SourceNote'

/** Where the targets come from — beside the exercises on Today and in the session popup, once. */
export function TargetsInfo() {
  return (
    <InfoBubble label="About the targets">
      <b>Where the targets come from.</b> The progress engine compares your last sessions of each exercise with its rep target
      (your override, else the routine&apos;s, else a labelled default). Matching last time is on track; one more rep anywhere is
      progress. Weight goes up after 2 sessions in a row at the top of the range, by about 2.5–5 % of the load (5–10 % for big
      lower-body lifts), rounded to your equipment. When the next step is over 10 % (light dumbbells) it says Almost: reps first,
      or jump. Below the minimum twice after a jump, with no gain, it suggests stepping back. Each set keeps its own load, so a
      backoff set stays at the backoff weight.
      <span className="mt-1.5 block"><SourceNote ids={['acsm2009', 'plotkin2022']} /></span>
    </InfoBubble>
  )
}
