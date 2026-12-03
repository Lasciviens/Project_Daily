import { supabase } from '../../../integrations/supabase/client'
import { cleanBookmarkInput, type BookmarkFilm } from './bookmarkRules'

// media_bookmarks (migration 218): the films the owner bookmarked for the weekly report. The browser owns the rows (RLS,
// owner lock); the daily check (media-watch) and the weekly report read them. Removing goes through the shared delete
// with Undo (useRowsDelete), never a raw delete here.

export interface MediaBookmark {
  id: string
  tmdb_id: number
  title: string
  poster_path: string | null
  created_at: string
}

/** The daily check's last look at a bookmarked film (media_title_state, server-written, own rows readable). */
export interface BookmarkState { tmdb_id: number; no_cinema_date: string | null }

const NOT_MIGRATED = 'Bookmarks need migration 218 — it ships with the next deploy.'
const missingTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /Could not find the table/i.test(e.message ?? ''))
const COLS = 'id, tmdb_id, title, poster_path, created_at'

export async function fetchBookmarks(): Promise<MediaBookmark[]> {
  const { data, error } = await supabase.from('media_bookmarks').select(COLS).order('created_at', { ascending: false })
  if (missingTable(error)) throw new Error(NOT_MIGRATED)
  if (error) throw error
  return (data ?? []) as MediaBookmark[]
}

/** Bookmarks a film; a film already bookmarked keeps its row (same id) and comes back as it is. */
export async function addBookmark(film: Pick<BookmarkFilm, 'tmdbId' | 'title' | 'posterPath'>): Promise<MediaBookmark> {
  const row = cleanBookmarkInput(film)
  const { data, error } = await supabase.from('media_bookmarks')
    .upsert(row, { onConflict: 'user_id,tmdb_id' })
    .select(COLS).single()
  if (missingTable(error)) throw new Error(NOT_MIGRATED)
  if (error) throw error
  return data as MediaBookmark
}

/** The Norwegian cinema dates the daily check stored for these films (none before 218 or before its first run). */
export async function fetchBookmarkStates(tmdbIds: readonly number[]): Promise<BookmarkState[]> {
  if (!tmdbIds.length) return []
  const { data, error } = await supabase.from('media_title_state').select('tmdb_id, no_cinema_date')
    .eq('media_type', 'movie').in('tmdb_id', [...tmdbIds])
  if (missingTable(error)) return []
  if (error) throw error
  return (data ?? []) as BookmarkState[]
}
