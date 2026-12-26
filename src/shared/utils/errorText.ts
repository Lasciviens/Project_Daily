/** What went wrong, in the words the server or the browser gave: an Error's, or a database answer's own `message`. Never "[object Object]". */
export function errorText(error: unknown): string {
  if (typeof error === 'string') return error
  const message = (error as { message?: unknown } | null)?.message
  if (typeof message === 'string' && message) return message
  return 'No reason was given.'
}
