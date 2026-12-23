-- Run after 0009. Safe to run more than once.
-- Lets one account use another account's packing list. Only the packing
-- list: every other table stays owner only.
--
-- packing_members says whose list an account uses. Accounts not in it use
-- their own. The app can't read or change this table; add rows here in the
-- SQL Editor, and delete a row to end the sharing.

create table if not exists public.packing_members (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  check (user_id <> owner_id)
);
alter table public.packing_members enable row level security;
revoke all on public.packing_members from anon, authenticated;

create or replace function public.packing_owner() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.owner_id from public.packing_members m where m.user_id = auth.uid()),
    auth.uid());
$$;
revoke all on function public.packing_owner() from public, anon;
grant execute on function public.packing_owner() to authenticated;

alter table public.packing_items alter column user_id set default public.packing_owner();

drop policy if exists "own rows" on public.packing_items;
drop policy if exists "own or shared list" on public.packing_items;
create policy "own or shared list" on public.packing_items
  for all to authenticated
  using (user_id = (select public.packing_owner()))
  with check (user_id = (select public.packing_owner()));
