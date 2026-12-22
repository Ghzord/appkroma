-- Reaplicável. Não exclui registros durante a instalação.
begin;

-- Só a função pode excluir estoque, após validar a conta, a revisão e as vendas.
revoke delete on public.kroma_inventory from public, anon, authenticated;
create or replace function public.kroma_delete_inventory_item(
  item_id uuid, expected_revision bigint, expected_owner uuid
) returns void language plpgsql security definer set search_path = '' as $$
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
    raise exception 'Item vinculado a uma venda. Arquive o item para preservar o histórico.';
  end if;
  delete from public.kroma_inventory where user_id = owner_id and id = item_id;
end;
$$;
revoke all on function public.kroma_delete_inventory_item(uuid,bigint,uuid) from public, anon;
grant execute on function public.kroma_delete_inventory_item(uuid,bigint,uuid) to authenticated;

alter table public.kroma_orders enable row level security;
grant delete on public.kroma_orders to authenticated;
drop policy if exists "Dono exclui pedidos" on public.kroma_orders;
create policy "Dono exclui pedidos" on public.kroma_orders for delete to authenticated
  using (user_id = (select auth.uid()));

notify pgrst, 'reload schema';
commit;

select
  has_function_privilege('authenticated',
    'public.kroma_delete_inventory_item(uuid,bigint,uuid)', 'EXECUTE') as estoque,
  has_table_privilege('authenticated', 'public.kroma_orders', 'DELETE')
    and exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'kroma_orders' and policyname = 'Dono exclui pedidos'
      and cmd = 'DELETE') as pedidos;
