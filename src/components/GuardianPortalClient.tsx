"use client";

import {
  AlarmClock,
  Bell,
  BellRing,
  CheckCheck,
  Download,
  FileCode2,
  KeyRound,
  Loader2,
  LockKeyhole,
  LogOut,
  Mail,
  MessageSquare,
  Phone,
  Pill,
  RefreshCw,
  ShieldAlert,
  ShieldX,
  Smartphone,
  Syringe,
  TriangleAlert,
  UserRound,
  Utensils,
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
    email_masked?: string | null;
    aadhaar_last4: string | null;
    preferred_channel: NotificationChannel;
  };
  unread_count: number;
  notifications: GuardianNotification[];
  schedules: MedicationSchedule[];
  medications: ClinicalRecord[];
  diet_logs?: ClinicalRecord[];
}

const EVENT_STYLE: Record<GuardianNotification["event_type"], { label: string; cls: string }> = {
  dose_given: { label: "Dose Given", cls: "bg-teal-50 text-medteal border-teal-200" },
  dose_due: { label: "Dose Due", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  dose_alert: { label: "Safety Alert", cls: "bg-red-50 text-alert border-red-200" },
  diet_logged: { label: "Meal / Diet", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  report_added: { label: "Report", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  guardian_linked: { label: "Connected", cls: "bg-slate-100 text-slate-700 border-slate-200" },
};

export default function GuardianPortalClient({ initialUhid = "" }: { initialUhid?: string }) {
  const [step, setStep] = useState<"checking" | "request" | "verify" | "unlocked">("checking");
  const [uhid, setUhid] = useState(initialUhid);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [otpChannel, setOtpChannel] = useState<"email" | "sms" | "whatsapp">("email");
  const [otp, setOtp] = useState("");
  const [sentDestination, setSentDestination] = useState("");

  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [data, setData] = useState<VerifiedPayload | null>(null);

  const loadSession = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const res = await fetch("/api/guardian/session", { cache: "no-store" });
      if (!res.ok) {
        if (!isRefresh) setStep("request");
        return false;
      }
      const payload = (await res.json()) as VerifiedPayload;
      setData(payload);
      setStep("unlocked");
      return true;
    } catch {
      if (!isRefresh) setStep("request");
      return false;
    } finally {
      if (isRefresh) setRefreshing(false);
    }
  }, []);

  // Restore active OTP session cookie on load
  useEffect(() => {
    void loadSession(false);
  }, [loadSession]);

  // Auto-refresh notification bar every 20s while unlocked
  useEffect(() => {
    if (step !== "unlocked") return;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void loadSession(true);
    }, 20000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadSession(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [step, loadSession]);

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setInfo(null);

    if (!phone.trim() && !email.trim()) {
      setError("Enter your registered phone number or email address.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/guardian/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uhid: uhid.trim(),
          phone_number: phone.trim() || undefined,
          email: email.trim() || undefined,
          otp_channel: otpChannel,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Could not send OTP.");

      setSentDestination(String(payload.destination ?? ""));
      setInfo(String(payload.message ?? "OTP sent."));
      setStep("verify");
      setOtp("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send OTP.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/guardian/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uhid: uhid.trim(),
          phone_number: phone.trim() || undefined,
          email: email.trim() || undefined,
          otp: otp.replace(/\D/g, ""),
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Invalid OTP.");

      await loadSession(false);
      setInfo(null);
      setOtp("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "OTP verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function markRead(notificationId?: string) {
    try {
      const res = await fetch("/api/guardian/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(notificationId ? { notification_id: notificationId } : {}),
      });
      if (res.ok) await loadSession(true);
    } catch {}
  }

  async function logout() {
    await fetch("/api/guardian/logout", { method: "POST" }).catch(() => {});
    setData(null);
    setPhone("");
    setEmail("");
    setOtp("");
    setError(null);
    setInfo(null);
    setStep("request");
  }

  if (step === "checking") {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center text-sm text-slate-500">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-medteal" />
        <p className="mt-2">Checking guardian session…</p>
      </main>
    );
  }

  // Unlocked Guardian Dashboard
  if (step === "unlocked" && data) {
    const hasAllergies = !!data.patient.allergies && !/^none/i.test(data.patient.allergies.trim());

    return (
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-6">
        <section className="card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-teal-50 text-medteal">
                <UserRound className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-medteal">
                  Guardian View · OTP Verified Session
                </p>
                <h1 className="truncate text-2xl font-bold text-navy">{data.patient.full_name}</h1>
                <p className="text-sm text-slate-600">
                  <span className="font-mono font-semibold text-navy">{data.patient.uhid}</span>
                  {data.patient.age != null ? ` · ${data.patient.age} yrs` : ""}
                  {data.patient.gender ? ` · ${data.patient.gender}` : ""}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Signed in as <strong className="text-slate-700">{data.guardian.full_name}</strong> ({data.guardian.relationship}) · {data.guardian.phone_masked}
                  {data.guardian.email_masked ? ` · ${data.guardian.email_masked}` : ""}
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
              <button type="button" onClick={() => void loadSession(true)} disabled={refreshing} className="btn btn-outline py-1.5 px-3 text-xs">
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                Refresh
              </button>
              <button type="button" onClick={() => void logout()} className="btn btn-outline py-1.5 px-3 text-xs text-slate-600">
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </section>

        {/* Notifications Inbox */}
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
              <BellRing className="h-4 w-4 text-medteal" />
              Notifications &amp; Reports
              {data.unread_count > 0 && (
                <span className="rounded-full bg-alert px-2 py-0.5 text-[11px] font-bold text-white">
                  {data.unread_count} new
                </span>
              )}
            </h2>
            {data.unread_count > 0 && (
              <button type="button" onClick={() => void markRead()} className="inline-flex items-center gap-1 text-xs font-semibold text-medteal hover:underline">
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="p-4">
            {data.notifications.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No notifications yet. You will see alerts here whenever medicine, diet, or reports are logged.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {data.notifications.map((n) => {
                  const badge = EVENT_STYLE[n.event_type] ?? EVENT_STYLE.guardian_linked;
                  const isUnread = n.status !== "read";
                  const pdfUrl = `/api/guardian/notifications/${encodeURIComponent(n.id)}/pdf`;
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
                          {isUnread && <span className="h-2 w-2 rounded-full bg-medteal" />}
                          <h3 className="text-sm font-semibold text-navy">{n.title}</h3>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">{formatTimestamp(n.sent_at)}</span>
                      </div>
                      {n.metadata?.reason && (
                        <p className="mt-1 text-xs font-medium text-medteal">Reason: {n.metadata.reason}</p>
                      )}
                      <p className="mt-1 text-sm text-slate-700 leading-relaxed">{n.message}</p>
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        {isUnread ? (
                          <button type="button" onClick={() => void markRead(n.id)} className="text-xs font-semibold text-medteal hover:underline">
                            Mark as read
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Read</span>
                        )}
                        <div className="flex items-center gap-2">
                          <a
                            href={`${pdfUrl}?format=html`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:border-medteal hover:text-medteal"
                          >
                            <FileCode2 className="h-3.5 w-3.5" /> View HTML
                          </a>
                          <a
                            href={pdfUrl}
                            className="inline-flex items-center gap-1 rounded border border-teal-300 bg-teal-50 px-2 py-1 text-xs font-semibold text-medteal hover:bg-teal-100"
                          >
                            <Download className="h-3.5 w-3.5" /> Download PDF
                          </a>
                        </div>
                      </div>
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
              <p className="py-6 text-center text-sm text-slate-500">No active schedules.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.schedules.map((s) => (
                  <li key={s.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex items-center gap-1.5">
                      {s.category === "injection" ? <Syringe className="h-4 w-4 text-medteal" /> : <Pill className="h-4 w-4 text-medteal" />}
                      <span className="font-semibold text-sm text-navy">{s.medication_name}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {s.reminder_times.map((t) => (
                        <span key={t} className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-800">
                          {t} IST
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Recent Medicines & Diet Logs */}
        <div className="grid gap-6 md:grid-cols-2">
          <section className="card">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
                <Bell className="h-4 w-4 text-medteal" />
                Recent Medicines
              </h2>
            </div>
            <div className="p-4">
              {data.medications.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">No medicines logged yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.medications.slice(0, 12).map((m) => (
                    <li key={m.id} className="py-2.5 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-navy">{m.title}</span>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">{formatTimestamp(m.created_at)}</span>
                      </div>
                      {m.ai_severity && m.ai_severity !== "none" && m.ai_alert && (
                        <p className="mt-1 inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 text-xs text-alert">
                          <ShieldAlert className="h-3 w-3 shrink-0" /> {m.ai_alert}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="card">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
                <Utensils className="h-4 w-4 text-medteal" />
                Recent Meals &amp; Diet
              </h2>
            </div>
            <div className="p-4">
              {!data.diet_logs || data.diet_logs.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">No meals logged yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.diet_logs.slice(0, 12).map((d) => {
                    const st = (d.details?.structured as Record<string, unknown>) || d.details || {};
                    const items = typeof st.items === "string" ? st.items : "";
                    const intake = typeof st.intake === "string" ? st.intake : "";
                    return (
                      <li key={d.id} className="py-2.5 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-navy">{d.title}</span>
                          <span className="font-mono text-[11px] text-slate-500 shrink-0">{formatTimestamp(d.created_at)}</span>
                        </div>
                        {(items || intake) && (
                          <p className="text-xs text-slate-600 mt-0.5">
                            {[items, intake ? `Intake: ${intake}` : ""].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      </main>
    );
  }

  // OTP Step 1 & Step 2 Verification Gate
  return (
    <main className="mx-auto max-w-md px-4 py-12">
      <div className="card p-6">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-medteal">
          {step === "verify" ? <KeyRound className="h-6 w-6" /> : <LockKeyhole className="h-6 w-6" />}
        </div>
        <h1 className="mt-4 text-xl font-bold text-navy">Guardian Portal — OTP Login</h1>
        <p className="mt-1 text-sm text-slate-600">
          {step === "verify"
            ? `Enter the 6-digit OTP sent to ${sentDestination || "your registered contact"}.`
            : "Verify with a one-time password (OTP) sent via Email, SMS, or WhatsApp."}
        </p>

        {step === "request" ? (
          <form onSubmit={handleRequestOtp} className="mt-5 space-y-3.5">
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
                <Phone className="h-3 w-3 text-medteal" /> Registered Contact Number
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
              <label className="label flex items-center gap-1" htmlFor="gp-email">
                <Mail className="h-3 w-3 text-medteal" /> Or Registered Email Address
              </label>
              <input
                id="gp-email"
                type="email"
                className="input"
                placeholder="guardian@gmail.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
              />
            </div>

            <div>
              <label className="label">Send 6-Digit OTP Via</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "email", label: "Email", icon: Mail },
                    { id: "sms", label: "SMS", icon: Smartphone },
                    { id: "whatsapp", label: "WhatsApp", icon: MessageSquare },
                  ] as const
                ).map((ch) => {
                  const Icon = ch.icon;
                  const active = otpChannel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setOtpChannel(ch.id)}
                      className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition ${
                        active
                          ? "border-medteal bg-teal-50 text-medteal"
                          : "border-slate-300 bg-white text-slate-600 hover:border-slate-400"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {ch.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-900">
                <ShieldX className="mt-0.5 h-4 w-4 shrink-0 text-alert" />
                {error}
              </p>
            )}

            <button type="submit" className="btn btn-primary w-full py-2.5" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Send 6-Digit OTP
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="mt-5 space-y-3.5">
            {info && (
              <p className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs font-medium text-teal-900">
                {info}
              </p>
            )}

            <div>
              <label className="label" htmlFor="gp-otp">6-Digit OTP Code *</label>
              <input
                id="gp-otp"
                className="input py-3 text-center font-mono text-2xl tracking-[0.4em]"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                maxLength={6}
                value={otp}
                onChange={(e) => {
                  setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
                  setError(null);
                }}
                autoFocus
                required
              />
            </div>

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-900">
                <ShieldX className="mt-0.5 h-4 w-4 shrink-0 text-alert" />
                {error}
              </p>
            )}

            <button type="submit" className="btn btn-primary w-full py-2.5" disabled={busy || otp.length !== 6}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Verify OTP &amp; Open Dashboard
            </button>

            <button
              type="button"
              onClick={() => {
                setStep("request");
                setError(null);
              }}
              className="btn btn-outline w-full py-2 text-xs"
            >
              Change Details / Resend OTP
            </button>
          </form>
        )}
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">
        Phone number alone cannot open patient data. A verified 6-digit OTP is required.
      </p>
    </main>
  );
}
