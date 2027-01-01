import "server-only";
import { createHmac } from "crypto";
import { getAppBaseUrl } from "@/lib/api";
import { formatTimestamp, humanizeKey } from "@/lib/format";
import { getIstNow, isTimeSlotDue, toIndian10DigitPhone } from "@/lib/guardian";
import { buildNotificationHtml, generateNotificationPdfBuffer } from "@/lib/pdf";
import { getHospitalNotificationSettings, isChannelEnabledBySettings } from "@/lib/settings";
import { createServiceClient } from "@/lib/supabase/server";
import {
  GUARDIAN_COLUMNS,
  type ClinicalRecord,
  type HospitalNotificationSettings,
  type MedicationSchedule,
  type NotificationChannel,
  type NotificationDetailItem,
  type NotificationEventType,
  type NotificationMetadata,
  type Patient,
  type PatientGuardian,
  type ReportValue,
} from "@/lib/types";

interface DeliveryPayload {
  patient_id: string;
  patient_uhid: string;
  patient_name: string;
  guardian_id: string;
  guardian_name: string;
  guardian_relationship?: string;
  guardian_phone: string;
  guardian_email?: string | null;
  hospital_name?: string;
  event_type: NotificationEventType;
  title: string;
  message: string;
  sent_at: string;
  base_url?: string;
  metadata?: NotificationMetadata;
}

interface DeliveryOutcome {
  channel: NotificationChannel;
  status: "sent" | "failed";
  provider_response: string;
}

export interface NotificationProviderStatus {
  sms_configured: boolean;
  sms_provider: "fast2sms" | "none";
  whatsapp_configured: boolean;
  whatsapp_provider: "fast2sms" | "meta" | "none";
  email_configured: boolean;
  email_provider: "resend" | "smtp" | "none";
  webhook_configured: boolean;
  cron_configured: boolean;
}

/** Returns boolean configuration flags & active provider names — never exposes secrets. */
export function getNotificationProviderStatus(): NotificationProviderStatus {
  const fast2smsKey = !!process.env.FAST2SMS_API_KEY?.trim();
  const fast2smsWaId = !!process.env.FAST2SMS_WA_MESSAGE_ID?.trim();
  const metaWaConfigured = !!(
    process.env.META_WA_TOKEN?.trim() && process.env.META_WA_PHONE_NUMBER_ID?.trim()
  );
  const resendConfigured = !!process.env.RESEND_API_KEY?.trim();
  const smtpConfigured = !!(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());

  return {
    sms_configured: fast2smsKey,
    sms_provider: fast2smsKey ? "fast2sms" : "none",
    whatsapp_configured: (fast2smsKey && fast2smsWaId) || metaWaConfigured,
    whatsapp_provider:
      fast2smsKey && fast2smsWaId ? "fast2sms" : metaWaConfigured ? "meta" : "none",
    email_configured: resendConfigured || smtpConfigured,
    email_provider: resendConfigured ? "resend" : smtpConfigured ? "smtp" : "none",
    webhook_configured: !!process.env.GUARDIAN_WEBHOOK_URL?.trim(),
    cron_configured: !!process.env.CRON_SECRET?.trim(),
  };
}

function buildPortalUrl(uhid: string, baseUrl?: string): string {
  const appUrl = (baseUrl || getAppBaseUrl()).trim().replace(/\/+$/, "");
  if (!appUrl) return "";
  return `${appUrl}/guardian?uhid=${encodeURIComponent(uhid)}`;
}

/** Removes pipes and newlines so Fast2SMS variables_values ('val1|val2') never break. */
function cleanFast2SmsVar(text: string, maxLen = 280): string {
  return text.replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/** Sends SMS via Fast2SMS Quick SMS API (route: "q"). */
async function sendFast2SmsQuick(phone: string, messageText: string): Promise<DeliveryOutcome> {
  const apiKey = process.env.FAST2SMS_API_KEY?.trim();
  if (!apiKey) {
    return {
      channel: "in_app",
      status: "sent",
      provider_response: "Logged in Guardian Portal (FAST2SMS_API_KEY not configured)",
    };
  }

  const number10 = toIndian10DigitPhone(phone);
  if (!number10) {
    return {
      channel: "sms",
      status: "failed",
      provider_response: `Fast2SMS requires a 10-digit Indian mobile number (got: ${phone})`,
    };
  }

  try {
    const res = await fetch("https://www.fast2sms.com/dev/bulkV2", {
      method: "POST",
      headers: {
        authorization: apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        route: "q",
        message: messageText.slice(0, 600),
        language: "english",
        flash: 0,
        numbers: number10,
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

    if (!res.ok || parsed?.return === false) {
      const msg = Array.isArray(parsed?.message)
        ? parsed!.message.join(", ")
        : typeof parsed?.message === "string"
        ? parsed.message
        : rawText.slice(0, 180) || "Fast2SMS Quick SMS error";
      return {
        channel: "sms",
        status: "failed",
        provider_response: `Fast2SMS SMS HTTP ${res.status}: ${msg}`,
      };
    }

    const reqId = typeof parsed?.request_id === "string" ? parsed.request_id : "accepted";
    return {
      channel: "sms",
      status: "sent",
      provider_response: `Fast2SMS Quick SMS sent (ID: ${reqId})`,
    };
  } catch (err) {
    return {
      channel: "sms",
      status: "failed",
      provider_response: err instanceof Error ? err.message : "Fast2SMS SMS request failed",
    };
  }
}

/**
 * Sends WhatsApp message via Fast2SMS WhatsApp API:
 * GET https://www.fast2sms.com/dev/whatsapp?authorization=...&message_id=...&numbers=...&variables_values=v1|v2
 */
async function sendFast2SmsWhatsApp(
  phone: string,
  var1: string,
  var2: string
): Promise<DeliveryOutcome> {
  const apiKey = process.env.FAST2SMS_API_KEY?.trim();
  const messageId = process.env.FAST2SMS_WA_MESSAGE_ID?.trim();

  if (!apiKey || !messageId) {
    return {
      channel: "in_app",
      status: "sent",
      provider_response: "Logged in Guardian Portal (FAST2SMS_API_KEY or FAST2SMS_WA_MESSAGE_ID not configured)",
    };
  }

  const number10 = toIndian10DigitPhone(phone);
  if (!number10) {
    return {
      channel: "whatsapp",
      status: "failed",
      provider_response: `Fast2SMS WhatsApp requires a 10-digit Indian mobile number (got: ${phone})`,
    };
  }

  const url = new URL("https://www.fast2sms.com/dev/whatsapp");
  url.searchParams.set("authorization", apiKey);
  url.searchParams.set("message_id", messageId);
  url.searchParams.set("numbers", number10);
  url.searchParams.set(
    "variables_values",
    `${cleanFast2SmsVar(var1, 140)}|${cleanFast2SmsVar(var2, 480)}`
  );

  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      signal: AbortSignal.timeout(8000),
    });

    const rawText = await res.text().catch(() => "");
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok || parsed?.return === false) {
      const msg = Array.isArray(parsed?.message)
        ? parsed!.message.join(", ")
        : typeof parsed?.message === "string"
        ? parsed.message
        : rawText.slice(0, 180) || "Fast2SMS WhatsApp error";
      return {
        channel: "whatsapp",
        status: "failed",
        provider_response: `Fast2SMS WhatsApp HTTP ${res.status}: ${msg}`,
      };
    }

    const reqId = typeof parsed?.request_id === "string" ? parsed.request_id : "accepted";
    return {
      channel: "whatsapp",
      status: "sent",
      provider_response: `Fast2SMS WhatsApp sent [msg_id: ${messageId}] (ID: ${reqId})`,
    };
  } catch (err) {
    return {
      channel: "whatsapp",
      status: "failed",
      provider_response: err instanceof Error ? err.message : "Fast2SMS WhatsApp request failed",
    };
  }
}

/** Optional Meta WhatsApp Cloud API fallback if Fast2SMS WhatsApp is not set. */
async function sendMetaWhatsApp(payload: DeliveryPayload): Promise<DeliveryOutcome> {
  const metaToken = process.env.META_WA_TOKEN?.trim();
  const metaPhoneId = process.env.META_WA_PHONE_NUMBER_ID?.trim();
  if (!metaToken || !metaPhoneId) {
    return {
      channel: "in_app",
      status: "sent",
      provider_response: "Logged in Guardian Portal (WhatsApp provider not configured)",
    };
  }

  const recipientDigits = payload.guardian_phone.replace(/\D/g, "");
  const templateName = process.env.META_WA_TEMPLATE_NAME?.trim() || "";
  const templateLang = process.env.META_WA_TEMPLATE_LANG?.trim() || "en_US";
  const apiVersion = process.env.META_WA_API_VERSION?.trim() || "v21.0";
  const portalUrl = buildPortalUrl(payload.patient_uhid, payload.base_url);

  const requestBody: Record<string, unknown> = {
    messaging_product: "whatsapp",
    to: recipientDigits,
  };

  if (templateName === "hello_world") {
    requestBody.type = "template";
    requestBody.template = { name: "hello_world", language: { code: templateLang } };
  } else if (templateName) {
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
              text: `${payload.message}${portalUrl ? ` | Portal: ${portalUrl}` : ""}`.slice(0, 900),
            },
          ],
        },
      ],
    };
  } else {
    const lines = [`*${payload.title}*`, "", payload.message, "", `Patient UHID: ${payload.patient_uhid}`];
    if (portalUrl) lines.push(`Portal: ${portalUrl}`);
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
      const msg = typeof errObj?.message === "string" ? errObj.message : rawText.slice(0, 180);
      return {
        channel: "whatsapp",
        status: "failed",
        provider_response: `Meta WhatsApp HTTP ${res.status}${code}: ${msg}`,
      };
    }
    const messages = Array.isArray(parsed?.messages) ? (parsed!.messages as Record<string, unknown>[]) : [];
    const waId = typeof messages[0]?.id === "string" ? messages[0].id : "accepted";
    return {
      channel: "whatsapp",
      status: "sent",
      provider_response: `Meta WhatsApp sent (ID: ${waId})`,
    };
  } catch (err) {
    return {
      channel: "whatsapp",
      status: "failed",
      provider_response: err instanceof Error ? err.message : "Meta WhatsApp request failed",
    };
  }
}

/** Sends rich HTML email + attached PDF summary via Resend or Gmail SMTP (nodemailer). */
async function sendRichEmail(
  payload: DeliveryPayload,
  attachPdf = true
): Promise<DeliveryOutcome> {
  const recipient = payload.guardian_email?.trim();
  if (!recipient) {
    return {
      channel: "email",
      status: "failed",
      provider_response: "Guardian does not have an email address mapped.",
    };
  }

  const portalUrl = payload.metadata?.portal_url || buildPortalUrl(payload.patient_uhid, payload.base_url);
  const reportData = {
    title: payload.title,
    message: payload.message,
    event_type: payload.event_type,
    channel: "email",
    status: "sent",
    sent_at: payload.sent_at,
    patient_name: payload.patient_name,
    patient_uhid: payload.patient_uhid,
    guardian_name: payload.guardian_name,
    guardian_relationship: payload.guardian_relationship,
    guardian_phone: payload.guardian_phone,
    hospital_name: payload.hospital_name,
    metadata: { ...payload.metadata, portal_url: portalUrl },
  };

  const html = buildNotificationHtml(reportData);
  const textLines = [
    payload.title,
    "",
    `Hello ${payload.guardian_name},`,
    "",
    ...(payload.metadata?.reason ? [`Reason: ${payload.metadata.reason}`, ""] : []),
    payload.message,
    "",
    `Patient: ${payload.patient_name}`,
    `Patient UHID: ${payload.patient_uhid}`,
    `Time (IST): ${formatTimestamp(payload.sent_at)}`,
    ...(payload.metadata?.items?.length
      ? ["", "Details:", ...payload.metadata.items.map((it) => `- ${it.label}: ${it.value}${it.abnormal ? " [ABNORMAL]" : ""}`)]
      : []),
    ...(payload.metadata?.ai_alert ? ["", `AI Safety Alert: ${payload.metadata.ai_alert}`] : []),
    "",
    "--- Access Guardian Portal (OTP Verified) ---",
    `1. Open: ${portalUrl || "/guardian"}`,
    `2. Enter Patient UHID: ${payload.patient_uhid}`,
    "3. Choose SMS / WhatsApp / Email OTP to unlock live dashboard & PDF reports.",
    "",
    "— MediShield AI",
  ];
  const text = textLines.join("\n");

  let pdfBuffer: Buffer | null = null;
  let pdfFilename = `medishield-${payload.patient_uhid}-${Date.now()}.pdf`;
  if (attachPdf) {
    try {
      pdfBuffer = await generateNotificationPdfBuffer(reportData);
    } catch (err) {
      console.warn("[notifications] PDF generation warning:", err);
    }
  }

  // 1. Resend REST API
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
          ...(pdfBuffer
            ? {
                attachments: [
                  {
                    filename: pdfFilename,
                    content: pdfBuffer.toString("base64"),
                  },
                ],
              }
            : {}),
        }),
        signal: AbortSignal.timeout(10000),
      });
      const rawText = await res.text().catch(() => "");
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }
      if (!res.ok) {
        const msg = typeof parsed?.message === "string" ? parsed.message : rawText.slice(0, 160);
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
        provider_response: `Email sent via Resend${pdfBuffer ? " (PDF attached)" : ""} (ID: ${emailId})`,
      };
    } catch (err) {
      return {
        channel: "email",
        status: "failed",
        provider_response: err instanceof Error ? err.message : "Resend request failed",
      };
    }
  }

  // 2. Gmail / SMTP via nodemailer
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
        ...(pdfBuffer
          ? {
              attachments: [
                {
                  filename: pdfFilename,
                  content: pdfBuffer,
                  contentType: "application/pdf",
                },
              ],
            }
          : {}),
      });
      return {
        channel: "email",
        status: "sent",
        provider_response: `Email sent via SMTP${pdfBuffer ? " (PDF attached)" : ""} (ID: ${info.messageId || "accepted"})`,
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

/** Main multi-channel router respecting hospital notification settings. */
async function deliverExternal(
  preferredChannel: NotificationChannel,
  payload: DeliveryPayload,
  settings?: HospitalNotificationSettings
): Promise<DeliveryOutcome> {
  if (settings && !isChannelEnabledBySettings(preferredChannel, settings)) {
    return {
      channel: "in_app",
      status: "sent",
      provider_response: `Logged in Guardian Portal (${preferredChannel.toUpperCase()} disabled in Hospital Settings)`,
    };
  }

  // 1. Generic Webhook
  const webhookUrl = process.env.GUARDIAN_WEBHOOK_URL?.trim();
  if (webhookUrl && preferredChannel === "webhook") {
    try {
      const body = JSON.stringify(payload);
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
        return { channel: "webhook", status: "failed", provider_response: `Webhook HTTP ${res.status}` };
      }
      return { channel: "webhook", status: "sent", provider_response: `Webhook delivered (HTTP ${res.status})` };
    } catch (err) {
      return {
        channel: "webhook",
        status: "failed",
        provider_response: err instanceof Error ? err.message : "Webhook delivery failed",
      };
    }
  }

  // 2. Email (HTML + attached PDF)
  if (preferredChannel === "email") {
    return sendRichEmail(payload, true);
  }

  // 3. WhatsApp — Fast2SMS primary, Meta Cloud API fallback
  if (preferredChannel === "whatsapp") {
    const portalUrl = payload.metadata?.portal_url || buildPortalUrl(payload.patient_uhid, payload.base_url);
    const hasFast2SmsWa = !!(
      process.env.FAST2SMS_API_KEY?.trim() && process.env.FAST2SMS_WA_MESSAGE_ID?.trim()
    );
    if (hasFast2SmsWa) {
      const var1 = payload.title;
      const var2 = `${payload.message}${portalUrl ? ` | Portal: ${portalUrl}` : ""}`;
      return sendFast2SmsWhatsApp(payload.guardian_phone, var1, var2);
    }
    return sendMetaWhatsApp(payload);
  }

  // 4. SMS — Fast2SMS Quick SMS
  if (preferredChannel === "sms") {
    const portalUrl = payload.metadata?.portal_url || buildPortalUrl(payload.patient_uhid, payload.base_url);
    const smsBody = `${payload.title}. ${payload.message}${portalUrl ? ` Portal: ${portalUrl}` : ""} - MediShield AI`;
    return sendFast2SmsQuick(payload.guardian_phone, smsBody);
  }

  // 5. Default: In-App Guardian Portal
  return {
    channel: "in_app",
    status: "sent",
    provider_response: "Delivered to Guardian Portal",
  };
}

/** Sends a 6-digit OTP directly via SMS (Fast2SMS Quick), WhatsApp (Fast2SMS / Meta), or Email. */
export async function sendGuardianOtpMessage(options: {
  channel: "sms" | "whatsapp" | "email";
  guardian: PatientGuardian;
  patient: Pick<Patient, "id" | "uhid" | "full_name">;
  otp: string;
  baseUrl?: string;
}): Promise<DeliveryOutcome> {
  const { channel, guardian, patient, otp, baseUrl } = options;
  const portalUrl = buildPortalUrl(patient.uhid, baseUrl);
  const title = `MediShield OTP: ${otp}`;
  const message = `Your one-time password (OTP) to access ${patient.full_name}'s (${patient.uhid}) Guardian Portal is ${otp}. Valid for 10 minutes. Do not share this code with anyone.`;

  if (channel === "sms") {
    return sendFast2SmsQuick(guardian.phone_number, message);
  }
  if (channel === "whatsapp") {
    const hasFast2SmsWa = !!(
      process.env.FAST2SMS_API_KEY?.trim() && process.env.FAST2SMS_WA_MESSAGE_ID?.trim()
    );
    if (hasFast2SmsWa) {
      return sendFast2SmsWhatsApp(guardian.phone_number, title, message);
    }
    return sendMetaWhatsApp({
      patient_id: patient.id,
      patient_uhid: patient.uhid,
      patient_name: patient.full_name,
      guardian_id: guardian.id,
      guardian_name: guardian.full_name,
      guardian_phone: guardian.phone_number,
      event_type: "guardian_linked",
      title,
      message,
      sent_at: new Date().toISOString(),
      base_url: baseUrl,
      metadata: { reason: "Guardian Portal OTP Verification", portal_url: portalUrl },
    });
  }

  return sendRichEmail(
    {
      patient_id: patient.id,
      patient_uhid: patient.uhid,
      patient_name: patient.full_name,
      guardian_id: guardian.id,
      guardian_name: guardian.full_name,
      guardian_relationship: guardian.relationship,
      guardian_phone: guardian.phone_number,
      guardian_email: guardian.email,
      event_type: "guardian_linked",
      title,
      message,
      sent_at: new Date().toISOString(),
      base_url: baseUrl,
      metadata: {
        reason: "One-Time Password (OTP) for Guardian Portal login",
        portal_url: portalUrl,
        items: [
          { label: "OTP Code", value: otp },
          { label: "Valid For", value: "10 minutes" },
          { label: "Patient UHID", value: patient.uhid },
        ],
      },
    },
    false
  );
}

/** Extracts rich clinical details snapshot for PDF/HTML notification reports. */
function buildRecordNotificationPayload(
  record: ClinicalRecord,
  patient: Patient,
  portalUrl: string
): {
  eventType: NotificationEventType;
  title: string;
  message: string;
  metadata: NotificationMetadata;
} {
  const rawDetails = (record.details || {}) as Record<string, unknown>;
  const structured =
    rawDetails.structured && typeof rawDetails.structured === "object" && !Array.isArray(rawDetails.structured)
      ? (rawDetails.structured as Record<string, unknown>)
      : rawDetails;

  const items: NotificationDetailItem[] = [];
  const skip = new Set([
    "structured",
    "unstructured_notes",
    "extra_attributes",
    "raw_input",
    "report_values",
    "file_url",
    "capture_mode",
    "ml_entities",
    "ml_imaging_triage",
  ]);

  for (const [k, v] of Object.entries(structured)) {
    if (skip.has(k) || v === null || v === undefined || v === "") continue;
    items.push({
      label: humanizeKey(k),
      value: typeof v === "string" ? v : JSON.stringify(v),
    });
  }

  if (Array.isArray(rawDetails.report_values)) {
    for (const rv of rawDetails.report_values as ReportValue[]) {
      items.push({
        label: rv.test,
        value: `${rv.value}${rv.unit ? ` ${rv.unit}` : ""}${rv.reference_range ? ` (Ref: ${rv.reference_range})` : ""}`,
        abnormal: rv.status === "abnormal",
      });
    }
  }

  const timeStr = formatTimestamp(record.created_at);
  const recordedBy = record.recorded_by || "Ward Staff";
  const notes =
    typeof rawDetails.unstructured_notes === "string" ? rawDetails.unstructured_notes.trim() : undefined;
  const hasAlert = !!record.ai_severity && record.ai_severity !== "none" && !!record.ai_alert;

  if (record.category === "diet") {
    const mealItems = typeof structured.items === "string" ? structured.items : "";
    const intake = typeof structured.intake === "string" ? structured.intake : "";
    return {
      eventType: "diet_logged",
      title: `Meal / Diet Update: ${record.title}`,
      message: `${patient.full_name} (${patient.uhid}) was served ${record.title}${mealItems ? ` (${mealItems})` : ""}${intake ? ` - Intake: ${intake}` : ""} at ${timeStr} IST by ${recordedBy}.`,
      metadata: {
        reason: "Patient meal / diet recorded by ward staff",
        category: "diet",
        recorded_by: recordedBy,
        items,
        notes,
        portal_url: portalUrl,
      },
    };
  }

  if (record.category === "blood_report" || record.category === "ecg") {
    const kind = record.category === "ecg" ? "ECG Report" : "Blood Report";
    return {
      eventType: hasAlert ? "dose_alert" : "report_added",
      title: `${kind} Added: ${record.title}`,
      message: `A new ${kind} "${record.title}" was uploaded for ${patient.full_name} (${patient.uhid}) at ${timeStr} IST by ${recordedBy}.${hasAlert ? ` Alert: ${record.ai_alert}` : ""}`,
      metadata: {
        reason: hasAlert ? `${kind} added with abnormal/safety alert` : `New ${kind} recorded in patient file`,
        category: record.category,
        recorded_by: recordedBy,
        ai_alert: record.ai_alert,
        ai_severity: record.ai_severity ?? "none",
        items,
        notes,
        portal_url: portalUrl,
      },
    };
  }

  const dosage = typeof structured.dosage === "string" && structured.dosage.trim() ? structured.dosage.trim() : null;
  const route = typeof structured.route === "string" && structured.route.trim() ? structured.route.trim() : null;
  const kind = record.category === "injection" ? "Injection" : "Medicine";
  const meta = [dosage, route].filter(Boolean).join(" / ");

  if (hasAlert) {
    return {
      eventType: "dose_alert",
      title: `Safety Alert: ${record.title} (${patient.full_name})`,
      message: `${kind} "${record.title}"${meta ? ` (${meta})` : ""} was logged for ${patient.full_name} (${patient.uhid}) at ${timeStr} IST by ${recordedBy} with a safety alert: ${record.ai_alert}`,
      metadata: {
        reason: `${kind} administered with AI Safety Alert override`,
        category: record.category,
        recorded_by: recordedBy,
        ai_alert: record.ai_alert,
        ai_severity: record.ai_severity ?? "warning",
        items,
        notes,
        portal_url: portalUrl,
      },
    };
  }

  return {
    eventType: "dose_given",
    title: `${kind} Given: ${record.title}`,
    message: `${patient.full_name} (${patient.uhid}) received ${record.title}${meta ? ` (${meta})` : ""} at ${timeStr} IST. Logged by ${recordedBy}.`,
    metadata: {
      reason: `${kind} administered to patient`,
      category: record.category,
      recorded_by: recordedBy,
      items,
      notes,
      portal_url: portalUrl,
    },
  };
}

/**
 * Non-blocking hook called after a clinical record is created.
 * Respects Hospital Notification Settings AND per-guardian preferences for:
 *  - medicine / injection (`notify_on_dose_given`)
 *  - diet / meal (`notify_on_diet`)
 *  - blood_report / ecg (`notify_on_report`)
 */
export async function notifyGuardiansOfRecord(
  record: ClinicalRecord,
  patient: Pick<Patient, "id" | "uhid" | "full_name"> & Partial<Patient>,
  baseUrl?: string,
  hospitalId?: string | null
): Promise<number> {
  const isMed = record.category === "injection" || record.category === "medicine";
  const isDiet = record.category === "diet";
  const isReport = record.category === "blood_report" || record.category === "ecg";
  if (!isMed && !isDiet && !isReport) return 0;

  try {
    const db = createServiceClient();
    const effectiveHospitalId = hospitalId ?? record.hospital_id ?? patient.registered_hospital_id;
    const settings = await getHospitalNotificationSettings(effectiveHospitalId);

    const hasAlert = !!record.ai_severity && record.ai_severity !== "none" && !!record.ai_alert;
    if (hasAlert && !settings.notify_alerts) return 0;
    if (!hasAlert && isMed && !settings.notify_medicine) return 0;
    if (!hasAlert && isDiet && !settings.notify_diet) return 0;
    if (!hasAlert && isReport && !settings.notify_reports) return 0;

    const { data, error } = await db
      .from("patient_guardians")
      .select(GUARDIAN_COLUMNS)
      .eq("patient_id", patient.id)
      .eq("is_active", true);

    if (error || !data || data.length === 0) return 0;
    const allGuardians = data as unknown as PatientGuardian[];

    const recipients = allGuardians.filter((g) => {
      if (isMed) return g.notify_on_dose_given !== false;
      if (isDiet) return g.notify_on_diet !== false;
      if (isReport) return g.notify_on_report === true;
      return false;
    });

    if (recipients.length === 0) return 0;

    const portalUrl = buildPortalUrl(patient.uhid, baseUrl);
    const { eventType, title, message, metadata } = buildRecordNotificationPayload(
      record,
      patient as Patient,
      portalUrl
    );
    const nowIso = new Date().toISOString();

    let sentCount = 0;
    for (const g of recipients) {
      const outcome = await deliverExternal(
        g.preferred_channel,
        {
          patient_id: patient.id,
          patient_uhid: patient.uhid,
          patient_name: patient.full_name,
          guardian_id: g.id,
          guardian_name: g.full_name,
          guardian_relationship: g.relationship,
          guardian_phone: g.phone_number,
          guardian_email: g.email,
          event_type: eventType,
          title,
          message,
          sent_at: nowIso,
          base_url: baseUrl,
          metadata,
        },
        settings
      );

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
        metadata,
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

/** Sends a welcome confirmation with portal & OTP login instructions when a guardian is mapped. */
export async function notifyGuardianLinked(
  guardian: PatientGuardian,
  patient: Pick<Patient, "id" | "uhid" | "full_name"> & Partial<Patient>,
  baseUrl?: string,
  hospitalId?: string | null
): Promise<void> {
  try {
    const db = createServiceClient();
    const settings = await getHospitalNotificationSettings(hospitalId ?? patient.registered_hospital_id);
    const portalUrl = buildPortalUrl(patient.uhid, baseUrl);
    const nowIso = new Date().toISOString();
    const title = `Linked as Guardian for ${patient.full_name}`;
    const message = `You (${guardian.full_name}, ${guardian.relationship}) are now mapped as a guardian for ${patient.full_name} (UHID: ${patient.uhid}). You will receive detailed HTML/PDF updates for enabled events.`;
    const metadata: NotificationMetadata = {
      reason: "Guardian successfully mapped to patient profile",
      portal_url: portalUrl,
      items: [
        { label: "Patient UHID", value: patient.uhid },
        { label: "Preferred Channel", value: guardian.preferred_channel.toUpperCase() },
        { label: "Medicine Alerts", value: guardian.notify_on_dose_given ? "Enabled" : "Off" },
        { label: "Diet / Meal Alerts", value: guardian.notify_on_diet !== false ? "Enabled" : "Off" },
        { label: "Dose Reminders", value: guardian.notify_on_dose_due ? "Enabled" : "Off" },
        { label: "Report Alerts", value: guardian.notify_on_report ? "Enabled" : "Off" },
      ],
    };

    const outcome = await deliverExternal(
      guardian.preferred_channel,
      {
        patient_id: patient.id,
        patient_uhid: patient.uhid,
        patient_name: patient.full_name,
        guardian_id: guardian.id,
        guardian_name: guardian.full_name,
        guardian_relationship: guardian.relationship,
        guardian_phone: guardian.phone_number,
        guardian_email: guardian.email,
        event_type: "guardian_linked",
        title,
        message,
        sent_at: nowIso,
        base_url: baseUrl,
        metadata,
      },
      settings
    );

    const { error: insertErr } = await db.from("guardian_notifications").insert({
      patient_id: patient.id,
      guardian_id: guardian.id,
      event_type: "guardian_linked",
      channel: outcome.channel,
      title,
      message,
      status: outcome.status,
      provider_response: outcome.provider_response,
      metadata,
      sent_at: nowIso,
    });
    if (insertErr) {
      console.error("[notifications] notifyGuardianLinked DB insert failed:", insertErr.message);
    }
  } catch (err) {
    console.warn("[notifications] notifyGuardianLinked failed:", err);
  }
}

/** Sends a one-click test notification (SMS / WhatsApp / Email / Webhook / In-App). */
export async function sendTestGuardianNotification(options: {
  guardian: PatientGuardian;
  patient: Pick<Patient, "id" | "uhid" | "full_name"> & Partial<Patient>;
  channel?: NotificationChannel;
  baseUrl?: string;
  hospitalId?: string | null;
}): Promise<DeliveryOutcome> {
  const { guardian, patient } = options;
  const settings = await getHospitalNotificationSettings(options.hospitalId ?? patient.registered_hospital_id);
  const targetChannel = options.channel ?? guardian.preferred_channel;
  const portalUrl = buildPortalUrl(patient.uhid, options.baseUrl);
  const nowIso = new Date().toISOString();
  const title = `MediShield Test Alert (${patient.full_name})`;
  const message = `Hi ${guardian.full_name}, this is a test notification confirming your ${targetChannel.toUpperCase()} channel works for ${patient.full_name} (UHID: ${patient.uhid}).`;
  const metadata: NotificationMetadata = {
    reason: "Manual test notification triggered by hospital staff",
    portal_url: portalUrl,
    items: [
      { label: "Channel Tested", value: targetChannel.toUpperCase() },
      { label: "Patient UHID", value: patient.uhid },
      { label: "Portal Auth", value: "OTP Required (SMS / WhatsApp / Email)" },
    ],
  };

  const outcome = await deliverExternal(
    targetChannel,
    {
      patient_id: patient.id,
      patient_uhid: patient.uhid,
      patient_name: patient.full_name,
      guardian_id: guardian.id,
      guardian_name: guardian.full_name,
      guardian_relationship: guardian.relationship,
      guardian_phone: guardian.phone_number,
      guardian_email: guardian.email,
      event_type: "guardian_linked",
      title,
      message,
      sent_at: nowIso,
      base_url: options.baseUrl,
      metadata,
    },
    settings
  );

  const { error: insertErr } = await createServiceClient().from("guardian_notifications").insert({
    patient_id: patient.id,
    guardian_id: guardian.id,
    event_type: "guardian_linked",
    channel: outcome.channel,
    title,
    message,
    status: outcome.status,
    provider_response: outcome.provider_response,
    metadata,
    sent_at: nowIso,
  });

  if (insertErr) {
    console.error("[notifications] sendTestGuardianNotification DB insert failed:", insertErr.message);
    return {
      ...outcome,
      provider_response: `${outcome.provider_response} (Warning: DB log failed: ${insertErr.message})`,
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

/** Automated medication reminder dispatcher (idempotent per guardian + schedule + IST slot). */
export async function dispatchDueMedicationReminders(options?: {
  patientId?: string;
  windowMinutes?: number;
  now?: Date;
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

  if (options?.patientId) query = query.eq("patient_id", options.patientId);

  const { data: rows, error } = await query.limit(500);
  if (error) throw new Error(`Failed to load medication schedules: ${error.message}`);

  const activeSchedules = ((rows ?? []) as unknown as MedicationSchedule[]).filter(
    (s) => !s.end_date || s.end_date >= ist.date
  );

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
    db.from("patients").select("id, uhid, full_name, registered_hospital_id").in("id", patientIds),
    db
      .from("patient_guardians")
      .select(GUARDIAN_COLUMNS)
      .in("patient_id", patientIds)
      .eq("is_active", true)
      .eq("notify_on_dose_due", true),
  ]);

  const patientMap = new Map<string, { id: string; uhid: string; full_name: string; registered_hospital_id: string | null }>();
  for (const p of (patientsData ?? []) as { id: string; uhid: string; full_name: string; registered_hospital_id: string | null }[]) {
    patientMap.set(p.id, p);
  }

  const guardiansByPatient = new Map<string, PatientGuardian[]>();
  for (const g of (guardiansData ?? []) as unknown as PatientGuardian[]) {
    const list = guardiansByPatient.get(g.patient_id) ?? [];
    list.push(g);
    guardiansByPatient.set(g.patient_id, list);
  }

  let dueSlotsFound = 0;
  let notificationsSent = 0;
  let duplicatesSkipped = 0;

  for (const schedule of activeSchedules) {
    const patient = patientMap.get(schedule.patient_id);
    if (!patient) continue;
    const settings = await getHospitalNotificationSettings(schedule.hospital_id ?? patient.registered_hospital_id);
    if (!settings.notify_reminders) continue;

    const guardians = guardiansByPatient.get(schedule.patient_id) ?? [];
    if (guardians.length === 0) continue;

    const dueTimes = options?.forceCurrentSlot
      ? [ist.time]
      : (schedule.reminder_times ?? []).filter((t) => isTimeSlotDue(t, ist.minutes, windowMinutes));

    const portalUrl = buildPortalUrl(patient.uhid, options?.baseUrl);

    for (const slotTime of dueTimes) {
      dueSlotsFound++;
      const slotKey = options?.forceCurrentSlot
        ? `${ist.date} ${slotTime} (manual)`
        : `${ist.date} ${slotTime}`;
      const meta = [schedule.dosage, schedule.route].filter(Boolean).join(" / ");
      const kind = schedule.category === "injection" ? "Injection" : "Medicine";
      const title = `Reminder: ${schedule.medication_name} Due (${slotTime} IST)`;
      const message = `Scheduled ${kind} reminder for ${patient.full_name} (${patient.uhid}): ${schedule.medication_name}${meta ? ` (${meta})` : ""} is due at ${slotTime} IST.${schedule.notes ? ` Note: ${schedule.notes}` : ""}`;
      const metadata: NotificationMetadata = {
        reason: `Scheduled ${kind} dose time reached (${slotTime} IST)`,
        category: schedule.category,
        recorded_by: schedule.created_by,
        portal_url: portalUrl,
        notes: schedule.notes ?? undefined,
        items: [
          { label: "Medication", value: schedule.medication_name },
          { label: "Type", value: kind },
          ...(schedule.dosage ? [{ label: "Dosage", value: schedule.dosage }] : []),
          ...(schedule.route ? [{ label: "Route", value: schedule.route }] : []),
          ...(schedule.frequency_label ? [{ label: "Frequency", value: schedule.frequency_label }] : []),
          { label: "Scheduled Time", value: `${slotTime} IST` },
        ],
      };

      let sentAnyForSlot = false;
      for (const g of guardians) {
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
        const outcome = await deliverExternal(
          g.preferred_channel,
          {
            patient_id: patient.id,
            patient_uhid: patient.uhid,
            patient_name: patient.full_name,
            guardian_id: g.id,
            guardian_name: g.full_name,
            guardian_relationship: g.relationship,
            guardian_phone: g.phone_number,
            guardian_email: g.email,
            event_type: "dose_due",
            title,
            message,
            sent_at: nowIso,
            base_url: options?.baseUrl,
            metadata,
          },
          settings
        );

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
          metadata,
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
