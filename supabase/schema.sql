-- GHS MC No. 1 Attendance app: single-school state store with optimistic concurrency.
-- Run this in the Supabase SQL editor before connecting the static client.
-- Student/guardian details are private school data; never disable RLS or use a service-role key in the browser.
create table if not exists public.attendance_app_state (
  id text primary key check (id = 'school-register'),
  data jsonb not null default '{"version":2,"students":[],"records":{},"audit":[],"holidays":[]}'::jsonb,
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.attendance_app_state enable row level security;
alter table public.attendance_app_state force row level security;

-- Invite-only accounts must have a trusted app_metadata.school_role claim set by an administrator.
-- app_metadata is signed into the JWT; do not use user_metadata for authorization (users can edit that).
drop policy if exists "staff read school register" on public.attendance_app_state;
drop policy if exists "staff create school register" on public.attendance_app_state;
drop policy if exists "staff update school register" on public.attendance_app_state;
create policy "authorized school staff read register" on public.attendance_app_state
  for select to authenticated using ((auth.jwt() -> 'app_metadata' ->> 'school_role') in ('admin', 'attendance_staff'));
create policy "authorized school staff create register" on public.attendance_app_state
  for insert to authenticated with check (
    id = 'school-register' and (auth.jwt() -> 'app_metadata' ->> 'school_role') in ('admin', 'attendance_staff')
  );
create policy "authorized school staff update register" on public.attendance_app_state
  for update to authenticated using ((auth.jwt() -> 'app_metadata' ->> 'school_role') in ('admin', 'attendance_staff'))
  with check (id = 'school-register' and (auth.jwt() -> 'app_metadata' ->> 'school_role') in ('admin', 'attendance_staff'));

grant select, insert, update on public.attendance_app_state to authenticated;
revoke all on public.attendance_app_state from anon;

-- Suggested operational settings:
-- 1. Authentication > Providers: enable Email; disable new user sign-ups.
-- 2. Invite named school staff accounts; require strong passwords and MFA where available.
-- 3. Configure PITR/backups under Database > Backups appropriate to the school retention policy.
-- 4. The browser client uses a publishable anon key only; RLS is the security boundary.
