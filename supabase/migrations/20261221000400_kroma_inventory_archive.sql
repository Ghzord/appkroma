begin;

alter table public.kroma_inventory add column archived boolean not null default false;

create function public.kroma_inventory_linked(item_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.kroma_admin_records
    where user_id = auth.uid() and kind = 'sale' and materials ? item_id::text
  );
$$;
revoke all on function public.kroma_inventory_linked(uuid) from public, anon;
grant execute on function public.kroma_inventory_linked(uuid) to authenticated;

-- Keep returns possible while preventing further consumption of archived stock.
create function public.kroma_guard_archived_stock()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.archived and new.quantity < old.quantity then
    raise exception 'Item arquivado. Reative-o antes de usar mais unidades.';
  end if;
  return new;
end;
$$;
create trigger guard_archived_stock before update of quantity on public.kroma_inventory
  for each row execute function public.kroma_guard_archived_stock();
commit;
