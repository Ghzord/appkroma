begin;

create table if not exists public.kroma_orders (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  product text not null check (char_length(trim(product)) between 1 and 120),
  customer text not null default '' check (char_length(customer) <= 120),
  reference text not null default '' check (char_length(reference) <= 80),
  quantity integer not null check (quantity between 1 and 10000),
  total_cents integer check (total_cents between 0 and 100000000),
  stage text not null check (stage in ('pending', 'producing', 'ready', 'shipped', 'delivered', 'cancelled')),
  paid boolean not null,
  created_at timestamptz not null default now(),
  revision integer not null default 0,
  history jsonb not null default '[]'::jsonb,
  primary key (user_id, id)
);

create index if not exists kroma_orders_owner_date on public.kroma_orders(user_id, created_at desc, id);

create or replace function public.kroma_track_order()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.revision := old.revision + 1;
    if row(new.stage, new.paid) = row(old.stage, old.paid) then
      return new;
    end if;
  end if;
  new.history := new.history || jsonb_build_array(jsonb_build_object(
    'at', statement_timestamp(), 'stage', new.stage, 'paid', new.paid
  ));
  return new;
end;
$$;

drop trigger if exists kroma_track_order on public.kroma_orders;
create trigger kroma_track_order before insert or update on public.kroma_orders
for each row execute function public.kroma_track_order();

alter table public.kroma_orders enable row level security;
revoke all on public.kroma_orders from public, anon, authenticated;
grant select on public.kroma_orders to authenticated;
grant insert (product, customer, reference, quantity, total_cents, stage, paid) on public.kroma_orders to authenticated;
grant update (product, customer, reference, quantity, total_cents, stage, paid) on public.kroma_orders to authenticated;

drop policy if exists "Dono consulta pedidos" on public.kroma_orders;
create policy "Dono consulta pedidos" on public.kroma_orders for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Dono cadastra pedidos" on public.kroma_orders;
create policy "Dono cadastra pedidos" on public.kroma_orders for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Dono atualiza pedidos" on public.kroma_orders;
create policy "Dono atualiza pedidos" on public.kroma_orders for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

commit;
