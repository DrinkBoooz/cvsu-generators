# CvSU Classroom Attendance — Reproducible Google Sheet & Apps Script Setup

This guide lets **any CvSU instructor** create their own isolated Google Sheet attendance backend (no GitHub, no IDE, no shared data) that works seamlessly with:
- **Student Phone QR Pass Portal:** `https://drinkboooz.github.io/cvsu-generators/pass.html?id=<YOUR_DEPLOYMENT_ID>`
- **Instructor Phone QR Scanner (P/A/L/E + LEC/LAB):** `https://drinkboooz.github.io/cvsu-generators/?id=<YOUR_DEPLOYMENT_ID>`
- **CvSU Document Generator Desktop App:** Fetches attendance straight from your `/exec` URL into your offline SQLite ledger and exports filled official CvSU `.docx` attendance sheets.

---

## One-Time Setup (Per Instructor / Class)

1. **Create or Copy the Google Sheet:**
   - Open Google Sheets and create a new spreadsheet (or click the shared `/copy` template link).
   - Open **Extensions → Apps Script**, paste [`Code.gs`](Code.gs) into `Code.gs`, and enable manifest editing to paste [`appsscript.json`](appsscript.json).
2. **Initialize Tabs & Secrets (1-Click Setup):**
   - Reload the Google Sheet, then click **CvSU Attendance → Setup / Update Workbook**.
   - Approve the Google Drive authorization prompt (used for pre-clear backups and workbook sharing checks).
   - Open the **`Config`** tab and set:
     - `CLASS_TITLE`: e.g. `AY 2026-2027 - All Sections`
     - `CLASS_ID`: e.g. `CVSU-ALL-2026`
     - `CLASS_MODE`: default fallback (`LECTURE_ONLY`, `LECTURE_LAB`, or `LAB_ONLY`)
   - Open the **`Sections`** tab to assign each section its own mode (`LECTURE_ONLY`, `LECTURE_LAB`, or `LAB_ONLY`) via dropdown. Single-section sheets continue to work even if `Sections` is left empty.
   - Click **CvSU Attendance → Set / Rotate Instructor PIN** to choose your private 6 to 12 digit PIN.
3. **Import Your Class Roster:**
   - In CvSU Gen Desktop (**Attendance → Instructor Setup & Links**), click **Export Roster CSV for Google Sheet**.
   - Paste the rows (`Student ID`, `Full Name`, `Section`) into the **`Roster`** tab, then click **CvSU Attendance → Backfill Student QR Tokens**.
4. **Deploy as Web App:**
   - Open **Extensions → Apps Script → Deploy → New deployment**
   - Type: **Web app**, Execute as: **Me**, Who has access: **Anyone**.
   - Copy your Deployment ID (`AKfycb...`) or `/exec` URL and save it in `Config -> DEPLOYMENT_ID` (optional on personal Gmail; recommended on `@cvsu.edu.ph`).
5. **Share Links & Maintain Workbook:**
   - Click **CvSU Attendance → Get Shareable Attendance Links** to copy your **Class Announcement**, **Student QR Pass Link** (`?id=<DEPLOYMENT_ID>`), and **Instructor Scanner Link**.
   - Run **CvSU Attendance → Tools & Maintenance → Run DPA/DPO Compliance Check** to verify sharing posture, PIN encryption, and Audit Log integrity.
   - Re-run **CvSU Attendance → Setup / Update Workbook** anytime after updates to refresh the Dashboard, FAQ, formatting, validations, and maintenance trigger without losing data.
