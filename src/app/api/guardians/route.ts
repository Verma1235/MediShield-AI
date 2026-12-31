import { NextResponse } from "next/server";
import { authorizePatient, isUuid, jsonError } from "@/lib/access";
import { cleanString, getAppBaseUrl, readBody, route } from "@/lib/api";
import { aadhaarLast4, hashAadhaar, normalizeAadhaar } from "@/lib/crypto";
import { normalizeEmail, normalizePhone } from "@/lib/guardian";
import { notifyGuardianLinked } from "@/lib/notifications";
import { createServiceClient } from "@/lib/supabase/server";
import {
  GUARDIAN_COLUMNS,
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
  type PatientGuardian,
} from "@/lib/types";

function parseChannel(value: unknown): NotificationChannel {
  return typeof value === "string" && (NOTIFICATION_CHANNELS as readonly string[]).includes(value)
    ? (value as NotificationChannel)
    : "in_app";
}

/** GET /api/guardians?patient_id=... — List guardians mapped to a patient. */
export const GET = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  const { data, error } = await createServiceClient()
    .from("patient_guardians")
    .select(GUARDIAN_COLUMNS)
    .eq("patient_id", auth.patient.id)
    .order("is_active", { ascending: false })
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return NextResponse.json({ guardians: (data ?? []) as unknown as PatientGuardian[] });
});

/** POST /api/guardians — Map a new guardian to a patient (phone required, Aadhaar optional). */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;

  const fullName = cleanString(body.full_name, 120);
  if (!fullName) return jsonError("Guardian's full name is required.", 400);

  const phone = normalizePhone(body.phone_number);
  if (!phone) return jsonError("Enter a valid 10-digit contact number (e.g. 9876543210).", 400);

  const hasEmail =
    body.email !== undefined && body.email !== null && String(body.email).trim() !== "";
  const email = hasEmail ? normalizeEmail(body.email) : null;
  if (hasEmail && !email) {
    return jsonError("Enter a valid email address.", 400);
  }

  const preferredChannel = parseChannel(body.preferred_channel);
  if (preferredChannel === "email" && !email) {
    return jsonError("Email address is required when Email notification channel is selected.", 400);
  }

  const hasAadhaar =
    body.aadhaar_number !== undefined &&
    body.aadhaar_number !== null &&
    String(body.aadhaar_number).trim() !== "";
  const aadhaar = hasAadhaar ? normalizeAadhaar(body.aadhaar_number) : null;
  if (hasAadhaar && !aadhaar) {
    return jsonError("Optional Aadhaar number must be exactly 12 digits.", 400);
  }

  const db = createServiceClient();
  const isPrimary = body.is_primary === true;

  // Check if an active guardian with this phone is already mapped
  const { data: existing } = await db
    .from("patient_guardians")
    .select("id")
    .eq("patient_id", auth.patient.id)
    .eq("phone_number", phone)
    .eq("is_active", true)
    .maybeSingle();
  if (existing) {
    return jsonError("This contact number is already mapped as an active guardian for this patient.", 409);
  }

  if (isPrimary) {
    await db
      .from("patient_guardians")
      .update({ is_primary: false })
      .eq("patient_id", auth.patient.id)
      .eq("is_primary", true);
  }

  const { data: inserted, error } = await db
    .from("patient_guardians")
    .insert({
      patient_id: auth.patient.id,
      full_name: fullName,
      relationship: cleanString(body.relationship, 60) || "Family",
      phone_number: phone,
      email,
      aadhaar_hash: aadhaar ? hashAadhaar(aadhaar) : null,
      aadhaar_last4: aadhaar ? aadhaarLast4(aadhaar) : null,
      notify_on_dose_given: body.notify_on_dose_given !== false,
      notify_on_dose_due: body.notify_on_dose_due !== false,
      preferred_channel: preferredChannel,
      is_primary: isPrimary,
      is_active: true,
      created_by_hospital_id: auth.session.hospital.id,
    })
    .select(GUARDIAN_COLUMNS)
    .single();

  if (error || !inserted) throw new Error(error?.message ?? "Could not map guardian.");
  const guardian = inserted as unknown as PatientGuardian;

  // Send welcome notification (non-blocking error handling inside)
  await notifyGuardianLinked(guardian, auth.patient, getAppBaseUrl(request));

  return NextResponse.json({ guardian }, { status: 201 });
});

/** PATCH /api/guardians — Update notification prefs, primary flag, or active status. */
export const PATCH = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;
  if (!isUuid(body.id)) return jsonError("A valid guardian id is required.", 400);

  const updates: Record<string, unknown> = {};
  if (typeof body.full_name === "string" && body.full_name.trim()) {
    updates.full_name = cleanString(body.full_name, 120);
  }
  if (typeof body.relationship === "string" && body.relationship.trim()) {
    updates.relationship = cleanString(body.relationship, 60);
  }
  if (body.email !== undefined) {
    const rawEmail = body.email === null ? "" : String(body.email).trim();
    if (!rawEmail) {
      updates.email = null;
    } else {
      const validEmail = normalizeEmail(rawEmail);
      if (!validEmail) return jsonError("Enter a valid email address.", 400);
      updates.email = validEmail;
    }
  }
  if (typeof body.notify_on_dose_given === "boolean") {
    updates.notify_on_dose_given = body.notify_on_dose_given;
  }
  if (typeof body.notify_on_dose_due === "boolean") {
    updates.notify_on_dose_due = body.notify_on_dose_due;
  }
  if (body.preferred_channel !== undefined) {
    updates.preferred_channel = parseChannel(body.preferred_channel);
  }
  if (typeof body.is_active === "boolean") {
    updates.is_active = body.is_active;
  }
  if (typeof body.is_primary === "boolean") {
    updates.is_primary = body.is_primary;
  }

  if (Object.keys(updates).length === 0) {
    return jsonError("No valid fields supplied to update.", 400);
  }

  const db = createServiceClient();
  if (updates.is_primary === true) {
    await db
      .from("patient_guardians")
      .update({ is_primary: false })
      .eq("patient_id", auth.patient.id)
      .neq("id", body.id);
  }

  const { data, error } = await db
    .from("patient_guardians")
    .update(updates)
    .eq("id", body.id)
    .eq("patient_id", auth.patient.id)
    .select(GUARDIAN_COLUMNS)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return jsonError("Guardian not found.", 404);
  return NextResponse.json({ guardian: data as unknown as PatientGuardian });
});

/** DELETE /api/guardians?patient_id=...&id=... — Remove a guardian mapping. */
export const DELETE = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  const id = searchParams.get("id");
  if (!isUuid(id)) return jsonError("A valid guardian id is required.", 400);

  const { error } = await createServiceClient()
    .from("patient_guardians")
    .delete()
    .eq("id", id)
    .eq("patient_id", auth.patient.id);

  if (error) throw new Error(error.message);
  return NextResponse.json({ deleted: true });
});
