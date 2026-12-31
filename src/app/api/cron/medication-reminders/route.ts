import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { authorizePatient, jsonError } from "@/lib/access";
import { getAppBaseUrl, readBody, route } from "@/lib/api";
import { dispatchDueMedicationReminders } from "@/lib/notifications";

function hasValidCronSecret(request: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return false;

  const bufA = Buffer.from(token, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * GET /api/cron/medication-reminders
 * Automated scheduler endpoint (Vercel Cron / GitHub Actions / cron-job.org).
 * Requires header: Authorization: Bearer <CRON_SECRET>
 */
export const GET = route(async (request) => {
  if (!hasValidCronSecret(request)) {
    return jsonError("Unauthorized cron invocation. Set and pass CRON_SECRET Bearer token.", 401);
  }

  const url = new URL(request.url);
  const windowParam = Number(url.searchParams.get("window_minutes") ?? 15);
  const windowMinutes =
    Number.isFinite(windowParam) && windowParam >= 1 && windowParam <= 180 ? windowParam : 15;

  const summary = await dispatchDueMedicationReminders({ windowMinutes, baseUrl: getAppBaseUrl(request) });
  return NextResponse.json(summary);
});

/**
 * POST /api/cron/medication-reminders
 * Can be called either by:
 *  1. An automated cron with Authorization: Bearer <CRON_SECRET> (scans all active schedules), OR
 *  2. A signed-in hospital staff member passing { patient_id, force? } to run an instant check/test.
 */
export const POST = route(async (request) => {
  if (hasValidCronSecret(request)) {
    const body = await readBody(request);
    const windowParam = Number(body.window_minutes ?? 15);
    const windowMinutes =
      Number.isFinite(windowParam) && windowParam >= 1 && windowParam <= 180 ? windowParam : 15;
    const summary = await dispatchDueMedicationReminders({ windowMinutes, baseUrl: getAppBaseUrl(request) });
    return NextResponse.json(summary);
  }

  const body = await readBody(request);
  const auth = await authorizePatient(body.patient_id);
  if (!auth.ok) return auth.response;

  const windowParam = Number(body.window_minutes ?? 15);
  const windowMinutes =
    Number.isFinite(windowParam) && windowParam >= 1 && windowParam <= 180 ? windowParam : 15;

  const summary = await dispatchDueMedicationReminders({
    patientId: auth.patient.id,
    windowMinutes,
    forceCurrentSlot: body.force === true,
    baseUrl: getAppBaseUrl(request),
  });

  return NextResponse.json(summary);
});
