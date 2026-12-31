import "server-only";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/access";
import { hashAadhaar, hashesMatch, normalizeAadhaar } from "@/lib/crypto";
import { CLINIC_TIME_ZONE, extractUhid } from "@/lib/format";
import { createServiceClient } from "@/lib/supabase/server";
import {
  GUARDIAN_COLUMNS,
  PATIENT_COLUMNS,
  type Patient,
  type PatientGuardian,
} from "@/lib/types";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Normalizes Indian / international phone numbers to E.164-like format.
 * - "98765 43210" -> "+919876543210"
 * - "09876543210" -> "+919876543210"
 * - "+91-98765-43210" -> "+919876543210"
 * - "+14155551234" -> "+14155551234"
 * Returns null if invalid.
 */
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

/** Masks a phone number for privacy on public views, e.g. "+91 ••••••3210". */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  const last4 = digits.slice(-4);
  if (phone.startsWith("+91") && digits.length === 12) return `+91 ••••••${last4}`;
  return `••••••${last4}`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Validates and normalizes an email address (trimmed + lowercased), or returns null. */
export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return null;
  return EMAIL_RE.test(cleaned) ? cleaned : null;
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

/** Converts "HH:MM" to minutes since midnight. */
export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Current date ("YYYY-MM-DD"), time ("HH:MM"), and minutes since midnight in IST. */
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

/** Checks whether a scheduled "HH:MM" time falls within +/- windowMinutes of nowMinutes. */
export function isTimeSlotDue(
  slotHhmm: string,
  nowMinutes: number,
  windowMinutes = 15
): boolean {
  const target = timeToMinutes(slotHhmm);
  const diff = Math.abs(nowMinutes - target);
  // Handle midnight wraparound cleanly
  return diff <= windowMinutes || 1440 - diff <= windowMinutes;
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

/**
 * Verifies a guardian's access to a patient using:
 *  - Patient UHID (printed on wristband / discharge slip)
 *  - Guardian's mapped phone number OR optional mapped Aadhaar number
 *
 * Returns zero patient data on failure.
 */
export async function authorizeGuardianAccess(
  uhidInput: unknown,
  phoneInput?: unknown,
  aadhaarInput?: unknown
): Promise<GuardianAuthOk | GuardianAuthDenied> {
  const uhid = typeof uhidInput === "string" ? extractUhid(uhidInput) : null;
  if (!uhid) {
    return {
      ok: false,
      response: jsonError("Enter a valid patient UHID (e.g. MS-2026-1042).", 400),
    };
  }

  const hasPhone = phoneInput !== undefined && phoneInput !== null && String(phoneInput).trim() !== "";
  const hasAadhaar = aadhaarInput !== undefined && aadhaarInput !== null && String(aadhaarInput).trim() !== "";

  if (!hasPhone && !hasAadhaar) {
    return {
      ok: false,
      response: jsonError("Enter your registered contact number or linked 12-digit Aadhaar number.", 400),
    };
  }

  const phone = hasPhone ? normalizePhone(phoneInput) : null;
  if (hasPhone && !phone) {
    return { ok: false, response: jsonError("Enter a valid 10-digit contact number.", 400) };
  }

  const aadhaar = hasAadhaar ? normalizeAadhaar(aadhaarInput) : null;
  if (hasAadhaar && !aadhaar) {
    return { ok: false, response: jsonError("Aadhaar number must be exactly 12 digits.", 400) };
  }

  const db = createServiceClient();
  const { data: patientRow, error: patientErr } = await db
    .from("patients")
    .select(PATIENT_COLUMNS)
    .eq("uhid", uhid)
    .maybeSingle();

  if (patientErr) return { ok: false, response: jsonError(patientErr.message, 500) };
  if (!patientRow) {
    return { ok: false, response: jsonError("Verification failed. Check UHID and guardian details.", 403) };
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

  let matched: GuardianRow | undefined;
  const incomingHash = aadhaar ? hashAadhaar(aadhaar) : null;

  for (const g of list) {
    const phoneOk = phone ? g.phone_number === phone : true;
    const aadhaarOk = incomingHash
      ? !!g.aadhaar_hash && hashesMatch(incomingHash, g.aadhaar_hash)
      : true;

    if ((phone || incomingHash) && phoneOk && aadhaarOk) {
      matched = g;
      break;
    }
  }

  if (!matched) {
    return {
      ok: false,
      response: jsonError("Guardian verification failed. Details do not match any active guardian for this patient.", 403),
    };
  }

  const { aadhaar_hash: _hash, ...safeGuardian } = matched;
  void _hash;
  return { ok: true, patient, guardian: safeGuardian };
}
