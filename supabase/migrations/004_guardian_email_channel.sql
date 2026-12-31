-- MediShield AI Migration 004: Add Email Channel & Guardian Email Column
-- Run this file once in the Supabase SQL Editor (safe to re-run).

-- 1. Add optional email column to patient_guardians
alter table patient_guardians
  add column if not exists email text;

-- 2. Allow 'email' in patient_guardians.preferred_channel
alter table patient_guardians
  drop constraint if exists patient_guardians_preferred_channel_check;

alter table patient_guardians
  add constraint patient_guardians_preferred_channel_check
  check (preferred_channel in ('in_app', 'sms', 'whatsapp', 'email', 'webhook'));

-- 3. Allow 'email' in guardian_notifications.channel
alter table guardian_notifications
  drop constraint if exists guardian_notifications_channel_check;

alter table guardian_notifications
  add constraint guardian_notifications_channel_check
  check (channel in ('in_app', 'sms', 'whatsapp', 'email', 'webhook'));

-- 4. Index email for lookups
create index if not exists patient_guardians_email_idx
  on patient_guardians(email)
  where email is not null;

-- 5. Reload PostgREST schema cache
notify pgrst, 'reload schema';
