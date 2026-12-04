begin;

alter table public.kroma_filaments
  add column if not exists status text not null default 'in_use'
  check (status in ('in_use', 'stored'));

grant update (status) on public.kroma_filaments to authenticated;

commit;
