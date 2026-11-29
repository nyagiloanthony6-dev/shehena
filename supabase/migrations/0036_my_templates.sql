-- 0036: Your own message templates on the owner console Messages page.
--   platform_settings.mk_templates: [{"id": "...", "label": "Christmas offer", "text": "Habari {name}, ..."}]
-- Run after 0035.
alter table public.platform_settings
  add column if not exists mk_templates jsonb not null default '[]'::jsonb;
