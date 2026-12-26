import { EmptyLine } from '../../../../shared/ui'

/** Nothing has arrived from the Kobo yet. */
export function NoReadingData() {
  return <EmptyLine>No reading synced yet. It comes from KOReader on the Kobo: install the Lasci's Board plugin and it arrives by itself whenever Wi-Fi comes on.</EmptyLine>
}
