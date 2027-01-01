import { NextResponse } from "next/server";
import { authorizePatient, isUuid, jsonError } from "@/lib/access";
import { cleanString, readBody, route } from "@/lib/api";
import { getIstNow } from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";
import {
  SHIFT_LABELS,
  SHIFT_TASK_CATEGORIES,
  type ShiftHandoverTask,
  type ShiftLabel,
  type ShiftSubItem,
  type ShiftTaskCategory,
} from "@/lib/types";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseCategory(value: unknown): ShiftTaskCategory {
  return typeof value === "string" && (SHIFT_TASK_CATEGORIES as readonly string[]).includes(value)
    ? (value as ShiftTaskCategory)
    : "other";
}

function parseShift(value: unknown): ShiftLabel {
  return typeof value === "string" && (SHIFT_LABELS as readonly string[]).includes(value)
    ? (value as ShiftLabel)
    : "All Shifts";
}

function parseDueTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return TIME_RE.test(trimmed) ? trimmed : null;
}

function sanitizeSubItems(input: unknown): ShiftSubItem[] {
  if (!Array.isArray(input)) return [];
  const result: ShiftSubItem[] = [];
  for (const raw of input.slice(0, 40)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const label = cleanString(item.label, 120);
    if (!label) continue;
    result.push({
      id: cleanString(item.id, 64) || `sub_${Date.now()}_${result.length}`,
      label,
      detail: cleanString(item.detail, 160) || undefined,
      due_time: parseDueTime(item.due_time) ?? undefined,
      completed: item.completed === true,
      completed_at:
        typeof item.completed_at === "string" && item.completed_at.trim()
          ? item.completed_at.trim().slice(0, 60)
          : undefined,
      completed_by: cleanString(item.completed_by, 80) || undefined,
    });
  }
  return result;
}

function buildDefaultTasks(patientId: string, hospitalId: string) {
  return [
    {
      patient_id: patientId,
      hospital_id: hospitalId,
      category: "medicine" as ShiftTaskCategory,
      title: "Medicine / Oral Dose",
      shift_label: "All Shifts" as ShiftLabel,
      due_time: null,
      notes: "Verify dosage against chart before administration",
      sub_items: [
        { id: "sub_med_morning", label: "Morning Dose", detail: "After breakfast", due_time: "09:00", completed: false },
        { id: "sub_med_evening", label: "Night Dose", detail: "After dinner", due_time: "21:00", completed: false },
      ],
      sort_order: 1,
    },
    {
      patient_id: patientId,
      hospital_id: hospitalId,
      category: "injection" as ShiftTaskCategory,
      title: "IV / IM Injection",
      shift_label: "All Shifts" as ShiftLabel,
      due_time: null,
      notes: "Check 12h duplicate-dose guard before giving injection",
      sub_items: [
        { id: "sub_inj_iv", label: "Scheduled IV Dose", detail: "Slow IV push", due_time: "10:00", completed: false },
      ],
      sort_order: 2,
    },
    {
      patient_id: patientId,
      hospital_id: hospitalId,
      category: "diet" as ShiftTaskCategory,
      title: "Diet / Meal Given",
      shift_label: "All Shifts" as ShiftLabel,
      due_time: null,
      notes: "Track intake (Full / Half / Refused)",
      sub_items: [
        { id: "sub_diet_bf", label: "Breakfast", due_time: "08:30", completed: false },
        { id: "sub_diet_ln", label: "Lunch", due_time: "13:00", completed: false },
        { id: "sub_diet_dn", label: "Dinner", due_time: "20:00", completed: false },
      ],
      sort_order: 3,
    },
    {
      patient_id: patientId,
      hospital_id: hospitalId,
      category: "blood_report" as ShiftTaskCategory,
      title: "Diagnostic / Blood Report",
      shift_label: "Morning" as ShiftLabel,
      due_time: null,
      notes: null,
      sub_items: [],
      sort_order: 4,
    },
    {
      patient_id: patientId,
      hospital_id: hospitalId,
      category: "vitals" as ShiftTaskCategory,
      title: "Vitals Monitored (BP / Temp / SpO2)",
      shift_label: "All Shifts" as ShiftLabel,
      due_time: null,
      notes: null,
      sub_items: [],
      sort_order: 5,
    },
    {
      patient_id: patientId,
      hospital_id: hospitalId,
      category: "other" as ShiftTaskCategory,
      title: "IV Cannula Site Inspected",
      shift_label: "Evening" as ShiftLabel,
      due_time: null,
      notes: null,
      sub_items: [],
      sort_order: 6,
    },
  ];
}

async function listTasks(patientId: string): Promise<ShiftHandoverTask[]> {
  const { data, error } = await createServiceClient()
    .from("shift_handover_tasks")
    .select("*")
    .eq("patient_id", patientId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as ShiftHandoverTask[];
}

/** GET /api/shift-tasks?patient_id=... — Lists shift handover tasks (auto-seeds defaults on first visit). */
export const GET = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  let tasks = await listTasks(auth.patient.id);
  if (tasks.length === 0) {
    const db = createServiceClient();
    const { data: seeded, error: seedErr } = await db
      .from("shift_handover_tasks")
      .insert(buildDefaultTasks(auth.patient.id, auth.session.hospital.id))
      .select("*");
    if (seedErr) throw new Error(seedErr.message);
    tasks = (seeded ?? []) as unknown as ShiftHandoverTask[];
  }

  return NextResponse.json({ tasks });
});

/**
 * POST /api/shift-tasks
 *  - Default: create a new task with optional sub_items
 *  - action: "reset_shift" -> unchecks all tasks & sub-items while keeping custom tasks
 *  - action: "sync_logs"   -> marks matching categories done from today's IST clinical_records
 */
export const POST = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;

  const db = createServiceClient();
  const staffName = cleanString(body.staff_name, 80) || "Ward Staff";

  if (body.action === "reset_shift") {
    const tasks = await listTasks(auth.patient.id);
    const nowIso = new Date().toISOString();
    for (const t of tasks) {
      const resetSubs = (Array.isArray(t.sub_items) ? t.sub_items : []).map((s) => ({
        ...s,
        completed: false,
        completed_at: undefined,
        completed_by: undefined,
      }));
      await db
        .from("shift_handover_tasks")
        .update({
          completed: false,
          completed_at: null,
          completed_by: null,
          sub_items: resetSubs,
          updated_at: nowIso,
        })
        .eq("id", t.id)
        .eq("patient_id", auth.patient.id);
    }
    return NextResponse.json({ tasks: await listTasks(auth.patient.id), action: "reset_shift" });
  }

  if (body.action === "sync_logs") {
    const todayIst = getIstNow().date;
    const { data: records } = await db
      .from("clinical_records")
      .select("category, created_at")
      .eq("patient_id", auth.patient.id)
      .gte("created_at", `${todayIst}T00:00:00+05:30`);

    const cats = new Set(((records ?? []) as { category: string }[]).map((r) => r.category));
    const tasks = await listTasks(auth.patient.id);
    const nowIso = new Date().toISOString();
    let updatedCount = 0;

    for (const t of tasks) {
      const match =
        (t.category === "medicine" && cats.has("medicine")) ||
        (t.category === "injection" && cats.has("injection")) ||
        (t.category === "diet" && cats.has("diet")) ||
        (t.category === "blood_report" && (cats.has("blood_report") || cats.has("ecg")));

      if (match && !t.completed) {
        await db
          .from("shift_handover_tasks")
          .update({
            completed: true,
            completed_at: nowIso,
            completed_by: `${staffName} (auto-synced)`,
            updated_at: nowIso,
          })
          .eq("id", t.id)
          .eq("patient_id", auth.patient.id);
        updatedCount++;
      }
    }

    return NextResponse.json({
      tasks: await listTasks(auth.patient.id),
      updated_count: updatedCount,
      action: "sync_logs",
    });
  }

  const title = cleanString(body.title, 120);
  if (!title) return jsonError("Task title is required.", 400);

  const existing = await listTasks(auth.patient.id);
  const maxOrder = existing.reduce((m, t) => Math.max(m, t.sort_order ?? 0), 0);

  const { data: created, error } = await db
    .from("shift_handover_tasks")
    .insert({
      patient_id: auth.patient.id,
      hospital_id: auth.session.hospital.id,
      category: parseCategory(body.category),
      title,
      shift_label: parseShift(body.shift_label),
      due_time: parseDueTime(body.due_time),
      notes: cleanString(body.notes, 400) || null,
      sub_items: sanitizeSubItems(body.sub_items),
      completed: false,
      sort_order: maxOrder + 1,
    })
    .select("*")
    .single();

  if (error || !created) throw new Error(error?.message ?? "Could not create task.");
  return NextResponse.json({ task: created as unknown as ShiftHandoverTask }, { status: 201 });
});

/** PATCH /api/shift-tasks — Edit any task, toggle completion, or update sub_items. */
export const PATCH = route(async (request) => {
  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;
  if (!isUuid(body.id)) return jsonError("A valid task id is required.", 400);

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.title === "string") {
    const title = cleanString(body.title, 120);
    if (!title) return jsonError("Task title cannot be empty.", 400);
    updates.title = title;
  }
  if (body.category !== undefined) updates.category = parseCategory(body.category);
  if (body.shift_label !== undefined) updates.shift_label = parseShift(body.shift_label);
  if (body.due_time !== undefined) updates.due_time = parseDueTime(body.due_time);
  if (body.notes !== undefined) updates.notes = cleanString(body.notes, 400) || null;
  if (body.sub_items !== undefined) updates.sub_items = sanitizeSubItems(body.sub_items);

  if (typeof body.completed === "boolean") {
    updates.completed = body.completed;
    updates.completed_at = body.completed ? new Date().toISOString() : null;
    updates.completed_by = body.completed ? cleanString(body.completed_by, 80) || "Ward Staff" : null;
  }

  const { data, error } = await createServiceClient()
    .from("shift_handover_tasks")
    .update(updates)
    .eq("id", body.id)
    .eq("patient_id", auth.patient.id)
    .select("*")
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return jsonError("Task not found.", 404);
  return NextResponse.json({ task: data as unknown as ShiftHandoverTask });
});

/** DELETE /api/shift-tasks?patient_id=...&id=... — Delete any task. */
export const DELETE = route(async (request) => {
  const { searchParams } = new URL(request.url);
  const auth = await authorizePatient(searchParams.get("patient_id"));
  if (!auth.ok) return auth.response;

  const id = searchParams.get("id");
  if (!isUuid(id)) return jsonError("A valid task id is required.", 400);

  const { error } = await createServiceClient()
    .from("shift_handover_tasks")
    .delete()
    .eq("id", id)
    .eq("patient_id", auth.patient.id);

  if (error) throw new Error(error.message);
  return NextResponse.json({ deleted: true });
});
