begin;

create table if not exists public.kroma_calculations (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[a-z0-9-]{1,80}$'),
  calculated_at timestamptz not null default now(),
  data jsonb not null check ((
    jsonb_typeof(data) = 'object'
    and jsonb_typeof(data -> 'values') = 'object'
    and (not ((data -> 'values') ? 'name') or jsonb_typeof(data -> 'values' -> 'name') = 'string')
    and jsonb_typeof(data -> 'price') = 'number'
    and jsonb_typeof(data -> 'cost') = 'number'
    and (data ->> 'price')::numeric >= 0
    and (data ->> 'cost')::numeric >= 0
    and data ->> 'market' in ('Venda direta', 'Shopee', 'Mercado Livre')
    and (not (data ? 'extras') or jsonb_typeof(data -> 'extras') = 'array')
  ) is true),
  primary key (user_id, id)
);

create index if not exists kroma_calculations_owner_date
  on public.kroma_calculations (user_id, calculated_at desc, id desc);

alter table public.kroma_calculations enable row level security;
revoke all on public.kroma_calculations from public, anon, authenticated;
grant select, insert, update, delete on public.kroma_calculations to authenticated;

drop policy if exists "Dono pode ler cálculos" on public.kroma_calculations;
create policy "Dono pode ler cálculos" on public.kroma_calculations
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Dono pode criar cálculos" on public.kroma_calculations;
create policy "Dono pode criar cálculos" on public.kroma_calculations
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "Dono pode editar cálculos" on public.kroma_calculations;
create policy "Dono pode editar cálculos" on public.kroma_calculations
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Dono pode excluir cálculos" on public.kroma_calculations;
create policy "Dono pode excluir cálculos" on public.kroma_calculations
  for delete to authenticated using ((select auth.uid()) = user_id);

commit;
