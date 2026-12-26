import { useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk } from '../../../shared/query'
import { createImportantDate, updateImportantDate } from '../api/datesApi'
import type { ImportantDate, ImportantDateInput } from '../types'

/** Adds a date, or saves one (`id`). Its notices follow in the database (254's settle trigger): the bell is read again. */
export function useSaveImportantDate() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action:         'save_important_date',
    successMessage: (row: ImportantDate, v: { id?: string }) => (v.id ? `${row.name} saved` : `${row.name} added`),
    mutationFn:     ({ id, input }: { id?: string; input: ImportantDateInput }) => (id ? updateImportantDate(id, input) : createImportantDate(input)),
    onSuccess:      row => qc.setQueryData<ImportantDate[]>(qk.dates.all, rows => rows && [...rows.filter(d => d.id !== row.id), row]),
    invalidates:    [qk.dates.all, qk.notifications.all],
  })
}

export function useDeleteImportantDate() {
  return useRowsDelete({ table: 'important_dates', action: 'delete_important_date', invalidates: [qk.dates.all, qk.notifications.all], cache: qk.dates.all })
}
