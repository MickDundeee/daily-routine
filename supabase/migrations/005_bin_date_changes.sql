-- 005: one-off bin day changes (bank holidays, Christmas): everything due on from_date goes out on to_date instead.
create table if not exists public.bin_date_changes (
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  from_date date not null,
  to_date   date not null,
  primary key (user_id, from_date)
);
alter table public.bin_date_changes enable row level security;
drop policy if exists "own bin changes" on public.bin_date_changes;
create policy "own bin changes" on public.bin_date_changes
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.bin_date_changes to authenticated, service_role;

create or replace function public.claim_due_bin_reminders()
returns table (user_id uuid, bins text, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with base as (
    select b.*, (now() at time zone p.timezone) as local_now,
           (now() at time zone p.timezone)::date as local_day,
           (now() at time zone p.timezone)::date + 1 as tmrw
    from bins b join profiles p on p.user_id = b.user_id
    where b.remind
  ),
  tomorrow as (
    select base.* from base
    where base.local_now >= base.local_day + base.remind_time
      and base.local_now <  base.local_day + base.remind_time + interval '15 minutes'
      and (
        -- a regular collection tomorrow that hasn't been moved
        (base.tmrw >= base.start_date and (base.tmrw - base.start_date) % (7 * base.every_weeks) = 0
          and not exists (select 1 from bin_date_changes c where c.user_id = base.user_id and c.from_date = base.tmrw))
        -- or a collection moved to tomorrow
        or exists (select 1 from bin_date_changes c
                   where c.user_id = base.user_id and c.to_date = base.tmrw
                     and c.from_date >= base.start_date and (c.from_date - base.start_date) % (7 * base.every_weeks) = 0)
      )
  ),
  per_user as (
    select t.user_id as uid, min(t.local_day) as day, string_agg(t.name, ', ' order by t.name) as names
    from tomorrow t group by t.user_id
  ),
  due as (
    insert into bin_reminder_log as l (user_id, day)
    select uid, day from per_user
    on conflict do nothing
    returning l.user_id
  )
  select u.uid, u.names, s.endpoint, s.p256dh, s.auth
  from due join per_user u on u.uid = due.user_id
  join push_subscriptions s on s.user_id = u.uid;
end $$;
revoke all on function public.claim_due_bin_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_bin_reminders() to service_role;
