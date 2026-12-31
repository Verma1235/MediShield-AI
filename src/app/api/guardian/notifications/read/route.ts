import { NextResponse } from "next/server";
import { isUuid } from "@/lib/access";
import { readBody, route } from "@/lib/api";
import { authorizeGuardianAccess } from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/guardian/notifications/read
 * Marks one or all notifications as read for the verified guardian.
 */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizeGuardianAccess(body.uhid, body.phone_number, body.aadhaar_number);
  if (!auth.ok) return auth.response;

  const db = createServiceClient();
  let query = db
    .from("guardian_notifications")
    .update({ status: "read", read_at: new Date().toISOString() })
    .eq("patient_id", auth.patient.id)
    .eq("guardian_id", auth.guardian.id)
    .neq("status", "read");

  if (body.notification_id !== undefined && body.notification_id !== null) {
    if (!isUuid(body.notification_id)) {
      return NextResponse.json({ error: "Invalid notification_id." }, { status: 400 });
    }
    query = query.eq("id", body.notification_id);
  }

  const { error } = await query;
  if (error) throw new Error(error.message);

  return NextResponse.json({ ok: true });
});
