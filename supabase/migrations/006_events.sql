-- 006: your own calendar events (appointments, plans) shown in the Calendar.
create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 120),
  date       date not null,
  time       time,
  notes      text,
  created_at timestamptz not null default now()
);
create index if not exists events_user_date on public.events (user_id, date);
alter table public.events enable row level security;
drop policy if exists "own events" on public.events;
create policy "own events" on public.events
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.events to authenticated, service_role;
alter table public.routine_items drop constraint if exists routine_items_section_check;
alter table public.routine_items add constraint routine_items_section_check
  check (section in ('shopping', 'food', 'birthdays', 'stocks', 'sports', 'weather', 'household', 'news', 'calendar'));
