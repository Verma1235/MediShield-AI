import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { getGuardianSession, maskEmail, maskPhone } from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";
import type { ClinicalRecord, GuardianNotification, MedicationSchedule } from "@/lib/types";

/**
 * GET /api/guardian/session
 * Returns read-only guardian dashboard data strictly for the OTP-verified session cookie.
 */
export const GET = route(async () => {
  const auth = await getGuardianSession();
  if (!auth.ok) return auth.response;

  const db = createServiceClient();
  const [
    { data: notifs, error: notifErr },
    { data: schedules, error: schedErr },
    { data: meds, error: medsErr },
    { data: diet, error: dietErr },
  ] = await Promise.all([
    db
      .from("guardian_notifications")
      .select("*")
      .eq("patient_id", auth.patient.id)
      .eq("guardian_id", auth.guardian.id)
      .order("sent_at", { ascending: false })
      .limit(100),
    db
      .from("medication_schedules")
      .select("*")
      .eq("patient_id", auth.patient.id)
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    db
      .from("clinical_records")
      .select("id, patient_id, hospital_id, category, title, details, recorded_by, ai_alert, ai_severity, created_at")
      .eq("patient_id", auth.patient.id)
      .in("category", ["injection", "medicine"])
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("clinical_records")
      .select("id, patient_id, hospital_id, category, title, details, recorded_by, ai_alert, ai_severity, created_at")
      .eq("patient_id", auth.patient.id)
      .eq("category", "diet")
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  if (notifErr) throw new Error(notifErr.message);
  if (schedErr) throw new Error(schedErr.message);
  if (medsErr) throw new Error(medsErr.message);
  if (dietErr) throw new Error(dietErr.message);

  const notifications = (notifs ?? []) as unknown as GuardianNotification[];
  const unreadCount = notifications.filter((n) => n.status !== "read").length;

  return NextResponse.json({
    patient: {
      id: auth.patient.id,
      uhid: auth.patient.uhid,
      full_name: auth.patient.full_name,
      age: auth.patient.age,
      gender: auth.patient.gender,
      allergies: auth.patient.allergies,
    },
    guardian: {
      id: auth.guardian.id,
      full_name: auth.guardian.full_name,
      relationship: auth.guardian.relationship,
      phone_masked: maskPhone(auth.guardian.phone_number),
      email_masked: auth.guardian.email ? maskEmail(auth.guardian.email) : null,
      aadhaar_last4: auth.guardian.aadhaar_last4,
      preferred_channel: auth.guardian.preferred_channel,
      notify_on_dose_given: auth.guardian.notify_on_dose_given,
      notify_on_dose_due: auth.guardian.notify_on_dose_due,
      notify_on_diet: auth.guardian.notify_on_diet !== false,
      notify_on_report: auth.guardian.notify_on_report === true,
    },
    unread_count: unreadCount,
    notifications,
    schedules: (schedules ?? []) as unknown as MedicationSchedule[],
    medications: (meds ?? []) as unknown as ClinicalRecord[],
    diet_logs: (diet ?? []) as unknown as ClinicalRecord[],
  });
});
