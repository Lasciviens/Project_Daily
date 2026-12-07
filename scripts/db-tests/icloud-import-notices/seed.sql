-- What migration 221 (the iPhone calendar import's notices) meets beyond the media alerts' setup (run by
-- verify-db-icloud-import-notices.mjs before this file: one-item/base.sql, notifications/seed.sql, the real 091/101/119,
-- 211's notifications section, the real 212, 214, notification-center/seed.sql, the real 217, media-alerts/seed.sql and
-- the real 218): 220's two server-only tables, as far as 221 reads them (the plan's §1 shapes), with the browser's
-- rights as 220 sets them (none). Once 220 is merged, its own scenarios (verify-db-icloud-import) run 221 on the real
-- tables too; verify-db-icloud-import-notices checks statically that 220 has every column read here.
alter role service_role bypassrls;

create table if not exists public.icloud_import_calendars (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  href       text not null,
  name       text not null,
  picked     boolean not null default false,
  sync_token text,
  unique (user_id, href)
);
create table if not exists public.icloud_import_series (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  calendar_id uuid not null references public.icloud_import_calendars(id) on delete cascade,
  uid         text not null,
  href        text not null,
  summary     text not null,
  rule        jsonb,
  unsupported text,
  state       text not null check (state in ('asked', 'accepted', 'declined', 'unsupported')),
  unique (user_id, calendar_id, uid)
);
do $$
declare t text;
begin
  foreach t in array array['icloud_import_calendars', 'icloud_import_series'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
