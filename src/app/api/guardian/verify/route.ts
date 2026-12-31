import { NextResponse } from "next/server";
import { readBody, route } from "@/lib/api";
import { authorizeGuardianAccess, maskPhone } from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";
import type { ClinicalRecord, GuardianNotification, MedicationSchedule } from "@/lib/types";

/**
 * POST /api/guardian/verify
 * Public guardian portal endpoint.
 * Verifies Patient UHID + Guardian contact number (or optional linked Aadhaar).
 * Returns zero patient data on failure.
 */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizeGuardianAccess(body.uhid, body.phone_number, body.aadhaar_number);
  if (!auth.ok) return auth.response;

  const db = createServiceClient();
  const [{ data: notifs, error: notifErr }, { data: schedules, error: schedErr }, { data: meds, error: medsErr }] =
    await Promise.all([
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
    ]);

  if (notifErr) throw new Error(notifErr.message);
  if (schedErr) throw new Error(schedErr.message);
  if (medsErr) throw new Error(medsErr.message);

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
      aadhaar_last4: auth.guardian.aadhaar_last4,
      preferred_channel: auth.guardian.preferred_channel,
      notify_on_dose_given: auth.guardian.notify_on_dose_given,
      notify_on_dose_due: auth.guardian.notify_on_dose_due,
    },
    unread_count: unreadCount,
    notifications,
    schedules: (schedules ?? []) as unknown as MedicationSchedule[],
    medications: (meds ?? []) as unknown as ClinicalRecord[],
  });
});
