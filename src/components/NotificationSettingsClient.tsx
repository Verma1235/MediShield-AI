"use client";

import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquare,
  Save,
  Settings2,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import type { HospitalNotificationSettings, NotificationChannel } from "@/lib/types";

interface ProviderStatus {
  sms_configured: boolean;
  sms_provider: "fast2sms" | "none";
  whatsapp_configured: boolean;
  whatsapp_provider: "fast2sms" | "meta" | "none";
  email_configured: boolean;
  email_provider: "resend" | "smtp" | "none";
  webhook_configured: boolean;
  cron_configured: boolean;
}

export default function NotificationSettingsClient() {
  const toast = useToast();
  const [settings, setSettings] = useState<HospitalNotificationSettings | null>(null);
  const [providers, setProviders] = useState<ProviderStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/settings/notifications");
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not load settings.");
        setSettings(data.settings as HospitalNotificationSettings);
        setProviders(data.providers as ProviderStatus);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not load settings.");
      } finally {
        setLoading(false);
      }
    })();
  }, [toast]);

  function toggle(key: keyof HospitalNotificationSettings) {
    setSettings((prev) => (prev ? { ...prev, [key]: !prev[key] } : prev));
  }

  async function saveSettings() {
    if (!settings || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save settings.");
      setSettings(data.settings as HospitalNotificationSettings);
      setProviders(data.providers as ProviderStatus);
      toast.success("Notification settings saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed. Run migration 005 first.");
    } finally {
      setSaving(false);
    }
  }

  if (loading || !settings) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-8">
        <div className="card flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-medteal" />
          Loading hospital notification settings…
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-6">
      <div>
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy">
          <ArrowLeft className="h-4 w-4" />
          Back to dashboard
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-navy">
              <Settings2 className="h-6 w-6 text-medteal" />
              Notification Services &amp; Settings
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Control which delivery channels (SMS, WhatsApp, Email, In-App) and clinical events notify mapped guardians.
            </p>
          </div>
          <button type="button" onClick={() => void saveSettings()} disabled={saving} className="btn btn-primary">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Settings
          </button>
        </div>
      </div>

      {/* Section 1: Delivery Channels */}
      <section className="card p-5 space-y-4">
        <div className="border-b border-slate-200 pb-3">
          <h2 className="text-base font-semibold text-navy">Enabled Delivery Services</h2>
          <p className="text-xs text-slate-500">
            Turning a service OFF here automatically routes notifications to the In-App Guardian Portal only.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {[
            {
              key: "enable_sms" as const,
              title: "SMS (Fast2SMS Quick SMS)",
              desc: "Dispatches instant SMS and OTP codes to Indian 10-digit numbers.",
              icon: Smartphone,
              ready: providers?.sms_configured,
              badge: providers?.sms_provider === "fast2sms" ? "Fast2SMS Ready" : "Set FAST2SMS_API_KEY",
            },
            {
              key: "enable_whatsapp" as const,
              title: "WhatsApp (Fast2SMS / Meta)",
              desc: "Uses Fast2SMS WhatsApp API when message ID is set (Meta Cloud API fallback).",
              icon: MessageSquare,
              ready: providers?.whatsapp_configured,
              badge:
                providers?.whatsapp_provider === "fast2sms"
                  ? "Fast2SMS WA Ready"
                  : providers?.whatsapp_provider === "meta"
                  ? "Meta WA Ready"
                  : "Not configured",
            },
            {
              key: "enable_email" as const,
              title: "Email (HTML + PDF Attachment)",
              desc: "Sends styled HTML emails with attached A4 PDF clinical summary and OTP login.",
              icon: Mail,
              ready: providers?.email_configured,
              badge:
                providers?.email_provider === "resend"
                  ? "Resend Ready"
                  : providers?.email_provider === "smtp"
                  ? "SMTP Ready"
                  : "Not configured",
            },
            {
              key: "enable_in_app" as const,
              title: "In-App Guardian Portal",
              desc: "Always logs alerts inside the OTP-verified /guardian dashboard.",
              icon: Bell,
              ready: true,
              badge: "Built-in",
            },
          ].map((item) => {
            const Icon = item.icon;
            const enabled = Boolean(settings[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggle(item.key)}
                className={`rounded-xl border p-4 text-left transition ${
                  enabled
                    ? "border-teal-300 bg-teal-50/40"
                    : "border-slate-200 bg-slate-50 opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`h-4 w-4 ${enabled ? "text-medteal" : "text-slate-400"}`} />
                    <span className="font-bold text-sm text-navy">{item.title}</span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      enabled ? "bg-medteal text-white" : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {enabled ? "ON" : "OFF"}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">{item.desc}</p>
                <span
                  className={`mt-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    item.ready
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-amber-50 text-amber-800 border border-amber-200"
                  }`}
                >
                  {item.ready && <CheckCircle2 className="h-3 w-3" />}
                  {item.badge}
                </span>
              </button>
            );
          })}
        </div>

        <div className="pt-2 flex flex-wrap items-center gap-3">
          <label className="label mb-0" htmlFor="default-channel">
            Default Channel for New Guardians
          </label>
          <select
            id="default-channel"
            className="input w-48 py-1.5 text-xs"
            value={settings.default_guardian_channel}
            onChange={(e) =>
              setSettings({ ...settings, default_guardian_channel: e.target.value as NotificationChannel })
            }
          >
            <option value="in_app">In-App Portal</option>
            <option value="whatsapp">WhatsApp (+ Portal)</option>
            <option value="sms">SMS (+ Portal)</option>
            <option value="email">Email (+ Portal)</option>
            <option value="webhook">Webhook (+ Portal)</option>
          </select>
        </div>
      </section>

      {/* Section 2: Event Triggers */}
      <section className="card p-5 space-y-3">
        <div className="border-b border-slate-200 pb-3">
          <h2 className="text-base font-semibold text-navy">Automatic Event Triggers</h2>
          <p className="text-xs text-slate-500">
            Notifications fire only when BOTH the hospital setting below AND the individual guardian&apos;s toggle are ON.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {[
            { key: "notify_medicine" as const, title: "Medicine & Injection Given", desc: "Instant update with dosage, route, time, and staff name whenever medication is logged." },
            { key: "notify_diet" as const, title: "Meal / Diet Logged", desc: "Notify guardian immediately when meals, items served, and intake status are recorded." },
            { key: "notify_reminders" as const, title: "Scheduled Dose Due Reminders", desc: "Automated IST cron reminders sent before/at scheduled medicine times." },
            { key: "notify_reports" as const, title: "Blood Reports & ECG Uploads", desc: "Send lab/ECG summary tables (with abnormal highlights) as HTML/PDF." },
            { key: "notify_alerts" as const, title: "AI Safety Alerts & Overrides", desc: "Critical alerts when staff overrides a duplicate-dose or interaction warning." },
          ].map((ev) => {
            const checked = Boolean(settings[ev.key]);
            return (
              <label key={ev.key} className="flex cursor-pointer items-center justify-between gap-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-navy">{ev.title}</p>
                  <p className="text-xs text-slate-500">{ev.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(ev.key)}
                  className="h-4 w-4 accent-medteal shrink-0"
                />
              </label>
            );
          })}
        </div>
      </section>

      <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 text-xs text-teal-950 flex gap-2.5">
        <ShieldCheck className="h-4 w-4 text-medteal shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">Security &amp; OTP Access Active</p>
          <p className="mt-0.5 text-teal-900">
            Guardians cannot unlock <code>/guardian</code> with only a phone number. They must verify a 6-digit one-time
            password (OTP) sent via SMS (Fast2SMS Quick), WhatsApp, or Email, creating a signed 12-hour httpOnly session.
          </p>
        </div>
      </div>
    </main>
  );
}
