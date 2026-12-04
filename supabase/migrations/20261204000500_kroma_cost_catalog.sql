begin;

create table if not exists public.kroma_cost_catalog (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  quantity integer not null check (quantity between 1 and 1000000),
  total_cents integer not null check (total_cents between 1 and 100000000),
  primary key (user_id, id)
);

alter table public.kroma_cost_catalog enable row level security;
revoke all on public.kroma_cost_catalog from public, anon, authenticated;
grant select, insert, delete on public.kroma_cost_catalog to authenticated;
grant update (name, quantity, total_cents) on public.kroma_cost_catalog to authenticated;

drop policy if exists "Dono gerencia catálogo de custos" on public.kroma_cost_catalog;
create policy "Dono gerencia catálogo de custos" on public.kroma_cost_catalog
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

commit;
