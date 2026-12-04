begin;

create table if not exists public.kroma_filaments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  material text not null check (material in ('PLA', 'PETG')),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  grams numeric(10, 2) not null check (grams between 0 and 1000000)
);

create index if not exists kroma_filaments_owner_name
  on public.kroma_filaments (user_id, name, id);

alter table public.kroma_filaments enable row level security;
revoke all on public.kroma_filaments from public, anon, authenticated;
grant select, insert on public.kroma_filaments to authenticated;
grant update (grams) on public.kroma_filaments to authenticated;

drop policy if exists "Dono pode ler filamentos" on public.kroma_filaments;
create policy "Dono pode ler filamentos" on public.kroma_filaments
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Dono pode criar filamentos" on public.kroma_filaments;
create policy "Dono pode criar filamentos" on public.kroma_filaments
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "Dono pode atualizar saldo de filamentos" on public.kroma_filaments;
create policy "Dono pode atualizar saldo de filamentos" on public.kroma_filaments
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

commit;
