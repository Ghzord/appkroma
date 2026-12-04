begin;

grant delete on public.kroma_filaments to authenticated;

drop policy if exists "Dono pode excluir filamentos" on public.kroma_filaments;
create policy "Dono pode excluir filamentos" on public.kroma_filaments
  for delete to authenticated using ((select auth.uid()) = user_id);

commit;
