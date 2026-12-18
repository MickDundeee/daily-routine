-- 004: Household section: bin collection days with a reminder the evening before.

create table if not exists public.bins (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  color       text not null default '#64748b',
  every_weeks smallint not null default 1 check (every_weeks between 1 and 4),
  start_date  date not null,          -- any known collection date; repeats every N weeks from here
  remind      boolean not null default true,
  remind_time time not null default '19:00', -- evening before collection
  created_at  timestamptz not null default now()
);
create table if not exists public.bin_reminder_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null,
  primary key (user_id, day)
);
alter table public.bins             enable row level security;
alter table public.bin_reminder_log enable row level security;
drop policy if exists "own bins" on public.bins;
create policy "own bins" on public.bins
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.bins to authenticated;
grant select, insert, update, delete on public.bins, public.bin_reminder_log to service_role;

-- Routine items can now also open the Household and AI news sections
alter table public.routine_items drop constraint if exists routine_items_section_check;
alter table public.routine_items add constraint routine_items_section_check
  check (section in ('shopping', 'food', 'birthdays', 'stocks', 'sports', 'weather', 'household', 'news'));

-- One reminder per person the evening before any collection, listing every bin due.
create or replace function public.claim_due_bin_reminders()
returns table (user_id uuid, bins text, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with base as (
    select b.*, (now() at time zone p.timezone) as local_now,
           (now() at time zone p.timezone)::date as local_day
    from bins b join profiles p on p.user_id = b.user_id
    where b.remind
  ),
  tomorrow as (
    select base.* from base
    where (base.local_day + 1) >= base.start_date
      and ((base.local_day + 1) - base.start_date) % (7 * base.every_weeks) = 0
      and base.local_now >= base.local_day + base.remind_time
      and base.local_now <  base.local_day + base.remind_time + interval '15 minutes'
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
