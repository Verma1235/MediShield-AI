import { NextResponse } from "next/server";
import { jsonError } from "@/lib/access";
import { readBody, route } from "@/lib/api";
import { hashesMatch } from "@/lib/crypto";
import {
  findGuardianForOtp,
  hashOtp,
  setGuardianSessionCookie,
} from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";

const MAX_OTP_ATTEMPTS = 5;

/**
 * POST /api/guardian/otp/verify
 * Step 2 of OTP-verified Guardian Portal login.
 * Verifies the 6-digit OTP (constant-time hash check) and issues a signed httpOnly session cookie.
 */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const otp = typeof body.otp === "string" || typeof body.otp === "number"
    ? String(body.otp).replace(/\D/g, "")
    : "";

  if (!/^\d{6}$/.test(otp)) {
    return jsonError("Enter the 6-digit OTP code.", 400);
  }

  const match = await findGuardianForOtp({
    uhid: body.uhid,
    phone_number: body.phone_number,
    email: body.email,
    aadhaar_number: body.aadhaar_number,
  });
  if (!match.ok) return match.response;

  const { patient, guardian } = match;
  const db = createServiceClient();

  const { data: otpRow, error } = await db
    .from("guardian_otps")
    .select("*")
    .eq("guardian_id", guardian.id)
    .eq("patient_id", patient.id)
    .is("used_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!otpRow) {
    return jsonError("No active OTP found. Please request a new OTP.", 400);
  }

  const expiresAt = new Date(otpRow.expires_at as string).getTime();
  if (expiresAt < Date.now()) {
    return jsonError("OTP has expired. Please request a new OTP.", 400);
  }

  const attempts = Number(otpRow.attempts ?? 0);
  if (attempts >= MAX_OTP_ATTEMPTS) {
    return jsonError("Too many incorrect attempts. Please request a new OTP.", 429);
  }

  const ok = hashesMatch(hashOtp(guardian.id, otp), String(otpRow.otp_hash));
  if (!ok) {
    await db
      .from("guardian_otps")
      .update({ attempts: attempts + 1 })
      .eq("id", otpRow.id);
    const remaining = Math.max(0, MAX_OTP_ATTEMPTS - (attempts + 1));
    return jsonError(
      remaining > 0
        ? `Invalid OTP code. ${remaining} attempt(s) remaining.`
        : "Invalid OTP code. Maximum attempts reached; request a new OTP.",
      403
    );
  }

  await db
    .from("guardian_otps")
    .update({ used_at: new Date().toISOString() })
    .eq("id", otpRow.id);

  await setGuardianSessionCookie(guardian.id, patient.id);

  return NextResponse.json({
    ok: true,
    verified: true,
    guardian_name: guardian.full_name,
    patient_uhid: patient.uhid,
  });
});
