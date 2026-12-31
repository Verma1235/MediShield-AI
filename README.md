# MediShield AI — Rapid Prototype

QR wristbands, AI duplicate-dose alerts, and Aadhaar-consent-gated referrals for clinics and mid-tier hospitals. One serverless Next.js app (App Router) on Supabase (Postgres, `pgvector`, Auth) and the Google Gemini API.

## Setup (about 10 minutes)

1. **Install dependencies** (Node 20 or newer):

   ```bash
   npm install
   ```

2. **Create a Supabase project**, then open the SQL Editor and run the whole of `supabase/schema.sql`.

3. **Turn off email confirmation for the demo:** Supabase Dashboard → Authentication → Sign In / Providers → Email → disable "Confirm email". With it left on, a newly registered hospital must click the emailed link before signing in.

4. **Configure environment variables:**

   ```bash
   cp .env.example .env.local
   ```

   Fill in the Supabase URL, anon key and service-role key (Project Settings → API), a Gemini API key, and a random `AADHAAR_HASH_SALT` (for example `openssl rand -hex 16`). Do not change the salt once patients are registered: every stored Aadhaar hash depends on it.

5. **Run:**

   ```bash
   npm run dev
   ```

   Open http://localhost:3000.

To deploy, import the repository into Vercel, add the same environment variables, and set `NEXT_PUBLIC_APP_URL` to the deployed URL so referral QR codes point at it.

## Live showcase script

1. **Register and wristband.** Hospital Login → Register Hospital → Register New Patient with a 12-digit test Aadhaar. The wristband QR appears with a new UHID. In Supabase, `patients` holds only `aadhaar_hash` and `aadhaar_last4`.
2. **Feed and duplicate-dose alert.** Open the patient → Quick Fill "Sample Injection" → Check & Save. A row appears in both `clinical_records` and `patient_embeddings`. Click "Sample Injection" and save again: the red alert modal blocks it.
3. **Sectioned view and chatbot.** Quick Fill "Sample Blood Report" and save (Gemini may flag the low platelets; choose "Save with Alert Attached"). Ask the assistant "What injections were given and is there any abnormal blood report?" and then "Does the patient have any MRI scan?" — the second answer is "Not recorded in patient file."
4. **Referral and Aadhaar gate.** Generate Referral QR → open the link in an incognito window → a wrong Aadhaar is rejected (HTTP 403) → the correct Aadhaar unlocks the sectioned records and chatbot.
5. **Returning patient.** Register New Patient with the same Aadhaar: the app reports the existing UHID and opens the prior history instead of creating a duplicate.

Every scanner screen has a manual entry box in case the webcam is unavailable. To scan a referral QR with a phone, `NEXT_PUBLIC_APP_URL` must be an address the phone can reach (the deployed URL, or your laptop's LAN address), and phone cameras only work in the browser over HTTPS or localhost.

## Where this build differs from the PRD

- **Embedding model.** The PRD names `text-embedding-004`, which Google has retired. The default is `gemini-embedding-001`, requested at the same 768 dimensions, so the schema is unchanged. Set `GEMINI_EMBEDDING_MODEL` to override, but never mix models in one database. `GEMINI_MODEL` overrides `gemini-2.5-flash` the same way.
- **Row Level Security.** `schema.sql` enables RLS on all five tables with no policies. The app only touches data through server routes using the service-role key, so without this the public anon key could read patient tables directly.
- **Rule-based duplicate guard.** Alongside Gemini, `check-conflict` runs a deterministic check for the same drug within 12 hours. The duplicate-dose alert therefore fires even if Gemini is slow, down, or inconsistent, and quotes the exact earlier time from the database. If the safety check cannot run at all, nothing is saved.
- **Cross-hospital access.** A hospital sees its own patients immediately. Opening a patient registered elsewhere (by scanning their wristband) asks for the patient's Aadhaar first; that consent is remembered for 12 hours in a signed, httpOnly cookie. Re-registering a returning patient counts as the same consent.
- **Hospital row creation.** The `hospitals` row is created server-side on the first authenticated request, from the name and city entered at sign-up, so it also works when email confirmation is on.
- **Extra pieces.** `/referral` (scanner page behind the landing page's "Scan Referral QR" button), `AadhaarConfirmGate`, `PatientPortal`, `ReferralGate`, `Modal`, `ToastProvider`, and `src/lib/{auth,access,api,records,format,types}.ts`.
- **Timestamps** are shown and embedded in IST (`Asia/Kolkata`), so record cards and chatbot citations match.

## Known limits of the prototype

- Aadhaar entry is not eKYC: knowing the number is treated as consent. OTP verification is the Phase 2 roadmap item shown on the consent gate.
- There is no rate limiting on the Aadhaar gate or the AI routes. Add it before any real-world use.
- UHIDs use four random digits (10,000 per year), as specified. Widen this for production.
- AI alerts support staff; they do not replace clinical judgement.

---

## Contributions: Guardian Mapping, Automated Dose Reminders & Multi-Channel Notifications

This contribution extends MediShield AI with a complete, serverless-compatible **Guardian Notification System** so family members/caregivers automatically receive alerts whenever a **medicine or injection is administered** or a **scheduled dose time is due** — with minimal changes to the existing codebase.

### What Was Implemented

1. **Patient ↔ Guardian Mapping (`patient_guardians`)**
   - Link one or more guardians to a patient using **contact number** (required, normalized to E.164 e.g. `+91...`) and optional **email address** + optional **12-digit Aadhaar** (stored strictly as a salted SHA-256 `aadhaar_hash` and `aadhaar_last4` — never plaintext).
   - Per-guardian toggles: `notify_on_dose_given`, `notify_on_dose_due`, `is_primary`, `is_active`, and `preferred_channel` (`in_app` | `whatsapp` | `sms` | `email` | `webhook`).
   - Duplicate active mapping for the same `(patient_id, phone_number)` is prevented at the database level.

2. **Automated Medication Schedules & Cron Reminders (`medication_schedules`)**
   - Hospital staff can schedule daily medicine/injection timings in IST (`Asia/Kolkata`, e.g. `09:00`, `14:00`, `21:00`) with optional dosage, route, frequency, end date, and instructions.
   - Automated endpoint `/api/cron/medication-reminders` checks active schedules within a configurable minute window (default `±15 min`).
   - **Idempotent deduplication:** Unique partial index on `(guardian_id, schedule_id, slot_key)` ensures running the cron repeatedly never sends duplicate reminders for the same dose slot.
   - Includes in-app **Check Due Now** and **Test Reminder** actions for live demos without waiting for a cron tick.

3. **Multi-Channel Notification Engine (`guardian_notifications` + `src/lib/notifications.ts`)**
   - Automatically triggers on:
     - `guardian_linked` — when a guardian is mapped to a patient.
     - `dose_given` — when a `medicine` or `injection` is saved via `POST /api/records/create` (non-blocking hook).
     - `dose_alert` — when a `medicine` or `injection` is saved with an AI safety override alert attached.
     - `dose_due` — when a scheduled reminder slot is due.
   - Supported delivery channels (zero-config fallback keeps everything working in the Guardian Portal inbox even when external providers are unset):
     - **In-App Guardian Portal** (default, always logged in `guardian_notifications`)
     - **Email** — Styled HTML + plain-text emails containing **Guardian Portal link, UHID, and login instructions**. Supports **Gmail SMTP (`nodemailer` App Password)** and **Resend REST API**.
     - **WhatsApp (Official Meta Cloud API — recommended free tier)** — Serverless Graph API (`v21.0`) adapter supporting `hello_world`, custom 2-variable templates (`{{1}}`, `{{2}}`), and freeform 24h-window text. Takes priority over Twilio WhatsApp when `META_WA_TOKEN` + `META_WA_PHONE_NUMBER_ID` are set.
     - **WhatsApp & SMS (Twilio)** — Supports Twilio SMS, WhatsApp Sandbox (`whatsapp:+14155238886`), and Content API templates (`TWILIO_WHATSAPP_CONTENT_SID`).
     - **Generic Webhook** — Optional HMAC-signed POST webhook for custom SMS/WhatsApp/push gateways (n8n, Zapier, etc.).
   - Logs exact provider status, message ID / SID, or error code & hint inside `guardian_notifications.provider_response`.

4. **Dedicated Public Guardian Portal (`/guardian`)**
   - Public, read-only portal supporting `?uhid=MS-2026-XXXX` pre-fill.
   - Zero patient data is returned before verifying **Patient UHID + Guardian Contact Number** (or optional linked **Aadhaar**).
   - Shows unread alert count, mark-as-read actions, scheduled IST timings, recently administered medicines/injections, and **auto-refreshes every 20 seconds** (plus on tab focus).

5. **Hospital Management UI (`GuardianNotificationsPanel.tsx`)**
   - Mounted inside `PatientPortal.tsx` in **hospital mode only** (referral view stays untouched).
   - Three tabs: **Guardians**, **Dose Schedule**, and **Notifications** (live audit log).
   - Shows live provider status pills (`WhatsApp (Meta/Twilio)`, `SMS`, `Email`, `Auto-Cron` — boolean flags only, never exposing secrets).
   - Per-guardian one-click **Test** button and auto-refresh whenever a new clinical record is saved.

6. **Database Security**
   - RLS is enabled on all three new tables (`patient_guardians`, `medication_schedules`, `guardian_notifications`) with **no public policies**.
   - Privileges are explicitly revoked from `anon` and `authenticated`, allowing access strictly through server-side API routes using the service-role key.

---

### Folder Structure (New & Modified Files)

```text
MediShield-AI/
├── supabase/
│   └── migrations/
│       ├── 003_guardians_and_notifications.sql   # [NEW] patient_guardians, medication_schedules, guardian_notifications + RLS
│       └── 004_guardian_email_channel.sql        # [NEW] email column + 'email' channel check constraints
├── src/
│   ├── app/
│   │   ├── guardian/
│   │   │   └── page.tsx                          # [NEW] Public /guardian portal route (?uhid=... pre-fill)
│   │   └── api/
│   │       ├── guardians/route.ts                # [NEW] GET/POST/PATCH/DELETE patient-guardian mapping
│   │       ├── medication-schedules/route.ts     # [NEW] GET/POST/PATCH/DELETE IST dose schedules
│   │       ├── notifications/
│   │       │   ├── route.ts                      # [NEW] GET hospital notification audit log
│   │       │   └── test/route.ts                 # [NEW] GET provider status flags; POST one-click test alert
│   │       ├── cron/
│   │       │   └── medication-reminders/route.ts # [NEW] GET/POST automated due-dose reminder dispatcher
│   │       ├── guardian/
│   │       │   ├── verify/route.ts               # [NEW] POST public guardian verification & portal data
│   │       │   └── notifications/read/route.ts   # [NEW] POST mark guardian notification(s) as read
│   │       └── records/
│   │           └── create/route.ts               # [MOD] Non-blocking hook -> notifyGuardiansOfRecord()
│   ├── components/
│   │   ├── GuardianNotificationsPanel.tsx        # [NEW] Hospital UI: Guardians | Dose Schedule | Notifications + Test
│   │   ├── GuardianPortalClient.tsx              # [NEW] Public guardian verification gate + live inbox/schedule
│   │   ├── PatientPortal.tsx                     # [MOD] Mounts GuardianNotificationsPanel in hospital mode
│   │   └── Navbar.tsx                            # [MOD] Adds "Guardian Portal" link on public header
│   └── lib/
│       ├── guardian.ts                           # [NEW] Phone/email/time normalization, IST helpers, authorizeGuardianAccess()
│       ├── notifications.ts                      # [NEW] Multi-channel engine (In-App, Email, Meta WA, Twilio, Webhook) + cron runner
│       └── types.ts                              # [MOD] Appends guardian, schedule, and notification types
├── .env.example                                  # [MOD] Documents optional CRON, Email, Twilio, Meta WA, Webhook keys
└── package.json / package-lock.json              # [MOD] Adds nodemailer & @types/nodemailer for SMTP email
```

---

### Working Flow

```mermaid
flowchart TD
    A["Hospital Staff Maps Guardian (Phone + Optional Email/Aadhaar)"] --> B["POST /api/guardians -> patient_guardians"]
    B --> C["Welcome Notification (guardian_linked)"]

    D["Staff Logs Medicine / Injection"] --> E["POST /api/records/create"]
    E --> F["Save clinical_records + patient_embeddings"]
    F --> G["notifyGuardiansOfRecord() -> dose_given / dose_alert"]

    H["Staff Adds Daily IST Dose Schedule"] --> I["POST /api/medication-schedules"]
    I --> J["Automated Cron / Check Due Now -> /api/cron/medication-reminders"]
    J --> K["dispatchDueMedicationReminders() (idempotent slot dedupe) -> dose_due"]

    C --> L["Multi-Channel Delivery Engine (src/lib/notifications.ts)"]
    G --> L
    K --> L

    L --> M["Log to guardian_notifications (In-App Inbox)"]
    L --> N["Optional External Delivery: Meta WA / Twilio WA & SMS / Gmail SMTP / Resend / Webhook"]

    M --> O["Guardian Opens /guardian?uhid=MS-YYYY-XXXX"]
    O --> P["POST /api/guardian/verify (UHID + Phone or Aadhaar)"]
    P --> Q["Read-Only Portal: Live Alerts, IST Schedule & Given Medicines"]
```

---

### API Endpoints Summary

| Route | Method(s) | Auth | Purpose |
|---|---|---|---|
| `/api/guardians` | `GET, POST, PATCH, DELETE` | Hospital session (`authorizePatient`) | Manage guardian mappings & notification preferences |
| `/api/medication-schedules` | `GET, POST, PATCH, DELETE` | Hospital session (`authorizePatient`) | Manage patient's daily IST medicine/injection reminder times |
| `/api/notifications` | `GET` | Hospital session (`authorizePatient`) | View notification delivery log for a patient |
| `/api/notifications/test` | `GET, POST` | Hospital session | `GET` provider status booleans; `POST` send a test alert to one guardian |
| `/api/cron/medication-reminders` | `GET, POST` | `Bearer <CRON_SECRET>` or Hospital session (`POST` w/ `patient_id`) | Check active schedules and send deduplicated `dose_due` alerts |
| `/api/guardian/verify` | `POST` | Public (UHID + Phone or Aadhaar) | Unlock read-only guardian portal data |
| `/api/guardian/notifications/read` | `POST` | Guardian credentials | Mark one or all notifications as read |

---

### Additional Setup for This Contribution

1. **Run SQL Migrations in Supabase SQL Editor** (after `supabase/schema.sql`):
   - `supabase/migrations/003_guardians_and_notifications.sql`
   - `supabase/migrations/004_guardian_email_channel.sql`
2. **Optional Environment Variables** (`.env.local` — see `.env.example`):
   - **Auto-Cron Protection:** `CRON_SECRET` — trigger `GET /api/cron/medication-reminders` with `Authorization: Bearer <CRON_SECRET>` every 5–15 minutes from Vercel Cron, GitHub Actions, or cron-job.org.
   - **Email (pick one):**
     - *Gmail SMTP (sends to any email):* `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASS` (16-char Google App Password)
     - *Resend API:* `RESEND_API_KEY`, `EMAIL_FROM`
   - **WhatsApp (pick one):**
     - *Meta WhatsApp Cloud API (recommended free tier):* `META_WA_TOKEN`, `META_WA_PHONE_NUMBER_ID`, `META_WA_TEMPLATE_NAME`, `META_WA_TEMPLATE_LANG`
     - *Twilio WhatsApp Sandbox:* `TWILIO_ACCOUNT_SID` (`AC...`), `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`, optional `TWILIO_WHATSAPP_CONTENT_SID` (`HX...`)
   - **SMS (Twilio):** `TWILIO_ACCOUNT_SID` (`AC...`), `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM`
   - **Generic Webhook:** `GUARDIAN_WEBHOOK_URL`, optional `GUARDIAN_WEBHOOK_SECRET`
3. **Production Verification Notes:**
   - Restart `npm run dev` whenever `.env.local` changes.
   - Set `NEXT_PUBLIC_APP_URL` to your deployed URL (or LAN IP) so emailed portal links open on mobile devices.
   - Note: Free-tier sandboxes (Twilio Sandbox / Meta dev mode) only deliver to pre-joined/allowed test numbers; sending to arbitrary WhatsApp numbers requires Meta Business Verification and an approved Utility message template (no code changes needed — only updating `.env.local`).
