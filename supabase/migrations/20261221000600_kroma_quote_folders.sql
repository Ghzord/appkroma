begin;
create table public.kroma_quote_folders (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 70),
  primary key (user_id, name)
);
alter table public.kroma_quote_folders enable row level security;
revoke all on public.kroma_quote_folders from public, anon, authenticated;
grant select, insert on public.kroma_quote_folders to authenticated;
create policy quote_folders_owner on public.kroma_quote_folders for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
commit;
