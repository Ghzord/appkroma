begin;
grant delete on public.kroma_orders to authenticated;
drop policy if exists "Dono exclui pedidos" on public.kroma_orders;
create policy "Dono exclui pedidos" on public.kroma_orders for delete to authenticated
  using (user_id = (select auth.uid()));
commit;
