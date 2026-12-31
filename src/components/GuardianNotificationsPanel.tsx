"use client";

import {
  AlarmClock,
  Bell,
  BellRing,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useToast } from "@/components/ToastProvider";
import { formatTimestamp, maskAadhaar } from "@/lib/format";
import type {
  GuardianNotification,
  MedicationSchedule,
  NotificationChannel,
  PatientGuardian,
} from "@/lib/types";

type SubTab = "guardians" | "schedules" | "notifications";

interface Props {
  patientId: string;
  patientUhid: string;
  /** Changes when a new clinical record is saved so the notifications log refreshes automatically. */
  recordCount?: number;
}

const RELATIONSHIPS = ["Spouse", "Parent", "Child", "Sibling", "Caregiver", "Relative", "Other"];
const PRESET_TIMES = ["08:00", "09:00", "13:00", "14:00", "18:00", "21:00", "22:00"];

function formatAadhaarInput(value: string): string {
  return value
    .replace(/\D/g, "")
    .slice(0, 12)
    .replace(/(\d{4})(?=\d)/g, "$1 ");
}

const EVENT_BADGE: Record<GuardianNotification["event_type"], { label: string; cls: string }> = {
  dose_given: { label: "Dose Given", cls: "bg-teal-50 text-medteal border-teal-200" },
  dose_due: { label: "Dose Due", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  dose_alert: { label: "Safety Alert", cls: "bg-red-50 text-alert border-red-200" },
  guardian_linked: { label: "Linked", cls: "bg-slate-100 text-slate-700 border-slate-200" },
};

export default function GuardianNotificationsPanel({ patientId, patientUhid, recordCount = 0 }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<SubTab>("guardians");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [guardians, setGuardians] = useState<PatientGuardian[]>([]);
  const [schedules, setSchedules] = useState<MedicationSchedule[]>([]);
  const [notifications, setNotifications] = useState<GuardianNotification[]>([]);
  const [providerStatus, setProviderStatus] = useState<{
    sms_configured: boolean;
    whatsapp_configured: boolean;
    whatsapp_provider?: "meta" | "twilio" | "none";
    email_configured?: boolean;
    webhook_configured: boolean;
    cron_configured: boolean;
  } | null>(null);
  const [testingGuardianId, setTestingGuardianId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Add Guardian form state
  const [showAddGuardian, setShowAddGuardian] = useState(false);
  const [gName, setGName] = useState("");
  const [gRel, setGRel] = useState("Parent");
  const [gPhone, setGPhone] = useState("");
  const [gEmail, setGEmail] = useState("");
  const [gAadhaar, setGAadhaar] = useState("");
  const [gChannel, setGChannel] = useState<NotificationChannel>("in_app");
  const [gGiven, setGGiven] = useState(true);
  const [gDue, setGDue] = useState(true);
  const [gPrimary, setGPrimary] = useState(true);
  const [gBusy, setGBusy] = useState(false);

  // Add Schedule form state
  const [showAddSchedule, setShowAddSchedule] = useState(false);
  const [sCategory, setSCategory] = useState<"medicine" | "injection">("medicine");
  const [sName, setSName] = useState("");
  const [sDosage, setSDosage] = useState("");
  const [sRoute, setSRoute] = useState("Oral");
  const [sFreq, setSFreq] = useState("Twice daily");
  const [sTimes, setSTimes] = useState<string[]>(["09:00", "21:00"]);
  const [sCustomTime, setSCustomTime] = useState("14:00");
  const [sEndDate, setSEndDate] = useState("");
  const [sNotes, setSNotes] = useState("");
  const [sBusy, setSBusy] = useState(false);
  const [cronBusy, setCronBusy] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [gRes, sRes, nRes, pRes] = await Promise.all([
        fetch(`/api/guardians?patient_id=${encodeURIComponent(patientId)}`),
        fetch(`/api/medication-schedules?patient_id=${encodeURIComponent(patientId)}`),
        fetch(`/api/notifications?patient_id=${encodeURIComponent(patientId)}`),
        fetch(`/api/notifications/test`),
      ]);
      const [gData, sData, nData] = await Promise.all([gRes.json(), sRes.json(), nRes.json()]);

      if (!gRes.ok) throw new Error(gData.error ?? "Could not load guardians.");
      if (!sRes.ok) throw new Error(sData.error ?? "Could not load medication schedules.");
      if (!nRes.ok) throw new Error(nData.error ?? "Could not load notifications.");

      setGuardians((gData.guardians ?? []) as PatientGuardian[]);
      setSchedules((sData.schedules ?? []) as MedicationSchedule[]);
      setNotifications((nData.notifications ?? []) as GuardianNotification[]);
      if (pRes.ok) {
        const pData = await pRes.json();
        setProviderStatus(pData);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load guardian data.");
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  const prevRecordCountRef = useRef<number>(recordCount);
  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Auto-refresh notification log only when a new clinical record is added.
  useEffect(() => {
    if (recordCount > prevRecordCountRef.current) {
      prevRecordCountRef.current = recordCount;
      const timer = setTimeout(() => {
        void fetchAll();
      }, 600);
      return () => clearTimeout(timer);
    }
    prevRecordCountRef.current = recordCount;
  }, [recordCount, fetchAll]);

  async function copyGuardianPortalUrl() {
    const url = `${window.location.origin}/guardian?uhid=${encodeURIComponent(patientUhid)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      toast.success("Guardian portal link copied.");
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error("Could not copy link.");
    }
  }

  async function handleAddGuardian(e: FormEvent) {
    e.preventDefault();
    if (gBusy) return;
    setGBusy(true);
    try {
      const res = await fetch("/api/guardians", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: patientId,
          full_name: gName.trim(),
          relationship: gRel,
          phone_number: gPhone.trim(),
          email: gEmail.trim() || undefined,
          aadhaar_number: gAadhaar.replace(/\D/g, "") || undefined,
          preferred_channel: gChannel,
          notify_on_dose_given: gGiven,
          notify_on_dose_due: gDue,
          is_primary: gPrimary,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to map guardian.");

      toast.success(`Guardian ${data.guardian.full_name} mapped & notified.`);
      setGName("");
      setGPhone("");
      setGEmail("");
      setGAadhaar("");
      setShowAddGuardian(false);
      await fetchAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to map guardian.");
    } finally {
      setGBusy(false);
    }
  }

  async function toggleGuardianPref(
    guardian: PatientGuardian,
    field: "notify_on_dose_given" | "notify_on_dose_due" | "is_active"
  ) {
    try {
      const res = await fetch("/api/guardians", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: patientId,
          id: guardian.id,
          [field]: !guardian[field],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not update guardian.");
      setGuardians((prev) => prev.map((g) => (g.id === guardian.id ? (data.guardian as PatientGuardian) : g)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed.");
    }
  }

  async function sendTestMessage(guardian: PatientGuardian) {
    setTestingGuardianId(guardian.id);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: patientId,
          guardian_id: guardian.id,
          channel: guardian.preferred_channel,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.status === "failed") {
        throw new Error(data.provider_response || data.error || "Test delivery failed.");
      }
      toast.success(data.provider_response || "Test notification sent.");
      await fetchAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test delivery failed.");
      await fetchAll();
    } finally {
      setTestingGuardianId(null);
    }
  }

  async function deleteGuardian(id: string) {
    try {
      const res = await fetch(
        `/api/guardians?patient_id=${encodeURIComponent(patientId)}&id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not remove guardian.");
      setGuardians((prev) => prev.filter((g) => g.id !== id));
      toast.info("Guardian mapping removed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  function addTimeChip(time: string) {
    const clean = time.trim();
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(clean)) return;
    setSTimes((prev) => (prev.includes(clean) ? prev : [...prev, clean].sort()));
  }

  function removeTimeChip(time: string) {
    setSTimes((prev) => prev.filter((t) => t !== time));
  }

  async function handleAddSchedule(e: FormEvent) {
    e.preventDefault();
    if (sBusy || sTimes.length === 0) {
      if (sTimes.length === 0) toast.error("Add at least one reminder time (HH:MM).");
      return;
    }
    setSBusy(true);
    try {
      const res = await fetch("/api/medication-schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: patientId,
          category: sCategory,
          medication_name: sName.trim(),
          dosage: sDosage.trim() || undefined,
          route: sRoute.trim() || undefined,
          frequency_label: sFreq.trim() || undefined,
          reminder_times: sTimes,
          end_date: sEndDate || undefined,
          notes: sNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not add schedule.");

      toast.success(`Schedule saved for ${data.schedule.medication_name}.`);
      setSName("");
      setSDosage("");
      setSNotes("");
      setSEndDate("");
      setShowAddSchedule(false);
      await fetchAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add schedule.");
    } finally {
      setSBusy(false);
    }
  }

  async function toggleScheduleActive(schedule: MedicationSchedule) {
    try {
      const res = await fetch("/api/medication-schedules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: patientId,
          id: schedule.id,
          is_active: !schedule.is_active,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not update schedule.");
      setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? (data.schedule as MedicationSchedule) : s)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed.");
    }
  }

  async function deleteSchedule(id: string) {
    try {
      const res = await fetch(
        `/api/medication-schedules?patient_id=${encodeURIComponent(patientId)}&id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not delete schedule.");
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      toast.info("Medication schedule deleted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  async function runReminderCheck(force: boolean) {
    setCronBusy(true);
    try {
      const res = await fetch("/api/cron/medication-reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patient_id: patientId, force, window_minutes: 15 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Reminder check failed.");

      if (data.notifications_sent > 0) {
        toast.success(`Sent ${data.notifications_sent} guardian reminder notification(s).`);
        setTab("notifications");
      } else {
        toast.info(
          `Checked ${data.schedules_checked} schedule(s) at ${data.checked_at_ist} IST — ${data.duplicates_skipped} duplicate(s) skipped, 0 newly due.`
        );
      }
      await fetchAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reminder check failed.");
    } finally {
      setCronBusy(false);
    }
  }

  return (
    <section className="no-print card">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
            <BellRing className="h-4 w-4 text-medteal" />
            Guardian Mapping &amp; Automated Dose Alerts
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Notify guardians automatically when medicines are given or scheduled doses are due (IST).
          </p>
          {providerStatus && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  providerStatus.whatsapp_configured
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-100 text-slate-500"
                }`}
              >
                WhatsApp
                {providerStatus.whatsapp_provider === "meta"
                  ? " (Meta)"
                  : providerStatus.whatsapp_provider === "twilio"
                  ? " (Twilio)"
                  : ""}
                : {providerStatus.whatsapp_configured ? "Ready" : "Not configured"}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  providerStatus.sms_configured
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-100 text-slate-500"
                }`}
              >
                SMS: {providerStatus.sms_configured ? "Ready" : "Not configured"}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  providerStatus.email_configured
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-100 text-slate-500"
                }`}
              >
                Email: {providerStatus.email_configured ? "Ready" : "Not configured"}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  providerStatus.cron_configured
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-100 text-slate-500"
                }`}
              >
                Auto-Cron: {providerStatus.cron_configured ? "Protected" : "No CRON_SECRET"}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyGuardianPortalUrl}
            className="btn btn-outline py-1.5 px-2.5 text-xs"
            title="Copy Guardian Portal link with UHID pre-filled"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5 text-medteal" /> : <Copy className="h-3.5 w-3.5" />}
            Copy Portal Link
          </button>
          <Link
            href={`/guardian?uhid=${encodeURIComponent(patientUhid)}`}
            target="_blank"
            className="btn btn-outline py-1.5 px-2.5 text-xs"
          >
            <ExternalLink className="h-3.5 w-3.5 text-medteal" />
            Guardian Portal
          </Link>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 px-3 pt-2">
        {(
          [
            { id: "guardians", label: "Guardians", count: guardians.filter((g) => g.is_active).length, icon: Users },
            { id: "schedules", label: "Dose Schedule", count: schedules.filter((s) => s.is_active).length, icon: AlarmClock },
            { id: "notifications", label: "Notifications", count: notifications.length, icon: Bell },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold transition ${
                active ? "border-medteal text-medteal" : "border-transparent text-slate-500 hover:text-navy"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="p-4 space-y-4">
        {loadError && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <p className="font-semibold">Could not load guardian module</p>
            <p className="mt-0.5">{loadError}</p>
            <p className="mt-1 text-slate-600">
              Make sure <code>supabase/migrations/003_guardians_and_notifications.sql</code> has been run in Supabase SQL Editor.
            </p>
          </div>
        )}

        {loading && !loadError ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-medteal" />
            Loading guardian &amp; schedule data…
          </div>
        ) : (
          <>
            {/* ===================================================== */}
            {/* TAB 1: GUARDIANS                                       */}
            {/* ===================================================== */}
            {tab === "guardians" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-600">
                    Guardians can verify via UHID + contact number (or optional linked Aadhaar) at <code>/guardian</code>.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary py-1.5 px-3 text-xs shrink-0"
                    onClick={() => setShowAddGuardian((v) => !v)}
                  >
                    {showAddGuardian ? <X className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                    {showAddGuardian ? "Close Form" : "Map Guardian"}
                  </button>
                </div>

                {showAddGuardian && (
                  <form onSubmit={handleAddGuardian} className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="label" htmlFor="guard-name">Guardian Name *</label>
                        <input
                          id="guard-name"
                          className="input"
                          placeholder="Sunita Sharma"
                          value={gName}
                          onChange={(e) => setGName(e.target.value)}
                          required
                          maxLength={120}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="guard-rel">Relationship</label>
                        <select
                          id="guard-rel"
                          className="input"
                          value={gRel}
                          onChange={(e) => setGRel(e.target.value)}
                        >
                          {RELATIONSHIPS.map((r) => (
                            <option key={r} value={r}>{r}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="label" htmlFor="guard-phone">Contact Number *</label>
                        <input
                          id="guard-phone"
                          className="input font-mono"
                          inputMode="tel"
                          placeholder="9876543210"
                          value={gPhone}
                          onChange={(e) => setGPhone(e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="guard-aadhaar">Aadhaar Number (Optional)</label>
                        <input
                          id="guard-aadhaar"
                          className="input font-mono tracking-wider"
                          inputMode="numeric"
                          placeholder="1234 5678 9012"
                          value={gAadhaar}
                          onChange={(e) => setGAadhaar(formatAadhaarInput(e.target.value))}
                        />
                        <p className="mt-0.5 text-[10px] text-slate-500">Stored only as salted SHA-256 hash.</p>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="label" htmlFor="guard-email">
                          Email Address {gChannel === "email" ? "*" : "(Optional)"}
                        </label>
                        <input
                          id="guard-email"
                          type="email"
                          className="input"
                          placeholder="guardian@gmail.com"
                          value={gEmail}
                          onChange={(e) => setGEmail(e.target.value)}
                          required={gChannel === "email"}
                          maxLength={254}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                      <label className="flex items-center gap-1.5 font-medium text-slate-700">
                        <input type="checkbox" checked={gGiven} onChange={(e) => setGGiven(e.target.checked)} />
                        Notify when dose given
                      </label>
                      <label className="flex items-center gap-1.5 font-medium text-slate-700">
                        <input type="checkbox" checked={gDue} onChange={(e) => setGDue(e.target.checked)} />
                        Notify when dose due
                      </label>
                      <label className="flex items-center gap-1.5 font-medium text-slate-700">
                        <input type="checkbox" checked={gPrimary} onChange={(e) => setGPrimary(e.target.checked)} />
                        Primary guardian
                      </label>
                      <div className="flex items-center gap-1.5 ml-auto">
                        <span className="text-slate-500 font-medium">Channel:</span>
                        <select
                          className="input py-1 px-2 text-xs w-auto"
                          value={gChannel}
                          onChange={(e) => setGChannel(e.target.value as NotificationChannel)}
                        >
                          <option value="in_app">In-App Portal</option>
                          <option value="whatsapp">WhatsApp (+ Portal)</option>
                          <option value="sms">SMS (+ Portal)</option>
                          <option value="email">Email (+ Portal)</option>
                          <option value="webhook">Webhook (+ Portal)</option>
                        </select>
                      </div>
                    </div>

                    <button type="submit" className="btn btn-primary w-full py-2 text-xs" disabled={gBusy}>
                      {gBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Save &amp; Map Guardian
                    </button>
                  </form>
                )}

                {guardians.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500">
                    No guardians mapped yet. Click <strong>Map Guardian</strong> to link a family member or caregiver.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {guardians.map((g) => (
                      <li
                        key={g.id}
                        className={`rounded-lg border p-3 text-xs ${
                          g.is_active ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50 opacity-70"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-sm text-navy">{g.full_name}</span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                {g.relationship}
                              </span>
                              {g.is_primary && (
                                <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-medteal border border-teal-200">
                                  Primary
                                </span>
                              )}
                              {!g.is_active && (
                                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                                  Paused
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-slate-600 font-mono">
                              <span className="inline-flex items-center gap-1">
                                <Phone className="h-3 w-3 text-medteal" />
                                {g.phone_number}
                              </span>
                              {g.email && (
                                <span className="inline-flex items-center gap-1 font-sans">
                                  <Mail className="h-3 w-3 text-medteal" />
                                  {g.email}
                                </span>
                              )}
                              {g.aadhaar_last4 && (
                                <span className="inline-flex items-center gap-1">
                                  <ShieldCheck className="h-3 w-3 text-medteal" />
                                  {maskAadhaar(g.aadhaar_last4)}
                                </span>
                              )}
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase font-sans font-semibold">
                                {g.preferred_channel.replace("_", "-")}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void toggleGuardianPref(g, "notify_on_dose_given")}
                              className={`rounded border px-2 py-1 text-[10px] font-semibold transition ${
                                g.notify_on_dose_given
                                  ? "border-teal-300 bg-teal-50 text-medteal"
                                  : "border-slate-200 bg-white text-slate-400"
                              }`}
                            >
                              Given: {g.notify_on_dose_given ? "ON" : "OFF"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleGuardianPref(g, "notify_on_dose_due")}
                              className={`rounded border px-2 py-1 text-[10px] font-semibold transition ${
                                g.notify_on_dose_due
                                  ? "border-amber-300 bg-amber-50 text-amber-800"
                                  : "border-slate-200 bg-white text-slate-400"
                              }`}
                            >
                              Due: {g.notify_on_dose_due ? "ON" : "OFF"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void sendTestMessage(g)}
                              disabled={testingGuardianId === g.id}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-navy hover:border-medteal hover:text-medteal disabled:opacity-50"
                              title={`Send test notification via ${g.preferred_channel}`}
                            >
                              {testingGuardianId === g.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Send className="h-3 w-3" />
                              )}
                              Test
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteGuardian(g.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-alert"
                              title="Remove guardian"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* ===================================================== */}
            {/* TAB 2: MEDICATION SCHEDULES                            */}
            {/* ===================================================== */}
            {tab === "schedules" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-600">
                    Set daily medicine timings (IST). Automated endpoint: <code>/api/cron/medication-reminders</code>
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className="btn btn-outline py-1.5 px-2.5 text-xs"
                      onClick={() => void runReminderCheck(false)}
                      disabled={cronBusy || schedules.length === 0}
                    >
                      {cronBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlarmClock className="h-3.5 w-3.5 text-medteal" />}
                      Check Due Now
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline py-1.5 px-2.5 text-xs"
                      onClick={() => void runReminderCheck(true)}
                      disabled={cronBusy || schedules.length === 0}
                      title="Immediately send a test dose reminder for all active schedules"
                    >
                      <Send className="h-3.5 w-3.5 text-amber-600" />
                      Test Reminder
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary py-1.5 px-3 text-xs"
                      onClick={() => setShowAddSchedule((v) => !v)}
                    >
                      {showAddSchedule ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      {showAddSchedule ? "Close" : "Add Schedule"}
                    </button>
                  </div>
                </div>

                {showAddSchedule && (
                  <form onSubmit={handleAddSchedule} className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="label" htmlFor="sched-name">Medication Name *</label>
                        <input
                          id="sched-name"
                          className="input"
                          placeholder="Tab. Paracetamol 650mg"
                          value={sName}
                          onChange={(e) => setSName(e.target.value)}
                          required
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="label" htmlFor="sched-cat">Type</label>
                          <select
                            id="sched-cat"
                            className="input"
                            value={sCategory}
                            onChange={(e) => {
                              const val = e.target.value as "medicine" | "injection";
                              setSCategory(val);
                              setSRoute(val === "injection" ? "IV" : "Oral");
                            }}
                          >
                            <option value="medicine">Medicine</option>
                            <option value="injection">Injection</option>
                          </select>
                        </div>
                        <div>
                          <label className="label" htmlFor="sched-dose">Dosage</label>
                          <input
                            id="sched-dose"
                            className="input"
                            placeholder="1 tablet"
                            value={sDosage}
                            onChange={(e) => setSDosage(e.target.value)}
                          />
                        </div>
                      </div>
                      <div>
                        <label className="label" htmlFor="sched-route">Route</label>
                        <input
                          id="sched-route"
                          className="input"
                          placeholder="Oral / IV / IM"
                          value={sRoute}
                          onChange={(e) => setSRoute(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="sched-freq">Frequency</label>
                        <input
                          id="sched-freq"
                          className="input"
                          placeholder="Twice Daily (BD)"
                          value={sFreq}
                          onChange={(e) => setSFreq(e.target.value)}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="label">Reminder Times (24h IST) *</label>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {sTimes.map((t) => (
                          <span
                            key={t}
                            className="inline-flex items-center gap-1 rounded-full border border-teal-300 bg-white px-2.5 py-0.5 text-xs font-mono font-semibold text-medteal"
                          >
                            {t}
                            <button type="button" onClick={() => removeTimeChip(t)} className="text-slate-400 hover:text-alert">
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="time"
                          className="input py-1 px-2 text-xs w-32 font-mono"
                          value={sCustomTime}
                          onChange={(e) => setSCustomTime(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => addTimeChip(sCustomTime)}
                          className="btn btn-outline py-1 px-2.5 text-xs"
                        >
                          <Plus className="h-3 w-3" /> Add Time
                        </button>
                        <span className="text-[10px] text-slate-500 ml-1">Quick:</span>
                        {PRESET_TIMES.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => addTimeChip(t)}
                            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-mono text-slate-600 hover:border-medteal hover:text-medteal"
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="label" htmlFor="sched-end">End Date (Optional)</label>
                        <input
                          id="sched-end"
                          type="date"
                          className="input"
                          value={sEndDate}
                          onChange={(e) => setSEndDate(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="sched-notes">Instructions / Notes</label>
                        <input
                          id="sched-notes"
                          className="input"
                          placeholder="After food"
                          value={sNotes}
                          onChange={(e) => setSNotes(e.target.value)}
                        />
                      </div>
                    </div>

                    <button type="submit" className="btn btn-primary w-full py-2 text-xs" disabled={sBusy}>
                      {sBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Save Medication Schedule
                    </button>
                  </form>
                )}

                {schedules.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500">
                    No dose schedules configured yet. Add a medicine schedule to automate guardian reminders.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {schedules.map((s) => (
                      <li
                        key={s.id}
                        className={`rounded-lg border p-3 text-xs ${
                          s.is_active ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50 opacity-70"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-sm text-navy">{s.medication_name}</span>
                              <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-medteal">
                                {s.category}
                              </span>
                              {s.dosage && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                                  {s.dosage}
                                </span>
                              )}
                              {s.route && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                                  {s.route}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-slate-500">Times (IST):</span>
                              {s.reminder_times.map((t) => (
                                <span
                                  key={t}
                                  className="rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800 border border-amber-200"
                                >
                                  {t}
                                </span>
                              ))}
                              {s.end_date && (
                                <span className="text-[10px] text-slate-500 ml-1">Until {s.end_date}</span>
                              )}
                            </div>
                            {s.notes && <p className="mt-1 text-slate-600">{s.notes}</p>}
                            {s.last_notified_slot && (
                              <p className="mt-1 text-[10px] text-slate-400">
                                Last automated reminder: {s.last_notified_slot} IST
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void toggleScheduleActive(s)}
                              className={`rounded border px-2 py-1 text-[10px] font-semibold ${
                                s.is_active
                                  ? "border-teal-300 bg-teal-50 text-medteal"
                                  : "border-slate-300 bg-white text-slate-500"
                              }`}
                            >
                              {s.is_active ? "Active" : "Paused"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteSchedule(s.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-alert"
                              title="Delete schedule"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* ===================================================== */}
            {/* TAB 3: NOTIFICATION LOG                                */}
            {/* ===================================================== */}
            {tab === "notifications" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-600">
                    Audit log of all dose given, dose due, and alert notifications sent to guardians.
                  </p>
                  <button
                    type="button"
                    onClick={() => void fetchAll()}
                    className="btn btn-outline py-1 px-2.5 text-xs"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                </div>

                {notifications.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500">
                    No notifications sent yet. Map a guardian and log a medicine or run a reminder check.
                  </p>
                ) : (
                  <ul className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {notifications.map((n) => {
                      const badge = EVENT_BADGE[n.event_type] ?? EVENT_BADGE.guardian_linked;
                      return (
                        <li key={n.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${badge.cls}`}>
                                {badge.label}
                              </span>
                              <span className="font-semibold text-navy">{n.title}</span>
                            </div>
                            <span className="font-mono text-[10px] text-slate-500">
                              {formatTimestamp(n.sent_at)}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-700 leading-relaxed">{n.message}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                            <span>To: <strong>{n.guardian_name || "Guardian"}</strong> {n.guardian_phone ? `(${n.guardian_phone})` : ""}</span>
                            <span>·</span>
                            <span className="uppercase font-semibold">{n.channel.replace("_", "-")}</span>
                            <span>·</span>
                            <span className={n.status === "failed" ? "text-alert font-bold" : "text-emerald-700 font-semibold"}>
                              {n.status.toUpperCase()}
                            </span>
                            {n.provider_response && <span>· {n.provider_response}</span>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
