-- ═══════════════════════════════════════════════════════════════════════════
-- 260 — The timed jobs no longer start in the same second.
--
-- Why (29.12.2026): at every full hour six jobs started at once (Apple Calendar, Google Tasks, the notices' push, the
-- supplement reminders, the AI reports' check, the stopped connections). pg_cron opens a connection for each, and on a
-- small server that is the hour's peak; "job startup timeout" was the error of that morning's standstill.
--
-- Each keeps how often it runs and what it does; only its minute moves:
--   Apple Calendar        :03 :08 :13 …     (was :00 :05 :10 …)
--   Google Tasks          :04 :24 :44       (was :00 :20 :40)
--   notices' push         :01 :16 :31 :46   (was :00 :15 :30 :45)
--   AI reports' check     :06 :21 :36 :51   (was the same)
--   stopped connections   :11 :26 :41 :56   (was the same)
-- The supplement reminders stay on the quarter: a dose is due at its own time. The morning push stays at 07:00 UTC.
--
-- Security: the commands are the stored ones, taken over unread and unchanged. A database without pg_cron, or without one
-- of these jobs, is left as it is, and so is a job somebody switched off; a second run changes nothing. verify-db-missed-mornings counts the jobs per minute.
-- ═══════════════════════════════════════════════════════════════════════════

do $$
declare
  j record;
begin
  if to_regclass('cron.job') is null then return; end if;
  for j in
    select c.jobname, c.command, v.minutes || ' * * * *' as at
      from (values
        ('lascis-icloud-calendar',     '3-59/5'),
        ('lascis-google-tasks-sync',   '4-59/20'),
        ('lascis-notifications-push',  '1-59/15'),
        ('lascis-ai-report-check',     '6-59/15'),
        ('lascis-connections-settle',  '11-59/15')
      ) as v(name, minutes)
      join cron.job c on c.jobname = v.name
     where c.schedule <> v.minutes || ' * * * *' and c.active
  loop
    perform cron.unschedule(j.jobname);
    perform cron.schedule(j.jobname, j.at, j.command);
  end loop;
end $$;
