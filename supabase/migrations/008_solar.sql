-- 008: Solar (Sigenergy / mySigen cloud)
-- The mySigen password is kept in Supabase Vault, never in a normal table.
-- The app can save, check and remove its login, but can never read the password back.
-- Only the `solar` edge function (service role) can read it.

create table if not exists public.solar_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null default 'sigen',
  email text not null,
  region text not null default 'eu',
  secret_id uuid,
  token jsonb,
  station jsonb,
  last_data jsonb,
  last_fetch timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table public.solar_accounts enable row level security;
-- No policies and no grants: the app reaches this table only through the functions below.
revoke all on public.solar_accounts from anon, authenticated;

create or replace function public.save_sigen_login(p_email text, p_password text, p_region text default 'eu')
returns void language plpgsql security definer set search_path = public, vault as $$
declare uid uuid := auth.uid(); sid uuid; nm text;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  if coalesce(trim(p_email), '') = '' or coalesce(p_password, '') = '' then raise exception 'Email and password are needed'; end if;
  if p_region not in ('eu', 'aus', 'apac', 'us', 'cn') then raise exception 'Unknown region'; end if;
  nm := 'sigen_password_' || uid;
  select secret_id into sid from solar_accounts where user_id = uid;
  if sid is not null and exists (select 1 from vault.secrets where id = sid) then
    perform vault.update_secret(sid, p_password);
  else
    delete from vault.secrets where name = nm;
    sid := vault.create_secret(p_password, nm, 'mySigen password for the routine app');
  end if;
  insert into solar_accounts (user_id, email, region, secret_id, token, station, last_data, last_fetch, last_error, updated_at)
  values (uid, trim(p_email), p_region, sid, null, null, null, null, null, now())
  on conflict (user_id) do update set email = excluded.email, region = excluded.region, secret_id = excluded.secret_id,
    token = null, station = null, last_data = null, last_fetch = null, last_error = null, updated_at = now();
end $$;

create or replace function public.sigen_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('email', email, 'region', region, 'last_fetch', last_fetch, 'last_error', last_error)
  from solar_accounts where user_id = auth.uid();
$$;

create or replace function public.remove_sigen_login()
returns void language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  select secret_id into sid from solar_accounts where user_id = auth.uid();
  delete from solar_accounts where user_id = auth.uid();
  if sid is not null then delete from vault.secrets where id = sid; end if;
end $$;

revoke all on function public.save_sigen_login(text, text, text), public.sigen_status(), public.remove_sigen_login() from public, anon;
grant execute on function public.save_sigen_login(text, text, text), public.sigen_status(), public.remove_sigen_login() to authenticated;

-- For the edge function only
create or replace function public.get_sigen_login(p_user uuid)
returns jsonb language sql stable security definer set search_path = public, vault as $$
  select jsonb_build_object('email', a.email, 'region', a.region, 'token', a.token, 'station', a.station,
    'last_data', a.last_data, 'last_fetch', a.last_fetch, 'last_error', a.last_error, 'updated_at', a.updated_at,
    'password', (select decrypted_secret from vault.decrypted_secrets where id = a.secret_id))
  from solar_accounts a where a.user_id = p_user;
$$;

create or replace function public.set_sigen_state(p_user uuid, p_token jsonb, p_station jsonb, p_data jsonb, p_error text)
returns void language sql security definer set search_path = public as $$
  update solar_accounts set
    token = coalesce(p_token, token),
    station = coalesce(p_station, station),
    last_data = coalesce(p_data, last_data),
    last_fetch = case when p_data is not null then now() else last_fetch end,
    last_error = p_error,
    updated_at = now()
  where user_id = p_user;
$$;

revoke all on function public.get_sigen_login(uuid), public.set_sigen_state(uuid, jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.get_sigen_login(uuid), public.set_sigen_state(uuid, jsonb, jsonb, jsonb, text) to service_role;
