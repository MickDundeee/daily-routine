-- Daily Routine v2: weather location, stocks, sports, birthdays,
-- shopping list, meal plan, and links from reminders to app sections.
-- Run once in Supabase > SQL Editor after 001_schema.sql.

-- Weather location (defaults to Walthamstow, London)
alter table public.profiles
  add column if not exists location_name text not null default 'Walthamstow, London',
  add column if not exists latitude  double precision not null default 51.5904,
  add column if not exists longitude double precision not null default -0.0208;

-- A routine item can open a section of the app when tapped
alter table public.routine_items
  add column if not exists section text
  check (section in ('shopping', 'food', 'birthdays', 'stocks', 'sports', 'weather'));

-- Stocks watchlist (shares optional: fill in to see what a holding is worth)
create table if not exists public.watchlist (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  symbol     text not null check (char_length(symbol) between 1 and 20),
  name       text,
  shares     numeric,
  created_at timestamptz not null default now(),
  primary key (user_id, symbol)
);

-- Sports teams followed (data from ESPN's public feeds)
create table if not exists public.sports_follows (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  league      text not null,  -- e.g. 'soccer/eng.1'
  league_name text not null,
  team_id     text not null,
  team_name   text not null,
  created_at  timestamptz not null default now(),
  unique (user_id, league, team_id)
);

-- Birthdays
create table if not exists public.birthdays (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name               text not null check (char_length(name) between 1 and 100),
  month              smallint not null check (month between 1 and 12),
  day                smallint not null check (day between 1 and 31),
  year               smallint check (year between 1900 and 2100),
  notes              text,
  remind_days_before smallint not null default 7 check (remind_days_before between 0 and 60),
  remind_time        time not null default '09:00',
  created_at         timestamptz not null default now()
);

create table if not exists public.birthday_reminder_log (
  birthday_id uuid not null references public.birthdays (id) on delete cascade,
  day         date not null,
  primary key (birthday_id, day)
);

-- Shopping list
create table if not exists public.shopping_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 200),
  quantity   text,
  category   text not null default 'Other',
  done       boolean not null default false,
  created_at timestamptz not null default now()
);

-- Meal plan
create table if not exists public.meals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day         date not null,
  slot        text not null check (slot in ('breakfast', 'lunch', 'dinner', 'snack')),
  name        text not null check (char_length(name) between 1 and 200),
  ingredients text,
  created_at  timestamptz not null default now()
);
create index if not exists meals_user_day_idx on public.meals (user_id, day);

-- Security: each person sees only their own rows
alter table public.watchlist             enable row level security;
alter table public.sports_follows        enable row level security;
alter table public.birthdays             enable row level security;
alter table public.birthday_reminder_log enable row level security;
alter table public.shopping_items        enable row level security;
alter table public.meals                 enable row level security;

create policy "own watchlist" on public.watchlist
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own sports" on public.sports_follows
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own birthdays" on public.birthdays
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own shopping" on public.shopping_items
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own meals" on public.meals
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.watchlist, public.sports_follows, public.birthdays,
  public.shopping_items, public.meals to authenticated;
grant select, insert, update, delete on public.watchlist, public.sports_follows, public.birthdays,
  public.birthday_reminder_log, public.shopping_items, public.meals to service_role;

-- ---------------------------------------------------------------
-- Birthday reminders: on the day, and N days before, at remind_time
-- in the person's time zone. Returns one row per device to notify.
-- ---------------------------------------------------------------
create or replace function public.claim_due_birthday_reminders()
returns table (
  birthday_id uuid, user_id uuid, name text, days_until int, turning int,
  endpoint text, p256dh text, auth text
)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with base as (
    select b.*, (now() at time zone p.timezone) as local_now,
           (now() at time zone p.timezone)::date as local_day
    from birthdays b join profiles p on p.user_id = b.user_id
  ),
  occ as (
    -- this year's date (29 Feb rolls to 1 Mar in other years)
    select base.*, (make_date(extract(year from local_day)::int, base.month, 1) + (base.day - 1)) as this_year
    from base
  ),
  nxt as (
    select occ.*,
           case when this_year >= local_day then this_year
                else (make_date(extract(year from local_day)::int + 1, occ.month, 1) + (occ.day - 1)) end as next_date
    from occ
  ),
  due as (
    insert into birthday_reminder_log as l (birthday_id, day)
    select n.id, n.local_day
    from nxt n
    where (n.next_date - n.local_day) in (0, n.remind_days_before)
      and n.local_now >= n.local_day + n.remind_time
      and n.local_now <  n.local_day + n.remind_time + interval '15 minutes'
    on conflict do nothing
    returning l.birthday_id
  )
  select n.id, n.user_id, n.name, (n.next_date - n.local_day)::int,
         case when n.year is not null then (extract(year from n.next_date)::int - n.year) end,
         s.endpoint, s.p256dh, s.auth
  from due
  join nxt n on n.id = due.birthday_id
  join push_subscriptions s on s.user_id = n.user_id;
end $$;
revoke all on function public.claim_due_birthday_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_birthday_reminders() to service_role;

-- Routine reminders now also say which section to open
drop function if exists public.claim_due_reminders();
create or replace function public.claim_due_reminders()
returns table (
  item_id uuid, user_id uuid, title text, notes text, remind_time time, section text,
  endpoint text, p256dh text, auth text
)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with candidates as (
    select i.id, i.user_id,
           (now() at time zone p.timezone)       as local_now,
           (now() at time zone p.timezone)::date as local_day
    from routine_items i
    join profiles p on p.user_id = i.user_id
    where i.remind and not i.archived
  ),
  due as (
    insert into reminder_log as rl (item_id, user_id, day)
    select c.id, c.user_id, c.local_day
    from candidates c
    join routine_items i on i.id = c.id
    where extract(isodow from c.local_day)::smallint = any (i.days)
      and c.local_now >= c.local_day + i.remind_time
      and c.local_now <  c.local_day + i.remind_time + interval '15 minutes'
      and not exists (
        select 1 from completions d where d.item_id = c.id and d.day = c.local_day)
    on conflict do nothing
    returning rl.item_id, rl.user_id
  )
  select i.id, i.user_id, i.title, i.notes, i.remind_time, i.section,
         s.endpoint, s.p256dh, s.auth
  from due
  join routine_items i on i.id = due.item_id
  join push_subscriptions s on s.user_id = due.user_id;
end $$;
revoke all on function public.claim_due_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_reminders() to service_role;
