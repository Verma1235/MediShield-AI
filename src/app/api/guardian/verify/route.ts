import { jsonError } from "@/lib/access";
import { route } from "@/lib/api";

/**
 * Phone-only guardian verification has been replaced by SMS / WhatsApp / Email OTP verification.
 */
export const POST = route(async () => {
  return jsonError(
    "OTP verification is required for Guardian Portal access. Use /api/guardian/otp/request and /api/guardian/otp/verify.",
    403
  );
});
