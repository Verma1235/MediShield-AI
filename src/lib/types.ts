export const CATEGORIES = ["injection", "medicine", "blood_report", "ecg", "diet", "note"] as const;
export type Category = (typeof CATEGORIES)[number];

export const SEVERITIES = ["none", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Hospital {
  id: string;
  hospital_name: string;
  city: string | null;
  created_at: string;
}

/** Patient as exposed to the UI. aadhaar_hash never leaves the server. */
export interface Patient {
  id: string;
  uhid: string;
  full_name: string;
  age: number | null;
  gender: string | null;
  aadhaar_last4: string;
  abha_id: string | null;
  allergies: string | null;
  registered_hospital_id: string | null;
  created_at: string;
}

export const PATIENT_COLUMNS =
  "id, uhid, full_name, age, gender, aadhaar_last4, abha_id, allergies, registered_hospital_id, created_at";

export type CaptureMode = "manual" | "voice" | "vial_scan" | "report_upload";

export interface ReportValue {
  test: string;
  value: string;
  unit?: string;
  reference_range?: string;
  status: "normal" | "abnormal";
}

export interface BiomedicalEntity {
  label: string;
  word: string;
  score: number;
}

export interface XRayPrediction {
  label: string;
  score: number;
}

export interface XRayTriageResult {
  model?: string;
  top_label?: string;
  confidence?: number;
  is_high_risk?: boolean;
  predictions?: XRayPrediction[];
  status?: string;
}

export interface HybridRecordDetails {
  structured?: Record<string, unknown>;
  unstructured_notes?: string;
  extra_attributes?: Record<string, unknown>;
  raw_input?: string;
  report_values?: ReportValue[];
  file_url?: string;
  capture_mode?: CaptureMode;
  ml_entities?: BiomedicalEntity[];
  ml_imaging_triage?: XRayTriageResult;
  [key: string]: unknown;
}

export type RecordDetails = HybridRecordDetails;

export interface ClinicalRecord {
  id: string;
  patient_id: string;
  hospital_id: string | null;
  category: Category;
  title: string;
  details: RecordDetails;
  recorded_by: string | null;
  ai_alert: string | null;
  ai_severity: Severity | null;
  created_at: string;
}

export interface ConflictResult {
  is_conflict: boolean;
  severity: Severity;
  alert_message: string;
  suggestion: string;
  /** False when Gemini could not be reached and only the rule-based check ran. */
  ai_available: boolean;
}

export interface ChatSource {
  record_id: string;
  category: string;
  content: string;
  similarity: number;
}

/** Credentials a referral viewer sends with each chat request instead of a session. */
export interface ReferralAuth {
  referral_token: string;
  aadhaar_number: string;
}

export const CATEGORY_LABELS: Record<Category, string> = {
  injection: "Injection",
  medicine: "Medicine",
  blood_report: "Blood Report",
  ecg: "ECG",
  diet: "Diet / Meal",
  note: "Ward Note",
};

// ---------------------------------------------------------------------------
// Guardians, Medication Schedules & Notifications
// ---------------------------------------------------------------------------

export const NOTIFICATION_CHANNELS = ["in_app", "sms", "whatsapp", "email", "webhook"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_EVENTS = [
  "dose_given",
  "dose_due",
  "dose_alert",
  "diet_logged",
  "report_added",
  "guardian_linked",
] as const;
export type NotificationEventType = (typeof NOTIFICATION_EVENTS)[number];

export const NOTIFICATION_STATUSES = ["queued", "sent", "failed", "read"] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const GUARDIAN_COLUMNS =
  "id, patient_id, full_name, relationship, phone_number, email, aadhaar_last4, notify_on_dose_given, notify_on_dose_due, notify_on_diet, notify_on_report, preferred_channel, is_primary, is_active, created_by_hospital_id, created_at";

/** Guardian as exposed to the UI. aadhaar_hash never leaves the server. */
export interface PatientGuardian {
  id: string;
  patient_id: string;
  full_name: string;
  relationship: string;
  phone_number: string;
  email: string | null;
  aadhaar_last4: string | null;
  notify_on_dose_given: boolean;
  notify_on_dose_due: boolean;
  notify_on_diet?: boolean;
  notify_on_report?: boolean;
  preferred_channel: NotificationChannel;
  is_primary: boolean;
  is_active: boolean;
  created_by_hospital_id: string | null;
  created_at: string;
}

export interface HospitalNotificationSettings {
  hospital_id: string;
  enable_in_app: boolean;
  enable_sms: boolean;
  enable_whatsapp: boolean;
  enable_email: boolean;
  notify_medicine: boolean;
  notify_diet: boolean;
  notify_reports: boolean;
  notify_reminders: boolean;
  notify_alerts: boolean;
  default_guardian_channel: NotificationChannel;
  updated_at?: string;
}

export interface NotificationDetailItem {
  label: string;
  value: string;
  abnormal?: boolean;
}

export interface NotificationMetadata {
  reason?: string;
  category?: string;
  recorded_by?: string;
  ai_alert?: string | null;
  ai_severity?: Severity;
  items?: NotificationDetailItem[];
  notes?: string;
  portal_url?: string;
  [key: string]: unknown;
}

export interface MedicationSchedule {
  id: string;
  patient_id: string;
  hospital_id: string | null;
  category: "injection" | "medicine";
  medication_name: string;
  dosage: string | null;
  route: string | null;
  frequency_label: string | null;
  reminder_times: string[]; // 24h IST strings, e.g. ["09:00", "21:00"]
  start_date: string;       // YYYY-MM-DD
  end_date: string | null;
  notes: string | null;
  is_active: boolean;
  last_notified_slot: string | null;
  created_by: string;
  created_at: string;
}

export interface GuardianNotification {
  id: string;
  patient_id: string;
  guardian_id: string;
  record_id: string | null;
  schedule_id: string | null;
  slot_key: string | null;
  event_type: NotificationEventType;
  channel: NotificationChannel;
  title: string;
  message: string;
  status: NotificationStatus;
  provider_response: string | null;
  metadata?: NotificationMetadata;
  sent_at: string;
  read_at: string | null;
  /** Optional joined guardian display fields for hospital log view. */
  guardian_name?: string;
  guardian_phone?: string;
  guardian_email?: string | null;
}

// ---------------------------------------------------------------------------
// Nursing Shift Handover Tasks
// ---------------------------------------------------------------------------

export const SHIFT_TASK_CATEGORIES = [
  "medicine",
  "injection",
  "diet",
  "blood_report",
  "vitals",
  "other",
] as const;
export type ShiftTaskCategory = (typeof SHIFT_TASK_CATEGORIES)[number];

export const SHIFT_LABELS = ["All Shifts", "Morning", "Evening", "Night"] as const;
export type ShiftLabel = (typeof SHIFT_LABELS)[number];

export interface ShiftSubItem {
  id: string;
  label: string;
  detail?: string;
  due_time?: string;
  completed: boolean;
  completed_at?: string;
  completed_by?: string;
}

export interface ShiftHandoverTask {
  id: string;
  patient_id: string;
  hospital_id: string | null;
  category: ShiftTaskCategory;
  title: string;
  shift_label: ShiftLabel;
  due_time: string | null;
  notes: string | null;
  sub_items: ShiftSubItem[];
  completed: boolean;
  completed_at: string | null;
  completed_by: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}
