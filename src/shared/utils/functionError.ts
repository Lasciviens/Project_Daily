// Shared helper for reading the JSON body off a Supabase Edge Function error
// (FunctionsHttpError carries the raw Response in `.context`) — was
// independently duplicated in aiApi.ts and calendarApi.ts.
export async function parseFunctionErrorBody(error: unknown): Promise<Record<string, unknown> | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await (error as any).context?.json?.() ?? null
  } catch {
    return null
  }
}

/** What a failed call to an edge function says to the owner: the function's own words, else that `service` could not be
 *  reached — never supabase-js' "Failed to send a request to the Edge Function". */
export function functionErrorText(body: Record<string, unknown> | null, service: string): string {
  return typeof body?.error === 'string' && body.error ? body.error : `${service} could not be reached — try again in a moment`
}
