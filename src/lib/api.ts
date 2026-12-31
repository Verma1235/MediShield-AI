import "server-only";
import { jsonError } from "@/lib/access";

type Handler = (request: Request) => Promise<Response>;

/** Wraps a route handler so unexpected failures return clean JSON instead of an HTML error page. */
export function route(handler: Handler): Handler {
  return async (request) => {
    try {
      return await handler(request);
    } catch (err) {
      console.error("[api]", new URL(request.url).pathname, err);
      return jsonError(err instanceof Error ? err.message : "Unexpected server error.", 500);
    }
  };
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export function cleanString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function isLocalhostUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[\:\:1\])(:\d+)?(\/|$)/i.test(url);
}

function normalizeBaseUrl(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw.trim().replace(/\/+$/, "");
}

function extractRequestOrigin(request?: Request): string {
  if (!request) return "";
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.split(",")[0]?.trim();
  if (host) {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[\:\:1\])(:\d+)?$/i.test(host);
    const proto = forwardedProto || (isLocal ? "http" : "https");
    return `${proto}://${host}`;
  }
  try {
    return normalizeBaseUrl(new URL(request.url).origin);
  } catch {
    return "";
  }
}

/**
 * Resolves the live public base URL for emails, notifications, and referral QR links.
 * Priority:
 *  1. Non-localhost live request origin (x-forwarded-host / host) — always matches active deployment/custom domain
 *  2. Non-localhost NEXT_PUBLIC_APP_URL
 *  3. Vercel automatic VERCEL_PROJECT_PRODUCTION_URL / VERCEL_URL
 *  4. Request origin (e.g. localhost/LAN IP in dev)
 *  5. NEXT_PUBLIC_APP_URL fallback
 */
export function getAppBaseUrl(request?: Request): string {
  const reqOrigin = extractRequestOrigin(request);
  if (reqOrigin && !isLocalhostUrl(reqOrigin)) return reqOrigin;

  const configured = normalizeBaseUrl(process.env.NEXT_PUBLIC_APP_URL);
  if (configured && !isLocalhostUrl(configured)) return configured;

  const vercelProd = normalizeBaseUrl(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProd) return `https://${vercelProd.replace(/^https?:\/\//i, "")}`;

  const vercelUrl = normalizeBaseUrl(process.env.VERCEL_URL);
  if (vercelUrl) return `https://${vercelUrl.replace(/^https?:\/\//i, "")}`;

  return reqOrigin || configured;
}
