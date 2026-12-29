-- 009: Music. Artists Michael follows for London gig dates (Ticketmaster Discovery API).
create table if not exists public.music_follows (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (user_id, name)
);
alter table public.music_follows enable row level security;
drop policy if exists "own music" on public.music_follows;
create policy "own music" on public.music_follows
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.music_follows to authenticated, service_role;
