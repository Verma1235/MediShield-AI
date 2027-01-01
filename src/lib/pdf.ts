import "server-only";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatTimestamp } from "@/lib/format";
import type {
  NotificationDetailItem,
  NotificationEventType,
  NotificationMetadata,
} from "@/lib/types";

export interface NotificationReportData {
  title: string;
  message: string;
  event_type: NotificationEventType;
  channel: string;
  status: string;
  sent_at: string;
  patient_name: string;
  patient_uhid: string;
  guardian_name: string;
  guardian_relationship?: string;
  guardian_phone?: string;
  hospital_name?: string;
  metadata?: NotificationMetadata;
}

const EVENT_LABEL: Record<NotificationEventType, string> = {
  dose_given: "MEDICATION ADMINISTERED",
  dose_due: "SCHEDULED DOSE REMINDER",
  dose_alert: "CLINICAL SAFETY ALERT",
  diet_logged: "MEAL / DIET UPDATE",
  report_added: "DIAGNOSTIC REPORT ADDED",
  guardian_linked: "GUARDIAN LINKED",
};

/** Sanitizes text for WinAnsi PDF standard fonts (replaces unsupported Unicode chars). */
function safePdfText(input: string): string {
  return String(input ?? "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2022]/g, "*")
    .replace(/[^\x20-\x7E\n]/g, " ");
}

function wrapText(text: string, maxChars: number): string[] {
  const words = safePdfText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if ((current ? `${current} ${w}` : w).length <= maxChars) {
      current = current ? `${current} ${w}` : w;
    } else {
      if (current) lines.push(current);
      current = w.length > maxChars ? w.slice(0, maxChars) : w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a real A4 PDF buffer (pure JS via pdf-lib — zero headless browser needed,
 * fully compatible with Vercel serverless).
 */
export async function generateNotificationPdfBuffer(
  data: NotificationReportData
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  let page = doc.addPage([595.28, 841.89]); // A4 portrait
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const width = page.getWidth();
  const margin = 44;
  const contentWidth = width - margin * 2;
  let y = page.getHeight();

  const isAlert = data.event_type === "dose_alert";
  const accent = isAlert ? rgb(0.86, 0.15, 0.15) : rgb(0.06, 0.46, 0.43);
  const navy = rgb(0.06, 0.09, 0.16);
  const slate = rgb(0.39, 0.45, 0.55);
  const lightBg = rgb(0.95, 0.97, 0.98);
  const borderColor = rgb(0.85, 0.89, 0.93);

  const ensureSpace = (needed: number) => {
    if (y - needed < 60) {
      page = doc.addPage([595.28, 841.89]);
      y = page.getHeight() - 50;
    }
  };

  // Top Header Banner
  const headerHeight = 86;
  page.drawRectangle({
    x: 0,
    y: y - headerHeight,
    width,
    height: headerHeight,
    color: accent,
  });

  page.drawText("MEDISHIELD AI  |  CLINICAL GUARDIAN NOTIFICATION", {
    x: margin,
    y: y - 28,
    size: 9,
    font: bold,
    color: rgb(0.9, 0.98, 0.97),
  });

  page.drawText(EVENT_LABEL[data.event_type] ?? "NOTIFICATION", {
    x: margin,
    y: y - 48,
    size: 16,
    font: bold,
    color: rgb(1, 1, 1),
  });

  page.drawText(
    safePdfText(
      `Generated: ${formatTimestamp(data.sent_at)} IST   |   Channel: ${data.channel.toUpperCase()}   |   Status: ${data.status.toUpperCase()}`
    ),
    {
      x: margin,
      y: y - 68,
      size: 9,
      font,
      color: rgb(0.94, 0.97, 0.99),
    }
  );

  y -= headerHeight + 26;

  // Title
  const titleLines = wrapText(data.title, 62);
  for (const line of titleLines) {
    page.drawText(line, { x: margin, y, size: 14, font: bold, color: navy });
    y -= 18;
  }
  y -= 8;

  // Patient + Guardian Info Card
  const boxHeight = 76;
  page.drawRectangle({
    x: margin,
    y: y - boxHeight,
    width: contentWidth,
    height: boxHeight,
    color: lightBg,
    borderColor,
    borderWidth: 1,
  });

  page.drawText("PATIENT DETAILS", { x: margin + 12, y: y - 16, size: 8, font: bold, color: slate });
  page.drawText(safePdfText(data.patient_name), { x: margin + 12, y: y - 32, size: 11, font: bold, color: navy });
  page.drawText(safePdfText(`UHID: ${data.patient_uhid}`), { x: margin + 12, y: y - 47, size: 9, font, color: slate });
  if (data.hospital_name) {
    page.drawText(safePdfText(`Facility: ${data.hospital_name}`), { x: margin + 12, y: y - 61, size: 8.5, font, color: slate });
  }

  const rightCol = margin + contentWidth / 2 + 12;
  page.drawText("GUARDIAN RECIPIENT", { x: rightCol, y: y - 16, size: 8, font: bold, color: slate });
  page.drawText(safePdfText(data.guardian_name), { x: rightCol, y: y - 32, size: 11, font: bold, color: navy });
  page.drawText(
    safePdfText(
      `${data.guardian_relationship || "Guardian"}${data.guardian_phone ? `  |  ${data.guardian_phone}` : ""}`
    ),
    { x: rightCol, y: y - 47, size: 9, font, color: slate }
  );
  if (data.metadata?.recorded_by) {
    page.drawText(safePdfText(`Recorded by: ${data.metadata.recorded_by}`), {
      x: rightCol,
      y: y - 61,
      size: 8.5,
      font,
      color: slate,
    });
  }

  y -= boxHeight + 22;

  // Reason / Summary Section
  page.drawText("NOTIFICATION REASON & SUMMARY", { x: margin, y, size: 9, font: bold, color: accent });
  y -= 16;

  if (data.metadata?.reason) {
    for (const line of wrapText(`Reason: ${data.metadata.reason}`, 86)) {
      ensureSpace(16);
      page.drawText(line, { x: margin, y, size: 10, font: bold, color: navy });
      y -= 14;
    }
    y -= 4;
  }

  for (const line of wrapText(data.message, 88)) {
    ensureSpace(15);
    page.drawText(line, { x: margin, y, size: 10, font, color: navy });
    y -= 14;
  }
  y -= 12;

  // Safety Alert Box (if applicable)
  if (data.metadata?.ai_alert) {
    const alertLines = wrapText(data.metadata.ai_alert, 80);
    const alertH = 28 + alertLines.length * 14;
    ensureSpace(alertH + 10);
    page.drawRectangle({
      x: margin,
      y: y - alertH,
      width: contentWidth,
      height: alertH,
      color: rgb(0.99, 0.94, 0.94),
      borderColor: rgb(0.9, 0.5, 0.5),
      borderWidth: 1,
    });
    page.drawText("AI SAFETY ALERT ATTACHED", {
      x: margin + 12,
      y: y - 16,
      size: 8.5,
      font: bold,
      color: rgb(0.75, 0.1, 0.1),
    });
    let ay = y - 31;
    for (const line of alertLines) {
      page.drawText(line, { x: margin + 12, y: ay, size: 9.5, font, color: rgb(0.5, 0.08, 0.08) });
      ay -= 14;
    }
    y -= alertH + 18;
  }

  // Structured Details Table
  const items: NotificationDetailItem[] = Array.isArray(data.metadata?.items)
    ? data.metadata!.items!
    : [];

  if (items.length > 0) {
    ensureSpace(40);
    page.drawText("DETAILED CLINICAL RECORD SNAPSHOT", { x: margin, y, size: 9, font: bold, color: accent });
    y -= 14;

    for (const item of items.slice(0, 30)) {
      const valueLines = wrapText(item.value, 56);
      const rowH = Math.max(20, valueLines.length * 13 + 7);
      ensureSpace(rowH + 4);

      page.drawRectangle({
        x: margin,
        y: y - rowH,
        width: contentWidth,
        height: rowH,
        color: item.abnormal ? rgb(1, 0.95, 0.95) : rgb(1, 1, 1),
        borderColor,
        borderWidth: 0.75,
      });

      page.drawText(safePdfText(item.label).slice(0, 30), {
        x: margin + 10,
        y: y - 14,
        size: 9,
        font: bold,
        color: slate,
      });

      let vy = y - 14;
      for (const vl of valueLines) {
        page.drawText(vl + (item.abnormal && vl === valueLines[0] ? "  [ABNORMAL]" : ""), {
          x: margin + 170,
          y: vy,
          size: 9,
          font: item.abnormal ? bold : font,
          color: item.abnormal ? rgb(0.78, 0.1, 0.1) : navy,
        });
        vy -= 13;
      }

      y -= rowH;
    }
    y -= 14;
  }

  // Additional Notes
  if (data.metadata?.notes) {
    ensureSpace(32);
    page.drawText("ADDITIONAL NOTES", { x: margin, y, size: 9, font: bold, color: accent });
    y -= 14;
    for (const line of wrapText(data.metadata.notes, 88)) {
      ensureSpace(14);
      page.drawText(line, { x: margin, y, size: 9.5, font, color: slate });
      y -= 13;
    }
    y -= 12;
  }

  // Portal Access Instructions
  if (data.metadata?.portal_url) {
    ensureSpace(64);
    const pBoxH = 52;
    page.drawRectangle({
      x: margin,
      y: y - pBoxH,
      width: contentWidth,
      height: pBoxH,
      color: rgb(0.94, 0.99, 0.98),
      borderColor: rgb(0.6, 0.88, 0.85),
      borderWidth: 1,
    });
    page.drawText("ACCESS GUARDIAN PORTAL (OTP VERIFIED)", {
      x: margin + 12,
      y: y - 16,
      size: 8.5,
      font: bold,
      color: rgb(0.06, 0.46, 0.43),
    });
    page.drawText(safePdfText(`URL: ${data.metadata.portal_url}`), {
      x: margin + 12,
      y: y - 31,
      size: 8.5,
      font,
      color: navy,
    });
    page.drawText(
      safePdfText(`Login with UHID ${data.patient_uhid} + OTP sent to your registered SMS/WhatsApp/Email.`),
      { x: margin + 12, y: y - 44, size: 8, font, color: slate }
    );
  }

  // Footer
  page.drawText(
    "This automated clinical update is generated by MediShield AI. Keep patient UHID and OTP confidential.",
    {
      x: margin,
      y: 28,
      size: 7.5,
      font,
      color: slate,
    }
  );

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

/** Renders a clean rich HTML email / report body with full structured details & OTP portal instructions. */
export function buildNotificationHtml(data: NotificationReportData): string {
  const isAlert = data.event_type === "dose_alert";
  const accent = isAlert ? "#DC2626" : "#0F766E";
  const badgeLabel = EVENT_LABEL[data.event_type] ?? "CLINICAL UPDATE";
  const items: NotificationDetailItem[] = Array.isArray(data.metadata?.items)
    ? data.metadata!.items!
    : [];
  const portalUrl = data.metadata?.portal_url || "";

  const itemsTable =
    items.length > 0
      ? `<table style="width:100%; border-collapse:collapse; margin-top:14px; font-size:12px;">
          <thead>
            <tr style="background:#F1F5F9; text-align:left;">
              <th style="padding:8px 10px; border:1px solid #E2E8F0; color:#475569;">Field / Metric</th>
              <th style="padding:8px 10px; border:1px solid #E2E8F0; color:#475569;">Value</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (it) => `<tr style="${it.abnormal ? "background:#FEF2F2;" : ""}">
                  <td style="padding:7px 10px; border:1px solid #E2E8F0; font-weight:bold; color:#334155;">${escapeHtml(it.label)}</td>
                  <td style="padding:7px 10px; border:1px solid #E2E8F0; color:${it.abnormal ? "#B91C1C" : "#0F172A"}; ${it.abnormal ? "font-weight:bold;" : ""}">
                    ${escapeHtml(it.value)}${it.abnormal ? ' <span style="font-size:10px; background:#FEE2E2; color:#B91C1C; padding:1px 5px; border-radius:4px;">ABNORMAL</span>' : ""}
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>`
      : "";

  const alertBox = data.metadata?.ai_alert
    ? `<div style="margin-top:14px; background:#FEF2F2; border:1px solid #FCA5A5; border-radius:8px; padding:12px 14px; font-size:12px; color:#7F1D1D;">
         <strong style="color:#DC2626;">AI SAFETY ALERT ATTACHED:</strong><br/>
         ${escapeHtml(data.metadata.ai_alert)}
       </div>`
    : "";

  return `<!DOCTYPE html>
<html>
  <body style="font-family:Arial,sans-serif; background:#F8FAFC; color:#0F172A; margin:0; padding:24px;">
    <div style="max-width:600px; margin:0 auto; background:#FFFFFF; border:1px solid #E2E8F0; border-radius:12px; overflow:hidden;">
      <div style="background:${accent}; color:#FFFFFF; padding:18px 22px;">
        <div style="font-size:11px; font-weight:bold; letter-spacing:1px; opacity:0.9;">MEDISHIELD AI · ${badgeLabel}</div>
        <h2 style="margin:6px 0 0; font-size:18px; line-height:1.3;">${escapeHtml(data.title)}</h2>
      </div>
      <div style="padding:20px 22px;">
        <p style="margin:0 0 10px; font-size:14px; color:#334155;">Hello <strong>${escapeHtml(data.guardian_name)}</strong>,</p>
        ${
          data.metadata?.reason
            ? `<p style="margin:0 0 10px; font-size:13px; color:#0F766E;"><strong>Reason:</strong> ${escapeHtml(data.metadata.reason)}</p>`
            : ""
        }
        <p style="margin:0 0 14px; font-size:14px; line-height:1.6; color:#0F172A;">${escapeHtml(data.message)}</p>

        <div style="background:#F1F5F9; border-radius:8px; padding:12px 14px; font-size:12px; color:#334155; line-height:1.6;">
          <strong>Patient:</strong> ${escapeHtml(data.patient_name)}<br/>
          <strong>Patient UHID:</strong> <span style="font-family:monospace; font-weight:bold;">${escapeHtml(data.patient_uhid)}</span><br/>
          <strong>Time (IST):</strong> ${escapeHtml(formatTimestamp(data.sent_at))}${
            data.metadata?.recorded_by
              ? `<br/><strong>Recorded By:</strong> ${escapeHtml(data.metadata.recorded_by)}`
              : ""
          }
        </div>

        ${alertBox}
        ${itemsTable}

        ${
          data.metadata?.notes
            ? `<div style="margin-top:14px; font-size:12px; color:#475569;"><strong>Notes:</strong> ${escapeHtml(data.metadata.notes)}</div>`
            : ""
        }

        <div style="margin-top:18px; background:#F0FDFA; border:1px solid #99F6E4; border-radius:8px; padding:14px; font-size:13px; color:#134E4A; line-height:1.6;">
          <div style="font-weight:bold; margin-bottom:6px; color:#0F766E;">Access Guardian Portal (OTP Verified)</div>
          <div>1. Open: ${
            portalUrl
              ? `<a href="${portalUrl}" style="color:#0F766E; font-weight:bold; word-break:break-all;">${escapeHtml(portalUrl)}</a>`
              : `<strong>/guardian</strong>`
          }</div>
          <div>2. Enter <strong>Patient UHID:</strong> <span style="font-family:monospace; font-weight:bold;">${escapeHtml(data.patient_uhid)}</span></div>
          <div>3. Choose <strong>SMS / WhatsApp / Email OTP</strong> and verify the 6-digit code to view the live dashboard, diet/medicine logs, and PDF reports.</div>
          ${
            portalUrl
              ? `<p style="margin:12px 0 0;"><a href="${portalUrl}" style="display:inline-block; background:#0F766E; color:#FFFFFF; text-decoration:none; padding:10px 18px; border-radius:8px; font-size:13px; font-weight:bold;">Open Guardian Portal</a></p>`
              : ""
          }
        </div>
        <p style="margin:12px 0 0; font-size:11px; color:#64748B;">A downloadable PDF copy of this notification is attached to this email.</p>
      </div>
      <div style="border-top:1px solid #E2E8F0; padding:12px 22px; font-size:11px; color:#64748B;">
        Automated update from MediShield AI. Never share OTP codes or patient UHID publicly.
      </div>
    </div>
  </body>
</html>`;
}
