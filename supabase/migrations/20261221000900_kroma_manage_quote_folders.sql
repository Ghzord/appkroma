begin;
create or replace function public.kroma_change_quote_folder(old_name text, new_name text, expected_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null or owner_id is distinct from expected_owner then
    raise exception 'A sessão mudou. Entre novamente.';
  end if;
  if old_name is null or trim(old_name) = '' or
    (new_name is not null and (new_name <> trim(new_name) or length(new_name) not between 1 and 70
      or lower(new_name) in ('todos', 'sem pasta'))) then
    raise exception 'Nome de pasta inválido.';
  end if;
  delete from public.kroma_quote_folders where user_id = owner_id and name = old_name;
  if not found and not exists (select 1 from public.kroma_calculations
    where user_id = owner_id and data #>> '{values,folder}' = old_name) then
    raise exception 'Pasta não encontrada. Atualize a página.';
  end if;
  if new_name is not null then
    if exists (select 1 from public.kroma_calculations
      where user_id = owner_id and data #>> '{values,folder}' = new_name) then
      raise exception 'Essa pasta já existe.';
    end if;
    insert into public.kroma_quote_folders(user_id,name) values (owner_id,new_name);
  end if;
  update public.kroma_calculations
    set data = jsonb_set(data, '{values,folder}', to_jsonb(coalesce(new_name,'')))
    where user_id = owner_id and data #>> '{values,folder}' = old_name;
end;
$$;
revoke all on function public.kroma_change_quote_folder(text,text,uuid) from public, anon;
grant execute on function public.kroma_change_quote_folder(text,text,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
