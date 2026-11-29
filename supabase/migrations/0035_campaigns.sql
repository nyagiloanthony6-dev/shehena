-- 0035: Marketing SMS from the owner console (Messages page).
-- Serengeti Labs sends SMS to its clients and prospects, from its own NextSMS balance.
--   campaigns          : one send (who, what, when, totals)
--   campaign_messages  : one row per recipient, so a send can run in batches and be resumed
--   sms_optout         : numbers that asked to stop; never messaged again
-- Only the server (service role) reads or writes these. Run after 0034.
create table if not exists public.campaigns (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  created_by    text not null default '',
  audience      text not null default '',
  body          text not null,
  sender        text not null default '',
  scheduled_for timestamptz,
  status        text not null default 'sending' check (status in ('scheduled', 'sending', 'done', 'cancelled')),
  recipients    integer not null default 0,
  sent          integer not null default 0,
  failed        integer not null default 0,
  parts         integer not null default 0,
  finished_at   timestamptz
);
create index if not exists campaigns_created on public.campaigns (created_at desc);

create table if not exists public.campaign_messages (
  id          bigint generated always as identity primary key,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  phone       text not null,
  name        text not null default '',
  body        text not null,
  status      text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  error       text not null default '',
  provider_id text not null default '',
  parts       integer not null default 0,
  sent_at     timestamptz
);
create index if not exists campaign_messages_todo on public.campaign_messages (campaign_id, status);

create table if not exists public.sms_optout (
  phone      text primary key,
  created_at timestamptz not null default now(),
  note       text not null default ''
);

alter table public.campaigns enable row level security;
alter table public.campaign_messages enable row level security;
alter table public.sms_optout enable row level security;
revoke all on public.campaigns, public.campaign_messages, public.sms_optout from anon, authenticated;
