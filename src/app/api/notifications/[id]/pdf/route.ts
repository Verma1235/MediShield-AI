import { NextResponse } from "next/server";
import { authorizePatient, isUuid, jsonError } from "@/lib/access";
import { buildNotificationHtml, generateNotificationPdfBuffer } from "@/lib/pdf";
import { createServiceClient } from "@/lib/supabase/server";
import type { GuardianNotification } from "@/lib/types";

/**
 * GET /api/notifications/[id]/pdf?patient_id=...&format=pdf|html
 * Hospital-authenticated PDF or HTML download for any guardian notification log item.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const url = new URL(request.url);
    const auth = await authorizePatient(url.searchParams.get("patient_id"));
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    if (!isUuid(id)) return jsonError("Invalid notification id.", 400);

    const db = createServiceClient();
    const { data, error } = await db
      .from("guardian_notifications")
      .select("*")
      .eq("id", id)
      .eq("patient_id", auth.patient.id)
      .maybeSingle();

    if (error) return jsonError(error.message, 500);
    if (!data) return jsonError("Notification not found.", 404);
    const notif = data as unknown as GuardianNotification;

    const { data: guardian } = await db
      .from("patient_guardians")
      .select("full_name, relationship, phone_number")
      .eq("id", notif.guardian_id)
      .maybeSingle();

    const reportData = {
      title: notif.title,
      message: notif.message,
      event_type: notif.event_type,
      channel: notif.channel,
      status: notif.status,
      sent_at: notif.sent_at,
      patient_name: auth.patient.full_name,
      patient_uhid: auth.patient.uhid,
      guardian_name: (guardian?.full_name as string) || "Guardian",
      guardian_relationship: (guardian?.relationship as string) || "Guardian",
      guardian_phone: (guardian?.phone_number as string) || "",
      hospital_name: auth.session.hospital.hospital_name,
      metadata: notif.metadata ?? {},
    };

    if (url.searchParams.get("format") === "html") {
      return new NextResponse(buildNotificationHtml(reportData), {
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
