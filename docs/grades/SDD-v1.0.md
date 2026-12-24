# System Design Document — CvSU PII-Free Grade Showcase & Document Signing Portal (`SDD-v1.0`)

- **Status:** Draft for `/orch-build-mvp` Gate 1 Approval
- **Target Google Sheet:** `GradeShowcase` (`1atW3-wQBWjn3Qd_cAaWrCb0B0b20EPMA4pknkru4fIs`)
- **Apps Script Project:** `1InELJlDo9kpOVCD2aEW0TuDXJQ9h2B3NG4uXnNZ6i4DD75MwkE2v6oG8` (Runtime V8, `Asia/Singapore`)
- **Local Source Assets (NEVER COMMIT/PUBLISH):** `SCHOOL FILES 2026/` (9 sections: `CS1-4`, `CS1-6`, `CS3-1`, `CS4-1`–`CS4-5`, `IT1-1`)

---

## 1. Locked Architectural Decisions

| Area | Locked Decision |
|---|---|
| **Student Identity & Auth** | **Student Number + Personal PIN / Email OTP**. Public showcase stays 100% anonymized (`ANON-xxx` + section aggregates); server-side login (rate-limited via `CacheService`) issues a short-lived domain-separated HMAC-SHA256 session token unlocking personal grades & signing. |
| **Document Stamping Pipeline** | **Hybrid Cloud + Local Batch Stamper**. Students upload/draw PNG signature in web portal → GAS validates & saves to a private Google Drive folder + logs per-cell approvals in `GradeShowcase` Sheet → Instructor runs local Node.js `npm run stamp-docs` to embed PNGs into exact `.docx` table cells and write copies to `SIGNED_OUTPUT/` (zero corruption of CEIT form layouts; originals untouched). |
| **Signature Capture UX** | **Upload PNG or Draw on Canvas once** (with automatic white-background cleanup to transparent PNG + live preview), then check/sign each eligible CEIT Form & Attendance Week cell via a per-cell checklist. |
| **Grade Showcase Scope** | **Both**: (1) PII-free public showcase (section-level stats, grade distribution chart, anonymized aliases `ANON-xxx`), and (2) authenticated personal grade breakdown imported from `SCHOOL FILES 2026/*/Grades/*_GRADING_SHEET.xlsx`. |
| **Inherited from `CVSU-DAILY-BOOKING`** | GitHub Pages single-file SPA (`docs/index.html`, Tailwind CSS v4 + daisyUI 5 CDN, `?id=<DEPLOYMENT_ID>` routing, CORS simple-request `fetch()`), modular GAS files, `applyAllSystemUpgrades()` admin menu, `LockService`, `CacheService` lockout, domain-separated HMAC-SHA256, `safeCell_()`, Excel-safe bounded formulas, and Node `vm` test suites. |

---

## 2. Target Document Inventory (`SCHOOL FILES 2026/`)

Per section (9 sections total):
- **`CEIT_Forms/` (7 `.docx` files)** — Single signature cell (`SIGNATURE`) per student row in Table 1:
  - `SYLLABUS_ACCEPTANCE`, `TOS_MIDTERM`, `TOS_FINALS`, `EXAM_RETURNS_MIDTERM`, `EXAM_RETURNS_FINALS`, `GRADE_DISCUSSION_MIDTERM`, `GRADE_DISCUSSION_FINALS`
- **`Attendance/` (6–7 `.docx` files)** — Weekly signature cells (`WEEK 1`–`WEEK 4` or `WEEK 5`) per student row in Table 1:
  - Monthly files (`August`, `September`, `October`, `November`, `December`, `January`)
- **`Grades/` (1 `.xlsx` file)** — `*_GRADING_SHEET.xlsx` (`Notes`, `Lecture`, `Laboratory`, `Consolidated`, `Grading Sheet`, `Transmutation Table`).

---

## 3. Google Sheet Schema (`GradeShowcase`)

1. **`Settings`** — Key/value config: `Course/Term Label`, `Publish Public Showcase (TRUE/FALSE)`, `Signature Drive Folder ID`, `Admin Email`, `PIN Lockout Max Attempts`, `Session TTL Minutes`, `Public Portal URL`.
2. **`Student Registry` *(Private)*** — `Student Number`, `Alias Code` (`ANON-001`..), `Section`, `Email`, `PIN Hash`, `Signature File ID`, `Signature Updated At`, `Status`.
3. **`Grade Records` *(Private)*** — `Student Number`, `Alias Code`, `Section`, `Course Code`, `Lecture`, `Laboratory`, `Midterm`, `Finals`, `Final Grade`, `Transmuted`, `Remarks`, `Updated At`.
4. **`Public Showcase` *(Sanitized)*** — Bounded formula / sanitized projection (`Alias Code`, `Section`, `Course Code`, `Transmuted`, `Remarks`, `Docs Signed`). Zero PII columns.
5. **`Signature Approvals` *(Private)*** — `Approval ID`, `Timestamp`, `Student Number`, `Section`, `Doc Type`, `Cell Key` (`SIGNATURE` | `WEEK 1`..`WEEK 5`), `Signature File ID`, `Status` (`APPROVED` | `STAMPED`), `Stamped At`.
6. **`Audit Log`** — Append-only event log (login failures, signature uploads, approvals, admin upgrades — never logs PINs or raw PII).

---

## 4. Apps Script Module Layout & API Contract

| Module | Responsibility |
|---|---|
| `00_Config.js` | Sheet names, doc catalog enum, PII denylist, `safeCell_()`, `isValidDate_()`, bounded range helpers. |
| `01_Settings.js` | `loadShowcaseSettings_()`, `PropertiesService` HMAC secret bootstrap, `Audit Log` writer. |
| `02_DataSanitizer.js` | `stripPiiFields_()`, `getPublicShowcaseData_()` (aggregates + anonymized aliases), `getStudentPrivatePayload_()`. |
| `03_SetupAndUpgrades.js` | `onOpen()` menu (`⚡ Grade Showcase Admin`), `applyAllSystemUpgrades()` (creates/formats all 6 tabs, validations, bounded KPI formulas). |
| `04_AuthAndSignatures.js` | PIN hash verification, Email OTP issuance, `CacheService` rate-limiting, domain-separated HMAC session tokens, PNG signature validation & Drive storage, `LockService`-guarded per-cell approval writes. |
| `05_WebAppEndpoints.js` | `doGet(format=json&action=showcase)` (strictly PII-free) and `doPost()` (`login`, `requestOtp`, `me`, `uploadSignature`, `signCells`) using CORS simple-request `text/plain;charset=utf-8`. |

---

## 5. Thin Vertical Slices (`/orch-build-mvp` Execution Plan)

### Slice 1 — MVP Core End-to-End (Public Showcase + Student Auth + Personal Grades)
- Implement `00_Config.js`, `01_Settings.js`, `02_DataSanitizer.js`, `03_SetupAndUpgrades.js`, `04_AuthAndSignatures.js` (auth + OTP + rate limit + HMAC session), and `05_WebAppEndpoints.js` (`showcase`, `login`, `requestOtp`, `me`).
- Upgrade `docs/index.html` with Tailwind v4 + daisyUI 5 SPA: PII-free Public Showcase dashboard (section filter, grade distribution bar, anonymized table) + Student Login modal (Student Number + PIN / Email OTP) + Personal Grade Breakdown card.
- Add Node `vm` test suites verifying PII redaction, HMAC/PIN auth, lockout protection, formula safety, and JSON contracts (`npm test`).

### Slice 2 — Signature Capture & Per-Cell Document Signing
- Add client-side Signature Studio in `docs/index.html`: PNG upload + interactive HTML5 Canvas draw pad + automatic white-background-to-transparent PNG cleanup + live preview.
- Add `uploadSignature` (validates PNG header, max size, saves to Drive folder under `LockService`) and `signCells` (saves per-document & per-week approvals to `Signature Approvals`).
- Add interactive Per-Document (`CEIT_Forms`) & Per-Week (`Attendance`) Signing Checklist UI with real-time signed/pending badges.
- Add Node `vm` tests for PNG validation, Drive storage stubbing, idempotent cell approvals, and unauthorized-session rejection.

### Slice 3 — Local Grade Importer & `.docx` Signature Stamper
- Add `scripts/import-school-files.js` (local-only, never logs PII): reads `SCHOOL FILES 2026/*/Grades/*_GRADING_SHEET.xlsx` and generates sanitized import payloads for `Student Registry` and `Grade Records` (with deterministic `ANON-xxx` aliases & random initial PINs).
- Add `scripts/stamp-docs.js` (local-only): reads approved signatures + `Signature Approvals` export, injects transparent PNG images directly into the exact OOXML `<w:tc>` cells of `CEIT_Forms/*.docx` and `Attendance/*.docx`, and writes stamped files to `SIGNED_OUTPUT/` (non-destructive).
- Add automated synthetic `.docx` stamping tests (using a generated dummy `.docx` fixture — zero real PII).

---

## 6. Security & PII Guardrails
- `SCHOOL FILES 2026/` and `SIGNED_OUTPUT/` are excluded in both `.gitignore` and `.claspignore`.
- `doGet` is strictly read-only and returns **zero PII** (enforced by `stripPiiFields_()` + allowlist projection).
- `doPost` checks HMAC session token & `CacheService` lockout **before** returning personal grades or mutating Drive/Sheet state.
- `appsscript.json` updated only with needed scopes (`spreadsheets.currentonly`, `drive.file`, `script.send_mail`, `script.container.ui`) and pushed only with explicit user approval.
