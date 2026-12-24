-- Second WhatsApp number shown on the public website (Admin > Website Settings > Contact Information).
alter table public.website_settings
  add column if not exists whatsapp_number_2 text not null default '';
