-- 0037: Each company can upload its logo (Settings › Company). It is printed on receipts,
-- delivery notes and bill receipts. Stored as a small image (data URL, max ~200 KB). Run after 0036.
alter table public.companies
  add column if not exists logo text;
alter table public.companies drop constraint if exists companies_logo_size;
alter table public.companies add constraint companies_logo_size check (logo is null or (length(logo) <= 300000 and logo like 'data:image/%'));
