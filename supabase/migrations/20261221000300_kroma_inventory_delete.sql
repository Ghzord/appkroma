begin;

create function public.kroma_delete_inventory_item(item_id uuid, expected_revision bigint, expected_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null or owner_id is distinct from expected_owner then
    raise exception 'A sessão mudou. Entre novamente.';
  end if;
  perform 1 from public.kroma_inventory
    where user_id = owner_id and id = item_id and revision = expected_revision for update;
  if not found then
    raise exception 'Item alterado. Atualize a lista e tente novamente.';
  end if;
  if exists (select 1 from public.kroma_admin_records
    where user_id = owner_id and kind = 'sale' and materials ? item_id::text) then
    raise exception 'Este item está vinculado a uma venda. Para mantê-lo no histórico, edite o saldo para zero.';
  end if;
  delete from public.kroma_inventory where user_id = owner_id and id = item_id;
end;
$$;

revoke all on function public.kroma_delete_inventory_item(uuid,bigint,uuid) from public, anon;
grant execute on function public.kroma_delete_inventory_item(uuid,bigint,uuid) to authenticated;
commit;
