import { NextResponse } from "next/server";
import { authorizePatient, isUuid, jsonError } from "@/lib/access";
import { getAppBaseUrl, readBody, route } from "@/lib/api";
import { getHospitalSession } from "@/lib/auth";
import {
  getNotificationProviderStatus,
  sendTestGuardianNotification,
} from "@/lib/notifications";
import { createServiceClient } from "@/lib/supabase/server";
import {
  GUARDIAN_COLUMNS,
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
  type PatientGuardian,
} from "@/lib/types";

/**
 * GET /api/notifications/test
 * Returns boolean status of configured notification providers (never exposes secrets).
 */
export const GET = route(async () => {
  const session = await getHospitalSession();
  if (!session) return jsonError("Please sign in as a hospital.", 401);

  return NextResponse.json(getNotificationProviderStatus());
});

/**
 * POST /api/notifications/test
 * Sends a test WhatsApp / SMS / Webhook / In-App notification to a mapped guardian
 * and logs the exact Twilio SID or error message in guardian_notifications.
 */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;

  if (!isUuid(body.guardian_id)) {
    return jsonError("A valid guardian_id is required.", 400);
  }

  let channel: NotificationChannel | undefined;
  if (body.channel !== undefined && body.channel !== null && body.channel !== "") {
    if (
      typeof body.channel !== "string" ||
      !(NOTIFICATION_CHANNELS as readonly string[]).includes(body.channel)
    ) {
      return jsonError(`channel must be one of: ${NOTIFICATION_CHANNELS.join(", ")}.`, 400);
    }
    channel = body.channel as NotificationChannel;
  }

  const { data: guardianRow, error } = await createServiceClient()
    .from("patient_guardians")
    .select(GUARDIAN_COLUMNS)
    .eq("id", body.guardian_id)
    .eq("patient_id", auth.patient.id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!guardianRow) return jsonError("Guardian not found for this patient.", 404);

  const outcome = await sendTestGuardianNotification({
    guardian: guardianRow as unknown as PatientGuardian,
    patient: auth.patient,
    channel,
    baseUrl: getAppBaseUrl(request),
    hospitalId: auth.session.hospital.id,
  });

  return NextResponse.json(outcome, {
    status: outcome.status === "failed" ? 502 : 200,
  });
});
