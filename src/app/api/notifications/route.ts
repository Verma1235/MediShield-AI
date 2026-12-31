import { NextResponse } from "next/server";
import { authorizePatient } from "@/lib/access";
import { route } from "@/lib/api";
import { createServiceClient } from "@/lib/supabase/server";
import type { GuardianNotification } from "@/lib/types";

/** GET /api/notifications?patient_id=... — Hospital audit log of guardian notifications. */
export const GET = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  const db = createServiceClient();
  const [{ data: notifs, error: notifErr }, { data: guardians }] = await Promise.all([
    db
      .from("guardian_notifications")
      .select("*")
      .eq("patient_id", auth.patient.id)
      .order("sent_at", { ascending: false })
      .limit(100),
    db
      .from("patient_guardians")
      .select("id, full_name, phone_number")
      .eq("patient_id", auth.patient.id),
  ]);

  if (notifErr) throw new Error(notifErr.message);

  const guardianMap = new Map<string, { full_name: string; phone_number: string }>();
  for (const g of (guardians ?? []) as { id: string; full_name: string; phone_number: string }[]) {
    guardianMap.set(g.id, g);
  }

  const enriched = ((notifs ?? []) as unknown as GuardianNotification[]).map((n) => {
    const g = guardianMap.get(n.guardian_id);
    return {
      ...n,
      guardian_name: g?.full_name ?? "Guardian",
      guardian_phone: g?.phone_number ?? "",
    };
  });

  return NextResponse.json({ notifications: enriched });
});
