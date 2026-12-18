-- Daily Routine app: database schema
-- Paste this whole file into Supabase > SQL Editor and press "Run".
-- Safe to run once on a fresh project.

-- ---------------------------------------------------------------
-- Profiles: one row per user, holds their time zone so reminders
-- fire at the right local time (UK clocks change in spring/autumn).
-- ---------------------------------------------------------------
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  timezone   text not null default 'Europe/London',
  created_at timestamptz not null default now()
);

-- Routine items: "Take vitamins at 08:00 on weekdays"
create table if not exists public.routine_items (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 200),
  notes       text,
  remind_time time not null,
  -- ISO weekdays: 1 = Monday ... 7 = Sunday
  days        smallint[] not null default '{1,2,3,4,5,6,7}',
  remind      boolean not null default true,
  archived    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists routine_items_user_idx on public.routine_items (user_id);

-- Completions: one row per item per day it was ticked off
create table if not exists public.completions (
  item_id  uuid not null references public.routine_items (id) on delete cascade,
  user_id  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day      date not null,
  done_at  timestamptz not null default now(),
  primary key (item_id, day)
);

-- Push subscriptions: one row per device that allowed notifications
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  device_name text,
  created_at  timestamptz not null default now()
);

-- Reminder log: stops the same reminder being sent twice in a day.
-- Only the server touches this table.
create table if not exists public.reminder_log (
  item_id  uuid not null references public.routine_items (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  day      date not null,
  sent_at  timestamptz not null default now(),
  primary key (item_id, day)
);

-- Daily summaries: reserved for the future morning Claude run.
-- The app shows today's summary if one exists.
create table if not exists public.daily_summaries (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day        date not null,
  content    text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- ---------------------------------------------------------------
-- Row Level Security: each person can only see their own rows.
-- ---------------------------------------------------------------
alter table public.profiles           enable row level security;
alter table public.routine_items      enable row level security;
alter table public.completions        enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reminder_log       enable row level security;
alter table public.daily_summaries    enable row level security;

create policy "own profile" on public.profiles
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own items" on public.routine_items
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own completions" on public.completions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own push subscriptions" on public.push_subscriptions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "read own summaries" on public.daily_summaries
  for select to authenticated using (user_id = auth.uid());
-- reminder_log has no policies: only the server (secret key) can use it.

-- Create a profile automatically when someone signs up
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------
-- claim_due_reminders(): finds reminders that are due now (within
-- the last 15 minutes, in each user's own time zone), that haven't
-- been ticked off today and haven't been sent yet today. It records
-- them as sent and returns one row per device to notify.
-- Called every minute by the send-reminders Edge Function.
-- ---------------------------------------------------------------
create or replace function public.claim_due_reminders()
returns table (
  item_id uuid, user_id uuid, title text, notes text, remind_time time,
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
  select i.id, i.user_id, i.title, i.notes, i.remind_time,
         s.endpoint, s.p256dh, s.auth
  from due
  join routine_items i on i.id = due.item_id
  join push_subscriptions s on s.user_id = due.user_id;
end $$;

revoke all on function public.claim_due_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_reminders() to service_role;

-- ---------------------------------------------------------------
-- Keys for push notifications live in Supabase Vault (encrypted).
-- They are added by the SQL that the app's setup page generates.
-- ---------------------------------------------------------------

-- Public half of the push key: the app needs it to turn on reminders.
create or replace function public.get_vapid_public_key()
returns text language plpgsql stable security definer set search_path = public as $$
begin
  return (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_public_key');
end $$;
revoke all on function public.get_vapid_public_key() from public, anon;
grant execute on function public.get_vapid_public_key() to authenticated, service_role;

-- Private push key and the reminder-job password: server only.
create or replace function public.get_reminder_secrets()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object(
    'cron_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
    'vapid_keys',  (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_keys'),
    'vapid_subject', (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_subject')
  );
end $$;
revoke all on function public.get_reminder_secrets() from public, anon, authenticated;
grant execute on function public.get_reminder_secrets() to service_role;

-- Tidy-up: forget reminder records older than 30 days
create or replace function public.prune_reminder_log()
returns void language sql security definer set search_path = public as $$
  delete from reminder_log where day < current_date - 30;
$$;
revoke all on function public.prune_reminder_log() from public, anon, authenticated;
grant execute on function public.prune_reminder_log() to service_role;

-- ---------------------------------------------------------------
-- Table access for the app (newer Supabase projects don't grant
-- this automatically). Row Level Security above still applies.
-- ---------------------------------------------------------------
grant select, insert, update, delete on public.profiles, public.routine_items,
  public.completions, public.push_subscriptions to authenticated;
grant select on public.daily_summaries to authenticated;
grant select, insert, update, delete on public.profiles, public.routine_items, public.completions,
  public.push_subscriptions, public.reminder_log, public.daily_summaries to service_role;
