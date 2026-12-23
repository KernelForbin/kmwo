-- Run after 0010, before deploying the page that uses it. Safe to re-run.
-- na: not needed this trip (the page never sets it together with done).
-- tags: names from packing_tags. The tag names are private data, like the
-- items, so they are added in the SQL Editor and never listed here.

alter table public.packing_items add column if not exists na boolean not null default false;
alter table public.packing_items add column if not exists tags text[] not null default '{}';

create table if not exists public.packing_tags (
  user_id  uuid not null default public.packing_owner() references auth.users (id) on delete cascade,
  name     text not null check (char_length(name) between 1 and 40),
  position int not null default 0,
  primary key (user_id, name)
);
alter table public.packing_tags enable row level security;

drop policy if exists "own or shared list" on public.packing_tags;
create policy "own or shared list" on public.packing_tags
  for select to authenticated using (user_id = (select public.packing_owner()));

revoke all on public.packing_tags from anon, authenticated;
grant select on public.packing_tags to authenticated;
