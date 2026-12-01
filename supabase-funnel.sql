-- =========================================================
-- Lead-form funnel tracking (contact page drop-off report)
-- Run once in Supabase > SQL editor. Safe to re-run.
--
-- The contact page logs one anonymous row per step a visitor reaches:
-- a random per-visit id, the step name and its position. No names,
-- emails or answers are stored. Anyone can insert (the page uses the
-- public key); only admins listed in pc_admins can read, through
-- funnel_summary().
--
-- After running, make yourself an admin (replace the email):
--   insert into public.pc_admins (user_id)
--   select id from auth.users where email = 'you@example.com'
--   on conflict do nothing;
-- =========================================================

create table if not exists public.pc_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.pc_admins enable row level security;
drop policy if exists "admins read self" on public.pc_admins;
create policy "admins read self" on public.pc_admins
  for select using (user_id = auth.uid());

create table if not exists public.funnel_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  funnel      text not null check (funnel ~ '^[a-z0-9_-]{1,40}$'),
  session_id  text not null check (session_id ~ '^[a-z0-9]{8,40}$'),
  step        text not null check (step ~ '^[a-z0-9_-]{1,40}$'),
  step_index  smallint not null check (step_index between 0 and 50)
);
create index if not exists funnel_events_funnel_created on public.funnel_events (funnel, created_at);

alter table public.funnel_events enable row level security;
drop policy if exists "anyone can log a step" on public.funnel_events;
create policy "anyone can log a step" on public.funnel_events
  for insert to anon, authenticated with check (true);
-- no select policy: rows are only readable through funnel_summary()

grant insert on public.funnel_events to anon, authenticated;

-- Distinct visits reaching each step in the last p_days days (admins only).
create or replace function public.funnel_summary(p_funnel text, p_days int default 30)
returns table (step text, step_index smallint, visits bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.pc_admins a where a.user_id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  return query
    select e.step, min(e.step_index)::smallint, count(distinct e.session_id)
    from public.funnel_events e
    where e.funnel = p_funnel
      and e.created_at >= now() - make_interval(days => greatest(p_days, 1))
    group by e.step
    order by min(e.step_index);
end;
$$;
revoke all on function public.funnel_summary(text, int) from public;
grant execute on function public.funnel_summary(text, int) to authenticated;

-- Lets the account page know whether to show the report.
create or replace function public.is_pc_admin()
returns boolean
language sql
security definer
set search_path = public
as $$ select exists (select 1 from public.pc_admins where user_id = auth.uid()); $$;
grant execute on function public.is_pc_admin() to authenticated;
