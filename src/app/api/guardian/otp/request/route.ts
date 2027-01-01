import { NextResponse } from "next/server";
import { jsonError } from "@/lib/access";
import { getAppBaseUrl, readBody, route } from "@/lib/api";
import {
  findGuardianForOtp,
  generateOtpCode,
  hashOtp,
  maskEmail,
  maskPhone,
} from "@/lib/guardian";
import { sendGuardianOtpMessage } from "@/lib/notifications";
import { createServiceClient } from "@/lib/supabase/server";

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;

/**
 * POST /api/guardian/otp/request
 * Step 1 of OTP-verified Guardian Portal login.
 * Never unlocks patient data and never returns the OTP code.
 */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const match = await findGuardianForOtp({
    uhid: body.uhid,
    phone_number: body.phone_number,
    email: body.email,
    aadhaar_number: body.aadhaar_number,
  });
  if (!match.ok) return match.response;

  const { patient, guardian } = match;
  const requestedChannel = body.otp_channel;
  const channel: "sms" | "whatsapp" | "email" =
    requestedChannel === "sms" || requestedChannel === "whatsapp" || requestedChannel === "email"
      ? requestedChannel
      : guardian.email
      ? "email"
      : "sms";

  if (channel === "email" && !guardian.email) {
    return jsonError(
      "No email address is registered for this guardian. Choose SMS or WhatsApp OTP instead.",
      400
    );
  }

  const db = createServiceClient();

  // Cooldown check (prevent OTP spam)
  const { data: recentOtp } = await db
    .from("guardian_otps")
    .select("created_at")
    .eq("guardian_id", guardian.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recentOtp) {
    const elapsed = Date.now() - new Date(recentOtp.created_at as string).getTime();
    if (elapsed < OTP_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
      return jsonError(`Please wait ${waitSec}s before requesting another OTP.`, 429);
    }
  }

  const otp = generateOtpCode();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

  const { data: otpRow, error: insertErr } = await db
    .from("guardian_otps")
    .insert({
      patient_id: patient.id,
      guardian_id: guardian.id,
      channel,
      otp_hash: hashOtp(guardian.id, otp),
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (insertErr || !otpRow) throw new Error(insertErr?.message ?? "Could not create OTP.");

  const outcome = await sendGuardianOtpMessage({
    channel,
    guardian,
    patient,
    otp,
    baseUrl: getAppBaseUrl(request),
  });

  if (outcome.status === "failed" || outcome.channel === "in_app") {
    // Delete unusable OTP so guardian isn't locked by cooldown
    await db.from("guardian_otps").delete().eq("id", otpRow.id);
    return jsonError(
      `Could not send OTP via ${channel.toUpperCase()}: ${outcome.provider_response}`,
      502
    );
  }

  const destination =
    channel === "email" && guardian.email ? maskEmail(guardian.email) : maskPhone(guardian.phone_number);

  return NextResponse.json({
    ok: true,
    channel,
    destination,
    uhid: patient.uhid,
    expires_in_seconds: OTP_TTL_MS / 1000,
    message: `6-digit OTP sent via ${channel.toUpperCase()} to ${destination}.`,
  });
});
