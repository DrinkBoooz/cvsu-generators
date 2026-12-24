---
name: school-files-ooxml
description: Reference for parsing CvSU SCHOOL FILES .xlsx grading sheets and stamping .docx CEIT forms & Attendance tables without altering Word formatting or exposing PII.
---

# CvSU School Files OOXML Reference

## 1. Grading Sheets (`*_GRADING_SHEET.xlsx`)
- The `Consolidated` sheet (`sheet4.xml` or resolved via `workbook.xml` + `workbook.xml.rels`) stores text in `<is>` inline strings or `sharedStrings.xml` and cached formula results in `<v>`.
- **Verified Row 10+ Column Map (NEVER read scratch Col `X`/`Y`):**
  - `Col B`: Student Name (local-only last-name extraction for `VERIFY:` HMAC; never stored in Sheets)
  - `Col C`: Student Number
  - `Col D`–`I`: Lecture weighted components (`D` Attendance 10%, `E` Participation 10%, `F` Quizzes 15%, `G` Outputs 25%, `H` Midterm Exam 20%, `I` Final Exam 20%)
  - `Col J` / `K`: Lecture Total (0–100) / Lecture Weighted (60%)
  - `Col L`–`N`: Lab weighted components (`L` Attendance/Participation 20%, `M` Lab Reports 50%, `N` Practical Exam 30%)
  - `Col O` / `P`: Lab Total (0–100) / Lab Weighted (40%)
  - `Col S`: Remarks (`Passing` / `Failing` / `Conditional` / `INC` / `DRP`)
  - `Col T`: **Weighted Average (%)** (`K + P`, mapped to internal `finalGrade`, displayed as **`Average (%)`**)
  - `Col V` (fallback `U`): **Official CvSU Final Grade** (`1.00`–`5.00`, mapped to internal `transmuted`, formatted to 2 decimals, displayed as **`Final Grade`**)
- **Weighted Breakdown Normalization:** `lectureItems` and `labItems` scores are weighted points out of `maxPoints = weight * 100` (e.g., `10.0 / 10`, `49.6 / 50`), NOT out of `100`. Always normalize bars as `score / maxPoints * 100` and compute Largest Point Gap from `maxPoints - score`.
- **UI Terminology:** Never display `"Transmuted"` or `"Transmutation"` in student/admin UI — use **`Average (%)`** and **`Final Grade`**.

## 2. Attendance `.docx` Tables (`Attendance/*.docx`)
- Table 1 (`T1`) varies by section (1 col/week vs. 2 sub-columns/week using `w:gridSpan="2"` on Row 0 `WEEK N` and day numbers on Row 1).
- **`.docx`-Native Holiday / No-Class Detection (priority order):**
  1. Vertically merged student column (`<w:vMerge w:val="restart"/>` + continuation `<w:vMerge/>`) — preserve custom merge text as `reason`.
  2. Class-wide holiday/no-class text (`HOLIDAY`, `NO CLASS`, `SUSPENDED`, `TYPHOON`, `ASYNC`, `EXAM WEEK`, `FOUNDATION DAY`, `NON-WORKING`, etc.) with 0 `<w:drawing>` signatures.
  3. Column-wide non-white shading (`>= 80%` `<w:shd w:fill="...">`, excluding `auto`/`ffffff`/`000000`) with 0 `<w:drawing>` signatures.
  4. Standard `PH_HOLIDAYS` calendar fallback.
- Skip duplicate `*_S_AUGUST_ATTENDANCE_SHEET.docx` and Word lock `~$*.docx` files; normalize `WEEL` -> `WEEK`.
- Always target exact 0-based column indices `(C<colIdx>)` in `Cell Key` when stamping 2-sub-column sections.

## 3. Non-Destructive `.docx` PNG Stamping
- Inject `word/media/sig_<n>.png`, `<Default Extension="png" ContentType="image/png"/>` in `[Content_Types].xml`, `<Relationship>` in `word/_rels/document.xml.rels`, and `<w:drawing><wp:inline>` inside the target `<w:tc>`.
- **Mandatory Stamping Guards:** Skip any target cell that already contains `<w:drawing>`, any vertically merged cell (`<w:vMerge>`), or class-wide holiday/no-class text.
- Never overwrite files in `SCHOOL FILES 2026/`; always output to gitignored `SIGNED_OUTPUT/` or a browser-downloaded ZIP.
