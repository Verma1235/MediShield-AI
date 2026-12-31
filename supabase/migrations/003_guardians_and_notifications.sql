-- MediShield AI Migration 003: Guardians, Medication Schedules & Notifications
-- Run this file once in the Supabase SQL Editor (safe to re-run).

-- 1. Patient Guardians (mapped to patients via phone number + optional salted SHA-256 Aadhaar hash)
create table if not exists patient_guardians (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  full_name text not null,
  relationship text not null default 'Family',
  phone_number text not null,                     -- Normalized contact number (e.g. +919876543210)
  aadhaar_hash text,                              -- Optional SHA-256(aadhaar + salt); NEVER plain text
  aadhaar_last4 text,                             -- Optional last 4 digits for display
  notify_on_dose_given boolean not null default true,
  notify_on_dose_due boolean not null default true,
  preferred_channel text not null default 'in_app'
    check (preferred_channel in ('in_app', 'sms', 'whatsapp', 'webhook')),
  is_primary boolean not null default false,
  is_active boolean not null default true,
  created_by_hospital_id uuid references hospitals(id),
  created_at timestamptz not null default now()
);

create index if not exists patient_guardians_patient_idx
  on patient_guardians(patient_id);

create index if not exists patient_guardians_phone_idx
  on patient_guardians(phone_number);

create index if not exists patient_guardians_aadhaar_idx
  on patient_guardians(aadhaar_hash)
  where aadhaar_hash is not null;

-- Prevent duplicate active guardian mappings for the same patient + phone
create unique index if not exists patient_guardians_active_unique_idx
  on patient_guardians(patient_id, phone_number)
  where is_active = true;

-- 2. Medication Schedules (automated dose-time reminders in IST / Asia/Kolkata)
create table if not exists medication_schedules (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  hospital_id uuid references hospitals(id),
  category text not null default 'medicine'
    check (category in ('injection', 'medicine')),
  medication_name text not null,                  -- e.g., "Tab. Paracetamol 650mg"
  dosage text,                                    -- e.g., "1 tablet", "40 mg"
  route text,                                     -- e.g., "Oral", "IV"
  frequency_label text,                           -- e.g., "Twice Daily", "TDS"
  reminder_times text[] not null default '{}',    -- 24h IST times e.g. ARRAY['09:00','21:00']
  start_date date not null default current_date,
  end_date date,                                  -- NULL means ongoing
  notes text,
  is_active boolean not null default true,
  last_notified_slot text,                        -- e.g., "2026-12-31 09:00"
  created_by text not null default 'Ward Staff',
  created_at timestamptz not null default now()
);

create index if not exists medication_schedules_patient_idx
  on medication_schedules(patient_id, is_active);

create index if not exists medication_schedules_active_idx
  on medication_schedules(is_active, start_date);

-- 3. Guardian Notification Log (audit trail + in-app Guardian Portal inbox)
create table if not exists guardian_notifications (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  guardian_id uuid not null references patient_guardians(id) on delete cascade,
  record_id uuid references clinical_records(id) on delete set null,
  schedule_id uuid references medication_schedules(id) on delete set null,
  slot_key text,                                  -- e.g., "2026-12-31 09:00" for idempotent reminders
  event_type text not null
    check (event_type in ('dose_given', 'dose_due', 'dose_alert', 'guardian_linked')),
  channel text not null default 'in_app'
    check (channel in ('in_app', 'sms', 'whatsapp', 'webhook')),
  title text not null,
  message text not null,
  status text not null default 'sent'
    check (status in ('queued', 'sent', 'failed', 'read')),
  provider_response text,
  sent_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists guardian_notifications_patient_time_idx
  on guardian_notifications(patient_id, sent_at desc);

create index if not exists guardian_notifications_guardian_time_idx
  on guardian_notifications(guardian_id, sent_at desc);

-- Idempotency: never notify the same guardian twice for the same scheduled dose slot
create unique index if not exists guardian_notifications_dedupe_slot_idx
  on guardian_notifications(guardian_id, schedule_id, slot_key)
  where schedule_id is not null and slot_key is not null;

-- 4. Lock tables down (RLS enabled, no public policies; accessed via server service-role only)
alter table patient_guardians      enable row level security;
alter table medication_schedules   enable row level security;
alter table guardian_notifications enable row level security;

revoke all on table patient_guardians      from anon, authenticated;
revoke all on table medication_schedules   from anon, authenticated;
revoke all on table guardian_notifications from anon, authenticated;

grant all privileges on table patient_guardians      to postgres, service_role;
grant all privileges on table medication_schedules   to postgres, service_role;
grant all privileges on table guardian_notifications to postgres, service_role;
