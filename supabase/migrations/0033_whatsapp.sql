-- 0033: Automatic WhatsApp messages (through NextSMS WhatsApp, Meta-approved templates).
--   platform_settings.wa_account   : the shared WhatsApp account name in NextSMS (e.g. SHEHENA)
--   platform_settings.wa_templates : {"received_receiver": {"name": "shehena_received", "text": "Habari {receiver}, ..."}, ...}
--   companies.wa_account           : a client's own WhatsApp account (empty = the shared one). Set by Serengeti Labs.
--   companies.sms_auto.channels    : per message "sms" | "wa" | "both" (chosen by the client's Admin).
--   sms_log.channel                : "sms" or "wa".
-- Each WhatsApp message takes 1 from the client's SMS balance. Run after 0032.
alter table public.platform_settings
  add column if not exists wa_account text not null default '',
  add column if not exists wa_templates jsonb not null default '{}'::jsonb;

alter table public.companies
  add column if not exists wa_account text;

alter table public.sms_log
  add column if not exists channel text not null default 'sms';

-- Only Serengeti Labs (the server) sets the WhatsApp account or the approved sender name.
create or replace function public.guard_sms_sender() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' then
    if new.sms_sender is distinct from old.sms_sender then new.sms_sender := old.sms_sender; end if;
    if new.wa_account is distinct from old.wa_account then new.wa_account := old.wa_account; end if;
  end if;
  return new;
end $$;
