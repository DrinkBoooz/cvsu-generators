# CvSU Classroom Attendance — Reproducible Google Sheet & Apps Script Setup

This guide lets **any CvSU instructor** create their own isolated Google Sheet attendance backend (zero GitHub, zero IDE, zero shared data) that works seamlessly with:
- **Student Phone QR Pass Portal:** `https://drinkboooz.github.io/cvsu-generators/pass.html?api=<YOUR_EXEC_URL>`
- **Instructor Phone QR Scanner (P/A/L/E + LEC/LAB):** `https://drinkboooz.github.io/cvsu-generators/?api=<YOUR_EXEC_URL>`
- **CvSU Document Generator Desktop App:** Fetches attendance straight from your `/exec` URL into your offline SQLite ledger and exports filled official CvSU `.docx` attendance sheets.

---

## One-Time Setup (Per Instructor / Class)

1. **Create or Copy the Google Sheet:**
   - Open Google Sheets and create a new spreadsheet (or click the shared `/copy` template link).
   - Open **Extensions → Apps Script**, paste [`Code.gs`](Code.gs) into `Code.gs`, and enable manifest editing to paste [`appsscript.json`](appsscript.json).
2. **Initialize Tabs & Secrets:**
   - Reload the Google Sheet, then click **CvSU Attendance → Setup / Initialize Tabs & Secrets**.
   - Open the **`Config`** tab and set:
     - `CLASS_TITLE`: e.g. `AY 2026-2027 - All Sections`
     - `CLASS_ID`: e.g. `CVSU-ALL-2026`
     - `CLASS_MODE`: default fallback (`LECTURE_ONLY`, `LECTURE_LAB`, or `LAB_ONLY`)
   - (Option A — Multi-Section) Open the **`Sections`** tab to assign each section its own mode (`LECTURE_ONLY`, `LECTURE_LAB`, or `LAB_ONLY`) via dropdown. Single-section sheets continue to work even if `Sections` is left empty.
   - Click **CvSU Attendance → Set / Rotate Instructor PIN (Private)** to choose your private 6+ digit `USHER_PIN`.
3. **Import Your Class Roster:**
   - In CvSU Gen Desktop (**Attendance → Instructor Setup & Links**), click **Export Roster CSV for Google Sheet**.
   - Paste the rows (`Student ID`, `Full Name`, `Section`) into the **`Roster`** tab, then click **CvSU Attendance → Backfill Student QR Tokens**.
4. **Deploy as Web App:**
   - Open **Extensions → Apps Script → Deploy → New deployment**
   - Type: **Web app**, Execute as: **Me**, Who has access: **Anyone**.
   - Copy your `/exec` URL (`https://script.google.com/macros/s/.../exec`).
5. **Connect to CvSU Gen Desktop & Share Links:**
   - Paste your `/exec` URL into CvSU Gen (**Attendance → Google Sheet Sync**) and click **Generate Shareable Links**.
   - Send the **Student QR Pass Link** to your class (students generate & cache their own QR pass offline on their phones).
   - Open the **Phone Scanner Link** on your phone to scan `P` / `L` / `E` for `LEC` or `LAB` sessions offline-first.
   - Click **Fetch from Sheet** in CvSU Gen anytime to merge scans into your offline ledger and export filled `.docx` sheets.
