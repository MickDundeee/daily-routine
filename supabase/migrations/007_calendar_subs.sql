-- 007: subscribed calendars (public .ics links, e.g. a school's Google Calendar) shown in the Calendar.
create table if not exists public.calendar_subs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  url        text not null,
  color      text not null default '#0ea5e9',
  only_holidays boolean not null default true, -- show only holidays, INSET days and term dates
  created_at timestamptz not null default now()
);
alter table public.calendar_subs enable row level security;
drop policy if exists "own calendar subs" on public.calendar_subs;
create policy "own calendar subs" on public.calendar_subs
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.calendar_subs to authenticated, service_role;
