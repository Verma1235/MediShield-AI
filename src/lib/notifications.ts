import "server-only";
import { createHmac } from "crypto";
import { getAppBaseUrl } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";
import { getIstNow, isTimeSlotDue } from "@/lib/guardian";
import { createServiceClient } from "@/lib/supabase/server";
import {
  GUARDIAN_COLUMNS,
  type ClinicalRecord,
  type MedicationSchedule,
  type NotificationChannel,
  type NotificationEventType,
  type Patient,
  type PatientGuardian,
} from "@/lib/types";

interface DeliveryPayload {
  patient_id: string;
  patient_uhid: string;
  patient_name: string;
  guardian_id: string;
  guardian_name: string;
  guardian_phone: string;
  guardian_email?: string | null;
  event_type: NotificationEventType;
  title: string;
  message: string;
  sent_at: string;
  base_url?: string;
}

interface DeliveryOutcome {
  channel: NotificationChannel;
  status: "sent" | "failed";
  provider_response: string;
}

export interface NotificationProviderStatus {
  sms_configured: boolean;
  whatsapp_configured: boolean;
  whatsapp_provider: "meta" | "twilio" | "none";
  whatsapp_template_configured: boolean;
  email_configured: boolean;
  webhook_configured: boolean;
  cron_configured: boolean;
}

/** Returns boolean configuration flags only — never exposes secret values. */
export function getNotificationProviderStatus(): NotificationProviderStatus {
  const sid = !!process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = !!process.env.TWILIO_AUTH_TOKEN?.trim();
  const smsFrom = !!process.env.TWILIO_SMS_FROM?.trim();
  const waFrom = !!process.env.TWILIO_WHATSAPP_FROM?.trim();
  const metaWaConfigured = !!(
    process.env.META_WA_TOKEN?.trim() && process.env.META_WA_PHONE_NUMBER_ID?.trim()
  );
  const twilioWaConfigured = sid && token && waFrom;
  const resendConfigured = !!process.env.RESEND_API_KEY?.trim();
  const smtpConfigured = !!(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
  return {
    sms_configured: sid && token && smsFrom,
    whatsapp_configured: metaWaConfigured || twilioWaConfigured,
    whatsapp_provider: metaWaConfigured ? "meta" : twilioWaConfigured ? "twilio" : "none",
    whatsapp_template_configured: metaWaConfigured
      ? !!process.env.META_WA_TEMPLATE_NAME?.trim()
      : !!process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim(),
    email_configured: resendConfigured || smtpConfigured,
    webhook_configured: !!process.env.GUARDIAN_WEBHOOK_URL?.trim(),
    cron_configured: !!process.env.CRON_SECRET?.trim(),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPortalUrl(uhid: string, baseUrl?: string): string {
  const appUrl = (baseUrl || getAppBaseUrl()).trim().replace(/\/+$/, "");
  if (!appUrl) return "";
  return `${appUrl}/guardian?uhid=${encodeURIComponent(uhid)}`;
}

function buildEmailHtml(payload: DeliveryPayload): string {
  const isAlert = payload.event_type === "dose_alert";
  const accent = isAlert ? "#DC2626" : "#0F766E";
  const badgeLabel =
    payload.event_type === "dose_alert"
      ? "SAFETY ALERT"
      : payload.event_type === "dose_due"
      ? "DOSE REMINDER"
      : payload.event_type === "dose_given"
      ? "DOSE ADMINISTERED"
      : "GUARDIAN CONNECTED";

  const portalLink = buildPortalUrl(payload.patient_uhid, payload.base_url);

  return `<!DOCTYPE html>
<html>
  <body style="font-family: Arial, sans-serif; background:#F8FAFC; color:#0F172A; margin:0; padding:24px;">
    <div style="max-width:560px; margin:0 auto; background:#FFFFFF; border:1px solid #E2E8F0; border-radius:12px; overflow:hidden;">
      <div style="background:${accent}; color:#FFFFFF; padding:16px 20px;">
        <div style="font-size:11px; font-weight:bold; letter-spacing:1px; opacity:0.9;">MEDISHIELD AI · ${badgeLabel}</div>
        <h2 style="margin:6px 0 0; font-size:18px; line-height:1.3;">${escapeHtml(payload.title)}</h2>
      </div>
      <div style="padding:20px;">
        <p style="margin:0 0 12px; font-size:14px; color:#334155;">Hello <strong>${escapeHtml(payload.guardian_name)}</strong>,</p>
        <p style="margin:0 0 16px; font-size:14px; line-height:1.6; color:#0F172A;">${escapeHtml(payload.message)}</p>
        <div style="background:#F1F5F9; border-radius:8px; padding:12px 14px; font-size:12px; color:#334155; line-height:1.6;">
          <strong>Patient:</strong> ${escapeHtml(payload.patient_name)}<br/>
          <strong>Patient UHID:</strong> <span style="font-family:monospace; font-weight:bold;">${escapeHtml(payload.patient_uhid)}</span><br/>
          <strong>Time (IST):</strong> ${escapeHtml(formatTimestamp(payload.sent_at))}
        </div>
        <div style="margin-top:16px; background:#F0FDFA; border:1px solid #99F6E4; border-radius:8px; padding:14px; font-size:13px; color:#134E4A; line-height:1.6;">
          <div style="font-weight:bold; margin-bottom:6px; color:#0F766E;">How to Access Guardian Portal (View All Alerts &amp; Schedule)</div>
          <div>1. Open the Guardian Portal: ${
            portalLink
              ? `<a href="${portalLink}" style="color:#0F766E; font-weight:bold; word-break:break-all;">${escapeHtml(portalLink)}</a>`
              : `<strong>/guardian</strong>`
          }</div>
          <div>2. Enter <strong>Patient UHID:</strong> <span style="font-family:monospace; font-weight:bold;">${escapeHtml(payload.patient_uhid)}</span></div>
          <div>3. Enter your <strong>Registered Contact Number:</strong> <span style="font-family:monospace; font-weight:bold;">${escapeHtml(payload.guardian_phone)}</span> (or your optional linked Aadhaar)</div>
          ${
            portalLink
              ? `<p style="margin:12px 0 0;"><a href="${portalLink}" style="display:inline-block; background:#0F766E; color:#FFFFFF; text-decoration:none; padding:10px 18px; border-radius:8px; font-size:13px; font-weight:bold;">Open Guardian Portal</a></p>`
              : ""
          }
        </div>
      </div>
      <div style="border-top:1px solid #E2E8F0; padding:12px 20px; font-size:11px; color:#64748B;">
        Automated notification from MediShield AI Clinical Safety System. Do not share patient UHID publicly.
      </div>
    </div>
  </body>
</html>`;
}

function formatTwilioWhatsAppAddress(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("whatsapp:") ? trimmed : `whatsapp:${trimmed}`;
}

/**
 * Delivers a notification via an optional external provider (Webhook / Twilio SMS / WhatsApp).
 * If no external provider env vars are configured, gracefully logs as "in_app" so the
 * Guardian Portal (/guardian) receives every notification with zero setup blockers.
 */
async function deliverExternal(
  preferredChannel: NotificationChannel,
  payload: DeliveryPayload
): Promise<DeliveryOutcome> {
  // 1. Generic Webhook (supports custom SMS/WhatsApp/Push gateways, n8n, Zapier, etc.)
  const webhookUrl = process.env.GUARDIAN_WEBHOOK_URL?.trim();
  if (webhookUrl && (preferredChannel === "webhook" || preferredChannel === "sms" || preferredChannel === "whatsapp")) {
    try {
      const body = JSON.stringify({ ...payload, preferred_channel: preferredChannel });
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const secret = process.env.GUARDIAN_WEBHOOK_SECRET?.trim();
      if (secret) {
        headers["X-MediShield-Signature"] = createHmac("sha256", secret).update(body).digest("hex");
      }
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return {
          channel: "webhook",
          status: "failed",
          provider_response: `Webhook returned HTTP ${res.status}`,
        };
      }
      return {
        channel: "webhook",
        status: "sent",
        provider_response: `Delivered via webhook (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        channel: "webhook",
        status: "failed",
        provider_response: err instanceof Error ? err.message : "Webhook delivery failed",
      };
    }
  }

  // 2. Email delivery (Resend REST API or SMTP / Gmail App Password via nodemailer)
  if (preferredChannel === "email") {
    const recipient = payload.guardian_email?.trim();
    if (!recipient) {
      return {
        channel: "email",
        status: "failed",
        provider_response: "Guardian does not have an email address mapped.",
      };
    }

    const portalLink = buildPortalUrl(payload.patient_uhid, payload.base_url);
    const html = buildEmailHtml(payload);
    const text = [
      payload.title,
      "",
      `Hello ${payload.guardian_name},`,
      "",
      payload.message,
      "",
      `Patient: ${payload.patient_name}`,
      `Patient UHID: ${payload.patient_uhid}`,
      `Time (IST): ${formatTimestamp(payload.sent_at)}`,
      "",
      "--- How to Access Guardian Portal ---",
      `1. Open: ${portalLink || "/guardian"}`,
      `2. Enter Patient UHID: ${payload.patient_uhid}`,
      `3. Enter your registered contact number: ${payload.guardian_phone} (or optional linked Aadhaar)`,
      "",
      "— MediShield AI",
    ].join("\n");

    // 2a. Resend REST API (if RESEND_API_KEY is set)
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey) {
      const from = process.env.EMAIL_FROM?.trim() || "MediShield AI <onboarding@resend.dev>";
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [recipient],
            subject: payload.title,
            html,
            text,
          }),
          signal: AbortSignal.timeout(8000),
        });
        const rawText = await res.text().catch(() => "");
        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
        } catch {
          parsed = null;
        }
        if (!res.ok) {
          const msg =
            typeof parsed?.message === "string"
              ? parsed.message
              : rawText.slice(0, 160) || "Resend delivery failed";
          return {
            channel: "email",
            status: "failed",
            provider_response: `Resend HTTP ${res.status}: ${msg}`,
          };
        }
        const emailId = typeof parsed?.id === "string" ? parsed.id : "accepted";
        return {
          channel: "email",
          status: "sent",
          provider_response: `Email sent via Resend (ID: ${emailId})`,
        };
      } catch (err) {
        return {
          channel: "email",
          status: "failed",
          provider_response: err instanceof Error ? err.message : "Resend request failed",
        };
      }
    }

    // 2b. SMTP / Gmail App Password via nodemailer
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    if (smtpUser && smtpPass) {
      const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
      const port = Number(process.env.SMTP_PORT?.trim() || 465);
      const secure = port === 465;
      const from = process.env.EMAIL_FROM?.trim() || `MediShield AI <${smtpUser}>`;

      try {
        const nodemailer = await import("nodemailer");
        const transporter = nodemailer.default.createTransport({
          host,
          port,
          secure,
          auth: { user: smtpUser, pass: smtpPass },
        });
        const info = await transporter.sendMail({
          from,
          to: recipient,
          subject: payload.title,
          text,
          html,
        });
        return {
          channel: "email",
          status: "sent",
          provider_response: `Email sent via SMTP (ID: ${info.messageId || "accepted"})`,
        };
      } catch (err) {
        return {
          channel: "email",
          status: "failed",
          provider_response: err instanceof Error ? err.message : "SMTP email failed",
        };
      }
    }

    return {
      channel: "in_app",
      status: "sent",
      provider_response: "Logged in Guardian Portal (email provider not configured)",
    };
  }

  // 2.5 Official Meta WhatsApp Cloud API (free tier, serverless-compatible, zero ban risk)
  const metaToken = process.env.META_WA_TOKEN?.trim();
  const metaPhoneId = process.env.META_WA_PHONE_NUMBER_ID?.trim();
  if (preferredChannel === "whatsapp" && metaToken && metaPhoneId) {
    const recipientDigits = payload.guardian_phone.replace(/\D/g, "");
    const templateName = process.env.META_WA_TEMPLATE_NAME?.trim() || "";
    const templateLang = process.env.META_WA_TEMPLATE_LANG?.trim() || "en_US";
    const apiVersion = process.env.META_WA_API_VERSION?.trim() || "v21.0";
    const portalUrl = buildPortalUrl(payload.patient_uhid, payload.base_url);

    const requestBody: Record<string, unknown> = {
      messaging_product: "whatsapp",
      to: recipientDigits,
    };

    if (templateName) {
      // Meta's default starter template "hello_world" takes no body parameters.
      if (templateName === "hello_world") {
        requestBody.type = "template";
        requestBody.template = {
          name: "hello_world",
          language: { code: templateLang },
        };
      } else {
        requestBody.type = "template";
        requestBody.template = {
          name: templateName,
          language: { code: templateLang },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: payload.title.slice(0, 200) },
                {
                  type: "text",
                  text: (
                    payload.message +
                    (portalUrl ? ` | Portal: ${portalUrl}` : "")
                  ).slice(0, 900),
                },
              ],
            },
          ],
        };
      }
    } else {
      // Freeform text (requires active 24h customer-service window with the recipient)
      const lines = [
        `*${payload.title}*`,
        "",
        payload.message,
        "",
        `Patient UHID: ${payload.patient_uhid}`,
      ];
      if (portalUrl) lines.push(`Portal: ${portalUrl}`);
      lines.push("", "— MediShield AI");

      requestBody.type = "text";
      requestBody.text = { preview_url: !!portalUrl, body: lines.join("\n") };
    }

    try {
      const res = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${encodeURIComponent(metaPhoneId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${metaToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(8000),
        }
      );

      const rawText = await res.text().catch(() => "");
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        const errObj =
          parsed?.error && typeof parsed.error === "object"
            ? (parsed.error as Record<string, unknown>)
            : null;
        const code = errObj?.code ? ` [code ${String(errObj.code)}]` : "";
        const msg =
          typeof errObj?.message === "string"
            ? errObj.message
            : rawText.slice(0, 180) || "Meta WhatsApp Cloud API error";
        const hint =
          String(errObj?.code) === "131030"
            ? " (Add this recipient number to Allowed list in Meta App > WhatsApp > API Setup, or complete Business Verification.)"
            : String(errObj?.code) === "131047"
            ? " (Outside 24h session — set META_WA_TEMPLATE_NAME to an approved template.)"
            : "";
        return {
          channel: "whatsapp",
          status: "failed",
          provider_response: `Meta WhatsApp HTTP ${res.status}${code}: ${msg}${hint}`,
        };
      }

      const messages = Array.isArray(parsed?.messages)
        ? (parsed!.messages as Record<string, unknown>[])
        : [];
      const waId = typeof messages[0]?.id === "string" ? messages[0].id : "accepted";
      return {
        channel: "whatsapp",
        status: "sent",
        provider_response: `Meta WhatsApp sent${templateName ? ` [template: ${templateName}]` : ""} (ID: ${waId})`,
      };
    } catch (err) {
      return {
        channel: "whatsapp",
        status: "failed",
        provider_response: err instanceof Error ? err.message : "Meta WhatsApp request failed",
      };
    }
  }

  // 3. Twilio SMS / WhatsApp
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const smsFrom = process.env.TWILIO_SMS_FROM?.trim();
  const waFrom = process.env.TWILIO_WHATSAPP_FROM?.trim();

  if (sid && authToken && ((preferredChannel === "sms" && smsFrom) || (preferredChannel === "whatsapp" && waFrom))) {
    try {
      const isWa = preferredChannel === "whatsapp";
      const from = isWa ? formatTwilioWhatsAppAddress(waFrom!) : smsFrom!;
      const to = isWa ? formatTwilioWhatsAppAddress(payload.guardian_phone) : payload.guardian_phone;
      const contentSid = isWa ? process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim() : "";

      const form = new URLSearchParams({
        From: from,
        To: to,
      });

      if (isWa && contentSid) {
        // Twilio Content API template mode (required outside 24h window / on accounts enforcing ContentSid)
        // Variables {{1}} = title/date summary, {{2}} = details/message
        form.set("ContentSid", contentSid);
        form.set(
          "ContentVariables",
          JSON.stringify({
            "1": payload.title.slice(0, 120),
            "2": payload.message.slice(0, 900),
          })
        );
      } else {
        const bodyText = isWa
          ? `*${payload.title}*\n\n${payload.message}\n\n— MediShield AI`
          : `${payload.title}\n${payload.message} — MediShield AI`;
        form.set("Body", bodyText);
      }
      const auth = Buffer.from(`${sid}:${authToken}`).toString("base64");
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8000),
        }
      );

      const rawText = await res.text().catch(() => "");
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        const codeNum = parsed?.code ? String(parsed.code) : "";
        const code = codeNum ? ` [code ${codeNum}]` : "";
        const msg =
          typeof parsed?.message === "string"
            ? parsed.message
            : rawText.slice(0, 160) || "Unknown Twilio error";
        const hint =
          codeNum === "21654"
            ? " (Set TWILIO_WHATSAPP_CONTENT_SID=HX... in .env.local, or ensure guardian sent the Sandbox 'join <code>' message within 24h.)"
            : "";
        return {
          channel: preferredChannel,
          status: "failed",
          provider_response: `Twilio ${isWa ? "WhatsApp" : "SMS"} HTTP ${res.status}${code}: ${msg}${hint}`,
        };
      }

      const messageSid = typeof parsed?.sid === "string" ? parsed.sid : "accepted";
      const twilioStatus = typeof parsed?.status === "string" ? parsed.status : "queued";
      return {
        channel: preferredChannel,
        status: "sent",
        provider_response: `Twilio ${isWa ? "WhatsApp" : "SMS"} ${twilioStatus} (SID: ${messageSid})`,
      };
    } catch (err) {
      return {
        channel: preferredChannel,
        status: "failed",
        provider_response: err instanceof Error ? err.message : "Twilio request failed",
      };
    }
  }

  // 3. Default zero-config mode: delivered directly to Guardian Portal inbox
  return {
    channel: "in_app",
    status: "sent",
    provider_response:
      preferredChannel === "in_app"
        ? "Delivered to Guardian Portal"
        : `Logged in Guardian Portal (${preferredChannel} provider not configured)`,
  };
}

function buildRecordDoseMessage(record: ClinicalRecord, patient: Patient): {
  eventType: NotificationEventType;
  title: string;
  message: string;
} {
  const details = (record.details || {}) as Record<string, unknown>;
  const structured =
    details.structured && typeof details.structured === "object" && !Array.isArray(details.structured)
      ? (details.structured as Record<string, unknown>)
      : details;

  const dosage = typeof structured.dosage === "string" && structured.dosage.trim() ? structured.dosage.trim() : null;
  const route = typeof structured.route === "string" && structured.route.trim() ? structured.route.trim() : null;
  const kind = record.category === "injection" ? "Injection" : "Medicine";
  const hasAlert = !!record.ai_severity && record.ai_severity !== "none" && !!record.ai_alert;
  const meta = [dosage, route].filter(Boolean).join(" · ");
  const timeStr = formatTimestamp(record.created_at);

  if (hasAlert) {
    return {
      eventType: "dose_alert",
      title: `Safety Alert: ${record.title} (${patient.full_name})`,
      message: `${kind} "${record.title}"${meta ? ` (${meta})` : ""} was logged for ${patient.full_name} (${patient.uhid}) at ${timeStr} IST by ${record.recorded_by || "Ward Staff"} with a safety alert: ${record.ai_alert}`,
    };
  }

  return {
    eventType: "dose_given",
    title: `${kind} Given: ${record.title}`,
    message: `${patient.full_name} (${patient.uhid}) received ${record.title}${meta ? ` (${meta})` : ""} at ${timeStr} IST. Logged by ${record.recorded_by || "Ward Staff"}.`,
  };
}

/**
 * Non-blocking hook called after a clinical record is created.
 * Notifies active opted-in guardians whenever a medicine or injection is given.
 */
export async function notifyGuardiansOfRecord(
  record: ClinicalRecord,
  patient: Pick<Patient, "id" | "uhid" | "full_name"> & Partial<Patient>,
  baseUrl?: string
): Promise<number> {
  if (record.category !== "injection" && record.category !== "medicine") return 0;

  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("patient_guardians")
      .select(GUARDIAN_COLUMNS)
      .eq("patient_id", patient.id)
      .eq("is_active", true)
      .eq("notify_on_dose_given", true);

    if (error || !data || data.length === 0) return 0;
    const guardians = data as unknown as PatientGuardian[];
    const { eventType, title, message } = buildRecordDoseMessage(record, patient as Patient);
    const nowIso = new Date().toISOString();

    let sentCount = 0;
    for (const g of guardians) {
      const outcome = await deliverExternal(g.preferred_channel, {
        patient_id: patient.id,
        patient_uhid: patient.uhid,
        patient_name: patient.full_name,
        guardian_id: g.id,
        guardian_name: g.full_name,
        guardian_phone: g.phone_number,
        guardian_email: g.email,
        event_type: eventType,
        title,
        message,
        sent_at: nowIso,
        base_url: baseUrl,
      });

      const { error: insertErr } = await db.from("guardian_notifications").insert({
        patient_id: patient.id,
        guardian_id: g.id,
        record_id: record.id,
        event_type: eventType,
        channel: outcome.channel,
        title,
        message,
        status: outcome.status,
        provider_response: outcome.provider_response,
        sent_at: nowIso,
      });

      if (insertErr) {
        console.error("[notifications] notifyGuardiansOfRecord DB insert failed:", insertErr.message);
      } else {
        sentCount++;
      }
    }
    return sentCount;
  } catch (err) {
    console.warn("[notifications] notifyGuardiansOfRecord failed:", err);
    return 0;
  }
}

/** Sends a welcome confirmation when a guardian is newly mapped to a patient. */
export async function notifyGuardianLinked(
  guardian: PatientGuardian,
  patient: Pick<Patient, "id" | "uhid" | "full_name">,
  baseUrl?: string
): Promise<void> {
  try {
    const db = createServiceClient();
    const nowIso = new Date().toISOString();
    const title = `Linked as Guardian for ${patient.full_name}`;
    const message = `You (${guardian.full_name}, ${guardian.relationship}) are now mapped as a guardian for ${patient.full_name} (UHID: ${patient.uhid}). You will receive medication administration alerts and scheduled dose reminders here.`;

    const outcome = await deliverExternal(guardian.preferred_channel, {
      patient_id: patient.id,
      patient_uhid: patient.uhid,
      patient_name: patient.full_name,
      guardian_id: guardian.id,
      guardian_name: guardian.full_name,
      guardian_phone: guardian.phone_number,
      guardian_email: guardian.email,
      event_type: "guardian_linked",
      title,
      message,
      sent_at: nowIso,
      base_url: baseUrl,
    });

    const { error: insertErr } = await db.from("guardian_notifications").insert({
      patient_id: patient.id,
      guardian_id: guardian.id,
      event_type: "guardian_linked",
      channel: outcome.channel,
      title,
      message,
      status: outcome.status,
      provider_response: outcome.provider_response,
      sent_at: nowIso,
    });
    if (insertErr) {
      console.error("[notifications] notifyGuardianLinked DB insert failed:", insertErr.message);
    }
  } catch (err) {
    console.warn("[notifications] notifyGuardianLinked failed:", err);
  }
}

/** Sends a one-click test notification (SMS / WhatsApp / Webhook / In-App) to a specific guardian. */
export async function sendTestGuardianNotification(options: {
  guardian: PatientGuardian;
  patient: Pick<Patient, "id" | "uhid" | "full_name">;
  channel?: NotificationChannel;
  baseUrl?: string;
}): Promise<{
  channel: NotificationChannel;
  status: "sent" | "failed";
  provider_response: string;
}> {
  const { guardian, patient } = options;
  const targetChannel = options.channel ?? guardian.preferred_channel;
  const nowIso = new Date().toISOString();
  const title = `MediShield Test Alert (${patient.full_name})`;
  const message = `Hi ${guardian.full_name}, this is a test notification confirming you are linked to ${patient.full_name} (UHID: ${patient.uhid}) for medicine given & dose reminder alerts.`;

  const outcome = await deliverExternal(targetChannel, {
    patient_id: patient.id,
    patient_uhid: patient.uhid,
    patient_name: patient.full_name,
    guardian_id: guardian.id,
    guardian_name: guardian.full_name,
    guardian_phone: guardian.phone_number,
    guardian_email: guardian.email,
    event_type: "guardian_linked",
    title,
    message,
    sent_at: nowIso,
    base_url: options.baseUrl,
  });

  const { error: insertErr } = await createServiceClient().from("guardian_notifications").insert({
    patient_id: patient.id,
    guardian_id: guardian.id,
    event_type: "guardian_linked",
    channel: outcome.channel,
    title,
    message,
    status: outcome.status,
    provider_response: outcome.provider_response,
    sent_at: nowIso,
  });

  if (insertErr) {
    console.error("[notifications] sendTestGuardianNotification DB insert failed:", insertErr.message);
    return {
      ...outcome,
      provider_response: `${outcome.provider_response} (Warning: failed to log in DB: ${insertErr.message})`,
    };
  }

  return outcome;
}

export interface ReminderDispatchSummary {
  checked_at_ist: string;
  schedules_checked: number;
  due_slots_found: number;
  notifications_sent: number;
  duplicates_skipped: number;
}

/**
 * Automated medication reminder dispatcher.
 * Scans active medication_schedules for today (IST) and sends idempotent dose_due
 * notifications to opted-in guardians for any reminder_time within +/- windowMinutes.
 */
export async function dispatchDueMedicationReminders(options?: {
  patientId?: string;
  windowMinutes?: number;
  now?: Date;
  /** When true (hospital manual test button), forces notification for all active schedules using current IST time slot. */
  forceCurrentSlot?: boolean;
  baseUrl?: string;
}): Promise<ReminderDispatchSummary> {
  const now = options?.now ?? new Date();
  const windowMinutes = options?.windowMinutes ?? 15;
  const ist = getIstNow(now);
  const db = createServiceClient();

  let query = db
    .from("medication_schedules")
    .select("*")
    .eq("is_active", true)
    .lte("start_date", ist.date);

  if (options?.patientId) {
    query = query.eq("patient_id", options.patientId);
  }

  const { data: rows, error } = await query.limit(500);
  if (error) throw new Error(`Failed to load medication schedules: ${error.message}`);

  const activeSchedules = ((rows ?? []) as unknown as MedicationSchedule[]).filter(
    (s) => !s.end_date || s.end_date >= ist.date
  );

  let dueSlotsFound = 0;
  let notificationsSent = 0;
  let duplicatesSkipped = 0;

  if (activeSchedules.length === 0) {
    return {
      checked_at_ist: `${ist.date} ${ist.time}`,
      schedules_checked: 0,
      due_slots_found: 0,
      notifications_sent: 0,
      duplicates_skipped: 0,
    };
  }

  const patientIds = Array.from(new Set(activeSchedules.map((s) => s.patient_id)));

  const [{ data: patientsData }, { data: guardiansData }] = await Promise.all([
    db.from("patients").select("id, uhid, full_name").in("id", patientIds),
    db
      .from("patient_guardians")
      .select(GUARDIAN_COLUMNS)
      .in("patient_id", patientIds)
      .eq("is_active", true)
      .eq("notify_on_dose_due", true),
  ]);

  const patientMap = new Map<string, { id: string; uhid: string; full_name: string }>();
  for (const p of (patientsData ?? []) as { id: string; uhid: string; full_name: string }[]) {
    patientMap.set(p.id, p);
  }

  const guardiansByPatient = new Map<string, PatientGuardian[]>();
  for (const g of (guardiansData ?? []) as unknown as PatientGuardian[]) {
    const list = guardiansByPatient.get(g.patient_id) ?? [];
    list.push(g);
    guardiansByPatient.set(g.patient_id, list);
  }

  for (const schedule of activeSchedules) {
    const patient = patientMap.get(schedule.patient_id);
    if (!patient) continue;
    const guardians = guardiansByPatient.get(schedule.patient_id) ?? [];
    if (guardians.length === 0) continue;

    const dueTimes = options?.forceCurrentSlot
      ? [ist.time]
      : (schedule.reminder_times ?? []).filter((t) => isTimeSlotDue(t, ist.minutes, windowMinutes));

    for (const slotTime of dueTimes) {
      dueSlotsFound++;
      const slotKey = options?.forceCurrentSlot
        ? `${ist.date} ${slotTime} (manual)`
        : `${ist.date} ${slotTime}`;
      const meta = [schedule.dosage, schedule.route].filter(Boolean).join(" · ");
      const kind = schedule.category === "injection" ? "Injection" : "Medicine";
      const title = `Reminder: ${schedule.medication_name} Due (${slotTime} IST)`;
      const message = `Scheduled ${kind} reminder for ${patient.full_name} (${patient.uhid}): ${schedule.medication_name}${meta ? ` (${meta})` : ""} is due at ${slotTime} IST.${schedule.notes ? ` Note: ${schedule.notes}` : ""}`;

      let sentAnyForSlot = false;
      for (const g of guardians) {
        // Check idempotency before calling external providers
        const { data: existing } = await db
          .from("guardian_notifications")
          .select("id")
          .eq("guardian_id", g.id)
          .eq("schedule_id", schedule.id)
          .eq("slot_key", slotKey)
          .maybeSingle();

        if (existing) {
          duplicatesSkipped++;
          continue;
        }

        const nowIso = new Date().toISOString();
        const outcome = await deliverExternal(g.preferred_channel, {
          patient_id: patient.id,
          patient_uhid: patient.uhid,
          patient_name: patient.full_name,
          guardian_id: g.id,
          guardian_name: g.full_name,
          guardian_phone: g.phone_number,
          guardian_email: g.email,
          event_type: "dose_due",
          title,
          message,
          sent_at: nowIso,
          base_url: options?.baseUrl,
        });

        const { error: insertErr } = await db.from("guardian_notifications").insert({
          patient_id: patient.id,
          guardian_id: g.id,
          schedule_id: schedule.id,
          slot_key: slotKey,
          event_type: "dose_due",
          channel: outcome.channel,
          title,
          message,
          status: outcome.status,
          provider_response: outcome.provider_response,
          sent_at: nowIso,
        });

        if (insertErr) {
          if (insertErr.code === "23505") duplicatesSkipped++;
          else console.warn("[notifications] insert dose_due error:", insertErr.message);
        } else {
          notificationsSent++;
          sentAnyForSlot = true;
        }
      }

      if (sentAnyForSlot && !options?.forceCurrentSlot) {
        await db
          .from("medication_schedules")
          .update({ last_notified_slot: `${ist.date} ${slotTime}` })
          .eq("id", schedule.id);
      }
    }
  }

  return {
    checked_at_ist: `${ist.date} ${ist.time}`,
    schedules_checked: activeSchedules.length,
    due_slots_found: dueSlotsFound,
    notifications_sent: notificationsSent,
    duplicates_skipped: duplicatesSkipped,
  };
}
