-- 0034: Payment reminders as a standard feature.
--   * New client companies start with reminders on: every 3 days, at most 5 per consignment.
--     (Existing clients keep their own settings; their limit is 5 unless they change it.)
--   * shipments.no_reminders: staff can stop reminders for one consignment (dispute, agreed late payment).
-- Run after 0033.
alter table public.companies
  alter column sms_auto set default '{"reminder_days": 3, "reminder_max": 5}'::jsonb;

alter table public.shipments
  add column if not exists no_reminders boolean not null default false;
