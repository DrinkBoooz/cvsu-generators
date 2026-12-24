# Handoff: Grading Sheet Formula & Generation Integrity Audit (`CVSU GENERATORS`)

**Date:** 2026-12-09  
**Origin:** Formula & integrity audit of 9 live grading sheets in `C:\Users\danjo\OneDrive\SCHOOL FILES 2026` and 2 master templates in `C:\Users\danjo\OneDrive\CVSU GENERATORS\templates`  
**Target Repo:** `C:\Users\danjo\OneDrive\CVSU GENERATORS`  
**Key Files to Inspect:**
- `grade_generator.py`
- `templates/GRADING_LECTURE_LAB_TEMPLATE.xlsx` (already hot-patched on 2026-12-09; pre-edit backup preserved)
- `templates/GRADING_LECTURE_TEMPLATE.xlsx` (audited clean)
- `tests/test_grade_generator.py`

---

## 1. Executive Summary

During an audit of live grading sheets generated from `GRADING_LECTURE_LAB_TEMPLATE.xlsx`, we discovered **five distinct formula defects** — **three of which were embedded directly in `templates/GRADING_LECTURE_LAB_TEMPLATE.xlsx`** and propagated into every generated Lecture+Lab workbook (`CS1-4`, `CS1-6`, `CS3-1`, `CS4-1`, `CS4-2`, `CS4-3`, `CS4-4`, `CS4-5`).

All 9 affected workbooks (8 live sheets + `GRADING_LECTURE_LAB_TEMPLATE.xlsx`) have already been **hot-patched and independently re-verified clean**. However, `CVSU GENERATORS` must now:
1. **Confirm & isolate** whether `grade_generator.py` (or any post-processing / row-pruning / XML copy step) introduces, mutates, or fails to clean up any of these defects during generation.
2. **Fix any generator-side root causes** (especially excess blank rows left on `Grading Sheet` and the `Grading Sheet!D73` summary `SUM` range).
3. **Add automated regression tests** in `tests/test_grade_generator.py` so no broken formula can ever be shipped in a template or generated workbook again.

---

## 2. Confirmed Findings to Investigate & Isolate

### A. Template-Inherited Bugs (Confirmed in `GRADING_LECTURE_LAB_TEMPLATE.xlsx` before hot-patch)

| ID | Sheet & Range | Defect Found | Correct Formula | Impact on Live Sheets |
| :--- | :--- | :--- | :--- | :--- |
| **F-01** | `Lecture!AQ12:AQ51` (all 40 rows) | `=IF((AP{r}+AN{r})>($AP$11+$AN$11),($AP$11+$AN$11),(AP{r}+AN{r}))/($AP$11+$AN$11)*10` | `=IF(AP{r}>$AP$11,$AP$11,AP{r})/$AP$11*10` | `AP{r}` is already `SUM(AN{r}:AO{r})`. Adding `AN{r}` again **double-counted Midterm Class Participation** (`(2*Midterm + Post)/30 * 10` instead of `(Midterm + Post)/20 * 10`), distorting grades for every student whose Midterm and Post-Midterm participation differed. Also triggered `#VALUE!` when `AN{r}` contained `'DRP'`. |
| **F-02** | `Lecture!F38, T38, AE38, AF38` (and `S38` in `CS1-6`) | Overwritten with hardcoded `0` instead of formulas | Standard row-38 formulas (`F38`, `S38`, `T38`, `AE38`, `AF38`) | Student #27 in every class with ≥ 27 students silently received `0` for Midterm Attendance, Midterm Quizzes, and Midterm Output — and `BE38 = AE38` carried `0` forward into Finals, falsely marking students `Failing` at Midterm and dropping Final Grades by ~10 points (e.g., PAREDES in `CS3-1`, SAÑEZ in `CS1-6`, NATE in `CS4-1`). |
| **F-03** | `Consolidated!D43:I43` (Student #34) | Pointed to `Lecture!AM51`, `AQ51`, `BD51`, `BQ51`, `AH51`, `BS51` (blank Row 51 / Student #40) | `=Lecture!AM45`, `AQ45`, `BD45`, `BQ45`, `AH45`, `BS45` | Student #34 in every class pulled Lecture scores from the blank row #40 (`Row 51`) instead of their own row (`Row 45`) (e.g., RAMOS in `CS3-1` dropped from `1.75` to `2.00`). |

### B. Workbook-Specific Bugs (Confirm Whether Generator or Manual Edit Caused Them)

| ID | Workbook & Range | Defect Found | Correct Formula | Investigation Question for `grade_generator.py` |
| :--- | :--- | :--- | :--- | :--- |
| **F-04** | `CS4-2` `Laboratory!Q12:Q44` | `=IF(SUM(H{r}:P{r})>$Q$11,$Q$11,SUM(H{r}:P{r}))` while `Q11 = =SUM(G11:P11)` | `SUM(G{r}:P{r})` | Does `grade_generator.py` ever rewrite `Laboratory!Q` formulas, or was this a manual edit on `CS4-2`? |
| **F-05** | `CS4-3` `Consolidated!V10` | `=Z9` (empty cell) instead of transmutation formula | `=IF(U10<>"",VLOOKUP(U10,'Transmutation Table'!$A$3:$C$13,3),"")` | Does `grade_generator.py` touch `Consolidated!V10` or copy/shift formulas? |

### C. Generator / Template Hygiene Issues Still Open in `CVSU GENERATORS`

| ID | Scope | Issue | Recommended Generator Fix |
| :--- | :--- | :--- | :--- |
| **G-01** | `Grading Sheet` excess rows (`CS1-6`, `CS4-1`, `CS4-2`, `CS4-3`, `CS4-4`, `CS4-5`) | Generated workbooks retain all 40 student rows on `Grading Sheet` even when a section only has 30–39 students. Unused rows evaluate to `5.00` (Failed) and inflate the `Summary of Distribution` `5` count and total `N`. | Have `grade_generator.py` automatically delete excess blank rows on `Grading Sheet` (and dynamically adjust `COUNTIF`/`COUNTIFS` ranges `C18:C{last_row}` + `Nothing Follows` row) — OR guard `Grading Sheet` formulas so blank students return `""` instead of `5.00` and `COUNTIF` ignores blanks. |
| **G-02** | `Grading Sheet!D73` (or `D72`) in `GRADING_LECTURE_LAB_TEMPLATE.xlsx` & generated files | `=SUM(D65:E72)` includes header row `D65` (`'%'`). Harmless in Excel (`SUM` ignores text), but sloppy. | Fix template & generator to `=SUM(D66:D72)` (or `D66:E72` excluding header row). |
| **G-03** | `Consolidated!V` & `Grading Sheet!C` on blank rows | When a trailing row is blank (`U{r} = 0`), `VLOOKUP(0, ...)` returns `5.00` instead of `""`. | Guard with `=IF(B{r}=0,"",...)` or `=IF(OR(B{r}="",B{r}=0),"",...)` so unpopulated template rows never display `5.00` / `Failed`. |
| **G-04** | `Lecture!AQ` / `Consolidated` on `DRP` / `ex` / `-` entries | Non-numeric text like `DRP`, `ex`, or `-` in raw score cells either triggers `#VALUE!` (if used in `+` arithmetic) or silently counts as `0` (in `SUM`). | Verify how `grade_generator.py` or template formulas handle `DRP` / `INC` / excused cells and document/guard them. |

---

## 3. Action Checklist for `CVSU GENERATORS` Agent

1. **Inspect `grade_generator.py` end-to-end:**
   - Trace how `GRADING_LECTURE_LAB_TEMPLATE.xlsx` and `GRADING_LECTURE_TEMPLATE.xlsx` are loaded, populated, and saved.
   - Confirm whether `grade_generator.py` writes or modifies *any* formula cells on `Lecture`, `Laboratory`, `Consolidated`, or `Grading Sheet` (especially Row 38, Row 43, `AQ`, `Laboratory!Q`, `Consolidated!V`, and `Grading Sheet` summary rows).
   - Check if any other templates in `templates/` or `test_templates/` share the same `GRADING_LECTURE_LAB_TEMPLATE.xlsx` lineage.
2. **Generate fresh test outputs** from `grade_generator.py` using both templates (with a 30-student roster and a 39-student roster) into a scratch directory.
3. **Run a strict specification-based formula audit** on the freshly generated outputs (verifying every cell in `Lecture`, `Laboratory`, `Consolidated`, and `Grading Sheet` against the exact expected formula string — not just checking that the file opens).
4. **Fix `G-01`, `G-02`, and `G-03`** in `grade_generator.py` and `templates/GRADING_LECTURE_LAB_TEMPLATE.xlsx` (plus any generator-side bugs discovered in Step 1).
5. **Add permanent pytest regression tests** in `tests/test_grade_generator.py` covering:
   - Zero `AQ` double-counting (`AP+AN` forbidden)
   - Zero hardcoded `0`s in calculated columns (including Row 38)
   - 1-to-1 row alignment in `Consolidated` (`Row 10+i -> Lecture Row 12+i`, specifically asserting Row 43 → Row 45)
   - `Laboratory!Q` includes Column `G` (`SUM(G{r}:P{r})`) matching `Q11`
   - `Consolidated!V` uses `VLOOKUP` on every student row
   - `Grading Sheet` student count and `Summary of Distribution` `COUNTIF`/`COUNTIFS` ranges match the exact active roster count with zero phantom `5.00` rows.

---

## 4. Reference Artifacts (Already Preserved)
- Pre-edit backups of all 9 hot-patched workbooks (with SHA-256 hashes):  
  `C:\Users\danjo\.gemini\antigravity\brain\dc66a03a-e00c-4333-a492-d6578912ebb9\scratch\backups_20261209\`
- Independent specification audit script used to verify 11/11 workbooks:  
  `C:\Users\danjo\.gemini\antigravity\brain\dc66a03a-e00c-4333-a492-d6578912ebb9\scratch\independent_deep_audit.py`
