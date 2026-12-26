/** A link typed in a form must open as a web page (THEME §8). A saved one that isn't is left alone until it is changed. */
export const LINK_PROBLEM = 'Use a link that starts with https://'

export function linkIsBad(typed: string, saved: string | null | undefined): boolean {
  const link = typed.trim()
  return link !== '' && link !== (saved ?? '').trim() && !/^https?:\/\/\S+$/i.test(link)
}
