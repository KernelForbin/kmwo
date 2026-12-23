-- Run after 0011, before deploying the page that uses it. Safe to re-run.
-- Lets the page create, rename and delete tags on the list the account uses
-- (its own or the one shared with it). Rename and delete go through
-- functions so the tag and the items carrying it always change together.
-- The functions run as the caller, so the row rules still apply.

alter table public.packing_tags add column if not exists created_at timestamptz not null default now();

drop policy if exists "own or shared list" on public.packing_tags;
create policy "own or shared list" on public.packing_tags
  for all to authenticated
  using (user_id = (select public.packing_owner()))
  with check (user_id = (select public.packing_owner()));

grant select, insert, update, delete on public.packing_tags to authenticated;

create or replace function public.rename_packing_tag(old_name text, new_name text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.packing_tags set name = new_name
    where user_id = public.packing_owner() and name = old_name;
  if not found then raise exception 'That tag no longer exists'; end if;
  update public.packing_items set tags = array_replace(tags, old_name, new_name)
    where user_id = public.packing_owner() and old_name = any (tags);
end $$;

create or replace function public.delete_packing_tag(old_name text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.packing_tags where user_id = public.packing_owner() and name = old_name;
  update public.packing_items set tags = array_remove(tags, old_name)
    where user_id = public.packing_owner() and old_name = any (tags);
end $$;

revoke all on function public.rename_packing_tag(text, text), public.delete_packing_tag(text) from public, anon;
grant execute on function public.rename_packing_tag(text, text), public.delete_packing_tag(text) to authenticated;
