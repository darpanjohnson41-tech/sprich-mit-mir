
create table if not exists public.sprich_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null check (octet_length(data::text) <= 2000000),
  revision bigint not null default 1 check (revision > 0)
);
alter table public.sprich_state enable row level security;
revoke all on public.sprich_state from anon, authenticated;
grant select, insert, update, delete on public.sprich_state to authenticated;
create policy sprich_owner_select on public.sprich_state for select to authenticated using ((select auth.uid()) = user_id);
create policy sprich_owner_insert on public.sprich_state for insert to authenticated with check ((select auth.uid()) = user_id);
create policy sprich_owner_update on public.sprich_state for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy sprich_owner_delete on public.sprich_state for delete to authenticated using ((select auth.uid()) = user_id);
