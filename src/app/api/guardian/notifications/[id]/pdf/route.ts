import { NextResponse } from "next/server";
import { isUuid, jsonError } from "@/lib/access";
import { getGuardianSession, maskPhone } from "@/lib/guardian";
import { buildNotificationHtml, generateNotificationPdfBuffer } from "@/lib/pdf";
import { createServiceClient } from "@/lib/supabase/server";
import type { GuardianNotification } from "@/lib/types";

/**
 * GET /api/guardian/notifications/[id]/pdf?format=pdf|html
 * Downloads a detailed PDF (default) or HTML report for a notification scoped to the OTP guardian session.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getGuardianSession();
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("Invalid notification id.", 400);

    const db = createServiceClient();
    const { data, error } = await db
      .from("guardian_notifications")
      .select("*")
      .eq("id", id)
      .eq("patient_id", auth.patient.id)
      .eq("guardian_id", auth.guardian.id)
      .maybeSingle();

    if (error) return jsonError(error.message, 500);
    if (!data) return jsonError("Notification not found.", 404);
    const notif = data as unknown as GuardianNotification;

    let hospitalName: string | undefined;
    if (auth.patient.registered_hospital_id) {
      const { data: hosp } = await db
        .from("hospitals")
        .select("hospital_name")
        .eq("id", auth.patient.registered_hospital_id)
        .maybeSingle();
      if (hosp?.hospital_name) hospitalName = String(hosp.hospital_name);
    }

    const reportData = {
      title: notif.title,
      message: notif.message,
      event_type: notif.event_type,
      channel: notif.channel,
      status: notif.status,
      sent_at: notif.sent_at,
      patient_name: auth.patient.full_name,
      patient_uhid: auth.patient.uhid,
      guardian_name: auth.guardian.full_name,
      guardian_relationship: auth.guardian.relationship,
      guardian_phone: maskPhone(auth.guardian.phone_number),
      hospital_name: hospitalName,
      metadata: notif.metadata ?? {},
    };

    const format = new URL(request.url).searchParams.get("format");
    if (format === "html") {
      const html = buildNotificationHtml(reportData);
      return new NextResponse(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    const pdfBytes = await generateNotificationPdfBuffer(reportData);
    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="medishield-notification-${auth.patient.uhid}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Could not generate report.", 500);
  }
}
