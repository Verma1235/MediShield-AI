-- MediShield AI Migration 006: Database-Synced Nursing Shift Handover Tasks
-- Run this file once in the Supabase SQL Editor (safe to re-run).

create table if not exists shift_handover_tasks (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  hospital_id uuid references hospitals(id),
  category text not null default 'other'
    check (category in ('medicine', 'injection', 'diet', 'blood_report', 'vitals', 'other')),
  title text not null,
  shift_label text not null default 'All Shifts'
    check (shift_label in ('All Shifts', 'Morning', 'Evening', 'Night')),
  due_time text,                                  -- optional "HH:MM" IST
  notes text,
  sub_items jsonb not null default '[]'::jsonb,   -- [{ id, label, detail?, due_time?, completed, completed_at?, completed_by? }]
  completed boolean not null default false,
  completed_at timestamptz,
  completed_by text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shift_handover_tasks_patient_idx
  on shift_handover_tasks(patient_id, sort_order asc, created_at asc);

-- Lock table down (RLS enabled, server service-role only)
alter table shift_handover_tasks enable row level security;

revoke all on table shift_handover_tasks from anon, authenticated;
grant all privileges on table shift_handover_tasks to postgres, service_role;

notify pgrst, 'reload schema';
