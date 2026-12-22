import { lazy, Suspense } from 'react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import type { VehicleNoteProps } from './VehicleNote'

// The vehicle line's code and its reads load when the popup first shows a departure, never with Home.
const VehicleNote = lazy(() => import('./VehicleNote'))

/**
 * A departure's vehicle line, or (without `call`) the list's one reader. An extra: while its code loads, when it
 * can't load, or when Entur's answer breaks it, the row simply has no such line.
 */
export function VehicleSlot(props: VehicleNoteProps) {
  return (
    <ErrorBoundary fallback={null} action="transit_vehicle">
      <Suspense fallback={null}><VehicleNote {...props} /></Suspense>
    </ErrorBoundary>
  )
}
