import { NextResponse } from "next/server";
import { authorizePatient, isUuid, jsonError } from "@/lib/access";
import { cleanString, readBody, route } from "@/lib/api";
import { getIstNow, normalizeReminderTimes } from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";
import type { MedicationSchedule } from "@/lib/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/medication-schedules?patient_id=... — List medication schedules for a patient. */
export const GET = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  const { data, error } = await createServiceClient()
    .from("medication_schedules")
    .select("*")
    .eq("patient_id", auth.patient.id)
    .order("is_active", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return NextResponse.json({ schedules: (data ?? []) as unknown as MedicationSchedule[] });
});

/** POST /api/medication-schedules — Create a dose reminder schedule (IST times). */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;

  const medicationName = cleanString(body.medication_name, 200);
  if (!medicationName) return jsonError("Medication name is required.", 400);

  const category = body.category === "injection" ? "injection" : "medicine";
  const reminderTimes = normalizeReminderTimes(body.reminder_times);
  if (!reminderTimes) {
    return jsonError("Provide at least one valid 24-hour reminder time (HH:MM, e.g. 09:00, 21:00).", 400);
  }

  const todayIst = getIstNow().date;
  const startDateRaw = cleanString(body.start_date, 10);
  const startDate = startDateRaw && DATE_RE.test(startDateRaw) ? startDateRaw : todayIst;

  const endDateRaw = cleanString(body.end_date, 10);
  if (endDateRaw && !DATE_RE.test(endDateRaw)) {
    return jsonError("end_date must be formatted as YYYY-MM-DD.", 400);
  }
  if (endDateRaw && endDateRaw < startDate) {
    return jsonError("end_date cannot be earlier than start_date.", 400);
  }

  const { data, error } = await createServiceClient()
    .from("medication_schedules")
    .insert({
      patient_id: auth.patient.id,
      hospital_id: auth.session.hospital.id,
      category,
      medication_name: medicationName,
      dosage: cleanString(body.dosage, 100) || null,
      route: cleanString(body.route, 60) || null,
      frequency_label: cleanString(body.frequency_label, 80) || null,
      reminder_times: reminderTimes,
      start_date: startDate,
      end_date: endDateRaw || null,
      notes: cleanString(body.notes, 500) || null,
      is_active: true,
      created_by: cleanString(body.created_by, 80) || "Ward Staff",
    })
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Could not create medication schedule.");
  return NextResponse.json({ schedule: data as unknown as MedicationSchedule }, { status: 201 });
});

/** PATCH /api/medication-schedules — Pause/resume or update reminder times. */
export const PATCH = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;
  if (!isUuid(body.id)) return jsonError("A valid schedule id is required.", 400);

  const updates: Record<string, unknown> = {};
  if (typeof body.is_active === "boolean") updates.is_active = body.is_active;
  if (body.reminder_times !== undefined) {
    const times = normalizeReminderTimes(body.reminder_times);
    if (!times) return jsonError("reminder_times must contain valid HH:MM values.", 400);
    updates.reminder_times = times;
  }
  if (typeof body.end_date === "string") {
    const endDate = body.end_date.trim();
    if (endDate && !DATE_RE.test(endDate)) return jsonError("end_date must be YYYY-MM-DD.", 400);
    updates.end_date = endDate || null;
  }
  if (typeof body.notes === "string") {
    updates.notes = cleanString(body.notes, 500) || null;
  }

  if (Object.keys(updates).length === 0) {
    return jsonError("No valid fields supplied to update.", 400);
  }

  const { data, error } = await createServiceClient()
    .from("medication_schedules")
    .update(updates)
    .eq("id", body.id)
    .eq("patient_id", auth.patient.id)
    .select("*")
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return jsonError("Schedule not found.", 404);
  return NextResponse.json({ schedule: data as unknown as MedicationSchedule });
});

/** DELETE /api/medication-schedules?patient_id=...&id=... — Delete a schedule. */
export const DELETE = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  const id = searchParams.get("id");
  if (!isUuid(id)) return jsonError("A valid schedule id is required.", 400);

  const { error } = await createServiceClient()
    .from("medication_schedules")
    .delete()
    .eq("id", id)
    .eq("patient_id", auth.patient.id);

  if (error) throw new Error(error.message);
  return NextResponse.json({ deleted: true });
});
