"use client";

import {
  AlarmClock,
  Bell,
  BellRing,
  CheckCheck,
  Loader2,
  LockKeyhole,
  LogOut,
  Phone,
  Pill,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Syringe,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatTimestamp } from "@/lib/format";
import type {
  ClinicalRecord,
  GuardianNotification,
  MedicationSchedule,
  NotificationChannel,
} from "@/lib/types";

interface VerifiedPayload {
  patient: {
    id: string;
    uhid: string;
    full_name: string;
    age: number | null;
    gender: string | null;
    allergies: string | null;
  };
  guardian: {
    id: string;
    full_name: string;
    relationship: string;
    phone_masked: string;
    aadhaar_last4: string | null;
    preferred_channel: NotificationChannel;
    notify_on_dose_given: boolean;
    notify_on_dose_due: boolean;
  };
  unread_count: number;
  notifications: GuardianNotification[];
  schedules: MedicationSchedule[];
  medications: ClinicalRecord[];
}

interface Credentials {
  uhid: string;
  phone_number: string;
  aadhaar_number: string;
}

const EVENT_STYLE: Record<GuardianNotification["event_type"], { label: string; cls: string }> = {
  dose_given: { label: "Dose Given", cls: "bg-teal-50 text-medteal border-teal-200" },
  dose_due: { label: "Dose Due", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  dose_alert: { label: "Safety Alert", cls: "bg-red-50 text-alert border-red-200" },
  guardian_linked: { label: "Connected", cls: "bg-slate-100 text-slate-700 border-slate-200" },
};

function formatAadhaarInput(value: string): string {
  return value
    .replace(/\D/g, "")
    .slice(0, 12)
    .replace(/(\d{4})(?=\d)/g, "$1 ");
}

export default function GuardianPortalClient({ initialUhid = "" }: { initialUhid?: string }) {
  const [uhid, setUhid] = useState(initialUhid);
  const [phone, setPhone] = useState("");
  const [aadhaar, setAadhaar] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<VerifiedPayload | null>(null);
  const [creds, setCreds] = useState<Credentials | null>(null);

  const verify = useCallback(async (nextCreds: Credentials, isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setBusy(true);
    setError(null);

    try {
      const res = await fetch("/api/guardian/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uhid: nextCreds.uhid.trim(),
          phone_number: nextCreds.phone_number.trim() || undefined,
          aadhaar_number: nextCreds.aadhaar_number.replace(/\D/g, "") || undefined,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Verification failed.");

      setData(payload as VerifiedPayload);
      setCreds(nextCreds);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
      setRefreshing(false);
    }
  }, []);

  // Keep Guardian Portal notification bar fresh automatically while open.
  const isUnlocked = data !== null;
  useEffect(() => {
    if (!creds || !isUnlocked) return;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void verify(creds, true);
      }
    }, 20000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void verify(creds, true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [creds, isUnlocked, verify]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!phone.trim() && !aadhaar.replace(/\D/g, "")) {
      setError("Enter your registered contact number or optional linked Aadhaar number.");
      return;
    }
    void verify({ uhid, phone_number: phone, aadhaar_number: aadhaar });
  }

  async function markRead(notificationId?: string) {
    if (!creds || !data) return;
    try {
      const res = await fetch("/api/guardian/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uhid: creds.uhid,
          phone_number: creds.phone_number || undefined,
          aadhaar_number: creds.aadhaar_number.replace(/\D/g, "") || undefined,
          ...(notificationId ? { notification_id: notificationId } : {}),
        }),
      });
      if (!res.ok) return;
      await verify(creds, true);
    } catch {
      // silent retry on next refresh
    }
  }

  function signOutView() {
    setData(null);
    setCreds(null);
    setPhone("");
    setAadhaar("");
    setError(null);
  }

  // Unlocked Guardian View
  if (data) {
    const hasAllergies =
      !!data.patient.allergies && !/^none/i.test(data.patient.allergies.trim());

    return (
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-6">
        {/* Patient & Guardian Header */}
        <section className="card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-teal-50 text-medteal">
                <UserRound className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-medteal">
                  Guardian View · Read-Only
                </p>
                <h1 className="truncate text-2xl font-bold text-navy">{data.patient.full_name}</h1>
                <p className="text-sm text-slate-600">
                  <span className="font-mono font-semibold text-navy">{data.patient.uhid}</span>
                  {data.patient.age != null ? ` · ${data.patient.age} yrs` : ""}
                  {data.patient.gender ? ` · ${data.patient.gender}` : ""}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Logged in as <strong className="text-slate-700">{data.guardian.full_name}</strong> ({data.guardian.relationship}) · {data.guardian.phone_masked}
                </p>
                {hasAllergies && (
                  <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">
                    <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
                    Allergies: {data.patient.allergies}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => creds && void verify(creds, true)}
                disabled={refreshing}
                className="btn btn-outline py-1.5 px-3 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={signOutView}
                className="btn btn-outline py-1.5 px-3 text-xs text-slate-600"
              >
                <LogOut className="h-3.5 w-3.5" />
                Exit
              </button>
            </div>
          </div>
        </section>

        {/* Notifications Inbox */}
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
              <BellRing className="h-4 w-4 text-medteal" />
              Medication Alerts &amp; Notifications
              {data.unread_count > 0 && (
                <span className="rounded-full bg-alert px-2 py-0.5 text-[11px] font-bold text-white">
                  {data.unread_count} new
                </span>
              )}
            </h2>
            {data.unread_count > 0 && (
              <button
                type="button"
                onClick={() => void markRead()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-medteal hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="p-4">
            {data.notifications.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No notifications yet. You will see alerts here whenever a medicine is given or due.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {data.notifications.map((n) => {
                  const badge = EVENT_STYLE[n.event_type] ?? EVENT_STYLE.guardian_linked;
                  const isUnread = n.status !== "read";
                  return (
                    <li
                      key={n.id}
                      className={`rounded-lg border p-3.5 transition ${
                        n.event_type === "dose_alert"
                          ? "border-red-300 bg-red-50/40"
                          : isUnread
                          ? "border-teal-300 bg-teal-50/30"
                          : "border-slate-200 bg-white"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {isUnread && (
                            <span className="h-2 w-2 rounded-full bg-medteal" title="Unread" />
                          )}
                          <h3 className="text-sm font-semibold text-navy">{n.title}</h3>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatTimestamp(n.sent_at)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">{n.message}</p>
                      {isUnread && (
                        <button
                          type="button"
                          onClick={() => void markRead(n.id)}
                          className="mt-2 text-xs font-semibold text-medteal hover:underline"
                        >
                          Mark as read
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Active Medication Schedule */}
        <section className="card">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
              <AlarmClock className="h-4 w-4 text-medteal" />
              Scheduled Medicine Timings (IST)
            </h2>
          </div>
          <div className="p-4">
            {data.schedules.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No active medication schedules set by the hospital.
              </p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.schedules.map((s) => (
                  <li key={s.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex items-center gap-1.5">
                      {s.category === "injection" ? (
                        <Syringe className="h-4 w-4 text-medteal shrink-0" />
                      ) : (
                        <Pill className="h-4 w-4 text-medteal shrink-0" />
                      )}
                      <span className="font-semibold text-sm text-navy">{s.medication_name}</span>
                    </div>
                    {(s.dosage || s.route || s.frequency_label) && (
                      <p className="mt-1 text-xs text-slate-600">
                        {[s.dosage, s.route, s.frequency_label].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {s.reminder_times.map((t) => (
                        <span
                          key={t}
                          className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-800"
                        >
                          {t} IST
                        </span>
                      ))}
                    </div>
                    {s.notes && <p className="mt-1.5 text-xs text-slate-600">{s.notes}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Recent Administered Medicines */}
        <section className="card">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
              <Bell className="h-4 w-4 text-medteal" />
              Recent Medicines &amp; Injections Given
            </h2>
          </div>
          <div className="p-4">
            {data.medications.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No medicines or injections recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.medications.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {m.category === "injection" ? (
                        <Syringe className="mt-0.5 h-4 w-4 shrink-0 text-medteal" />
                      ) : (
                        <Pill className="mt-0.5 h-4 w-4 shrink-0 text-medteal" />
                      )}
                      <div className="min-w-0">
                        <p className="font-semibold text-navy">{m.title}</p>
                        <p className="text-xs text-slate-500">
                          Logged by {m.recorded_by || "Ward Staff"}
                        </p>
                        {m.ai_severity && m.ai_severity !== "none" && m.ai_alert && (
                          <p className="mt-1 inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-alert">
                            <ShieldAlert className="h-3 w-3 shrink-0" />
                            {m.ai_alert}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-600 shrink-0">
                      {formatTimestamp(m.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
    );
  }

  // Verification Gate
  return (
    <main className="mx-auto max-w-md px-4 py-12">
      <div className="card p-6">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-medteal">
          <LockKeyhole className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-navy">Guardian Notification Portal</h1>
        <p className="mt-1 text-sm text-slate-600">
          Enter the patient&apos;s UHID and your registered contact number (or optional linked Aadhaar)
          to view medicine alerts and upcoming dose timings.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div>
            <label className="label" htmlFor="gp-uhid">Patient UHID *</label>
            <input
              id="gp-uhid"
              className="input font-mono uppercase tracking-wider"
              placeholder="MS-2026-1042"
              value={uhid}
              onChange={(e) => {
                setUhid(e.target.value.toUpperCase());
                setError(null);
              }}
              required
            />
          </div>

          <div>
            <label className="label flex items-center gap-1" htmlFor="gp-phone">
              <Phone className="h-3 w-3 text-medteal" />
              Registered Contact Number
            </label>
            <input
              id="gp-phone"
              className="input font-mono"
              inputMode="tel"
              placeholder="9876543210"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setError(null);
              }}
            />
          </div>

          <div>
            <label className="label flex items-center gap-1" htmlFor="gp-aadhaar">
              <ShieldCheck className="h-3 w-3 text-medteal" />
              Or Linked Aadhaar Number (Optional)
            </label>
            <input
              id="gp-aadhaar"
              className="input font-mono tracking-wider"
              inputMode="numeric"
              autoComplete="off"
              placeholder="1234 5678 9012"
              value={aadhaar}
              onChange={(e) => {
                setAadhaar(formatAadhaarInput(e.target.value));
                setError(null);
              }}
            />
          </div>

          {error && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-900"
            >
              <ShieldX className="mt-0.5 h-4 w-4 shrink-0 text-alert" />
              {error}
            </p>
          )}

          <button type="submit" className="btn btn-primary w-full py-2.5" disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Verify &amp; View Notifications
          </button>
        </form>
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">
        No patient data is shown until your guardian mapping is verified.
      </p>
    </main>
  );
}
