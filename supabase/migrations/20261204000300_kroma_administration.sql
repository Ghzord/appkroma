begin;

create table if not exists public.kroma_admin_records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[a-z0-9-]{1,80}$'),
  kind text not null check (kind in ('sale', 'expense', 'goal')),
  entry_date date not null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  amount_cents integer not null check (amount_cents between 1 and 100000000),
  unit_cost_cents integer not null default 0 check (unit_cost_cents between 0 and 100000000),
  quantity integer not null default 1 check (quantity between 1 and 10000),
  check (kind = 'sale' or (quantity = 1 and unit_cost_cents = 0)),
  check (kind <> 'goal' or (
    extract(day from entry_date) = 1
    and id = 'goal-' || to_char(entry_date, 'YYYY-MM')
  )),
  primary key (user_id, id)
);

create index if not exists kroma_admin_records_owner_date
  on public.kroma_admin_records (user_id, entry_date, id);

alter table public.kroma_admin_records enable row level security;
revoke all on public.kroma_admin_records from public, anon, authenticated;
grant select, insert, update, delete on public.kroma_admin_records to authenticated;

drop policy if exists "Dono pode consultar administração" on public.kroma_admin_records;
create policy "Dono pode consultar administração" on public.kroma_admin_records
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Dono pode inserir administração" on public.kroma_admin_records;
create policy "Dono pode inserir administração" on public.kroma_admin_records
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "Dono pode atualizar administração" on public.kroma_admin_records;
create policy "Dono pode atualizar administração" on public.kroma_admin_records
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Dono pode excluir administração" on public.kroma_admin_records;
create policy "Dono pode excluir administração" on public.kroma_admin_records
  for delete to authenticated using ((select auth.uid()) = user_id);

commit;
