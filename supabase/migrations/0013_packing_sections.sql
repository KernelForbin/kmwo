-- Run in Supabase after 0012, before deploying the page that uses it:
-- SQL Editor -> new query -> paste -> Run. Safe to run more than once.
-- packing_sections: order and tags for a section. A section's tags count for
-- every item in it. A section still exists through its items; one without a
-- row here has no tags and sorts last.

create table if not exists public.packing_sections (
  user_id  uuid not null default public.packing_owner() references auth.users (id) on delete cascade,
  name     text not null check (char_length(name) between 1 and 60),
  position int,
  tags     text[] not null default '{}',
  primary key (user_id, name)
);
alter table public.packing_sections enable row level security;

drop policy if exists "own or shared list" on public.packing_sections;
create policy "own or shared list" on public.packing_sections
  for all to authenticated
  using (user_id = (select public.packing_owner()))
  with check (user_id = (select public.packing_owner()));

revoke all on public.packing_sections from anon;
grant select, insert, update, delete on public.packing_sections to authenticated;

create or replace function public.rename_packing_tag(old_name text, new_name text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.packing_tags set name = new_name
    where user_id = public.packing_owner() and name = old_name;
  if not found then raise exception 'That tag no longer exists'; end if;
  update public.packing_items set tags = array_replace(tags, old_name, new_name)
    where user_id = public.packing_owner() and old_name = any (tags);
  update public.packing_sections set tags = array_replace(tags, old_name, new_name)
    where user_id = public.packing_owner() and old_name = any (tags);
end $$;

create or replace function public.delete_packing_tag(old_name text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.packing_tags where user_id = public.packing_owner() and name = old_name;
  update public.packing_items set tags = array_remove(tags, old_name)
    where user_id = public.packing_owner() and old_name = any (tags);
  update public.packing_sections set tags = array_remove(tags, old_name)
    where user_id = public.packing_owner() and old_name = any (tags);
end $$;

-- Renaming to a section that exists moves the items into it, and that
-- section keeps its own place and tags.
create or replace function public.rename_packing_section(old_name text, new_name text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.packing_items set section = new_name
    where user_id = public.packing_owner() and section = old_name;
  if exists (select 1 from public.packing_sections where user_id = public.packing_owner() and name = new_name) then
    delete from public.packing_sections where user_id = public.packing_owner() and name = old_name;
  else
    update public.packing_sections set name = new_name
      where user_id = public.packing_owner() and name = old_name;
  end if;
end $$;

revoke all on function public.rename_packing_section(text, text) from public, anon;
grant execute on function public.rename_packing_section(text, text) to authenticated;
