-- MediShield AI Migration 005:
--  1. Hospital Notification Settings (channel toggles & event toggles)
--  2. Guardian per-event preferences (diet/meal + diagnostic reports)
--  3. Notification rich metadata JSONB + new event types ('diet_logged', 'report_added')
--  4. Guardian OTP table for SMS / WhatsApp / Email verified portal access
-- Run this file once in the Supabase SQL Editor (safe to re-run).

-- 1. Hospital Notification Settings
create table if not exists hospital_notification_settings (
  hospital_id uuid primary key references hospitals(id) on delete cascade,
  enable_in_app boolean not null default true,
  enable_sms boolean not null default true,
  enable_whatsapp boolean not null default true,
  enable_email boolean not null default true,
  notify_medicine boolean not null default true,
  notify_diet boolean not null default true,
  notify_reports boolean not null default false,
  notify_reminders boolean not null default true,
  notify_alerts boolean not null default true,
  default_guardian_channel text not null default 'in_app'
    check (default_guardian_channel in ('in_app', 'sms', 'whatsapp', 'email', 'webhook')),
  updated_at timestamptz not null default now()
);

-- 2. Extend patient_guardians with diet & report preferences + updated_at
alter table patient_guardians
  add column if not exists notify_on_diet boolean not null default true;

alter table patient_guardians
  add column if not exists notify_on_report boolean not null default false;

alter table patient_guardians
  add column if not exists updated_at timestamptz not null default now();

-- 3. Extend guardian_notifications with metadata JSONB & new event types
alter table guardian_notifications
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table guardian_notifications
  drop constraint if exists guardian_notifications_event_type_check;

alter table guardian_notifications
  add constraint guardian_notifications_event_type_check
  check (event_type in ('dose_given', 'dose_due', 'dose_alert', 'diet_logged', 'report_added', 'guardian_linked'));

-- 4. Guardian OTPs (salted SHA-256 hash only; NEVER store plaintext OTP)
create table if not exists guardian_otps (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  guardian_id uuid not null references patient_guardians(id) on delete cascade,
  channel text not null check (channel in ('sms', 'whatsapp', 'email')),
  otp_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists guardian_otps_guardian_time_idx
  on guardian_otps(guardian_id, created_at desc);

create index if not exists guardian_otps_expires_idx
  on guardian_otps(expires_at);

-- 5. RLS & Permissions (server service-role only)
alter table hospital_notification_settings enable row level security;
alter table guardian_otps                  enable row level security;

revoke all on table hospital_notification_settings from anon, authenticated;
revoke all on table guardian_otps                  from anon, authenticated;

grant all privileges on table hospital_notification_settings to postgres, service_role;
grant all privileges on table guardian_otps                  to postgres, service_role;

-- 6. Reload PostgREST schema cache
notify pgrst, 'reload schema';
