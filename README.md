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

## Contributions: Guardian Notifications, Settings, OTP Portal & Shift Handover Tracker

This contribution extends MediShield AI with a complete, serverless-compatible **Guardian Notification System**, **Hospital Notification Settings**, **OTP-Verified Guardian Portal**, **HTML/PDF Clinical Update Reports**, and a **Database-Synced Nursing Shift Handover Tracker** — keeping all existing auth, wristband QR, conflict guard, RAG chatbot, and referral flows intact.

### What Was Implemented

1. **Patient ↔ Guardian Mapping & Edit (`patient_guardians`)**
   - Link one or more guardians to a patient using **contact number** (required, normalized to E.164 e.g. `+91...`), optional **email address**, and optional **12-digit Aadhaar** (stored strictly as a salted SHA-256 `aadhaar_hash` and `aadhaar_last4` — never plaintext).
   - Full **Edit** option on every guardian card to update name, relationship, phone, email, optional Aadhaar, **sending channel**, primary/active state, and granular event toggles:
     - `notify_on_dose_given` (Medicine / Injection given)
     - `notify_on_diet` (Meal / Diet logged)
     - `notify_on_dose_due` (Scheduled dose reminders)
     - `notify_on_report` (Blood / ECG reports)
   - Duplicate active mapping for the same `(patient_id, phone_number)` is prevented at the database level.

2. **Hospital Notification Settings (`/dashboard/settings`)**
   - Toggle active delivery channels hospital-wide: **SMS (Fast2SMS Quick SMS)**, **WhatsApp (Fast2SMS / Meta fallback)**, **Email (HTML + PDF)**, and **In-App Guardian Portal**.
   - Toggle automatic event triggers: **Medicine & Injection**, **Meal / Diet**, **Scheduled Dose Reminders**, **Blood / ECG Reports**, and **AI Safety Alerts**.
   - Displays live provider configuration badges (booleans only — never exposing secrets).
   - Notifications fire only when **both** the hospital setting and the individual guardian toggle are enabled.

3. **Automated Medication Schedules & Cron Reminders (`medication_schedules`)**
   - Hospital staff can schedule daily medicine/injection timings in IST (`Asia/Kolkata`, e.g. `09:00`, `14:00`, `21:00`) with dosage, route, frequency, end date, and instructions.
   - Automated endpoint `/api/cron/medication-reminders` (plus GitHub Actions workflow `.github/workflows/medication-reminders.yml`) checks active schedules within a configurable minute window (default `±15 min`).
   - **Idempotent deduplication:** Unique partial index on `(guardian_id, schedule_id, slot_key)` ensures repeated cron runs never double-notify for the same dose slot.
   - Includes in-app **Check Due Now** and **Test Reminder** buttons for instant verification.

4. **Multi-Channel Notification Engine (`src/lib/notifications.ts`) — Fast2SMS, Email, Meta Fallback**
   - **Twilio removed** and replaced cleanly with **Fast2SMS**:
     - **SMS:** Fast2SMS Quick SMS (`POST https://www.fast2sms.com/dev/bulkV2`, `route: "q"`, 10-digit Indian mobile).
     - **WhatsApp:** Fast2SMS WhatsApp API (`GET https://www.fast2sms.com/dev/whatsapp` with `authorization`, `message_id`, `numbers`, `variables_values=v1|v2`; pipe/newline sanitization included).
     - **WhatsApp Fallback:** Optional Meta WhatsApp Cloud API (`v21.0`) when `FAST2SMS_WA_MESSAGE_ID` is unset.
   - **Email (HTML + PDF Attachment):** Styled HTML email + real attached A4 PDF summary via **Gmail SMTP (`nodemailer`)** or **Resend REST API**, including live portal URL and OTP login instructions.
   - **Generic Webhook:** Optional HMAC-signed POST webhook.
   - **Dynamic Host URL (`getAppBaseUrl(request)`):** Automatically resolves the active deployment domain (`x-forwarded-host`/`host` + `proto`, non-localhost `NEXT_PUBLIC_APP_URL`, Vercel auto URLs) so emails, notifications, and referral QR links never send static `localhost` links in production.
   - Automatically triggers on: `guardian_linked`, `dose_given`, `dose_alert`, `diet_logged`, `report_added`, and `dose_due`.

5. **Detailed HTML & Downloadable PDF Notification Reports (`src/lib/pdf.ts`)**
   - Pure-JS A4 PDF generation using **`pdf-lib`** (zero headless Chrome — fully Vercel serverless compatible).
   - Stores a structured `metadata` JSONB snapshot inside `guardian_notifications` (exact reason, clinical fields, diet items/intake, lab values with `[ABNORMAL]` highlights, recorded by, AI alert, portal URL).
   - View/download endpoints:
     - Hospital: `GET /api/notifications/[id]/pdf?patient_id=...` (`&format=html` for HTML view)
     - Guardian: `GET /api/guardian/notifications/[id]/pdf` (`&format=html` for HTML view)

6. **OTP-Verified Public Guardian Portal (`/guardian`)**
   - Direct phone-only unlock is disabled (`POST /api/guardian/verify` returns `403 OTP verification required`).
   - 2-step **6-digit OTP verification** via **Email / SMS (Fast2SMS Quick) / WhatsApp**:
     - Salted SHA-256 OTP hash stored in `guardian_otps` (never plaintext), 10-minute expiry, 45-second request cooldown, max 5 verification attempts.
     - On success, issues a **12-hour HMAC-signed `httpOnly` cookie** (`ms_guardian_session`) validated with `timingSafeEqual`.
   - Read-only dashboard displays: unread alert count, mark-as-read actions, **HTML/PDF download buttons**, active IST dose schedules, recent medicines/injections, **recent meals & diet logs**, and auto-refreshes every 20 seconds (plus on tab focus).

7. **Database-Synced Nursing Shift Handover Tracker (`WristbandQrCard.tsx` + `/api/shift-tasks`)**
   - Upgraded from `localStorage`-only to Supabase-synced (`shift_handover_tasks`) with graceful `localStorage` fallback.
   - Full **Add / Edit / Delete** CRUD on **all** tasks (default + custom) and nested **sub-options** (`Medicine / Oral Dose`, `Injection`, `Diet / Meal`, `Report`, `Vitals`, `Other`).
   - Shift filter (`All Shifts`, `Morning`, `Evening`, `Night`), staff/nurse name tracking, **Sync Logs** from today's `clinical_records`, inline **Confirm Reset** for next shift, auto-completing parent tasks when all sub-items are done, and nested sub-items rendered on the printed wristband tag.

8. **Database Security**
   - RLS is enabled on all new tables (`patient_guardians`, `medication_schedules`, `guardian_notifications`, `hospital_notification_settings`, `guardian_otps`, `shift_handover_tasks`) with **no public policies**.
   - Privileges are revoked from `anon` and `authenticated`, allowing access strictly via server-side API routes using the service-role key.

---

### Folder Structure (New & Modified Files)

```text
MediShield-AI/
├── .github/workflows/
│   └── medication-reminders.yml                   # [NEW] Scheduled cron trigger (every 10 min)
├── supabase/migrations/
│   ├── 003_guardians_and_notifications.sql        # [NEW] patient_guardians, medication_schedules, guardian_notifications
│   ├── 004_guardian_email_channel.sql             # [NEW] email column + 'email' channel constraints
│   ├── 005_settings_otp_and_events.sql            # [NEW] hospital_notification_settings, guardian_otps, diet/report prefs, metadata
│   └── 006_shift_handover_tasks.sql               # [NEW] shift_handover_tasks with sub_items JSONB
├── src/
│   ├── app/
│   │   ├── dashboard/settings/page.tsx            # [NEW] Hospital notification services & event settings page
│   │   ├── guardian/page.tsx                      # [NEW] Public OTP-gated /guardian portal (?uhid=... pre-fill)
│   │   └── api/
│   │       ├── settings/notifications/route.ts    # [NEW] GET/PUT hospital notification settings
│   │       ├── shift-tasks/route.ts               # [NEW] GET/POST/PATCH/DELETE handover tasks + sync/reset
│   │       ├── guardians/route.ts                 # [NEW] GET/POST/PATCH(edit)/DELETE guardian mappings
│   │       ├── medication-schedules/route.ts      # [NEW] GET/POST/PATCH/DELETE IST dose schedules
│   │       ├── notifications/
│   │       │   ├── route.ts                       # [NEW] GET hospital notification audit log
│   │       │   ├── test/route.ts                  # [NEW] GET provider flags; POST test notification
│   │       │   └── [id]/pdf/route.ts              # [NEW] GET hospital notification PDF/HTML download
│   │       ├── cron/medication-reminders/route.ts # [NEW] GET/POST automated due-dose reminder dispatcher
│   │       ├── guardian/
│   │       │   ├── otp/request/route.ts           # [NEW] POST send 6-digit OTP (SMS/WA/Email)
│   │       │   ├── otp/verify/route.ts            # [NEW] POST verify OTP & set signed cookie
│   │       │   ├── session/route.ts               # [NEW] GET authenticated guardian dashboard payload
│   │       │   ├── logout/route.ts                # [NEW] POST clear guardian session cookie
│   │       │   ├── verify/route.ts                # [NEW] Deprecated (returns 403 OTP required)
│   │       │   └── notifications/
│   │       │       ├── read/route.ts              # [NEW] POST mark notification(s) as read
│   │       │       └── [id]/pdf/route.ts          # [NEW] GET guardian PDF/HTML download
│   │       ├── records/create/route.ts            # [MOD] Non-blocking hook for med, diet & report alerts
│   │       └── referrals/create/route.ts          # [MOD] Uses getAppBaseUrl(request)
│   ├── components/
│   │   ├── NotificationSettingsClient.tsx         # [NEW] Services & events settings UI
│   │   ├── GuardianNotificationsPanel.tsx         # [NEW] Guardians (w/ Edit) | Dose Schedule | Notifications (w/ PDF/HTML)
│   │   ├── GuardianPortalClient.tsx               # [NEW] 2-step OTP login + live inbox, diet & medicine portal
│   │   ├── WristbandQrCard.tsx                    # [MOD] DB-synced full CRUD + nested sub-options + print view
│   │   ├── PatientPortal.tsx                      # [MOD] Mounts GuardianNotificationsPanel in hospital mode
│   │   └── Navbar.tsx                             # [MOD] Adds Settings (hospital) & Guardian Portal (public) links
│   └── lib/
│       ├── api.ts                                 # [MOD] Adds getAppBaseUrl(request)
│       ├── guardian.ts                            # [NEW] Phone/email/OTP/cookie helpers & Fast2SMS 10-digit formatter
│       ├── notifications.ts                       # [NEW] Fast2SMS SMS/WA, Email w/ PDF, Meta fallback, OTP & cron engine
│       ├── pdf.ts                                 # [NEW] pdf-lib A4 PDF generator + rich HTML report renderer
│       ├── settings.ts                            # [NEW] Hospital notification settings loader & defaults
│       └── types.ts                               # [MOD] Adds guardian, settings, metadata, and shift task types
├── .env.example                                   # [MOD] Cleaned to active keys (Fast2SMS, SMTP, Cron, optional fallbacks)
└── package.json / package-lock.json               # [MOD] Adds nodemailer, @types/nodemailer, pdf-lib
```

---

### Working Flow

```mermaid
flowchart TD
    A["Hospital Admin Configures Services & Events (/dashboard/settings)"] --> B["hospital_notification_settings"]
    C["Staff Maps / Edits Guardian (Phone, Email, Channel, Med/Diet/Due/Report Toggles)"] --> D["POST/PATCH /api/guardians -> patient_guardians"]

    E["Staff Logs Medicine / Injection / Diet / Report"] --> F["POST /api/records/create"]
    F --> G["notifyGuardiansOfRecord() (checks hospital settings + guardian toggles)"]

    H["Staff Adds IST Dose Schedule"] --> I["POST /api/medication-schedules"]
    I --> J["Cron / Check Due Now -> /api/cron/medication-reminders"]
    J --> K["dispatchDueMedicationReminders() (idempotent dedupe) -> dose_due"]

    D --> L["Multi-Channel Engine (src/lib/notifications.ts)"]
    G --> L
    K --> L

    L --> M["Snapshot metadata + PDF/HTML Report -> guardian_notifications"]
    L --> N["External Delivery: Fast2SMS Quick SMS / Fast2SMS WA / Gmail SMTP (w/ PDF) / Resend / Meta WA"]

    O["Guardian Opens /guardian?uhid=MS-YYYY-XXXX"] --> P["Step 1: POST /api/guardian/otp/request (SMS / WA / Email OTP)"]
    P --> Q["Step 2: POST /api/guardian/otp/verify -> 12h httpOnly Signed Cookie"]
    Q --> R["GET /api/guardian/session: Live Alerts + PDF/HTML + Schedule + Meds + Diet"]

    S["Staff Opens Wristband QR"] --> T["/api/shift-tasks (Synced DB CRUD + Sub-Options + Print Handover Tag)"]
```

---

### API Endpoints Summary

| Route | Method(s) | Auth | Purpose |
|---|---|---|---|
| `/api/settings/notifications` | `GET, PUT` | Hospital session | Manage enabled channels & event triggers + provider status |
| `/api/guardians` | `GET, POST, PATCH, DELETE` | Hospital session (`authorizePatient`) | Map, edit (channel/prefs/contact/Aadhaar), or remove guardians |
| `/api/medication-schedules` | `GET, POST, PATCH, DELETE` | Hospital session (`authorizePatient`) | Manage patient's daily IST dose reminder timings |
| `/api/notifications` | `GET` | Hospital session (`authorizePatient`) | View notification audit log |
| `/api/notifications/[id]/pdf` | `GET` | Hospital session (`authorizePatient`) | Download PDF or view HTML (`?format=html`) report |
| `/api/notifications/test` | `GET, POST` | Hospital session | `GET` provider status flags; `POST` send one-click test alert |
| `/api/cron/medication-reminders` | `GET, POST` | `Bearer <CRON_SECRET>` or Hospital session | Send deduplicated `dose_due` alerts |
| `/api/guardian/otp/request` | `POST` | Public | Send 6-digit OTP via Email / SMS / WhatsApp |
| `/api/guardian/otp/verify` | `POST` | Public | Verify OTP & set 12h signed `httpOnly` cookie |
| `/api/guardian/session` | `GET` | Guardian OTP cookie | Load alerts, schedules, meds, and diet logs |
| `/api/guardian/logout` | `POST` | Guardian OTP cookie | Clear guardian session cookie |
| `/api/guardian/notifications/read` | `POST` | Guardian OTP cookie | Mark notification(s) as read |
| `/api/guardian/notifications/[id]/pdf` | `GET` | Guardian OTP cookie | Download PDF or view HTML (`?format=html`) report |
| `/api/shift-tasks` | `GET, POST, PATCH, DELETE` | Hospital session (`authorizePatient`) | Full CRUD, `sync_logs`, and `reset_shift` for nursing handover tasks |

---

### Setup Order for This Contribution

1. **Install packages:** `npm install` (installs `nodemailer`, `@types/nodemailer`, and `pdf-lib`).
2. **Run Supabase SQL Migrations** in order (after `supabase/schema.sql`):
   - `supabase/migrations/003_guardians_and_notifications.sql`
   - `supabase/migrations/004_guardian_email_channel.sql`
   - `supabase/migrations/005_settings_otp_and_events.sql`
   - `supabase/migrations/006_shift_handover_tasks.sql`
3. **Environment Variables** (`.env.local` & Vercel — see cleaned `.env.example`):
   - **Fast2SMS (SMS & WhatsApp):** `FAST2SMS_API_KEY`, `FAST2SMS_WA_MESSAGE_ID`
   - **Email (Gmail SMTP):** `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASS` (16-char Google App Password) — *or* `RESEND_API_KEY` + `EMAIL_FROM`
   - **Cron Protection:** `CRON_SECRET`
   - **Optional Fallbacks:** `META_WA_TOKEN` + `META_WA_PHONE_NUMBER_ID` + `META_WA_TEMPLATE_NAME`, or `GUARDIAN_WEBHOOK_URL`
   - **Live URL:** `NEXT_PUBLIC_APP_URL` (auto-detected from live host headers on Vercel/production)
4. **GitHub Actions Cron (optional):** Add `MEDISHIELD_APP_URL` and `CRON_SECRET` as repository secrets to enable `.github/workflows/medication-reminders.yml`.
