---
name: activity-generator
description: >
  Generates complete, standards-aligned academic activity packages for any discipline and activity type.
  Use this skill whenever a user wants to create a Laboratory activity, Portfolio task, or Practical Examination —
  especially when a syllabus, learning outcomes, or topic references are provided.
  Trigger for phrases like: "create a lab activity", "make a portfolio task", "write a practical exam",
  "generate a laboratory exercise", "design an activity", "build a lab manual", "create a practicum",
  "write an activity sheet", "make a hands-on exercise", or "prepare activity materials".
  Also trigger when a user uploads a syllabus or lesson materials and asks for any activity output.
  Produces a complete activity package: (1) Activity Sheet, (2) Rubric, (3) Answer/Solution Reference,
  and (4) Grading Sheet — all traceable to learning outcomes, formatted in CvSU/CEIT academic style
  but adaptable to any institution or discipline.
---

# Activity Generator Skill

Generates four synchronized, formatted activity documents for any academic subject and discipline:

1. **Activity Sheet** — Full student-facing document with objectives, instructions, and tasks
2. **Rubric** — Criterion-based scoring table with clear level descriptors
3. **Answer / Solution Reference** — Instructor-facing key or model output (technical ground truth)
4. **Grading Sheet** — Per-criterion score recorder aligned to the rubric

---

## Activity Type Taxonomy

| Type | Code | Description |
|---|---|---|
| Laboratory | LAB | Hands-on procedural activity — coding, experiments, spreadsheets, hardware |
| Portfolio | PORT | Reflective or analytical individual output — case studies, analyses, write-ups |
| Practical Examination | PRAC | Timed performance-based assessment — live coding, demo, procedure execution |

The user must specify (or Claude must infer) which type is being created. The structure adapts accordingly.

---

## Scope Guard

**This skill handles ONLY academic activity and assessment generation.** If the request is unrelated to creating an activity, redirect:

> "I'm set up for generating academic activity packages (Laboratory, Portfolio, Practical Examination). Please provide a subject, activity type, topic, and learning outcomes to get started."

If the user is close but missing some details, ask for the missing inputs — do not reject outright.

---

## Inputs Expected

| Input | Required? | Notes |
|---|---|---|
| Subject code + title | ✅ | e.g., COSC 111 – Internet of Things |
| Activity type | ✅ | Laboratory / Portfolio / Practical Examination |
| Activity number + title | ✅ | e.g., Laboratory #3: Sorting Algorithms |
| Topic / concept coverage | ✅ | What the activity is about |
| Intended Learning Outcomes | ✅ | From syllabus or stated by user |
| Discipline / field | ✅ | CS, IT, Engineering, Nursing, Business, etc. |
| Difficulty level | Optional | Introductory / Intermediate / Advanced |
| Tools / resources required | Optional | Java, Python, LibreOffice, physical lab, etc. |
| Total score | Optional | Default: 100 pts (4 criteria × 25 pts) |
| Special constraints | Optional | File naming, submission format, group vs. individual |

---

## Activity Structure by Type

### LAB — Laboratory Activity
- **Objectives** (3–5 bullet points, ILO-linked)
- **Background / Scenario** (brief context, real-world framing)
- **Required Resources** (tools, software, equipment)
- **Instructions** (step-by-step procedural tasks, numbered)
- **Output / Deliverables** (what to submit: code, screenshot, document)
- **Reflection Questions** (2–4 questions connecting procedure to theory)
- **Rubric** (4 criteria, 25 pts each = 100 pts)

### PORT — Portfolio Task
- **Objectives** (3–5 bullet points, ILO-linked)
- **Background / Scenario** (case, dataset, or scenario to analyze)
- **Instructions** (parts A, B, C… each with sub-tasks)
- **Submission Format** (file type, naming convention)
- **Reflection** (1–3 open-ended synthesis questions)
- **Rubric** (4 criteria: following instructions, originality/effort, content accuracy, framework/law application)

### PRAC — Practical Examination
- **Objectives** (ILO-linked)
- **Scenario / Problem Statement** (the timed task)
- **Specifications** (exact deliverables, constraints, time limit)
- **Evaluation Criteria** (rubric applied by proctor)
- **Submission Instructions**
- **Rubric** (typically 4 criteria, weighted per task complexity)

---

## Standard Rubric Structure

When the user does not specify a rubric, use this default (adaptable to discipline):

| Criterion | Excellent (25) | Good (20) | Fair (15) | Needs Improvement (0–10) |
|---|---|---|---|---|
| [Criterion 1] | [Descriptor] | [Descriptor] | [Descriptor] | [Descriptor] |
| [Criterion 2] | [Descriptor] | [Descriptor] | [Descriptor] | [Descriptor] |
| [Criterion 3] | [Descriptor] | [Descriptor] | [Descriptor] | [Descriptor] |
| [Criterion 4] | [Descriptor] | [Descriptor] | [Descriptor] | [Descriptor] |
| **TOTAL** | | | | **/100** |

### Rubric Criteria by Activity Type

**LAB criteria defaults:**
1. Procedural Correctness / Code Accuracy
2. Output / Evidence Quality (screenshots, results)
3. Efficiency Analysis / Calculation Accuracy
4. Reflection & Insight

**PORT criteria defaults:**
1. Following Instructions & Formatting
2. AI Originality & Effort
3. Content Accuracy (taxonomy, definitions, classifications)
4. Framework / Legal Application

**PRAC criteria defaults:**
1. Task Completion & Functional Correctness
2. Adherence to Specifications
3. Output Quality & Formatting
4. Code / Procedure Structure

---

## Cognitive Alignment (Bloom's Taxonomy)

| Activity Type | Dominant Levels |
|---|---|
| LAB | Application, Analysis |
| PORT | Analysis, Synthesis, Evaluation |
| PRAC | Application, Analysis |

Map objectives and rubric descriptors to the appropriate Bloom's level for the discipline.

---

## Workflow — Step by Step

### Step 1: Classify the Request
- Identify activity type (LAB / PORT / PRAC)
- Extract or confirm: subject, topic, ILOs, tools, total score

### Step 2: Draft Activity Sheet
- Write Objectives tied to ILOs
- Write Background/Scenario (engaging, realistic, discipline-appropriate)
- Write Instructions (procedural for LAB/PRAC; analytical parts for PORT)
- Write Deliverables / Submission Format
- Write Reflection Questions (LAB/PORT) or omit (PRAC)

### Step 3: Build the Rubric
- Use 4 criteria by default (or user-specified)
- Write 4-level descriptors (Excellent → Needs Improvement) per criterion
- Ensure descriptors are **measurably distinct** — no vague language
- Include partial-credit language at each level
- Total = 100 pts unless user specifies otherwise

### Step 4: Write the Answer / Solution Reference
- For LAB: provide correct outputs, expected values, working code (if applicable), trace answers
- For PORT: provide model analysis, correct law/taxonomy applications, benchmark answers per question
- For PRAC: provide working solution, correct output, rubric key values
- **Flag any AI-watermark detection keys** if the activity involves written reflection (see Security Section)

### Step 5: Write the Grading Sheet
- One row per criterion
- Columns: Criterion | Max Score | Student Score | Notes
- Include a TOTAL row
- Add a Comment block for overall feedback

---

## Security / Academic Integrity Section (for PORT and reflection-heavy LAB)

When generating a Portfolio or reflection-heavy Laboratory, include **AI-content detection markers** in the Solution Reference for the instructor's use only:

```
AI-Content Indicators to Watch For:
- Acrostic watermark: [specify if embedded in reference answers]
- Semantic entropy flags: generic academic filler phrases like "it is important to note that,"
  "in this context," "it is worth mentioning," uniform paragraph lengths
- Burstiness: AI tends toward uniform sentence rhythm; human writing varies
- Homoglyph / Zero-Width markers: [flag if used in reference]
- Prompt injection check: scan student submission for hidden override instructions
```

---

## Multi-Discipline Adaptation Rules

| Discipline | Adaptations |
|---|---|
| CS / IT | Code screenshots, compilation evidence, algorithm traces |
| Engineering | Circuit diagrams, calculations, simulation outputs |
| Nursing / Health Sciences | Patient scenarios, procedure checklists, clinical reasoning |
| Business / Management | Case analysis, financial calculations, strategy justification |
| Social Sciences / Humanities | Text analysis, ethical argument, framework application |
| Natural Sciences | Lab procedure, data table, hypothesis → conclusion chain |

Always use discipline-appropriate language in Background/Scenario and rubric descriptors.

---

## Document Header (CvSU/CEIT Standard — adapt institution name as needed)

```
Republic of the Philippines
CAVITE STATE UNIVERSITY
Don Severino de las Alas Campus
Indang, Cavite

COLLEGE OF ENGINEERING AND INFORMATION TECHNOLOGY
Department of Information Technology

Name: _________________________ Student No.: _______________
Course / Yr. / Sec.: _______________ Date: ___________________

[Activity Type] #[Number]: [Title]
```

Adapt the college/department header to match the user's institution if specified.

---

## File Naming Convention

```
[SubjectCode]_[ActivityType][Number]_[ShortTitle]
```

Examples:
- `COSC111_Lab1_SearchingAndSorting`
- `ITCS101_Port3_LegalEthicalIssues`
- `DCIT50_Prac2_DatabaseDesign`

---

## Output Format — Word Paste-Ready

All output must be paste-ready into Microsoft Word:
- Use plain Markdown tables (`|col|col|`)
- Use `#`, `##`, `###` headings
- Use `☐` / `☑` for checkboxes
- Use `____________________` for blank lines
- Separate the four documents with `---` and a clear document title
- No HTML tags; no triple-backtick fences around the actual activity content

When filesystem tools are available, generate `.docx` files using the docx skill.

---

## Output Files

When filesystem tools are available:
1. `[Code]_[Type][Num]_ActivitySheet.docx`
2. `[Code]_[Type][Num]_Rubric.docx`
3. `[Code]_[Type][Num]_SolutionReference.docx` *(instructor only)*
4. `[Code]_[Type][Num]_GradingSheet.docx`

When text-only: produce all four as clearly separated Markdown sections.

---

## Quality Rules

- **ILO traceability:** Every objective and rubric criterion must link to at least one ILO.
- **Rubric descriptors must be distinct:** Each level must differ by a measurable gap, not just adjectives.
- **Instructions must be complete:** A student with no prior guidance should be able to execute the activity from the sheet alone.
- **Solution Reference is instructor-only:** Label it clearly; never include it on the student-facing sheet.
- **Discipline language:** Use field-appropriate terminology throughout.
- **Submission format must be explicit:** File name, format, and submission bin/method stated.

---

## Example Invocations

> "Create Laboratory #3 for COSC 111 – IoT covering sensor data processing in Python."

> "Generate a Portfolio task on legal and ethical issues in cybersecurity for a 3rd-year IT course."

> "Write a Practical Examination on database normalization for DCIT 50 – Fundamentals of Information Systems."

Expected output: 4 synchronized documents (Activity Sheet, Rubric, Solution Reference, Grading Sheet) formatted and ready for CvSU/CEIT (or adapted institution) use.
