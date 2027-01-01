import "server-only";
import { createServiceClient } from "@/lib/supabase/server";
import type { HospitalNotificationSettings, NotificationChannel } from "@/lib/types";

export function defaultHospitalSettings(hospitalId: string): HospitalNotificationSettings {
  return {
    hospital_id: hospitalId,
    enable_in_app: true,
    enable_sms: true,
    enable_whatsapp: true,
    enable_email: true,
    notify_medicine: true,
    notify_diet: true,
    notify_reports: false,
    notify_reminders: true,
    notify_alerts: true,
    default_guardian_channel: "in_app",
  };
}

/**
 * Loads hospital notification settings from Supabase.
 * Falls back cleanly to defaults if migration 005 has not been run yet or no row exists.
 */
export async function getHospitalNotificationSettings(
  hospitalId: string | null | undefined
): Promise<HospitalNotificationSettings> {
  if (!hospitalId) return defaultHospitalSettings("");

  try {
    const { data, error } = await createServiceClient()
      .from("hospital_notification_settings")
      .select("*")
      .eq("hospital_id", hospitalId)
      .maybeSingle();

    if (error || !data) return defaultHospitalSettings(hospitalId);
    return data as unknown as HospitalNotificationSettings;
  } catch {
    return defaultHospitalSettings(hospitalId);
  }
}

/** Checks whether a specific delivery channel is turned ON in hospital settings. */
export function isChannelEnabledBySettings(
  channel: NotificationChannel,
  settings: HospitalNotificationSettings
): boolean {
  switch (channel) {
    case "in_app":
      return settings.enable_in_app;
    case "sms":
      return settings.enable_sms;
    case "whatsapp":
      return settings.enable_whatsapp;
    case "email":
      return settings.enable_email;
    case "webhook":
      return true;
    default:
      return true;
  }
}
