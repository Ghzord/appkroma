begin;
create table public.kroma_products (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 2000000),
  primary key (user_id, id)
);
alter table public.kroma_products enable row level security;
create policy products_owner on public.kroma_products for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.kroma_products from anon, public;
grant select, insert, update, delete on public.kroma_products to authenticated;
commit;
