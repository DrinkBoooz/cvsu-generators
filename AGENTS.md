# Project Rules

## 0. Agent Governance & Rule Modification

- **Controlled Artifact**: `AGENTS.md` defines the immutable meta-governance and operating rules for all agents in this workspace.
- **Bifurcated Hierarchy Principle**:
  - *Meta-Governance Authority (Priority 0)*: Directives in `AGENTS.md` governing agent behavior, PII/student-data privacy, commit formatting, branch permissions, and Clasp/deploy authorization are absolute and strictly override all other files.
  - *Approved Plan vs. Baseline Separation*: An explicitly approved implementation plan governs target-state architecture, locked decisions, phase ordering, and acceptance criteria. Existing code, tests, templates, and live spreadsheets establish the current-state baseline and do not automatically override an approved migration target.
- **No Unauthorized Modifications**: Agents must NEVER modify `AGENTS.md`, `.agents/agents/`, `.agents/rules/`, `.agents/workflows/`, or any other agent-governance artifacts simply because they believe instructions could be improved. Editing `AGENTS.md` requires explicit user authorization naming `AGENTS.md` directly.
- **No Silent Updates**: Documentation audits, refactors, or implementation tasks must not silently alter agent governance.
- **Reporting Issues & Non-Recursive Execution**: If a task exposes a governance problem or contradiction, report it to the user rather than changing governance rules unilaterally. Do not repeat a completed forensic audit merely because an approved plan intentionally differs from the current implementation; test failures trigger debugging and regression fixes rather than automatic replanning.

## Tests Location

All test programs, test suites, test fixtures, and testing utilities must always be placed under the `tests/` directory:

- Automated Python tests (`test_*.py`) belong in `tests/`.
- Automated Grade Consultation Portal Node.js suites (`*.test.js`) and Playwright specs (`e2e/`) belong in `tests/grades/` (executed via `npm run test:grades`).
- Regression, edge cases, diff, and verification scripts belong in `tests/`.
- Do not place test scripts in the root directory.

## Git Commit Formatting

All git commit messages must strictly follow the format:
`<commit_number>: <description based on chat changes>`

- **Format**: `<commit_number>: <description based on chat changes>`
- **`<commit_number>`**: The sequential commit number for the repository. In Windows PowerShell 5.1, use explicit integer casting and braced interpolation:
  `$commitNum = [int](git rev-list --count HEAD) + 1; git commit -m "${commitNum}: <description>"`
- **`<description based on chat changes>`**: Clear, descriptive summary of the modifications implemented during the chat/task.
- **Pre-Commit Verification**: Run `pytest tests/ -k "not test_playwright"` for Python/desktop changes and `npm run test:grades` for Grade Consultation Portal (`apps_script/grades/`, `docs/grades/`, `scripts/grades/`) changes before committing on `dev`.
- **Example**: `43: dynamically calculate progress bar total steps and update completion telemetry`

## Git Branching & Merging Rules

- **Development on `dev`**: All active work, feature implementations, tests, and task commits belong strictly on the `dev` branch and origin/dev.
- **Do NOT Auto-Merge to `main`**: Merging into `main` must **NEVER** happen automatically at the end of a task or chat. Merging to `main` requires an explicit user prompt or request.
- **Merging into `main` (Only When Prompted by User)**:
  When the user explicitly instructs to merge `dev` into `main`:
  - **Always use `--no-ff` (No Fast-Forward)**: Never perform fast-forward merges into `main`. Always force a dedicated merge commit using `git merge --no-ff <branch>` to ensure the Git commit history preserves a distinct visual branch tree with fork-and-merge nodes.
  - **Merge Commit Message Formatting**: Merge commits must also follow the commit numbering rule and clearly summarize the changes being merged into the target branch:
    `<commit_number>: merge <source_branch> into <target_branch> - <description of merged changes>`
    Example: `49: merge dev into main - implement toast notifications, cancellation engine, and stepper workflow`
  - **Standard Merge Workflow**:
    1. Ensure all work is committed and pushed on `dev`.
    2. `git checkout main`
    3. `git merge --no-ff dev -m "<commit_number>: merge dev into main - <description of merged changes>"`
    4. `git push origin main`
    5. `git checkout dev`

## Version Numbering & Synchronization

- **Single Source of Truth**: The active application version is displayed in `executable_test/ui.html` via the `<span class="badge-version">Release vX.Y.Z</span>` badge in the navigation header. This is the canonical application-version representation; all other locations are synchronized consumers.
- **Development Changes**: Normal bug fixes, internal improvements, refactors, tests, documentation changes, and other development commits do **NOT** automatically require a version bump. Do not interpret every development commit as a release.
- **When to Bump the Version**:
  - A version bump is required ONLY when the project is intentionally producing a new application release, or when the user/task explicitly requests a version bump (e.g. from `Release v1.0.0` -> `Release v1.0.1`).
  - Never leave the version number stale across releases or major feature updates.
- **Synchronization Checklist**:
  1. `executable_test/ui.html`: Update the header badge `<span class="badge-version">Release vX.Y.Z</span>`.
  2. `tests/test_ui_consistency.py`: Ensure test assertions verify the current version badge.
  3. `executable_test/README.md`: If version numbers or changelog items are listed, keep them synchronized.
  4. `executable_test/file_version_info.txt`: Synchronize `filevers`, `prodvers`, `FileVersion`, and `ProductVersion`.
  5. `cvsu-generator_documentation/05 - Releases & Changelog/`: Add or update release notes for the new version in the Obsidian documentation vault.

## Obsidian Documentation Vault Protocol

> [!IMPORTANT]
>
> ## Project and Documentation Relationship
>
> The project consists of two coordinated resources:
>
> 1. **Application Repository**
>    - Location: `C:\Users\danjo\OneDrive\CVSU GENERATORS`
>    - Git repository: `DrinkBoooz/cvsu-generators`
>    - Active development branch: `dev`
>    - Contains application source code, tests, templates, executable build configuration, and project configuration.
>
> 2. **Companion Obsidian Documentation Vault**
>    - Location: `C:\Users\danjo\OneDrive\cvsu-generator_documentation`
>    - Git repository: `DrinkBoooz/cvsu-generator_documentation`
>    - Active development branch: `dev`
>    - Contains the project's human-readable technical documentation, architecture knowledge, generator specifications, template documentation, user guides, and release documentation.
>
> The Obsidian vault is the project's **primary human-readable knowledge repository**. It documents the behavior and structure of the application but does not override the source code, tests, or actual templates.
>
> The application repository (`C:\Users\danjo\OneDrive\CVSU GENERATORS`) and documentation vault (`C:\Users\danjo\OneDrive\cvsu-generator_documentation`) are sibling components of the same project workspace. The vault is physically located outside the application repository and must not be copied into or committed to `CVSU GENERATORS`. Both components are version-controlled and synchronized by development agents.

### 1. Source-of-Truth Hierarchy

When discrepancies or questions arise, agents must strictly observe this priority hierarchy:

1. **Executable / Application Source Code**: Active Python and frontend runtime code.
2. **Automated Tests**: Validated test suites and test fixtures (`tests/`).
3. **Templates**: Word (`.docx`) and Excel (`.xlsx`) files actively consumed by generator engines.
4. **Obsidian Documentation Vault**: Primary human-readable knowledge repository and architectural guides.
5. **README / Supplementary Documentation**: Quickstart summaries and release notes.

> **Obsidian is the primary human-readable documentation and knowledge repository. It must reflect the behavior of the application, tests, and templates; it does not override implementation or test behavior.**

### 1.1 Existing Obsidian Documentation as Context

The Obsidian vault is a persistent, human-readable knowledge layer that agents should use to establish context before performing broad reconnaissance.

#### When to Read Obsidian First
If the task touches a subsystem that is documented in Obsidian:
```text
Read relevant Obsidian note
→ Identify relevant implementation areas
→ Perform targeted verification
```
If no relevant note exists, proceed directly to source/tests/templates. For trivial isolated changes where documentation cannot materially affect the task, a broad Obsidian read is unnecessary.

#### Documentation Confidence
Agents should mentally classify relevant documentation to determine how much source verification is necessary:
1. **High confidence**: Recently maintained, referenced implementation appears unchanged, no known contradictions.
2. **Medium confidence**: Documentation exists but current implementation may have changed.
3. **Low confidence**: Stale note, changed referenced files, missing source references, known contradiction, or forensic/current-state accuracy is required.

#### Documentation is NOT Executable Verification
Obsidian documentation establishes context and navigation, but **cannot substitute for executable tests or source/template inspection** when current behavior needs verification and such evidence is reasonably available.

#### Conflicting Obsidian Notes
If two Obsidian notes conflict, do not choose one based on note age, title, or perceived authority. Instead:
```text
Verify the underlying: Source Code → Tests → Templates
Then correct the affected documentation.
```

The intended workflow is:

```text
Existing Obsidian context
        ↓
Identify relevant implementation areas
        ↓
Targeted source/test/template verification
        ↓
Resolve discrepancies
        ↓
Implement or document
        ↓
Update Obsidian knowledge
```

**Note on Large Audits:**
For large architecture or documentation audits, agents should first build a documentation-context map from the existing vault:

```text
Vault note
    ↓
Documented subsystem
    ↓
Referenced source files
    ↓
Current implementation verification
    ↓
Only investigate gaps/differences deeply
```

Agents should distinguish between already documented and verified knowledge, documented but requiring current verification, undocumented behavior, and stale/contradictory documentation. This prevents a full repository reread when the vault already contains reliable architectural context.

**Note on Vault Contents:**
The vault should remain human-readable documentation. Do NOT instruct agents to copy entire Python files, JavaScript files, CSS files, huge test files, generated build output, raw logs, or arbitrary repository dumps into Obsidian merely to preserve context. Use links/references to source files where appropriate.

**Note on Documentation Freshness:**
The context-cache benefit depends on keeping the vault synchronized. When a behavior-changing implementation change occurs and the behavior is covered by the vault:

```text
Implementation changes
        ↓
Relevant documentation becomes potentially stale
        ↓
Agent updates affected note
```

Agents should avoid allowing the vault to become a misleading cache.

### 2. Never Fabricate Documentation

**Documentation must be derived from the current implementation, templates, tests, and verified project behavior. Agents must not infer or invent undocumented generator behavior, template mappings, coordinates, filenames, or workflow requirements.**

Before writing or updating documentation:

- Inspect the active source code.
- Inspect the physical template files using diagnostic scripts or parser tests.
- Verify exact cell names, coordinates, function signatures, and naming conventions from the actual files.

### 3. Documentation-First vs. Code-First Workflows

- **For Implementation Changes**:
  ```text
  Read relevant Obsidian context
  → Inspect affected implementation
  → Inspect affected tests/templates
  → Implement
  → Run tests
  → Update Obsidian
  → Verify documentation
  ```
- **For Documentation-Only Changes**:
  ```text
  Read relevant Obsidian context
  → Inspect affected implementation
  → Inspect affected tests/templates where necessary
  → Update Obsidian
  → Verify documentation against implementation
  ```

### 4. Documentation Synchronization Triggers

#### Explicit Architecture-Change Rule
Internal implementation changes that alter architectural boundaries, subsystem responsibilities, public interfaces, data flow, lifecycle behavior, configuration schemas, generator relationships, or other documented architecture **require the relevant Obsidian documentation to be reviewed and updated**, even if end-user behavior appears unchanged.

#### Changes Requiring Obsidian Updates:

- Application architecture and subsystem restructuring
- Generator engine logic, inputs, outputs, or new form registrations
- Template file structure, coordinates, placeholders, or auto-scaling rules
- User workflow steps, dialog flows, or public-facing UI features
- File naming patterns, folder organization, or roster column rules
- Application configuration management or settings schemas
- PyWebView bridge methods, IPC contracts, or threading/lifecycle mechanics
- Standalone packaging, PyInstaller specs, or code signing procedures
- Application version bumps and official release notes

#### Changes NOT Requiring Obsidian Updates:

- Typo corrections or code comment adjustments
- Pure styling tweaks or formatting-only CSS changes
- Internal code refactoring, BUT ONLY IF BOTH are true: 1) externally observable behavior remains unchanged, AND 2) the documented architecture/structure does not materially change. (e.g. A refactor from a monolithic API bridge to modular ScriptAPI mixins preserves external behavior but requires documentation updates because the architecture changed.)
- Test suite enhancements or refactoring that do not alter observable system contracts
- Minor dependency maintenance without behavioral impact

### 5. Vault Structure & Taxonomy

Documentation within `c:\Users\danjo\OneDrive\cvsu-generator_documentation` must adhere to:

- **`00 - Index/`**: Maps of Content (MOC), root indexes, and high-level navigation (`CvSU Document Generator MOC.md`).
- **`01 - Architecture/`**: Core technical architecture, PyWebView API bridge, generator pipeline, orchestrator lifecycle, and UI architecture.
- **`02 - Generators/`**: Technical documentation for document generators (`ceit_gen.py`, `attendance_gen.py`, `grade_gen.py`).
- **`03 - Templates/`**: Template schema definitions, placeholder mapping tables, cell coordinates, and auto-scaling rules.
- **`04 - User Guides/`**: End-user manuals, step-by-step walkthroughs, file naming conventions, and troubleshooting.
- **`05 - Releases & Changelog/`**: Historical release notes (`vX.Y.Z.md`) synchronized with `ui.html` badges and `file_version_info.txt`.
- **`06 - Development/`**: Developer workflow, testing strategy, build & packaging recipes, and agent development rules.

### 6. Obsidian Markdown & Graph Conventions

- **YAML Frontmatter**: Standardized frontmatter for every note:
  ```yaml
  ---
  title: "<Note Title>"
  tags:
    - cvsu-generator
    - <category-tag>
  status: active # active | draft | deprecated | archived
  last_modified: YYYY-MM-DD # Note modification date, not app code date
  source_of_truth:
    - <relative/path/to/source/file>
  ---
  ```
- **Wikilinks**: Use `[[Target Note Name]]` or `[[Target Note Name|Display Text]]`. Keep links valid and ensure graph connections represent actual system dependencies.
- **MOC Maintenance**: When a new top-level documentation area or major component is created, update the relevant MOC / index note.
- **Git Separation**: The vault is physically located outside the Git repository. Agents must never copy the vault into the repository or commit it unintentionally.

## Executable Packaging, Copyright & Code Signing

Whenever the application is exported, compiled, or packaged as a standalone Windows executable (`.exe`):

- **Windows PE Version Information**: `executable_test/file_version_info.txt` must always be maintained with official copyright (`Copyright © 2026 Dan Joseph Ortega. All rights reserved.`), company/author name (`Dan Joseph Ortega`), product name (`CvSU Document Generator`), and version numbers synchronized with `ui.html`.
- **PyInstaller Integration**: Both `executable_test/build.bat` and `executable_test/CvSU Gen.spec` must embed `file_version_info.txt` via `--version-file` / `version='file_version_info.txt'` so Windows Explorer (Properties -> Details), hover tooltips, and Task Manager display the author and copyright.
- **Authenticode Code Signing**: If a valid project Authenticode certificate is configured and available, executable binaries compiled in `executable_test/dist/` should be digitally signed via `executable_test/sign_exe.ps1` (or automated post-build in `build.bat`) using `signtool.exe`.
  - **Agents must not assume** that a certificate exists merely because the author's name is known.
  - **Agents must not fabricate** certificate identity, certificate paths, thumbprints, or signing credentials.
  - If signing is required but the certificate/tooling is unavailable, report the limitation rather than inventing a signing configuration.
  - Note: Code signing establishes publisher/signature identity but does not guarantee that Windows SmartScreen will eliminate all warnings or establish immediate reputation.
- **Automated Tests**: Any changes to versioning or executable metadata must be validated by tests under `tests/` (including `tests/test_pe_version_info.py`).

## Adding New Templates & Generators Protocol

Whenever a new document template is introduced to the application, the agent must follow this protocol to integrate, scaffold, and test it end-to-end.

### 1. The 3 Template Families in the Architecture

| Family                            | Template Directory | Generator Engine                                       | Output Folder                       | Output Naming Pattern                                    |
| :-------------------------------- | :----------------- | :----------------------------------------------------- | :---------------------------------- | :------------------------------------------------------- |
| **Academic / CEIT Forms (.docx)** | `templates/`       | `modules/generators/ceit_gen.py` (`DocumentGenerator`) | `<Output>/<Course_Sec>/CEIT_Forms/` | `<Course_Sec>_<SchedCode>_<SUFFIX>.docx`                 |
| **Attendance Sheets (.docx)**     | `attendance/`      | `modules/generators/attendance_gen.py`                 | `<Output>/<Course_Sec>/Attendance/` | `<Course_Sec>_<SchedCode>_ATTENDANCE_<Day>_<Month>.docx` |
| **Grading Spreadsheets (.xlsx)**  | `templates/`       | `modules/generators/grade_gen.py`                      | `<Output>/<Course_Sec>/`            | `<Course_Sec>_<SchedCode>_GRADING_SHEET.xlsx`            |

### 2. Step-by-Step Checklist for Academic / CEIT Forms (.docx)

When instructed to add or create a new form generator from a `.docx` template:

1. **Place Template**: Place the template file in `templates/` (e.g. `templates/template_consultation.docx`).
2. **Deterministic Template Analysis**: Run `DeterministicTemplateAnalyzer` (`modules/parsers/template_analyzer.py`) to generate a `TemplateManifest`:
   ```python
   from modules.parsers.template_analyzer import DeterministicTemplateAnalyzer
   analyzer = DeterministicTemplateAnalyzer()
   manifest = analyzer.analyze_docx("templates/<your_template>.docx")
   print("Discovered Slots:", [s.field_name for s in manifest.semantic_slots])
   print("Repeating Tables:", len(manifest.repeating_tables))
   ```
   Inspect the emitted slot bindings (`cell_right`, `cell_below`, `colon_value`, `placeholder`) and repeating table topology (`STUDENT_ROSTER`).
3. **Rendering & Generator Architecture**:
   - **Universal Dynamic Renderer**: If standard slot replacement and student row injection suffice, utilize `DynamicDocumentRenderer` (`modules/generators/dynamic_renderer.py`), which automatically leverages `DocxGridTable` (`modules/parsers/docx_grid_table.py`) for 2D virtual coordinate grid normalization across `<w:gridSpan>` and `<w:vMerge>` cells, adaptive font scaling, and run formatting preservation.
   - **Custom Class Subclassing**: If custom business logic is required, subclass `DocumentGenerator(ABC)` in `modules/generators/ceit_gen.py`. Use `DocxGridTable` rather than raw cell indices for table operations to ensure grid invariance under layout changes.
4. **Register in Factory or Configuration**:
   - In `GeneratorFactory` (`ceit_gen.py`):
     - Add template key to `GeneratorFactory.TEMPLATE_FILES`:
       ```python
       "new_key": "template_new_file.docx",
       ```
     - Add instantiation tuple to `GeneratorFactory.get_all()`:
       ```python
       (lambda: NewFormGenerator(self._path("new_key")), "NEW_FORM_SUFFIX"),
       ```
5. **Export in `modules/generators/__init__.py`**:
   - Import the new generator class and add it to `__all__`.
6. **Orchestrator Telemetry & Packaging**:
   - `modules/services/orchestrator.py` automatically scales: `num_ceit_generators = len(factory.get_all())` calculates total progress steps dynamically.
   - Both `executable_test/CvSU Gen.spec` and `executable_test/build.bat` bundle the entire `templates/` directory (`--add-data "..\templates;templates/"`), so the new file is automatically packaged into `.exe` builds.
7. **Step 7 — Synchronize Documentation**:
   After implementing and testing a new generator or template:
   1. Update `executable_test/README.md` when the change affects developer-facing repository documentation.
   2. Create or update the corresponding Obsidian documentation note in `cvsu-generator_documentation/02 - Generators/` or `03 - Templates/`.
   3. Update the relevant generator/template/architecture notes.
   4. Update affected wikilinks and MOCs (`00 - Index/CvSU Document Generator MOC.md`).
   5. Verify that documented behavior matches the implementation and actual template.
   6. Update `last_modified` in the note frontmatter.
   7. Do not document behavior that has not been verified against the physical template and code.
8. **Automate & Validate Tests**:
   - Update `tests/test_modules_generation.py`:
     - Update `assert len(all_gens) == <new_total>`
     - Add the new suffix to `expected_suffixes`.
   - Add unit and resilience tests (e.g. in `tests/test_deterministic_template_analyzer.py` and `tests/test_<new_form>_generator.py`) asserting:
     - Template exists and loads via factory / analyzer.
     - Generated `.docx` contains populated instructor, course, and student rows with 100% structural integrity.
   - Run `pytest tests/ -k "not test_playwright"` and `py scripts/test_orchestrator.py --fast` to ensure 100% test pass rate.

## Classroom Attendance Google Apps Script Deployment Reference

The reference/template deployment for **CvSU Classroom Attendance** (`apps_script/attendance/Code.gs`, paired with the GitHub Pages offline-first portal at `https://drinkboooz.github.io/cvsu-generators/`) is tracked below for maintenance and verification. Never hardcode this personal deployment URL into public application source code so other instructors remain isolated via their own `/copy` Google Sheet deployments.

- **Account Used:** `danjoseph.ortega@cvsu.edu.ph`
- **Google Sheet Name:** `Dan Attendance`
- **Google Sheet URL:** `https://docs.google.com/spreadsheets/d/1XcGWYL2bdj0aTmD-uaYZ7aQFwn8wbGdPMs3MSVkZI14/edit?gid=87297345#gid=87297345`
- **Google Sheet Copy Template URL:** `https://docs.google.com/spreadsheets/d/1XcGWYL2bdj0aTmD-uaYZ7aQFwn8wbGdPMs3MSVkZI14/copy`
- **Apps Script Project ID:** `1DiRaPMCaQHRCnX2aQeMQlk-_4yQvfOu6FANu_zeHR97iBLqGbfjepW9H`
- **Deployment ID:** `AKfycbypf0UxMHZcc8ZnceIpdMa7kdD5i-IjKBdENvnfpXfjnOXmB7CHHx7bDZ-B2k5K4QVI` (deployed `@2`)
- **Deployment Web App URL (`/exec`):** `https://script.google.com/macros/s/AKfycbypf0UxMHZcc8ZnceIpdMa7kdD5i-IjKBdENvnfpXfjnOXmB7CHHx7bDZ-B2k5K4QVI/exec`
- **Instructor Phone Scanner Link:** `https://drinkboooz.github.io/cvsu-generators/?api=https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2FAKfycbypf0UxMHZcc8ZnceIpdMa7kdD5i-IjKBdENvnfpXfjnOXmB7CHHx7bDZ-B2k5K4QVI%2Fexec`
- **Student QR Pass Portal Link:** `https://drinkboooz.github.io/cvsu-generators/pass.html?api=https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2FAKfycbypf0UxMHZcc8ZnceIpdMa7kdD5i-IjKBdENvnfpXfjnOXmB7CHHx7bDZ-B2k5K4QVI%2Fexec`

## Privacy & Student Data Invariants (Mandatory — Repo-Wide)

1. **Zero-PII Public Surface**:
   - Public web portals (`docs/`, `docs/grades/`), Web App JSON/HTML responses (`apps_script/grades/05_WebAppEndpoints.js`, `06_AdminApi.js`), build artifacts, terminal logs, commit messages, and test fixtures must **NEVER** contain real student full names, student numbers/IDs, personal emails, phone numbers, PINs, signatures, or raw grading records.
   - Public-facing showcase payloads must be anonymized/pseudonymized via `apps_script/grades/02_DataSanitizer.js` before leaving the instructor's private Google Sheet.
2. **Strict Source-Data & Credential Boundary**:
   - Never commit or push via Clasp: `SCHOOL FILES 2026/`, `SIGNED_OUTPUT/`, `.clasprc.json`, `apps_script/grades/.clasp.json`, `apps_script/attendance/.clasp.json`, `.env`, `.agents/live-test-credentials.md`, or generated student `.xlsx`/`.xls`/`.csv`/`.pdf`/`.docx` exports.
   - Only blank institutional templates (`templates/`, `attendance/`, `test_templates/`) and clearly synthetic test fixtures (`tests/fixtures/`) may be tracked in Git.
3. **Synthetic Test Data Only**:
   - All tests in `tests/` and `tests/grades/` must use clearly synthetic placeholder records (e.g., `ANON-001`, `Section A`).
4. **Live QA Credentials Guard**:
   - If `.agents/live-test-credentials.md` is present locally for authorized QA, read it on demand only; never copy PINs into Git-tracked files, logs, commits, or screenshots, and never mutate non-test student records.

## Grade Consultation Portal & Clasp Lifecycle (`apps_script/grades/` + `docs/grades/`)

`CVSU GENERATORS` is the single canonical source of truth for the **CvSU Grade Consultation Portal** (`docs/grades/`, `apps_script/grades/`, `scripts/grades/`, `tests/grades/`).

### 1. Anti-Fabrication & Safe Clasp Synchronization
- Never guess or fabricate Spreadsheet IDs, Script IDs, Deployment IDs, column coordinates, sheet names, or OAuth scopes; inspect `apps_script/grades/00_Config.js`, `appsscript.json`, and authorized live sheet headers.
- Never run `clasp pull` unconditionally (and never during read-only audits or active local `dev` work); check `git status` and compare local vs. remote diffs first.
- `clasp push`, `clasp deploy -i <DEPLOYMENT_ID>`, and live spreadsheet mutations each require **explicit user authorization**.

### 2. Modular Apps Script & `DriveApp` Scope Guard
- Maintain modern V8 JavaScript across `apps_script/grades/00_Config.js`–`06_AdminApi.js` with clean JSDoc comments.
- **Built-in `DriveApp` Scope Guard**: Keep `https://www.googleapis.com/auth/drive` in `apps_script/grades/appsscript.json` (never downgrade to `drive.file` while using `DriveApp`, as `createFolder`/`getFolderById`/`getFileById` fail with insufficient permissions under `drive.file`). After any `oauthScopes` change, run `Grade Portal -> Tools & Maintenance -> Reset & Re-Authorize Permissions` (`ScriptApp.invalidateAuth()`) followed by `Authorize Drive & Setup Folder`.
- **Pre-Push Verification**:
  1. `npm run syntax:grades` exits `0`.
  2. `npm run test:grades` passes all 42 suites in `tests/grades/`.
  3. `npm run build:css:grades` keeps `docs/grades/styles.css` in sync with `docs/grades/input.css`.
  4. `clasp status` (run inside `apps_script/grades/`) tracks only `00_*.js`–`06_*.js` and `appsscript.json`.

### 3. Google Sheets Schema, Integrity & Master Upgrades Standard
- **Formulas & Bounded Ranges**: Prefer native spreadsheet formulas over custom script functions. Use bounded Excel-safe ranges (e.g., `'Grade Records'!$J$2:$J$3000`, `'Signature Approvals'!$H$2:$H$25000`) instead of open-ended `B:B` ranges. Wildcard formulas must never overlap.
- **Numeric Grade Parity & Date-Coercion Guard**: Compute `Overview Dashboard` `Passed Students` / `Pass Rate` (`COUNTIFS` `>=1` and `<=3`) and `At-Risk` (`>3` + `INC`/`DRP`/`UW`) from official numeric Final Grade Col `J` (not text `Remarks`) to match Web Admin 100%. Always format `Attendance Schedule` date labels via `formatDateLabel_()` so Google Sheets `Date` coercion never leaks raw `Date.toString()`.
- **Security & Concurrency**: Sanitize all user/imported strings with `safeCell_()` against formula injection (`=`, `+`, `-`, `@`); guard write routines with `LockService.getScriptLock()`; use batch `getValues()`/`setValues()` to stay well under the 6-minute execution limit.
- **Master Upgrade Entry Point**: Maintain `applyAllSystemUpgrades()` in `apps_script/grades/03_SetupAndUpgrades.js` wired to `Grade Portal -> Setup / Update Workbook` with per-step `try/catch` fault isolation.

### 4. Grade Consultation Reference Deployment (Maintenance Only — Never Hardcode in Public Code)
- **Hosted Portal URL:** `https://drinkboooz.github.io/cvsu-generators/grades/` (`?id=<DEPLOYMENT_ID>` for Student, `&admin=1` for Instructor Admin)
- **Google Sheet Name:** `GradeShowcase`
- **Google Sheet URL:** `https://docs.google.com/spreadsheets/d/1atW3-wQBWjn3Qd_cAaWrCb0B0b20EPMA4pknkru4fIs/edit?gid=61120566#gid=61120566`
- **Apps Script Project ID:** `1InELJlDo9kpOVCD2aEW0TuDXJQ9h2B3NG4uXnNZ6i4DD75MwkE2v6oG8` (`GradeShowcase`, V8, `Asia/Singapore`)
- **Deployment ID:** `AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg` (deployed `@51`)
- **Web App URL (`/exec`):** `https://script.google.com/macros/s/AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg/exec`
- **Google Spreadsheet ID:** `1atW3-wQBWjn3Qd_cAaWrCb0B0b20EPMA4pknkru4fIs` (11 canonical tabs: `Overview Dashboard`, `How to Use & FAQ`, `Settings`, `Student Registry`, `Grade Records`, `Attendance Schedule`, `Signature Approvals`, `Public Showcase`, `Feedback`, `Archive Summary`, `Audit Log`)

## Human-Crafted Copy & Zero-AI-Telltale Standard (Mandatory — Repo-Wide)

All user-facing text in the desktop app (`executable_test/`), web portals (`docs/`, `docs/grades/`), and Google Sheets (menus, headers, notes, toasts, modals, emails) must read like a clean, hand-built university tool:

1. **No Decorative Emojis on UI Chrome or Sheet Menus**: Never prefix menus, buttons, badges, tab labels, headings, or alerts with decorative emojis (`⚡`, `🚀`, `🧪`, `🔑`, `🔐`, `🔄`, `📤`, `✨`, `🎓`, etc.). Use plain typography or minimal inline SVG icons.
2. **No Internal Engineering or AI Jargon**: Never expose `PII-free`, `Zero-PII`, `Synthetic`, `Self-Service`, `Zero CLI`, `Verify Hash`, `Bounded rows`, `Projection`, `Slice N`, or `Phase N` in user-facing labels, notes, emails, or `docs/` comments. Use plain academic language (`Grade Portal`, `Class Standing`, `Student Code`, `Saved signatures`).
3. **Concise Academic Copy**: Avoid em-dash (`—`) clutter in titles, headings, form labels, and email subjects; keep helper text to one concise sentence.
4. **Clean View-Source & DevTools Surface**: Wrap all password/PIN inputs in `<form>` elements with proper `autocomplete` attributes (zero DevTools form warnings), and use specific loading verbs (`Signing in...`, `Saving...`, `Importing...`, `Generating...`) instead of generic `Working...`.
5. **Official CvSU Grading Terminology**: Never display `"Transmuted"` or `"Transmutation"` in student or admin UI labels. Always use **`Average (%)`** for the computed percentage score (Col `T`) and **`Final Grade`** for the official CvSU grade equivalent (`1.00–5.00`, Col `V`).

## Project-Specific Rules & Skills Anchor (`.agents/`)

The following workspace-local rules and skills migrated from `CVSU-GRADE-SHOWCASE` are anchored here as authoritative operational companions to `AGENTS.md` (Priority 0 directives in `AGENTS.md` always supersede lower-level files on conflict):

### Conditional Rules (`.agents/rules/`)
- **`.agents/rules/clasp-webapp-deploy.md`**: Apply whenever editing Grade Consultation Portal Apps Script modules (`apps_script/grades/00_Config.js`–`06_AdminApi.js`), `docs/grades/index.html`, `docs/grades/ooxml-browser.js`, `apps_script/grades/appsscript.json`, or running `clasp push` / in-place Web App redeployments (`clasp deploy -i <DEPLOYMENT_ID>`).
- **`.agents/rules/instructor-writing-style.md`**: Apply whenever drafting, rewriting, or humanizing emails, student replies, class announcements, or personal messages for the instructor (Sir Dan).

### Domain Skills (`.agents/skills/`)
- **`.agents/skills/school-files-ooxml/SKILL.md`**: Reference for parsing CvSU `.xlsx` grading sheets and non-destructively stamping `.docx` CEIT Quality Forms and Attendance tables without altering Word formatting or exposing student PII.
- **`.agents/skills/activity-generator/SKILL.md`**: Generates complete, standards-aligned academic activity packages (Activity Sheet, Rubric, Answer/Solution Reference, and Grading Sheet) in CvSU/CEIT academic style.
- **`.agents/skills/activity-checker/SKILL.md`**: Evaluates and grades student submissions for Laboratory activities, Portfolio tasks, and Practical Examinations with structured scoring tables, feedback, and originality reporting.
