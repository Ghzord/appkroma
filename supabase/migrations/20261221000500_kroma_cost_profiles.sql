begin;
create table public.kroma_cost_profiles (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and data ? 'materials'
    and jsonb_typeof(data->'materials') = 'array' and octet_length(data::text) <= 2000000)
);
alter table public.kroma_cost_profiles enable row level security;
revoke all on public.kroma_cost_profiles from public, anon, authenticated;
grant select, insert, update on public.kroma_cost_profiles to authenticated;
create policy cost_profile_owner on public.kroma_cost_profiles for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
commit;
