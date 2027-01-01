import { NextResponse } from "next/server";
import { jsonError } from "@/lib/access";
import { readBody, route } from "@/lib/api";
import { getHospitalSession } from "@/lib/auth";
import { getNotificationProviderStatus } from "@/lib/notifications";
import { getHospitalNotificationSettings } from "@/lib/settings";
import { createServiceClient } from "@/lib/supabase/server";
import { NOTIFICATION_CHANNELS, type NotificationChannel } from "@/lib/types";

/** GET /api/settings/notifications — Load hospital notification settings + provider config booleans. */
export const GET = route(async () => {
  const session = await getHospitalSession();
  if (!session) return jsonError("Please sign in as a hospital.", 401);

  const settings = await getHospitalNotificationSettings(session.hospital.id);
  const providers = getNotificationProviderStatus();
  return NextResponse.json({ settings, providers });
});

/** PUT /api/settings/notifications — Save hospital notification channel & event toggles. */
export const PUT = route(async (request) => {
  const session = await getHospitalSession();
  if (!session) return jsonError("Please sign in as a hospital.", 401);

  const body = await readBody(request);
  const current = await getHospitalNotificationSettings(session.hospital.id);

  const defaultChannel: NotificationChannel =
    typeof body.default_guardian_channel === "string" &&
    (NOTIFICATION_CHANNELS as readonly string[]).includes(body.default_guardian_channel)
      ? (body.default_guardian_channel as NotificationChannel)
      : current.default_guardian_channel;

  const row = {
    hospital_id: session.hospital.id,
    enable_in_app: typeof body.enable_in_app === "boolean" ? body.enable_in_app : current.enable_in_app,
    enable_sms: typeof body.enable_sms === "boolean" ? body.enable_sms : current.enable_sms,
    enable_whatsapp: typeof body.enable_whatsapp === "boolean" ? body.enable_whatsapp : current.enable_whatsapp,
    enable_email: typeof body.enable_email === "boolean" ? body.enable_email : current.enable_email,
    notify_medicine: typeof body.notify_medicine === "boolean" ? body.notify_medicine : current.notify_medicine,
    notify_diet: typeof body.notify_diet === "boolean" ? body.notify_diet : current.notify_diet,
    notify_reports: typeof body.notify_reports === "boolean" ? body.notify_reports : current.notify_reports,
    notify_reminders: typeof body.notify_reminders === "boolean" ? body.notify_reminders : current.notify_reminders,
    notify_alerts: typeof body.notify_alerts === "boolean" ? body.notify_alerts : current.notify_alerts,
    default_guardian_channel: defaultChannel,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await createServiceClient()
    .from("hospital_notification_settings")
    .upsert(row, { onConflict: "hospital_id" })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return NextResponse.json({ settings: data, providers: getNotificationProviderStatus() });
});
