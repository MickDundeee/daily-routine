-- 003: remember how Michael arranges the Today screen, so it follows him across devices.
alter table public.profiles add column if not exists layout jsonb;
