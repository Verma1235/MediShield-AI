import "server-only";
import { createHash, randomInt, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/access";
import { hashAadhaar, hashesMatch, normalizeAadhaar, signPayload } from "@/lib/crypto";
import { CLINIC_TIME_ZONE, extractUhid } from "@/lib/format";
import { createServiceClient } from "@/lib/supabase/server";
import {
  GUARDIAN_COLUMNS,
  PATIENT_COLUMNS,
  type Patient,
  type PatientGuardian,
} from "@/lib/types";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GUARDIAN_SESSION_COOKIE = "ms_guardian_session";
const GUARDIAN_SESSION_TTL_SECONDS = 12 * 60 * 60;

/** Normalizes Indian / international phone numbers to E.164-like format. */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const raw = String(input).trim();
  const hasPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;

  if (hasPlus) {
    return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

/** Extracts 10-digit Indian mobile number required by Fast2SMS APIs. */
export function toIndian10DigitPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return null;
}

/** Masks a phone number for privacy on public views, e.g. "+91 ••••••3210". */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  const last4 = digits.slice(-4);
  if (phone.startsWith("+91") && digits.length === 12) return `+91 ••••••${last4}`;
  return `••••••${last4}`;
}

/** Validates and normalizes an email address (trimmed + lowercased), or returns null. */
export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return null;
  return EMAIL_RE.test(cleaned) ? cleaned : null;
}

/** Masks an email address for privacy on public views, e.g. "di***@gmail.com". */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "••••";
  const visible = local.length <= 2 ? local.charAt(0) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/** Generates a cryptographically random 6-digit OTP code. */
export function generateOtpCode(): string {
  return String(randomInt(100000, 1000000));
}

/** Salted SHA-256 hash for OTP storage (never store plaintext OTP). */
export function hashOtp(guardianId: string, code: string): string {
  const salt = process.env.AADHAAR_HASH_SALT || "medishield-otp-salt";
  return createHash("sha256").update(`${guardianId}:${code}:${salt}`).digest("hex");
}

/** Validates & deduplicates an array of "HH:MM" 24-hour times, sorted ascending. */
export function normalizeReminderTimes(input: unknown): string[] | null {
  let list: unknown[] = [];
  if (Array.isArray(input)) {
    list = input;
  } else if (typeof input === "string") {
    list = input.split(/[,;\s]+/).filter(Boolean);
  } else {
    return null;
  }

  const cleaned = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string") continue;
    const t = item.trim();
    if (!TIME_RE.test(t)) return null;
    cleaned.add(t);
  }
  if (cleaned.size === 0 || cleaned.size > 12) return null;
  return Array.from(cleaned).sort();
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function getIstNow(now: Date = new Date()): {
  date: string;
  time: string;
  minutes: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINIC_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const time = `${get("hour")}:${get("minute")}`;
  return { date, time, minutes: timeToMinutes(time) };
}

export function isTimeSlotDue(
  slotHhmm: string,
  nowMinutes: number,
  windowMinutes = 15
): boolean {
  const target = timeToMinutes(slotHhmm);
  const diff = Math.abs(nowMinutes - target);
  return diff <= windowMinutes || 1440 - diff <= windowMinutes;
}

// ---------------------------------------------------------------------------
// Signed Guardian Session Cookie (issued ONLY after OTP verification)
// ---------------------------------------------------------------------------

interface GuardianSessionPayload {
  g: string; // guardian id
  p: string; // patient id
  exp: number;
}

function signatureMatches(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** Issues an HMAC-signed, httpOnly 12-hour guardian session cookie after OTP verification. */
export async function setGuardianSessionCookie(guardianId: string, patientId: string): Promise<void> {
  const payload = Buffer.from(
    JSON.stringify({
      g: guardianId,
      p: patientId,
      exp: Date.now() + GUARDIAN_SESSION_TTL_SECONDS * 1000,
    } satisfies GuardianSessionPayload)
  ).toString("base64url");

  const sig = signPayload(payload);
  (await cookies()).set(GUARDIAN_SESSION_COOKIE, `${payload}.${sig}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GUARDIAN_SESSION_TTL_SECONDS,
  });
}

export async function clearGuardianSessionCookie(): Promise<void> {
  (await cookies()).set(GUARDIAN_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

type GuardianAuthOk = {
  ok: true;
  patient: Patient;
  guardian: PatientGuardian;
};
type GuardianAuthDenied = {
  ok: false;
  response: NextResponse;
};

/** Reads and verifies the OTP-issued guardian session cookie and loads fresh rows. */
export async function getGuardianSession(): Promise<GuardianAuthOk | GuardianAuthDenied> {
  const raw = (await cookies()).get(GUARDIAN_SESSION_COOKIE)?.value;
  if (!raw) {
    return {
      ok: false,
      response: jsonError("Please verify your identity with OTP to access the Guardian Portal.", 401),
    };
  }

  const [payload, sig] = raw.split(".");
  if (!payload || !sig || !signatureMatches(signPayload(payload), sig)) {
    return {
      ok: false,
      response: jsonError("Guardian session is invalid. Please verify with OTP again.", 401),
    };
  }

  let decoded: GuardianSessionPayload;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as GuardianSessionPayload;
  } catch {
    return { ok: false, response: jsonError("Guardian session expired. Please verify again.", 401) };
  }

  if (!decoded.g || !decoded.p || !decoded.exp || decoded.exp < Date.now()) {
    return { ok: false, response: jsonError("Guardian session expired. Please verify with OTP again.", 401) };
  }

  const db = createServiceClient();
  const [{ data: patientRow }, { data: guardianRow }] = await Promise.all([
    db.from("patients").select(PATIENT_COLUMNS).eq("id", decoded.p).maybeSingle(),
    db
      .from("patient_guardians")
      .select(GUARDIAN_COLUMNS)
      .eq("id", decoded.g)
      .eq("patient_id", decoded.p)
      .eq("is_active", true)
      .maybeSingle(),
  ]);

  if (!patientRow || !guardianRow) {
    return {
      ok: false,
      response: jsonError("Guardian access is no longer active for this patient.", 403),
    };
  }

  return {
    ok: true,
    patient: patientRow as unknown as Patient,
    guardian: guardianRow as unknown as PatientGuardian,
  };
}

/**
 * Matches an active guardian for initiating OTP delivery (NEVER unlocks records by itself).
 * Supports lookup by Patient UHID + (Phone Number OR Email OR optional Aadhaar).
 */
export async function findGuardianForOtp(params: {
  uhid: unknown;
  phone_number?: unknown;
  email?: unknown;
  aadhaar_number?: unknown;
}): Promise<GuardianAuthOk | GuardianAuthDenied> {
  const uhid = typeof params.uhid === "string" ? extractUhid(params.uhid) : null;
  if (!uhid) {
    return { ok: false, response: jsonError("Enter a valid patient UHID (e.g. MS-2026-1042).", 400) };
  }

  const hasPhone =
    params.phone_number !== undefined &&
    params.phone_number !== null &&
    String(params.phone_number).trim() !== "";
  const hasEmail =
    params.email !== undefined &&
    params.email !== null &&
    String(params.email).trim() !== "";
  const hasAadhaar =
    params.aadhaar_number !== undefined &&
    params.aadhaar_number !== null &&
    String(params.aadhaar_number).trim() !== "";

  if (!hasPhone && !hasEmail && !hasAadhaar) {
    return {
      ok: false,
      response: jsonError("Enter your registered phone number, email address, or linked Aadhaar.", 400),
    };
  }

  const phone = hasPhone ? normalizePhone(params.phone_number) : null;
  if (hasPhone && !phone) return { ok: false, response: jsonError("Enter a valid 10-digit phone number.", 400) };

  const email = hasEmail ? normalizeEmail(params.email) : null;
  if (hasEmail && !email) return { ok: false, response: jsonError("Enter a valid email address.", 400) };

  const aadhaar = hasAadhaar ? normalizeAadhaar(params.aadhaar_number) : null;
  if (hasAadhaar && !aadhaar) return { ok: false, response: jsonError("Aadhaar number must be 12 digits.", 400) };

  const db = createServiceClient();
  const { data: patientRow, error: patientErr } = await db
    .from("patients")
    .select(PATIENT_COLUMNS)
    .eq("uhid", uhid)
    .maybeSingle();

  if (patientErr) return { ok: false, response: jsonError(patientErr.message, 500) };
  if (!patientRow) {
    return { ok: false, response: jsonError("No matching active guardian found for these details.", 403) };
  }

  const patient = patientRow as unknown as Patient;
  const { data: guardians, error: guardErr } = await db
    .from("patient_guardians")
    .select(`${GUARDIAN_COLUMNS}, aadhaar_hash`)
    .eq("patient_id", patient.id)
    .eq("is_active", true);

  if (guardErr) return { ok: false, response: jsonError(guardErr.message, 500) };

  type GuardianRow = PatientGuardian & { aadhaar_hash: string | null };
  const list = (guardians ?? []) as unknown as GuardianRow[];
  const incomingHash = aadhaar ? hashAadhaar(aadhaar) : null;

  const matched = list.find((g) => {
    const phoneOk = phone ? g.phone_number === phone : true;
    const emailOk = email ? (g.email ?? "").toLowerCase() === email : true;
    const aadhaarOk = incomingHash
      ? !!g.aadhaar_hash && hashesMatch(incomingHash, g.aadhaar_hash)
      : true;
    return phoneOk && emailOk && aadhaarOk;
  });

  if (!matched) {
    return {
      ok: false,
      response: jsonError("No matching active guardian found for these details.", 403),
    };
  }

  const { aadhaar_hash: _hash, ...safeGuardian } = matched;
  void _hash;
  return { ok: true, patient, guardian: safeGuardian };
}
