"use client";

import {
  Activity,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Loader2,
  Pencil,
  Pill,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  StickyNote,
  Syringe,
  Trash2,
  Utensils,
  X,
  type LucideIcon,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatTimestamp, maskAadhaar } from "@/lib/format";
import {
  SHIFT_LABELS,
  SHIFT_TASK_CATEGORIES,
  type ClinicalRecord,
  type Patient,
  type ShiftHandoverTask,
  type ShiftLabel,
  type ShiftSubItem,
  type ShiftTaskCategory,
} from "@/lib/types";

interface Props {
  patient: Patient;
  records?: ClinicalRecord[];
  compact?: boolean;
}

const CAT_META: Record<ShiftTaskCategory, { label: string; icon: LucideIcon; cls: string }> = {
  medicine: { label: "Medicine / Oral", icon: Pill, cls: "bg-teal-50 text-medteal border-teal-200" },
  injection: { label: "Injection", icon: Syringe, cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  diet: { label: "Diet / Meal", icon: Utensils, cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  blood_report: { label: "Report", icon: FlaskConical, cls: "bg-amber-50 text-amber-800 border-amber-200" },
  vitals: { label: "Vitals", icon: Activity, cls: "bg-sky-50 text-sky-700 border-sky-200" },
  other: { label: "Other", icon: StickyNote, cls: "bg-slate-100 text-slate-700 border-slate-200" },
};

function makeLocalDefaults(patientId: string): ShiftHandoverTask[] {
  const now = new Date().toISOString();
  const base = (
    id: string,
    category: ShiftTaskCategory,
    title: string,
    sort_order: number,
    sub_items: ShiftSubItem[] = []
  ): ShiftHandoverTask => ({
    id,
    patient_id: patientId,
    hospital_id: null,
    category,
    title,
    shift_label: "All Shifts",
    due_time: null,
    notes: null,
    sub_items,
    completed: false,
    completed_at: null,
    completed_by: null,
    sort_order,
    created_at: now,
    updated_at: now,
  });

  return [
    base("local_med", "medicine", "Medicine / Oral Dose", 1, [
      { id: "sub_med_1", label: "Morning Dose", detail: "After breakfast", due_time: "09:00", completed: false },
      { id: "sub_med_2", label: "Night Dose", detail: "After dinner", due_time: "21:00", completed: false },
    ]),
    base("local_inj", "injection", "IV / IM Injection", 2, [
      { id: "sub_inj_1", label: "Scheduled IV Dose", detail: "Slow IV push", due_time: "10:00", completed: false },
    ]),
    base("local_diet", "diet", "Diet / Meal Given", 3, [
      { id: "sub_d_1", label: "Breakfast", due_time: "08:30", completed: false },
      { id: "sub_d_2", label: "Lunch", due_time: "13:00", completed: false },
      { id: "sub_d_3", label: "Dinner", due_time: "20:00", completed: false },
    ]),
    base("local_rep", "blood_report", "Diagnostic / Blood Report", 4),
    base("local_vit", "vitals", "Vitals Monitored (BP / Temp / SpO2)", 5),
    base("local_can", "other", "IV Cannula Site Inspected", 6),
  ];
}

function shortTime(iso?: string | null): string {
  if (!iso) return "";
  try {
    return formatTimestamp(iso).split(" ")[1] ?? "";
  } catch {
    return "";
  }
}

export default function WristbandQrCard({ patient, records = [], compact = false }: Props) {
  const hasAllergies = !!patient.allergies && !/^none/i.test(patient.allergies.trim());
  const qrSize = compact ? 104 : 136;
  const storageKey = `medishield_shift_tasks_v2_${patient.id}`;

  const [tasks, setTasks] = useState<ShiftHandoverTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbMode, setDbMode] = useState<"supabase" | "local">("supabase");
  const [dbNotice, setDbNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [staffName, setStaffName] = useState("Ward Nurse");
  const [shiftFilter, setShiftFilter] = useState<ShiftLabel>("All Shifts");
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  // Add/Edit Task state
  const [showAddTask, setShowAddTask] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState({
    category: "medicine" as ShiftTaskCategory,
    title: "",
    shift_label: "All Shifts" as ShiftLabel,
    due_time: "",
    notes: "",
  });

  // Add/Edit Sub-Item state
  const [subDraft, setSubDraft] = useState({ label: "", detail: "", due_time: "" });
  const [editingSubKey, setEditingSubKey] = useState<string | null>(null); // `${taskId}:${subId}`
  const [editSubDraft, setEditSubDraft] = useState({ label: "", detail: "", due_time: "" });
  const [confirmReset, setConfirmReset] = useState(false);

  const saveLocal = useCallback(
    (next: ShiftHandoverTask[]) => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {}
    },
    [storageKey]
  );

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/shift-tasks?patient_id=${encodeURIComponent(patient.id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Database table unavailable");
      setTasks((data.tasks ?? []) as ShiftHandoverTask[]);
      setDbMode("supabase");
      setDbNotice(null);
    } catch (err) {
      setDbMode("local");
      setDbNotice(
        `Using local fallback (${err instanceof Error ? err.message : "run migration 006_shift_handover_tasks.sql for multi-device sync"}).`
      );
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setTasks(parsed as ShiftHandoverTask[]);
            setLoading(false);
            return;
          }
        }
      } catch {}
      const defaults = makeLocalDefaults(patient.id);
      setTasks(defaults);
      saveLocal(defaults);
    } finally {
      setLoading(false);
    }
  }, [patient.id, storageKey, saveLocal]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  async function patchTask(task: ShiftHandoverTask, patch: Partial<ShiftHandoverTask>) {
    const nextLocal: ShiftHandoverTask = {
      ...task,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    const nextList = tasks.map((t) => (t.id === task.id ? nextLocal : t));
    setTasks(nextList);

    if (dbMode === "local") {
      saveLocal(nextList);
      return;
    }

    try {
      const res = await fetch("/api/shift-tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patient_id: patient.id, id: task.id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Update failed");
      setTasks((prev) => prev.map((t) => (t.id === task.id ? (data.task as ShiftHandoverTask) : t)));
    } catch (err) {
      console.warn("[shift-tasks] patch failed:", err);
      void loadTasks();
    }
  }

  async function toggleTask(task: ShiftHandoverTask) {
    const nextCompleted = !task.completed;
    await patchTask(task, {
      completed: nextCompleted,
      completed_at: nextCompleted ? new Date().toISOString() : null,
      completed_by: nextCompleted ? staffName.trim() || "Ward Staff" : null,
    });
  }

  function startEditTask(task: ShiftHandoverTask) {
    setEditingTaskId(task.id);
    setShowAddTask(false);
    setTaskForm({
      category: task.category,
      title: task.title,
      shift_label: task.shift_label,
      due_time: task.due_time || "",
      notes: task.notes || "",
    });
  }

  async function handleSaveTaskForm(e: FormEvent) {
    e.preventDefault();
    const title = taskForm.title.trim();
    if (!title || busy) return;
    setBusy(true);

    try {
      if (editingTaskId) {
        const target = tasks.find((t) => t.id === editingTaskId);
        if (target) {
          await patchTask(target, {
            category: taskForm.category,
            title,
            shift_label: taskForm.shift_label,
            due_time: taskForm.due_time || null,
            notes: taskForm.notes.trim() || null,
          });
        }
        setEditingTaskId(null);
      } else if (dbMode === "local") {
        const now = new Date().toISOString();
        const created: ShiftHandoverTask = {
          id: `local_${Date.now()}`,
          patient_id: patient.id,
          hospital_id: null,
          category: taskForm.category,
          title,
          shift_label: taskForm.shift_label,
          due_time: taskForm.due_time || null,
          notes: taskForm.notes.trim() || null,
          sub_items: [],
          completed: false,
          completed_at: null,
          completed_by: null,
          sort_order: tasks.length + 1,
          created_at: now,
          updated_at: now,
        };
        const next = [...tasks, created];
        setTasks(next);
        saveLocal(next);
        setShowAddTask(false);
      } else {
        const res = await fetch("/api/shift-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patient_id: patient.id,
            category: taskForm.category,
            title,
            shift_label: taskForm.shift_label,
            due_time: taskForm.due_time || undefined,
            notes: taskForm.notes.trim() || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Create failed");
        setTasks((prev) => [...prev, data.task as ShiftHandoverTask]);
        setShowAddTask(false);
      }
      setTaskForm({ category: "medicine", title: "", shift_label: "All Shifts", due_time: "", notes: "" });
    } finally {
      setBusy(false);
    }
  }

  async function deleteTask(taskId: string) {
    const next = tasks.filter((t) => t.id !== taskId);
    setTasks(next);
    if (expandedTaskId === taskId) setExpandedTaskId(null);
    if (dbMode === "local") {
      saveLocal(next);
      return;
    }
    try {
      await fetch(
        `/api/shift-tasks?patient_id=${encodeURIComponent(patient.id)}&id=${encodeURIComponent(taskId)}`,
        { method: "DELETE" }
      );
    } catch {
      void loadTasks();
    }
  }

  // --- Sub-Items CRUD (Medicine / Oral Dose, Diet / Meal, Injection, etc.) ---
  async function addSubItem(task: ShiftHandoverTask, e: FormEvent) {
    e.preventDefault();
    const label = subDraft.label.trim();
    if (!label) return;
    const newSub: ShiftSubItem = {
      id: `sub_${Date.now()}`,
      label,
      detail: subDraft.detail.trim() || undefined,
      due_time: subDraft.due_time || undefined,
      completed: false,
    };
    const nextSubs = [...(Array.isArray(task.sub_items) ? task.sub_items : []), newSub];
    setSubDraft({ label: "", detail: "", due_time: "" });
    await patchTask(task, { sub_items: nextSubs, completed: false });
  }

  async function toggleSubItem(task: ShiftHandoverTask, subId: string) {
    const nowIso = new Date().toISOString();
    const nextSubs = (task.sub_items ?? []).map((s) =>
      s.id === subId
        ? {
            ...s,
            completed: !s.completed,
            completed_at: !s.completed ? nowIso : undefined,
            completed_by: !s.completed ? staffName.trim() || "Ward Staff" : undefined,
          }
        : s
    );
    const allDone = nextSubs.length > 0 && nextSubs.every((s) => s.completed);
    await patchTask(task, {
      sub_items: nextSubs,
      completed: allDone,
      completed_at: allDone ? nowIso : null,
      completed_by: allDone ? staffName.trim() || "Ward Staff" : null,
    });
  }

  async function saveSubItemEdit(task: ShiftHandoverTask, subId: string) {
    const label = editSubDraft.label.trim();
    if (!label) return;
    const nextSubs = (task.sub_items ?? []).map((s) =>
      s.id === subId
        ? {
            ...s,
            label,
            detail: editSubDraft.detail.trim() || undefined,
            due_time: editSubDraft.due_time || undefined,
          }
        : s
    );
    setEditingSubKey(null);
    await patchTask(task, { sub_items: nextSubs });
  }

  async function deleteSubItem(task: ShiftHandoverTask, subId: string) {
    const nextSubs = (task.sub_items ?? []).filter((s) => s.id !== subId);
    await patchTask(task, { sub_items: nextSubs });
  }

  async function syncFromLogs() {
    setBusy(true);
    try {
      if (dbMode === "local") {
        const nowIso = new Date().toISOString();
        const cats = new Set(records.map((r) => r.category));
        const next = tasks.map((t) => {
          const hit =
            (t.category === "medicine" && cats.has("medicine")) ||
            (t.category === "injection" && cats.has("injection")) ||
            (t.category === "diet" && cats.has("diet")) ||
            (t.category === "blood_report" && (cats.has("blood_report") || cats.has("ecg")));
          return hit && !t.completed
            ? { ...t, completed: true, completed_at: nowIso, completed_by: `${staffName} (auto)` }
            : t;
        });
        setTasks(next);
        saveLocal(next);
      } else {
        const res = await fetch("/api/shift-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patient_id: patient.id, action: "sync_logs", staff_name: staffName }),
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data.tasks)) setTasks(data.tasks as ShiftHandoverTask[]);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resetShift() {
    setBusy(true);
    setConfirmReset(false);
    try {
      if (dbMode === "local") {
        const next = tasks.map((t) => ({
          ...t,
          completed: false,
          completed_at: null,
          completed_by: null,
          sub_items: (t.sub_items ?? []).map((s) => ({
            ...s,
            completed: false,
            completed_at: undefined,
            completed_by: undefined,
          })),
        }));
        setTasks(next);
        saveLocal(next);
      } else {
        const res = await fetch("/api/shift-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patient_id: patient.id, action: "reset_shift" }),
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data.tasks)) setTasks(data.tasks as ShiftHandoverTask[]);
      }
    } finally {
      setBusy(false);
    }
  }

  const visibleTasks =
    shiftFilter === "All Shifts"
      ? tasks
      : tasks.filter((t) => t.shift_label === "All Shifts" || t.shift_label === shiftFilter);

  const completedCount = visibleTasks.filter((t) => t.completed).length;
  const totalCount = visibleTasks.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* PRINTABLE WRISTBAND + HANDOVER TAG */}
      <div className="print-area rounded-xl border-2 border-dashed border-teal-600 bg-white p-4 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-2">
            <QRCodeSVG value={patient.uhid} size={qrSize} level="M" marginSize={1} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-widest text-medteal">
              <ShieldCheck className="h-3.5 w-3.5" />
              MediShield Bedside Wristband
            </p>
            <p className="mt-0.5 font-mono text-xl font-extrabold tracking-wide text-navy">{patient.uhid}</p>
            <p className="truncate text-base font-bold text-slate-900">{patient.full_name}</p>
            <p className="text-xs text-slate-600">
              {[patient.age != null ? `${patient.age} yrs` : null, patient.gender].filter(Boolean).join(" · ") || "—"}
            </p>
            <p className="font-mono text-xs text-slate-500">Aadhaar {maskAadhaar(patient.aadhaar_last4)}</p>
            {hasAllergies && (
              <p className="mt-1 inline-block max-w-full truncate rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-950">
                Allergy: {patient.allergies}
              </p>
            )}
          </div>
        </div>

        <div className="mt-3.5 border-t border-slate-300 pt-3">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800">
              Nursing Shift Handover · {shiftFilter}
            </p>
            <span className="font-mono text-[10px] font-bold text-slate-500">
              {completedCount}/{totalCount} Done
            </span>
          </div>

          <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
            {visibleTasks.map((task) => (
              <div
                key={task.id}
                className={`rounded border px-2 py-1.5 ${
                  task.completed ? "border-teal-300 bg-teal-50/80 text-teal-950" : "border-slate-200 bg-slate-50 text-slate-700"
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <span className="font-mono">{task.completed ? "☑" : "☐"}</span>
                  <span className="truncate">{task.title}</span>
                  {task.completed && task.completed_at && (
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-teal-800">
                      {shortTime(task.completed_at)}
                    </span>
                  )}
                </div>
                {Array.isArray(task.sub_items) && task.sub_items.length > 0 && (
                  <ul className="mt-1 space-y-0.5 pl-4 text-[10px]">
                    {task.sub_items.map((sub) => (
                      <li key={sub.id} className="flex items-center gap-1">
                        <span className="font-mono">{sub.completed ? "☑" : "☐"}</span>
                        <span className="truncate">
                          {sub.label}
                          {sub.due_time ? ` (${sub.due_time})` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* INTERACTIVE SHIFT HANDOVER CONTROLS (Hidden during print) */}
      <div className="no-print space-y-3 rounded-xl border border-slate-200 bg-slate-50/90 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
          <div>
            <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-800">
              <CheckSquare className="h-4 w-4 text-medteal" />
              Nursing Shift Handover Tracker
              <span
                className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                  dbMode === "supabase" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"
                }`}
              >
                {dbMode === "supabase" ? "Synced DB" : "Local"}
              </span>
            </h4>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Add, edit, or delete tasks and sub-options (Medicine doses, Diet meals, Injections).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void syncFromLogs()}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded border border-teal-300 bg-teal-100/70 px-2 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-200/70"
            >
              <Sparkles className="h-3 w-3 text-medteal" /> Sync Logs
            </button>
            {confirmReset ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void resetShift()}
                  className="rounded bg-alert px-2 py-1 text-[11px] font-bold text-white"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw className="h-3 w-3 text-slate-500" /> Reset Shift
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setEditingTaskId(null);
                setTaskForm({ category: "medicine", title: "", shift_label: "All Shifts", due_time: "", notes: "" });
                setShowAddTask((v) => !v);
              }}
              className="btn btn-primary py-1 px-2.5 text-[11px]"
            >
              {showAddTask ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
              {showAddTask ? "Close" : "Add Task"}
            </button>
          </div>
        </div>

        {dbNotice && (
          <p className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
            {dbNotice}
          </p>
        )}

        {/* Shift Filter & Nurse Name */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {SHIFT_LABELS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setShiftFilter(s)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  shiftFilter === s
                    ? "border-medteal bg-medteal text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:border-medteal"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <input
            className="input w-40 py-1 text-[11px]"
            placeholder="Staff / Nurse name"
            value={staffName}
            onChange={(e) => setStaffName(e.target.value)}
            maxLength={60}
          />
        </div>

        {/* Progress */}
        <div>
          <div className="mb-1 flex justify-between text-[11px] font-medium text-slate-700">
            <span>Shift Progress ({shiftFilter})</span>
            <span className="font-bold text-medteal">
              {completedCount}/{totalCount} Done ({progressPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full transition-all ${progressPct === 100 ? "bg-emerald-500" : "bg-medteal"}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Add / Edit Task Form */}
        {(showAddTask || editingTaskId) && (
          <form onSubmit={handleSaveTaskForm} className="space-y-2.5 rounded-lg border border-teal-200 bg-white p-3 text-xs">
            <p className="font-bold uppercase tracking-wider text-medteal">
              {editingTaskId ? "Edit Task" : "Add New Handover Task"}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                className="input py-1.5 text-xs"
                placeholder="Task title (e.g. Oral Antibiotics, Insulin Check)"
                value={taskForm.title}
                onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                required
              />
              <select
                className="input py-1.5 text-xs"
                value={taskForm.category}
                onChange={(e) => setTaskForm({ ...taskForm, category: e.target.value as ShiftTaskCategory })}
              >
                {SHIFT_TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CAT_META[c].label}</option>
                ))}
              </select>
              <select
                className="input py-1.5 text-xs"
                value={taskForm.shift_label}
                onChange={(e) => setTaskForm({ ...taskForm, shift_label: e.target.value as ShiftLabel })}
              >
                {SHIFT_LABELS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <input
                type="time"
                className="input py-1.5 font-mono text-xs"
                value={taskForm.due_time}
                onChange={(e) => setTaskForm({ ...taskForm, due_time: e.target.value })}
              />
            </div>
            <input
              className="input py-1.5 text-xs"
              placeholder="Optional notes / instruction..."
              value={taskForm.notes}
              onChange={(e) => setTaskForm({ ...taskForm, notes: e.target.value })}
            />
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-outline flex-1 py-1.5 text-xs"
                onClick={() => {
                  setShowAddTask(false);
                  setEditingTaskId(null);
                }}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn btn-primary flex-1 py-1.5 text-xs">
                <Save className="h-3.5 w-3.5" />
                {editingTaskId ? "Save Changes" : "Create Task"}
              </button>
            </div>
          </form>
        )}

        {/* Task List with Expandable Sub-Options */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-medteal" /> Loading tasks…
          </div>
        ) : (
          <ul className="space-y-2">
            {visibleTasks.map((task) => {
              const meta = CAT_META[task.category] ?? CAT_META.other;
              const CatIcon = meta.icon;
              const expanded = expandedTaskId === task.id;
              const subs = Array.isArray(task.sub_items) ? task.sub_items : [];
              const subDone = subs.filter((s) => s.completed).length;

              return (
                <li
                  key={task.id}
                  className={`rounded-lg border p-2.5 transition ${
                    task.completed ? "border-teal-300 bg-teal-50/70" : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void toggleTask(task)}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      {task.completed ? (
                        <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-medteal" />
                      ) : (
                        <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`text-xs font-bold ${task.completed ? "text-teal-950" : "text-navy"}`}>
                            {task.title}
                          </span>
                          <span className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.cls}`}>
                            <CatIcon className="h-2.5 w-2.5" /> {meta.label}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {task.shift_label}
                          </span>
                          {task.due_time && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                              {task.due_time}
                            </span>
                          )}
                        </div>
                        {task.notes && <p className="mt-0.5 text-[11px] text-slate-500">{task.notes}</p>}
                        {task.completed && (
                          <p className="mt-0.5 font-mono text-[10px] text-teal-800">
                            Done {shortTime(task.completed_at)} by {task.completed_by || "Ward Staff"}
                          </p>
                        )}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(expanded ? null : task.id)}
                        className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10px] font-semibold text-slate-700 hover:border-medteal hover:text-medteal"
                        title="Manage sub-options"
                      >
                        {subs.length > 0 ? `${subDone}/${subs.length}` : "Sub"}
                        {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditTask(task)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-navy"
                        title="Edit task"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteTask(task.id)}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-alert"
                        title="Delete task"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Nested Sub-Items Panel */}
                  {expanded && (
                    <div className="mt-2.5 space-y-2 border-t border-slate-200/80 pt-2.5 pl-5">
                      {subs.length > 0 && (
                        <ul className="space-y-1.5">
                          {subs.map((sub) => {
                            const key = `${task.id}:${sub.id}`;
                            const isEditing = editingSubKey === key;
                            return (
                              <li
                                key={sub.id}
                                className={`rounded border px-2 py-1.5 text-[11px] ${
                                  sub.completed ? "border-teal-200 bg-teal-50/70" : "border-slate-200 bg-slate-50/70"
                                }`}
                              >
                                {isEditing ? (
                                  <div className="flex flex-wrap gap-1.5">
                                    <input
                                      className="input min-w-[110px] flex-1 py-1 text-[11px]"
                                      value={editSubDraft.label}
                                      onChange={(e) => setEditSubDraft({ ...editSubDraft, label: e.target.value })}
                                    />
                                    <input
                                      className="input w-28 py-1 text-[11px]"
                                      placeholder="Dose/detail"
                                      value={editSubDraft.detail}
                                      onChange={(e) => setEditSubDraft({ ...editSubDraft, detail: e.target.value })}
                                    />
                                    <input
                                      type="time"
                                      className="input w-24 py-1 font-mono text-[11px]"
                                      value={editSubDraft.due_time}
                                      onChange={(e) => setEditSubDraft({ ...editSubDraft, due_time: e.target.value })}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void saveSubItemEdit(task, sub.id)}
                                      className="btn btn-primary py-1 px-2 text-[10px]"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingSubKey(null)}
                                      className="btn btn-outline py-1 px-2 text-[10px]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => void toggleSubItem(task, sub.id)}
                                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                    >
                                      {sub.completed ? (
                                        <CheckSquare className="h-3.5 w-3.5 shrink-0 text-medteal" />
                                      ) : (
                                        <Square className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                      )}
                                      <span className={`truncate font-semibold ${sub.completed ? "text-teal-950" : "text-slate-800"}`}>
                                        {sub.label}
                                      </span>
                                      {sub.detail && <span className="truncate text-slate-500">· {sub.detail}</span>}
                                      {sub.due_time && (
                                        <span className="shrink-0 font-mono text-[10px] text-amber-800">
                                          [{sub.due_time}]
                                        </span>
                                      )}
                                    </button>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingSubKey(key);
                                          setEditSubDraft({
                                            label: sub.label,
                                            detail: sub.detail || "",
                                            due_time: sub.due_time || "",
                                          });
                                        }}
                                        className="rounded p-0.5 text-slate-500 hover:text-navy"
                                        title="Edit sub-option"
                                      >
                                        <Pencil className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void deleteSubItem(task, sub.id)}
                                        className="rounded p-0.5 text-slate-400 hover:text-alert"
                                        title="Delete sub-option"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {/* Add Sub-Option Form */}
                      <form onSubmit={(e) => void addSubItem(task, e)} className="flex flex-wrap gap-1.5">
                        <input
                          className="input min-w-[120px] flex-1 py-1 text-[11px]"
                          placeholder={
                            task.category === "medicine"
                              ? "Add dose (e.g. Tab. Paracetamol 650mg)"
                              : task.category === "injection"
                              ? "Add injection (e.g. Inj. Pantoprazole 40mg IV)"
                              : task.category === "diet"
                              ? "Add meal (e.g. Evening Soup / Khichdi)"
                              : "Add sub-option..."
                          }
                          value={subDraft.label}
                          onChange={(e) => setSubDraft({ ...subDraft, label: e.target.value })}
                          required
                        />
                        <input
                          className="input w-28 py-1 text-[11px]"
                          placeholder="Detail / dose"
                          value={subDraft.detail}
                          onChange={(e) => setSubDraft({ ...subDraft, detail: e.target.value })}
                        />
                        <input
                          type="time"
                          className="input w-24 py-1 font-mono text-[11px]"
                          value={subDraft.due_time}
                          onChange={(e) => setSubDraft({ ...subDraft, due_time: e.target.value })}
                        />
                        <button type="submit" className="btn btn-outline py-1 px-2 text-[11px]">
                          <Plus className="h-3 w-3 text-medteal" /> Add
                        </button>
                      </form>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <button
          type="button"
          onClick={() => window.print()}
          className="btn btn-primary w-full py-2.5 text-xs font-bold shadow-sm"
        >
          <Printer className="h-4 w-4" />
          Print Wristband &amp; Shift Handover Tag
        </button>
      </div>
    </div>
  );
}
