begin;

create table public.kroma_inventory (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 1000),
  photo text not null default '' check (octet_length(photo) <= 1500000),
  quantity integer not null check (quantity >= 0),
  revision bigint not null default 0,
  primary key (user_id, id)
);

alter table public.kroma_inventory enable row level security;
revoke all on public.kroma_inventory from public, anon, authenticated;
grant select, insert, update on public.kroma_inventory to authenticated;
create policy inventory_owner on public.kroma_inventory for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.kroma_admin_records add column materials jsonb not null default '{}'
  check (jsonb_typeof(materials) = 'object' and (kind = 'sale' or materials = '{}'));

-- Apply only the difference, in a stable lock order, in the sale transaction.
create function public.kroma_apply_materials() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  prior jsonb := '{}';
  requested jsonb := '{}';
  owner_id uuid;
  item_key text;
  delta integer;
begin
  if tg_op <> 'INSERT' then
    prior := old.materials;
    owner_id := old.user_id;
  end if;
  if tg_op <> 'DELETE' then
    requested := new.materials;
    owner_id := new.user_id;
  end if;
  if prior = requested then return null; end if;
  for item_key in select jsonb_object_keys(prior || requested) order by 1 loop
    if item_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or (requested ? item_key and (jsonb_typeof(requested->item_key) <> 'number'
        or requested->>item_key !~ '^[1-9][0-9]{0,8}$')) then
      raise exception 'Quantidade ou item de estoque inválido.';
    end if;
    delta := coalesce((prior->>item_key)::integer, 0) - coalesce((requested->>item_key)::integer, 0);
    if delta <> 0 then
      update public.kroma_inventory set quantity = quantity + delta, revision = revision + 1
        where user_id = owner_id and id = item_key::uuid and quantity >= -delta;
      if not found and (tg_op <> 'DELETE' or auth.uid() is not null) then
        raise exception 'Saldo insuficiente ou item indisponível. Reabra a venda e confira o estoque.';
      end if;
    end if;
  end loop;
  return null;
end;
$$;

create trigger kroma_apply_materials after insert or update or delete on public.kroma_admin_records
  for each row execute function public.kroma_apply_materials();
commit;
