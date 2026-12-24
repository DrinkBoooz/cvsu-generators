---
trigger: model_decision
description: Apply when editing Grade Consultation Portal Apps Script modules (apps_script/grades/00_Config.js..06_AdminApi.js), docs/grades/index.html, docs/grades/ooxml-browser.js, modifying apps_script/grades/appsscript.json, or running clasp push / Web App deployments in CVSU GENERATORS.
---

# Clasp Push, Web App Deployment & Showcase Invariants

## 1. Clasp Push vs. In-Place Web App Redeployment
- **Normal Spreadsheet Edits (Menus, Triggers, Formulas, Formatting):** Use `clasp push -f` only (after explicit user authorization). Non-interactive `clasp push` may print `Skipping push.` when `appsscript.json` prompts; `-f` avoids silent skips. Do **not** redeploy the Web App on every push — Apps Script caps projects at 200 versions.
- **When to Flag a Web App Redeploy:** Whenever a change modifies `doGet`, `doPost`, public/admin JSON payload builders, or `appsscript.json` (`webapp` / `oauthScopes`), explicitly flag to the user that the live `/exec` Web App needs in-place redeployment via:
  `npm run clasp:deploy`
  (runs `clasp push -f && clasp deploy -i <DEPLOYMENT_ID> --description "Update GradeShowcase Web App"` using your local `apps_script/grades/.clasp.json` deployment ID; never commit personal deployment IDs).
- **Never run bare `clasp deploy` for updates:** Always pass `-i <DEPLOYMENT_ID>` so live portal URLs never break.
- **Multi-Account `/u/N/` Reminder:** When testing `/exec` Web App URLs in a browser with multiple Google accounts signed in, test in an Incognito window to avoid Google's `/u/2/` `"unable to open the file"` redirect bug.
- **Built-in `DriveApp` Requires Full `drive` Scope:** Do not narrow `appsscript.json` from `https://www.googleapis.com/auth/drive` to `drive.file` while using `DriveApp` (`createFolder`/`getFolderById`/`getFileById` throw insufficient-permissions errors under `drive.file`). After any `oauthScopes` change, instructors must run **`Reset & Re-Authorize Permissions`** (`ScriptApp.invalidateAuth()`) followed by **`Authorize Drive & Setup Folder`** (`DriveApp`) to refresh the Web App's OAuth grant.

## 2. Privacy, Scale & Modular Formula Invariants
- **Privacy-First Default & Non-Sequential Codes:** Keep `publicBoardMode = 'private'` by default (direct Student Sign-In landing; zero student rows/counts on `doGet`; class analytics strictly inside Instructor Admin). Generate CSPRNG random student codes (`ST-XXXXX`), never sequential alphabetical aliases (`ANON-001..320`).
- **Zero-PII Public Surface:** Never return raw student names, student IDs, emails, phone numbers, or unredacted `SCHOOL FILES 2026/` records from any `doGet` endpoint or static `docs/` asset. Never store raw student names in Google Sheets; use one-way `VERIFY:` HMAC-SHA256 (`Verify Hash`).
- **25k Approval Scale & Section-Chunked Stamping:** Bound `Signature Approvals` reads/formulas to `MAX_APPROVAL_ROWS = 25000` (`$2:$25000`) so 320 students × 35 cells never truncate; fetch Drive PNGs section-by-section when stamping.
- **Config-Driven Propagation:** Never hardcode course codes, section lists, or term names outside fallback defaults in `00_Config.js` / `01_Settings.js`.
- **Excel-Safe Bounded Formulas:** Keep all spreadsheet formulas bounded (`$2:$1000` or `$2:$25000`) and avoid Google-Sheets-only functions like `REGEXMATCH`.
- **Google Sheets Date-Coercion & Numeric Grade Parity:** Always pass `Attendance Schedule` Date Labels through `formatDateLabel_()` (`Utilities.formatDate(..., 'MMM d')`) so Sheets-coerced `Date` cells never render as raw `Date.toString()`. Compute `Overview Dashboard` `Passed Students` / `Pass Rate` (`COUNTIFS(..., ">=1", ..., "<=3")`) and `At-Risk` (`>3` + `INC`/`DRP`/`UW`) from official numeric Final Grade Col `J` (not text `Remarks`) to maintain 100% parity with Web Admin.
- **Node `vm` Cross-Realm Test Hygiene:**
  - Use `Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime())` instead of `v instanceof Date`.
  - Wrap `vm`-returned arrays with `Array.from(...)` before `assert.deepStrictEqual`.
  - Read lexical `const` globals via `vm.runInContext('CONST_NAME', ctx)` instead of `ctx.CONST_NAME`.

## 3. Static Portal (`docs/grades/index.html`), CORS & UI Craft Invariants
- **Zero `/u/2/` Routing:** Serve the UI from GitHub Pages (`docs/grades/index.html`) calling the Apps Script `/exec` JSON endpoint rather than sending users directly to `/exec` HTML.
- **CORS Simple Requests Only:** All `fetch()` calls to Apps Script MUST pass `{ credentials: 'omit', redirect: 'follow' }`, and all `POST` calls MUST send `Content-Type: text/plain;charset=utf-8` with `JSON.stringify(payload)` (never `application/json`).
- **Scoped Client Storage:** Scope `sessionStorage` / `localStorage` keys by Deployment ID prefix (`'cvsu_grade_showcase:' + deploymentId + ':'`) and never store PII in browser storage.
- **UI Craft, Accessibility & Event Effects:**
  - Keep ambient Canvas overlays (`#snowCanvas`) at `z-index: 40; pointer-events: none` (above `z-10` cards, below top-layer `<dialog>`) with tuned dark & light palettes and no CSS `!important` override blocking explicit user toggles.
  - Override DaisyUI Light-mode `.badge-*.badge-soft` foreground colors for WCAG AA `>= 4.5:1` contrast and reserve `min-h` on async containers to keep Mobile CLS `< 0.1`.
  - Enforce `agents.md` Section 7 (zero UI/menu emojis, zero dev/AI jargon, zero em-dash clutter, clean View-Source & DevTools forms).
  - **CvSU Grade Labels & Multi-Season Canvas:** Never show `"Transmuted"` in student/admin UI (use `Average (%)` and `Final Grade`). Keep all 5 seasonal themes (`christmas`, `newyear`, `valentines`, `graduation`, `halloween`) wired to `#snowCanvas` with `prefers-reduced-motion` and `?previewTheme=` support.
- **Static Tailwind v4 CSS Build (No Browser CDN Runtime):** Never ship `@tailwindcss/browser` in `docs/grades/index.html` (causes throttled mobile CLS and console warnings). Compile `docs/grades/styles.css` via `npm run build:css:grades` (`tailwindcss -i docs/grades/input.css -o docs/grades/styles.css --minify`) after editing utility classes in `docs/grades/index.html` or `docs/grades/input.css`.

## 4. Concurrency & Windows PowerShell 5.1 Hygiene
- **Lock Guard on Sheet Writes:** Guard all sheet write or cache-rebuild routines with `LockService.getScriptLock()` (and pass `{ skipLock: true }` to nested projection refreshes).
- **Formula Injection Defense:** Always sanitize string outputs written to Google Sheets with `safeCell_()` to neutralize leading `=`, `+`, `-`, `@`.
- **PowerShell 5.1 Commit Syntax:** Always delimit the commit-count variable with braces (`"${commitNum}: <type>: ..."`) — bare `"$commitNum: ..."` triggers a PowerShell 5.1 drive-reference parser error.

## 5. Google Sheets UX & HTML Sidebar Invariants
- **Public `google.script.run` Callbacks Only:** Never invoke trailing-underscore (`fn_()`) helpers from `google.script.run` in Sheets sidebars or modals (Apps Script treats them as private). Always expose a public allowlisted wrapper (e.g., `navigateToSheet(sheetName)`).
- **Workbook Navigation & Layout Polish:** `applyAllSystemUpgrades()` must maintain canonical color-coded tab ordering (`setTabColor` + `moveActiveSheet`), remove untouched empty `Sheet1`, apply readable column widths, text wrapping, header filters, dropdown data validations (`Settings`, `Status` columns), row-order-safe `VLOOKUP` + `#gid=` `HYPERLINK` directories on `Overview Dashboard`, and the docked `Grade Portal -> Open Navigation Sidebar`.
