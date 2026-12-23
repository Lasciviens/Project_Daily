-- The look before merging migration 244, and again after its deploy (docs/deploy-checklist.md, first row).
-- Read only: it changes nothing. Paste all of it into the Supabase SQL editor and press Run.
--   what            "may create in public" (two rows) or "security definer function" (one row per function)
--   name            the role, or the function
--   setting         for a role: no / YES. For a function: its search_path — the places it looks names up in
--   body_as_in_repo yes = the function is the text in the repo; NO = it differs; blank = 244 does not compare it
select 'may create in public' as what,
       r as name,
       case when has_schema_privilege(r, 'public', 'CREATE') then 'YES' else 'no' end as setting,
       '' as body_as_in_repo
  from unnest(array['anon', 'authenticated']) r
union all
select 'security definer function',
       p.oid::regprocedure::text,
       coalesce((select substr(c, 13) from unnest(p.proconfig) c where c like 'search_path=%'), '(none)'),
       case when w.body is null then ''
            when md5(regexp_replace(p.prosrc, '\s+', ' ', 'g')) = w.body then 'yes'
            else 'NO' end
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  left join (values
    ('apply_google_task_snapshot', '829e90a848e14df31eb356d7bba4811e'),
    ('claim_google_tasks_outbox', '8173910d6d281d528cdc052c2b7b5770'),
    ('cleanup_block_on_project_item_delete', 'de600794d9150737730ac238e8dd0ccb'),
    ('clear_google_task_id_if_matches', '93ebfe2974d857bb94842c6d56948422'),
    ('detach_tasks_from_deleted_google_list', '842592a12b4a13e3995ce8407b01b0cc'),
    ('enqueue_google_tasks_outbox', 'e451d987ba25631416f4e143fa4ec902'),
    ('item_conversions_keep', 'eb9bbcd080483340915bbf4ba605d487'),
    ('log_audit', '85a68706b777edb2adf81ec4b6c0cf42'),
    ('media_watch_cache', '5c86dbf40ad1185edd233f5ed98f5b03'),
    ('media_watch_placeholder_lock', '571b421b6dd97e55e0f76f2bf813adb8'),
    ('media_watch_placeholders_settle', '616cd8b6e4aa96690ba9899c5b08b9ff'),
    ('media_watch_waits_for_trakt', '4faed01d90f021129d76de66d94ed125'),
    ('merge_games', '271a036e0c81cb2e8c79eefc60d4bb57'),
    ('repeat_days_run', 'f9b8929889a5d6e26d879a1f08c04822'),
    ('repeat_google_connected', '122065030dc99cc058ce253eca3ee990'),
    ('set_task_parent_from_google', '06ff378313efc6e35d0a19456606c7b0'),
    ('sync_time_block_title_from_task', '71babfcf46a6828b2f54ab39f747e1c1'),
    ('trakt_enqueue', '99f3831f6a0b4aa19bae56d91e876142'),
    ('trakt_outbox_episode', '82ce618cc11a7c31435ab0b2c697572e'),
    ('trakt_outbox_favorite', 'cb1eec583999489cf4b138325a432f12'),
    ('trakt_outbox_movie', 'aa28c85ff3315260e631156a01f728c8'),
    ('trakt_outbox_note', '14cd378fcbc61add491001d58d2f3844'),
    ('trakt_outbox_show', 'a45bae18b61e35d3cc4cce2c90d0a850'),
    ('trakt_outbox_watch', '1c6da5418e18c4bf4841b3bb16a7c61a'),
    ('upsert_task_from_google', '1ab00cbdc01fa68853a8cf7f14578ba5')
  ) w(name, body) on w.name = p.proname
 where p.prosecdef and n.nspname = 'public'
 order by 1, 3 desc, 2;
