import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { clearGuardianSessionCookie } from "@/lib/guardian";

/** POST /api/guardian/logout — Clears the OTP-issued guardian session cookie. */
export const POST = route(async () => {
  await clearGuardianSessionCookie();
  return NextResponse.json({ ok: true });
});
