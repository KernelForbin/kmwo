-- Run in Supabase: SQL Editor -> paste -> Run. Safe to run more than once.
-- Packing list items. The items themselves are private data: they live only
-- in this table, never in the repo. Section order follows each section's
-- lowest position. Same access model as 0008: RLS on, owner only.

create table if not exists public.packing_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  section    text not null check (char_length(section) between 1 and 60),
  name       text not null check (char_length(name) between 1 and 200),
  done       boolean not null default false,
  position   int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists packing_items_user on public.packing_items (user_id, position);

alter table public.packing_items enable row level security;

drop policy if exists "own rows" on public.packing_items;
create policy "own rows" on public.packing_items
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.packing_items to authenticated;
