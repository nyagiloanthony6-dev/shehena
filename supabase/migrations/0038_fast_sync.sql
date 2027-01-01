-- 0038: Faster opening. Each device keeps a copy of its records and, when Shehena opens,
-- asks only for what changed since last time (instead of downloading every consignment again).
--   shipments.updated_at / trips.updated_at : set on every change
--   deleted_rows                             : which consignments/trucks were deleted, so devices drop them
-- Run after 0037.
alter table public.shipments add column if not exists updated_at timestamptz not null default now();
alter table public.trips     add column if not exists updated_at timestamptz not null default now();

create or replace function public.touch_row() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists shipments_touch on public.shipments;
create trigger shipments_touch before update on public.shipments for each row execute function public.touch_row();
drop trigger if exists trips_touch on public.trips;
create trigger trips_touch before update on public.trips for each row execute function public.touch_row();

create index if not exists shipments_updated_idx on public.shipments (company_id, updated_at);
create index if not exists trips_updated_idx on public.trips (company_id, updated_at);

create table if not exists public.deleted_rows (
  id         bigint generated always as identity primary key,
  company_id uuid not null,
  tbl        text not null,
  row_id     uuid not null,
  at         timestamptz not null default now()
);
create index if not exists deleted_rows_company on public.deleted_rows (company_id, at);
alter table public.deleted_rows enable row level security;
grant select on public.deleted_rows to authenticated;
drop policy if exists deleted_rows_select on public.deleted_rows;
create policy deleted_rows_select on public.deleted_rows for select to authenticated using (company_id = public.my_company());

create or replace function public.log_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.deleted_rows (company_id, tbl, row_id) values (old.company_id, tg_table_name, old.id);
  return old;
end $$;
drop trigger if exists shipments_log_delete on public.shipments;
create trigger shipments_log_delete after delete on public.shipments for each row execute function public.log_delete();
drop trigger if exists trips_log_delete on public.trips;
create trigger trips_log_delete after delete on public.trips for each row execute function public.log_delete();
