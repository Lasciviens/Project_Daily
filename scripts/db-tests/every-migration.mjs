// One database from EVERY file in supabase/migrations, in number order, each as the deploy runs it (above 140: one
// transaction a file) — on scripts/db-tests/definer-path/base.sql, which holds what Supabase provides as stand-ins.
// Used by verify-db-definer-path (244) and verify-db-connection-watch (248): a function that reads many features'
// tables is tested on the real ones, never on a stand-in per feature.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * `applyMigrations(db, from, to)` for one runner. `psql(db, args)` and `step(name, fn)` are the runner's own; `scratch`
 * is a folder it made, for the three files whose text is adapted.
 */
export function migrationRunner({ migDir, scratch, psql, step }) {
  const migrations = readdirSync(migDir).filter(f => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1))
  // A file's text with each named part replaced exactly once (a part that is no longer there stops the run).
  const adapted = (file, swaps) => {
    let text = readFileSync(join(migDir, file), 'utf8')
    for (const [a, b] of swaps) {
      const found = typeof a === 'string' ? text.split(a).length - 1 : (text.match(new RegExp(a.source, a.flags.includes('g') ? a.flags : a.flags + 'g')) || []).length
      if (found !== 1) throw new Error(`every-migration: ${file} no longer has, once, what this runner replaces: ${String(a).slice(0, 70)}`)
      text = text.replace(a, b)
    }
    return text
  }
  // The migrations numbered from..to, each as the deploy runs it. Three files meet something a plain Postgres has no
  // stand-in for; what is cut is named here and nothing else is.
  return function applyMigrations(db, from, to) {
    for (const file of migrations) {
      const n = parseInt(file, 10)
      if (n < from || n > to) continue
      let path = join(migDir, file)
      if (file === '065_ai_semantic_and_reviews.sql') {
        // pgvector: the embedding column as text, no HNSW index, no search function (201 drops the function and the table's use).
        path = join(scratch, file)
        writeFileSync(path, adapted(file, [
          ['create extension if not exists vector;', ''],
          ['vector(768)', 'text'],
          [/create index if not exists idx_ai_embeddings_hnsw[\s\S]*?;/, ''],
          [/create or replace function public\.ai_semantic_search[\s\S]*?grant {2}execute on function public\.ai_semantic_search\(text, int\) to authenticated;/, ''],
        ]))
      } else if (file === '068_push_subscriptions.sql') {
        // pg_cron and pg_net are base.sql's stand-in schemas, not extensions.
        path = join(scratch, file)
        writeFileSync(path, adapted(file, [['create extension if not exists pg_cron;', ''], ['create extension if not exists pg_net;', '']]))
      } else if (file === '139_owner_lock.sql') {
        // 139 finds the owner by the data an account owns; a new database has none, so the allow-list is seeded as 139's
        // own message says to: account 1 is the owner, 2 a test account, 3 is outside the lock.
        psql(db, ['-c', `insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002'), ('00000000-0000-0000-0000-000000000003');
          create table if not exists public.app_allowed_users (user_id uuid primary key references auth.users (id) on delete cascade, note text, added_at timestamptz not null default now());
          insert into public.app_allowed_users (user_id, note) values ('00000000-0000-0000-0000-000000000001', 'owner'), ('00000000-0000-0000-0000-000000000002', 'test account');`])
      }
      step(file, () => psql(db, [...(n > 140 ? ['--single-transaction'] : []), '-f', path]))
    }
  }
}
