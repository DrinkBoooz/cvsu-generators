# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary — CvSU faculty / instructors:** Preparing standardized CEIT departmental Word forms (`.docx`), monthly attendance sheets (`.docx`), and formula-preserving Excel grading workbooks (`.xlsx`) from registrar schedules and student rosters; scanning classroom attendance (`P`/`A`/`L`/`E` for `LEC`/`LAB`) on mobile phones; and—with the planned Grade Consultation Portal integration—managing grade imports, `ACTIVE`/`NO CLASS` attendance dates, browser-based `.docx` signature stamping, student account lookups/resets, term rollovers, and feedback triage across multiple sections.
- **Primary — CvSU CEIT students:** Generating and saving offline classroom attendance QR passes on their phones, and—with the planned Grade Consultation Portal integration—checking personal class standing and component-level grade breakdowns while completing required CEIT Quality Form (QF) and monthly attendance electronic signatures on mobile phones or shared campus PCs.
- **Secondary — Adopting CvSU instructors:** Copying the Google Sheet templates (`File -> Make a copy`) and deploying their own isolated Google Apps Script Web Apps (`/exec`) to reuse the shared static GitHub Pages portals with zero server cost or CLI setup.
- **Secondary — Department / QMS auditors:** Reviewing generated and signature-stamped QF `.docx` forms alongside traceable electronic-signature approval and audit records (`Signature Approvals` and `Audit Log`) under RA 8792 and ISO 9001:2015 Clause 7.5.

## Product Purpose

Provide a unified, offline-capable, zero-server academic automation suite for Cavite State University (CvSU) that connects instructor document generation, classroom attendance capture, and student grade consultation with electronic-signature collection in one cohesive ecosystem.

Success means:
- Instructors transform raw master schedules (`.xls`/`.xlsx`) and registrar rosters (`.xlsx`/`.xls`/`.csv`) into submission-ready CEIT `.docx` forms, monthly attendance `.docx` sheets, and formula-intact `.xlsx` grading workbooks in minutes without manual copy-paste or formatting drift.
- Classroom attendance flows seamlessly from student offline QR passes and instructor phone scans (`P`/`A`/`L`/`E`) through isolated instructor-owned Google Sheets into the desktop offline SQLite ledger and filled official `.docx` attendance sheets.
- With the planned `CVSU-GRADE-SHOWCASE` integration, students understand their exact grade breakdown without emailing instructors for clarification, sign eligible QF forms and attendance cells accurately in one flow, and instructors stamp those signatures non-destructively back into the original `.docx` layouts.
- Zero personally identifiable student data (names, IDs, emails, PINs, or signatures) leaks publicly or into Git/Clasp.

## Positioning

An end-to-end, privacy-first academic suite built specifically around Cavite State University's official CEIT Quality Forms, Excel grading workbooks, and zero-infrastructure faculty realities. Unlike generic LMS platforms or paid SaaS form tools, it pairs a native Windows desktop automation engine (deterministic structural template inspection with zero hardcoded coordinates and full OpenXML formula/layout preservation) with zero-server, multi-tenant GitHub Pages portals backed by each instructor's own private Google Workspace (Sheets + Drive + Apps Script), keeping student PII out of shared servers and out of plaintext Sheets (`Verify Hash` HMAC-SHA256 + hashed PINs).

## Operating Context

- **Desktop Document Generation (`executable_test/`):** Windows 10/11 (x64) PyWebView desktop application (`CvSU Gen.exe`, WebView2 host, `.NET Framework 4.7.2+` WinForms OLE drag-and-drop). Instructors load a master schedule and class rosters, configure subject/lab/alias rules or custom `.docx` templates, run pre-flight validation, and batch-generate categorized output trees (`<Output>/<Course_Sec>/CEIT_Forms/`, `Attendance/`, and `<Course_Sec>_<SchedCode>_GRADING_SHEET.xlsx`).
- **Classroom Attendance Ecosystem (`docs/` + `apps_script/` + Desktop Attendance Ledger):**
  - **Student QR Pass Portal (`docs/pass.html`):** Students enter Student ID and section (plus optional personal PIN) to generate and cache an offline PNG QR pass on their phone.
  - **Instructor Phone Scanner (`docs/index.html`):** Offline-first mobile scanner (`P`/`A`/`L`/`E`, `LEC`/`LAB`, optional physical School ID verification) queuing scans locally and syncing to the instructor's `/exec` Apps Script endpoint.
  - **Desktop Sync & Export:** CvSU Gen Desktop exports roster CSVs for Google Sheets, fetches synced scans into a local SQLite ledger, and exports filled official `.docx` monthly attendance sheets.
- **Grade Consultation & Electronic Signature Portal (`docs/grades/` + `apps_script/grades/`):**
  - **Student flow:** Open hosted GitHub Pages portal (`?id=<DEPLOYMENT_ID>`, installable PWA), sign in with Student Number + 6-digit PIN (or first-time sign-up / Forgot PIN OTP), save handwritten signature PNG, complete 1-click sign-all for eligible QF forms and active attendance dates, review grade breakdown, optionally print receipt, change PIN, or submit feedback. Shared-PC sign-out clears session state.
  - **Instructor web admin flow (`?id=<DEPLOYMENT_ID>&admin=1`):** Unlock with Admin Passcode to run 6 workflows (Import/Update Grades Only from generated `*_GRADING_SHEET.xlsx` folders, Section-Chunked browser `.docx` Stamper producing `SIGNED_OUTPUT.zip`, New Term Reset, Class Dates `ACTIVE`/`NO CLASS` toggles, Account Lookup & Reset, and Student Feedback triage) plus CSV progress export.
  - **Instructor Google Sheets flow:** 11 color-coded tabs (`Overview Dashboard`, `How to Use & FAQ`, `Settings`, `Navigation Sidebar`, `Get Shareable Portal Links`, etc.) per instructor copy.
- **Multi-tenancy:** Each adopting instructor owns an isolated Google Sheet, Drive folder, and Apps Script deployment URL (`?api=` / `?id=`) while sharing the same static GitHub Pages frontend.

## Capabilities and Constraints

- **Umbrella Suite & Module Structure:**
  - Umbrella name: **CvSU Gen** / **CvSU Document Generator**, organized into three coordinated modules hosted in this repository as the single source of truth: **Document Generator** (desktop), **Classroom Attendance** (desktop ledger + GitHub Pages scanner/pass + `apps_script/attendance/`), and **Grade Consultation Portal** (`docs/grades/` + `apps_script/grades/` + `tests/grades/` + Desktop Stage 6 companion).
- **Document & Template Integrity Invariants:**
  - Strict separation of responsibilities: **Inspector determines where; Generator determines what; Validator determines whether the where is safe.**
  - Zero hardcoded cell coordinates in production generators; fail closed on ambiguous or out-of-bounds physical geometry (`AmbiguousTemplateError` / `TemplateError`).
  - Preserve official `.docx` OpenXML layouts, headers, list numbering, and `.xlsx` mathematical formulas intact (including 40-student formula capacity clamping on grading sheets and non-destructive client-side signature stamping).
  - Support 7 built-in CEIT forms (Syllabus Acceptance `VPAA-QF-12`, Midterm/Final Exam Returns, Midterm/Final TOS, Midterm/Final Grade Discussion), monthly attendance sheets, Lecture and Lecture+Lab grading sheets, and user-supplied custom `.docx` templates.
- **Privacy & Legal Commitments (RA 10173 & RA 8792 — Repo-Wide):**
  - Default private landing (`publicBoardMode = 'private'`); zero public student lists or counts on `doGet`.
  - Zero raw student names stored in Google Sheets for the Grade Consultation backend (`Verify Hash` HMAC-SHA256 only); HMAC-hashed 6-digit PINs; server-side token revocation; CSPRNG 6-digit OTPs with rate limiting and brute-force lockout; `safeCell_()` formula-injection defense; `LockService` write guards.
  - Frame electronic signatures accurately as **authenticated electronic signatures** (handwritten PNG bound to verified session, consent, timestamp, and `Signature Approvals` + `Audit Log` trail), never as PKI/certificate-based digital signatures.
  - Include in-portal Privacy Policy (RA 10173), Terms & Conditions (electronic signature consent), and Comments & Suggestions routes (`?view=feedback|privacy|terms`).
  - Never commit or push real student data, personal deployment URLs, local `SCHOOL FILES 2026/`, `SIGNED_OUTPUT/`, or generated `.xlsx`/`.docx`/`.csv`/`.pdf` student exports into Git or public source code.
- **Technical & Hosting Constraints:**
  - Desktop runtime: Python 3.10–3.14 (x64), `pywebview` (WebView2), `pythonnet`, `lxml`, `openpyxl`, `xlrd`, PyInstaller standalone `.exe`, Authenticode signing when certificate/tooling is configured, and persistent user settings in `%APPDATA%/CVSU_Generators/`.
  - Static web frontends hosted on GitHub Pages (`docs/`): zero external CDNs, strict CSP, offline-first PWA support (`sw.js`, `manifest.json`), and pre-compiled local CSS/JS assets (including Tailwind CSS v4 + DaisyUI 5 for the Grade Consultation module).
  - Apps Script V8 backends: CORS simple requests only (`credentials: 'omit'`, `POST` `text/plain;charset=utf-8`), bounded Excel-safe ranges (`$2:$1000`, `$2:$25000` for `Signature Approvals`) supporting 320+ students across 9+ sections.
- **Official CvSU Terminology (Repo-Wide):**
  - Always use **`Average (%)`** (percentage score) and **`Final Grade`** (`1.00–5.00` CvSU equivalent). Never display `"Transmuted"` or `"Transmutation"` in student, instructor, or admin UI labels.
  - Use plain academic labels (`Grade Portal`, `Class Standing`, `Student Code`, `Saved signatures`).
- **Explicitly Planned / Undecided Items:**
  - **Legacy repo retirement (`CVSU-GRADE-SHOWCASE`):** All Grade Consultation source code, portal assets, and 42 Node test suites now live authoritatively in `CVSU GENERATORS`. The legacy `CVSU-GRADE-SHOWCASE` repository remains untouched for parallel-run verification and will be archived (with optional `?id=...` redirect) once `https://drinkboooz.github.io/cvsu-generators/grades/` is verified live.
  - **Institutional QMS concurrence:** Formal written concurrence from CEIT / CvSU QMS Office on whether authenticated electronic signatures replace wet-ink signatures across every specific QF form type remains an external institutional policy decision.

## Brand Commitments

- **Product Name:** `CvSU Document Generator` / `CvSU Gen` (Cavite State University — CEIT), with named modules: `Document Generator`, `Classroom Attendance`, and `Grade Consultation Portal`.
- **Author & Copyright:** `Copyright © 2026 Dan Joseph Ortega. All rights reserved.` embedded in Windows PE version metadata (`executable_test/file_version_info.txt`), synchronized with the active version badge in `executable_test/ui.html`.
- **Voice & Copy Standard (Repo-Wide):** Human-crafted, concise university-tool copy. No decorative emojis on UI chrome or Google Sheet menus, no internal engineering or AI jargon (`PII-free`, `Zero-PII`, `Synthetic`, `Self-Service`, `Zero CLI`, `Verify Hash`, `Bounded rows`, `Projection`, `Slice N`, `Phase N`), no em-dash clutter, and specific loading verbs (`Signing in...`, `Saving...`, `Importing...`, `Generating...`) rather than generic `Working...`.
- **Seasonal / Event Themes (Grade Consultation Portal):** Preserve configurable seasonal/event themes (`auto`, `christmas`, `newyear`, `valentines`, `graduation`, `halloween`, or `none`) with explicit user toggle controls for ambient effects.

## Evidence on Hand

- **Desktop Application & Core Engine:** `executable_test/ui.html` (`Release v1.2.0`), `executable_test/main.py`, `executable_test/file_version_info.txt`, `executable_test/CvSU Gen.spec`, `executable_test/build.bat`, `modules/` (`common/`, `models/`, `parsers/`, `generators/`, `services/`), `templates/`, and `attendance/template_attendance.docx`.
- **Classroom Attendance Web Portal & Backend:** `docs/` (`index.html`, `pass.html`, `scanner.js`, `pass.js`, `common.js`, `config.js`, `styles.css`, `sw.js`, `vendor/`) and `apps_script/` (`Code.gs`, `appsscript.json`, `SETUP_GUIDE.md`).
- **Grade Consultation Portal & Backend (Single Source of Truth):** `docs/grades/` (`index.html`, `styles.css`, `input.css`, `ooxml-browser.js`, `manifest.json`, `sw.js`, `js/`), `apps_script/grades/` (`00_Config.js`–`06_AdminApi.js`, `appsscript.json`), `scripts/grades/`, and `tests/grades/` (42 Node test suites + Playwright E2E specs). Legacy sibling repo `C:\Users\danjo\OneDrive\CVSU-GRADE-SHOWCASE` is retained read-only for parallel-run transition only.
- **Automated Test Suites & Documentation:** `tests/` (pytest + Playwright suites using synthetic fixtures), `README.md`, `AGENTS.md`, and companion Obsidian vault at `C:\Users\danjo\OneDrive\cvsu-generator_documentation`.
- **Absences not to fabricate:** Never fabricate or copy real student names, IDs, emails, grades, signatures, personal deployment URLs, or code-signing certificate credentials into documentation, fixtures, or demos.

## Product Principles

1. **Privacy by Default, Evidence on Record:** Keep all student personal records inside the instructor's local machine or private Google Workspace, minimize data exposure per role, and maintain an auditable electronic-signature trail.
2. **Preserve Official Documents Intact:** Generate and stamp official CvSU `.docx` and `.xlsx` artifacts deterministically without corrupting controlled university layouts, headers, or grading formulas.
3. **Zero-Friction Reuse for Instructors:** Every workflow—batch document generation, QR attendance setup, grade import, holiday toggles, `.docx` signature stamping, and term rollover—must run cleanly from the desktop UI, browser, or Google Sheets without CLI setup or paid hosting.
4. **Explainability Without Inbox Load:** Present grade breakdowns, attendance status, and pre-flight generation feedback clearly enough that students and instructors resolve routine questions without back-and-forth emails.
5. **Plain, Trustworthy Academic Craft:** Keep copy, terminology, and flows calm, accurate, and free of gimmicks, jargon, or clutter across every module.

## Accessibility & Inclusion

- Target **WCAG AA** contrast (`>= 4.5:1`) across Dark and Light modes, including soft badges, status banners, and interactive controls.
- Full mobile usability (`375px`+ viewports) for all student-facing and instructor-phone web portals, alongside responsive desktop layouts for `CvSU Gen`.
- Keyboard focus visibility, proper `<form>` and `autocomplete` semantics for password managers and assistive technology, and zero layout shift on load.
- Respect user accessibility preferences: reduced motion (`cvsu_acc_motion`), reduced transparency (`cvsu_acc_transparency`), and explicit user toggle controls for ambient/seasonal effects.
