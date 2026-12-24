"""
End-to-End Playwright UI Test Suite for CvSU Document Generator.
Verifies the complete desktop user interface workflow (ui.html + js controllers)
against a strict, controlled, and monitored window.pywebview.api mock boundary.
"""

import os
import re
import json
import pytest
from playwright.sync_api import sync_playwright, expect

WORKSPACE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UI_HTML_PATH = os.path.join(WORKSPACE_DIR, "executable_test", "ui.html")
FILE_URL = f"file:///{UI_HTML_PATH.replace(os.sep, '/')}"

# ── Structured Data Payloads ───────────────────────────────────────────

VALID_SCHEDULE_RESPONSE = {
    "cancelled": False,
    "path": "C:/CvSU/Schedules/Instructor_Schedule.xlsx",
    "metadata": {
        "instructor": "Dan Joseph Ortega",
        "college": "College of Engineering and Information Technology",
        "semester": "1st Semester AY 2025-2026",
        "total_slots": 5,
    },
    "validation": [],
}

INVALID_SCHEDULE_RESPONSE = {
    "cancelled": False,
    "path": "",
    "metadata": None,
    "validation": [],
}

VALID_ROSTERS_RESPONSE = {
    "cancelled": False,
    "count": 2,
    "rosters": [
        "C:/CvSU/Rosters/COSC 101 List of Students for 1001-Computer Programming 1.xlsx",
        "C:/CvSU/Rosters/ITEC 50 List of Students for 1002-Web Development.csv",
    ],
    "validation": [
        {
            "filename": "COSC 101 List of Students for 1001-Computer Programming 1.xlsx",
            "file": "COSC 101 List of Students for 1001-Computer Programming 1.xlsx",
            "status": "ok",
            "student_count": 28,
            "matched_class": "COSC 101 - BSCS 1-1",
            "warnings": [],
        },
        {
            "filename": "ITEC 50 List of Students for 1002-Web Development.csv",
            "file": "ITEC 50 List of Students for 1002-Web Development.csv",
            "status": "ok",
            "student_count": 32,
            "matched_class": "ITEC 50 - BSIT 2-1",
            "warnings": [],
        },
    ],
}

VALID_CLASSES_RESPONSE = [
    {
        "id": "cls_1",
        "course_sec": "BSCS 1-1",
        "schedule_code": "1001",
        "subject_name": "Computer Programming 1",
        "schedule_desc": "TF 07:00-09:00",
        "detected_type": "lecture_lab",
        "ceit_metadata": {
            "prefix": "COSC",
            "department_code": "DIT",
            "department_name": "Department of Information Technology",
        },
    },
    {
        "id": "cls_2",
        "course_sec": "BSIT 2-1",
        "schedule_code": "1002",
        "subject_name": "Web Development",
        "schedule_desc": "WS 10:00-12:00",
        "detected_type": "lecture_only",
        "ceit_metadata": {
            "prefix": "ITEC",
            "department_code": "DIT",
            "department_name": "Department of Information Technology",
        },
    },
]

CORRUPT_TEMPLATE_RESPONSE = {
    "status": "error",
    "message": "Corrupted XML package: missing document body",
}

SUCCESS_GENERATION_PAYLOAD = {
    "status": "success",
    "message": "Generation complete! 3 files generated successfully.",
    "stats": {"generated": 3, "errors": 0, "skipped": 0},
    "details": {
        "generated": {
            "ceit": ["BSCS 1-1_1001_CEIT_FORM.docx"],
            "attendance": ["BSCS 1-1_1001_ATTENDANCE.docx"],
            "grades": ["BSCS 1-1_1001_GRADING_SHEET.xlsx"],
        },
        "skipped": {"attendance": [], "grades": [], "ceit": [], "rosters": []},
        "errors": {"attendance": [], "grades": [], "ceit": [], "rosters": []},
    },
    "output_dir": "C:/CvSU/Output",
}

CANCELLED_GENERATION_PAYLOAD = {
    "status": "cancelled",
    "message": "Generation stopped by user. 0 file(s) were generated.",
    "stats": {"generated": 0, "errors": 0, "skipped": 0},
    "details": {
        "generated": {"ceit": [], "attendance": [], "grades": []},
        "skipped": {"attendance": [], "grades": [], "ceit": [], "rosters": []},
        "errors": {"attendance": [], "grades": [], "ceit": [], "rosters": []},
    },
    "output_dir": "C:/CvSU/Output",
}

ERROR_GENERATION_PAYLOAD = {
    "status": "error",
    "message": "Fatal Generation Fault: Permission denied",
    "details": None,
}

# ── Pre-Navigation Mock Initialization Script ─────────────────────────

MOCK_API_INIT_SCRIPT = """
window.__apiCalls = [];
window.__mockResponses = {
    browse_schedule: """ + json.dumps(VALID_SCHEDULE_RESPONSE) + """,
    inspect_schedule: null,
    browse_rosters: """ + json.dumps(VALID_ROSTERS_RESPONSE) + """,
    detect_classes: """ + json.dumps(VALID_CLASSES_RESPONSE) + """,
    browse_output: "C:/CvSU/Output",
    run_generation: null,
    cancel_generation: { status: "success", message: "Cancellation requested." },
    browse_custom_template: { status: "cancelled" }
};

const rawMockApi = {
    activate_template_set: async (id) => ({ status: "success", active_set_id: id }),
    apply_roster_diff: async (k, p) => ({ status: "success", class_key: k, count: 1, validation: [] }),
    browse_custom_template: async () => window.__mockResponses.browse_custom_template,
    browse_output: async () => window.__mockResponses.browse_output,
    browse_rosters: async (cfg) => window.__mockResponses.browse_rosters,
    browse_schedule: async () => window.__mockResponses.browse_schedule,
    browse_template_set_files: async (role) => window.__mockResponses.browse_template_set_files || { status: "cancelled" },
    cancel_generation: async () => window.__mockResponses.cancel_generation,
    clear_rosters: async () => ({ count: 0, rosters: [], validation: [] }),
    clear_schedule: async () => ({ status: "success", path: "", metadata: null, validation: [] }),
    create_template_set: async (name, desc, fallback) => ({ status: "success", set_id: "mock_set" }),
    delete_custom_template: async (id, e) => ({ status: "success" }),
    delete_template_set: async (id) => ({ status: "success" }),
    delete_workspace: async (id) => ({ status: "success", deleted_id: id }),
    detect_classes: async (cfg) => window.__mockResponses.detect_classes,
    duplicate_template_set: async (id, name) => ({ status: "success", set_id: "mock_dup" }),
    export_org_preset: async (path, data) => ({ status: "success" }),
    export_parser_config: async () => ({ status: "success" }),
    export_template_set: async (id, path) => ({ status: "success", export_path: path }),
    export_user_preferences: async () => ({ status: "success" }),
    export_workspace_file: async (path, id) => ({ status: "success", file_path: path || "mock.cvsu-workspace.json" }),
    get_active_template_set: async () => window.__mockResponses.get_active_template_set || { set_id: "builtin_cvsu" },
    get_calendar_config: async () => ({ default_mode: "OMIT_COLUMN", rules: [], exceptions: [], overrides: {} }),
    get_calendar_presets: async () => ([
        { id: "cvsu_indang_2026_sem1", name: "CvSU Main (Indang) — 1st Semester 2026-2027 (Aug–Oct Verified)", count: 15 }
    ]),
    get_ceit_prefix_directory: async () => ({ prefixes: {}, departments: {} }),
    get_custom_templates: async () => window.__mockResponses.get_custom_templates || [],
    get_generation_progress: async () => ({ status: "idle", current_index: 0, total_count: 0, percent: 0, current_file_label: "", current_class: "", error: null }),
    get_org_preset: async () => ({ version: "1.0", campus: "Main Campus", signatories: [] }),
    get_parser_config: async () => ({ prefixes: {}, lab_courses: [] }),
    get_recent_logs: async (l) => "No log entries found.",
    get_template_grid_preview: async (path, max_rows) => ({ status: "success", preview: { tables: [] } }),
    get_template_sets: async () => window.__mockResponses.get_template_sets || ({ status: "success", template_sets: [], active_set_id: "builtin_cvsu" }),
    get_user_preferences: async (meta) => window.__mockResponses.get_user_preferences || (meta ? { version: "1.0", theme: "dark", accessibility: { motion: "system", transparency: "system" }, _persisted: true } : { version: "1.0", theme: "dark", accessibility: { motion: "system", transparency: "system" } }),
    handle_dropped_custom_template: async (f) => ({ status: "success" }),
    handle_dropped_rosters: async (f, cfg) => window.__mockResponses.handle_dropped_rosters || window.__mockResponses.browse_rosters,
    handle_dropped_schedule: async (f) => window.__mockResponses.browse_schedule,
    import_calendar_ics: async (path) => ({ status: "success", exceptions: [] }),
    import_org_preset: async (path) => ({ status: "success", preset: { version: "1.0", campus: "Main Campus", signatories: [] } }),
    import_parser_config: async () => ({ status: "success" }),
    import_template_set: async (path) => ({ status: "success", set_id: "imported_set" }),
    import_user_preferences: async () => ({ status: "success" }),
    import_workspace_file: async (path) => ({ status: "success", workspace: { name: "Mock Workspace" } }),
    inspect_custom_template: async (p) => window.__mockResponses.inspect_custom_template || { status: "error", message: "Not implemented" },
    inspect_roster: async (p, o) => window.__mockResponses.inspect_roster || { status: "ok", format: "excel", raw_rows: [], available_columns: [] },
    inspect_schedule: async (p) => window.__mockResponses.inspect_schedule || null,
    inspect_template_set_files: async (paths) => window.__mockResponses.inspect_template_set_files || { results: [] },
    list_workspaces: async () => window.__mockResponses.list_workspaces || [],
    load_calendar_preset: async (id) => ({ status: "success", preset_id: id, count: 15, exceptions: [] }),
    load_last_session: async () => ({ status: "success", has_session: false, session: null, missing_files: [] }),
    load_workspace: async (id) => ({ status: "success", workspace: { name: "Mock Workspace", id: id } }),
    open_file: async (f) => ({ status: "success" }),
    open_log_folder: async () => ({ status: "success" }),
    open_output_folder: async (f) => ({ status: "success" }),
    parse_calendar_announcement: async (text, year) => ({ status: "success", exceptions: [] }),
    preview_calendar_dates: async (params) => ({ status: "success", dates: [] }),
    preview_roster_diff: async (k, p) => ({ status: "success", class_key: k, diff: { has_changes: false, added: [], removed: [], modified: [], unchanged: [] } }),
    preview_sample_document: async (payload) => ({ status: "success", student_count: 25, active_font_pt: "8pt", resolved_slots: {}, sample_roster_rows: [] }),
    remove_roster: async (p, cfg) => window.__mockResponses.remove_roster || { count: 0, rosters: [], validation: [] },
    reset_parser_config: async () => ({ status: "success" }),
    reset_user_preferences: async () => ({ status: "success" }),
    reveal_in_explorer: async (f) => ({ status: "success" }),
    run_generation: async (...args) => {
        if (window.__mockResponses.run_generation_sync_throw) {
            throw new Error(window.__mockResponses.run_generation_sync_throw);
        }
        if (window.__mockResponses.run_generation_reject) {
            throw new Error(window.__mockResponses.run_generation_reject);
        }
        if (args.length !== 5 && args.length !== 6) {
            throw new TypeError(`run_generation expected 5 or 6 args, got ${args.length}`);
        }
        const [to, do_, sc, ee, rc] = args;
        if (typeof to !== "object" || to === null || Array.isArray(to)) {
            throw new TypeError("arg 0 (type_overrides) must be a non-null object");
        }
        if (do_ !== null && (typeof do_ !== "object" || Array.isArray(do_))) {
            throw new TypeError("arg 1 (date_overrides) must be an object or null");
        }
        if (!Array.isArray(sc)) {
            throw new TypeError("arg 2 (selected_classes) must be an Array");
        }
        if (!Array.isArray(ee)) {
            throw new TypeError("arg 3 (enabled_engines) must be an Array");
        }
        if (typeof rc !== "object" || rc === null || Array.isArray(rc)) {
            throw new TypeError("arg 4 (roster_configs) must be a non-null object");
        }
        return window.__mockResponses.run_generation;
    },
    save_calendar_config: async (cfg) => ({ status: "success" }),
    save_custom_template: async (p, t, s, r) => window.__mockResponses.save_custom_template || { status: "success" },
    save_last_session: async (data) => ({ status: "success", session: data || {} }),
    save_org_preset: async (data) => ({ status: "success" }),
    save_parser_config: async (cfg) => ({ status: "success" }),
    save_template_set: async (id, data) => ({ status: "success" }),
    save_template_slot_overrides: async (path, overrides) => ({ status: "success", overrides_count: Object.keys(overrides || {}).length }),
    save_user_preferences: async (prefs) => ({ status: "success" }),
    save_workspace: async (name, data) => ({ status: "success", workspace: { name: name } }),
    set_template_set_fallback: async (id, fallback) => ({ status: "success" }),
    smart_ingest_files: async (paths) => ({ status: "success", classified_items: [], applied_actions: [], summary: {} }),
    bulk_mark_attendance_session: async (k, d, s, o) => ({ ok: true, updated: 0 }),
    export_attendance_roster_csv: async (k) => ({ ok: true, count: 0, output_path: "" }),
    export_filled_attendance_docx: async (k) => ({ ok: true, output_path: "" }),
    get_attendance_ledger: async (k, dates) => ({ ok: true, ledger: { section: {}, students: [], dates: [], records: {}, summaries: {} }, sync_url: "", event_id: "" }),
    get_instructor_portal_links: async (u, b) => ({ ok: true, student_pass_url: "", scanner_url: "" }),
    get_section_qr_passes: async (k) => ({ ok: true, passes: [], event_id: "" }),
    list_attendance_sections: async () => ({ ok: true, sections: [] }),
    record_attendance_qr_scan: async (k, p, d, s, m) => ({ ok: true, duplicate: false }),
    set_attendance_mark: async (k, sid, d, s) => ({ ok: true }),
    sync_attendance_from_csso_sheet: async (k, u, pin, d, m) => ({ ok: true, scanned_matched: 0, marked_absent: 0 }),
    sync_attendance_from_remote_url: async (k, u, d) => ({ ok: true, updated: 0 }),
    sync_attendance_from_sheet_dialog: async (k, d) => ({ ok: false, cancelled: true }),
    sync_attendance_from_sheet_path: async (k, p, d) => ({ ok: true, updated: 0 }),
    sync_classes_to_attendance_ledger: async (cls) => ({ ok: true, synced: [], errors: [], sections: [] }),
    toggle_custom_template: async (id, e) => ({ status: "success" }),
    update_template_set: async (id, data) => ({ status: "success" }),
    validate_rosters: async (cfg) => []
};

const allowedProbes = new Set(["then", "toJSON"]);

window.pywebview = {
    api: new Proxy(rawMockApi, {
        get(target, property) {
            if (typeof property === "symbol" || allowedProbes.has(property)) {
                return target[property];
            }
            if (!(property in target)) {
                throw new Error(`Unexpected API call: ${String(property)}`);
            }
            return async (...args) => {
                window.__apiCalls.push({
                    method: property,
                    args: JSON.parse(JSON.stringify(args))
                });
                return target[property](...args);
            };
        }
    })
};
"""


# ── Test Fixtures & Workflow Helpers ───────────────────────────────────

@pytest.fixture
def app_page():
    """Initializes Playwright browser page with the pre-navigation strict mock API."""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.add_init_script(MOCK_API_INIT_SCRIPT)
        page.goto(FILE_URL)
        yield page
        browser.close()


def expect_step_ready(page, step_num: int, is_ready: bool = True):
    """Asserts that a given stepper chip reflects the expected readiness state."""
    chip = page.locator(f"#chipStep{step_num}")
    if is_ready:
        expect(chip).to_have_class(re.compile(r"\bready\b"))
    else:
        expect(chip).not_to_have_class(re.compile(r"\bready\b"))


def validate_roster_configs_schema(configs: dict):
    """Asserts that rosterConfigs adheres to the expected contract schema."""
    assert isinstance(configs, dict), "rosterConfigs must be a dictionary"
    allowed_keys = {"linked_schedule_code", "schedule_code", "course_sec", "subject_name"}
    for filename, config in configs.items():
        assert isinstance(filename, str), f"roster key {filename} must be a string"
        assert isinstance(config, dict), f"roster config for {filename} must be a dict"
        assert set(config.keys()).issubset(allowed_keys), (
            f"Unexpected keys in roster config for {filename}: {set(config.keys()) - allowed_keys}"
        )


def expect_toast(page, title_text: str, toast_type: str = None):
    """Asserts that a non-blocking toast notification is displayed with matching title."""
    if toast_type:
        toast = page.locator(f".toast.toast-{toast_type}", has_text=title_text)
    else:
        toast = page.locator(".toast", has_text=title_text)
    expect(toast).to_be_visible()


def complete_steps_1_to_5(page):
    """
    Executes and milestone-gates Steps 1 through 5 through user actions
    across the single-active-stage navigation ribbon.
    Asserts intermediate milestone states to isolate any workflow breakdowns.
    """
    # Step 1: Browse Schedule
    page.click("#chipStep1")
    expect(page.locator("#cardStep1")).to_be_visible()
    expect(page.locator("#cardStep2")).to_be_hidden()
    page.click("#scheduleDropzone")
    expect_step_ready(page, 1, True)
    expect(page.locator("#scheduleFilename")).to_have_text("Instructor_Schedule.xlsx")
    expect(page.locator("#instructorBanner")).to_be_visible()

    # Step 2: Browse Rosters
    page.click("#chipStep2")
    expect(page.locator("#cardStep2")).to_be_visible()
    expect(page.locator("#cardStep1")).to_be_hidden()
    page.click("#rostersDropzone")
    expect_step_ready(page, 2, True)
    expect(page.locator("#rosterRowsContainer .roster-row")).to_have_count(2)

    # Step 3: Class Detection & Package Selection
    page.click("#chipStep3")
    expect(page.locator("#cardStep3")).to_be_visible()
    expect_step_ready(page, 3, True)
    expect(page.locator("#classesSection")).to_be_visible()
    expect(page.locator(".class-card")).to_have_count(2)

    # Step 4: Semester Dates (Optional)
    page.click("#chipStep4")
    expect(page.locator("#cardStep4")).to_be_visible()
    page.fill("#startDate", "2026-01-15")
    page.fill("#endDate", "2026-05-30")
    expect(page.locator("#startDate")).to_have_value("2026-01-15")
    expect(page.locator("#endDate")).to_have_value("2026-05-30")

    # Step 5: Target Output Path
    page.click("#chipStep5")
    expect(page.locator("#cardStep5")).to_be_visible()
    page.click("button:has-text('Browse Path')")
    expect_step_ready(page, 5, True)
    expect(page.locator("#outputDisplay")).to_have_value("C:/CvSU/Output")

    # Step 6 Readiness Milestone
    page.click("#chipStep6")
    expect(page.locator("#cardStep6")).to_be_visible()
    expect_step_ready(page, 6, True)
    expect(page.locator("#processBtn")).to_be_enabled()


def get_api_calls(page, method: str = None):
    """Retrieves recorded API calls from window.__apiCalls, optionally filtering by method."""
    calls = page.evaluate("() => window.__apiCalls || []")
    if method:
        return [c for c in calls if c.get("method") == method]
    return calls


# ── Test Scenarios ─────────────────────────────────────────────────────

def test_playwright_e2e_happy_path_workflow(app_page):
    """
    Scenario 1: Complete happy path workflow.
    Executes Steps 1 to 6 through user actions, verifies strict API argument payloads,
    asserts double-click debounce and active re-entry guards, verifies real-time telemetry,
    and checks clean reset for subsequent generation readiness.
    """
    page = app_page

    # 1. Startup & Initial UI State
    expect(page.locator(".badge-version").first).to_have_text("Release v1.2.0")
    expect_step_ready(page, 1, False)
    expect_step_ready(page, 2, False)
    expect_step_ready(page, 5, False)
    expect_step_ready(page, 6, False)
    expect(page.locator("#processBtnLabel")).to_have_text("Initialize Workflow")

    # 2. Step 1: Select Schedule
    page.click("#scheduleDropzone")
    expect_step_ready(page, 1, True)
    expect(page.locator("#scheduleFilename")).to_have_text("Instructor_Schedule.xlsx")
    expect(page.locator("#scheduleFormatBadge")).to_have_text(".XLSX")
    expect(page.locator("#instructorName")).to_have_text("Dan Joseph Ortega")
    expect(page.locator("#instructorInitials")).to_have_text("DJ")
    expect_toast(page, "Schedule Loaded", "success")

    # Verify API call
    sched_calls = get_api_calls(page, "browse_schedule")
    assert len(sched_calls) == 1
    assert sched_calls[0]["args"] == []

    # 3. Step 2: Select Rosters
    page.click("#chipStep2")
    page.click("#rostersDropzone")
    expect_step_ready(page, 2, True)
    expect(page.locator("#rosterRowsContainer .roster-row")).to_have_count(2)
    expect(page.locator("#rosterCountBadge")).to_have_text("2")
    expect_toast(page, "Rosters Loaded", "success")

    roster_calls = get_api_calls(page, "browse_rosters")
    assert len(roster_calls) == 1

    # 4. Step 3: Class Detection & Packages
    page.click("#chipStep3")
    expect_step_ready(page, 3, True)
    expect(page.locator("#classesSection")).to_be_visible()
    expect(page.locator("#classesCountDisplay")).to_have_text("2")
    expect(page.locator(".class-card")).to_have_count(2)
    expect(page.locator(".badge-ceit-pill").first).to_contain_text("COSC")

    detect_calls = get_api_calls(page, "detect_classes")
    assert len(detect_calls) >= 1

    # 5. Step 4 & 5: Dates & Output Folder
    page.click("#chipStep4")
    page.fill("#startDate", "2026-01-15")
    page.fill("#endDate", "2026-05-30")
    page.click("#chipStep5")
    page.click("button:has-text('Browse Path')")
    expect_step_ready(page, 5, True)
    expect(page.locator("#outputDisplay")).to_have_value("C:/CvSU/Output")

    output_calls = get_api_calls(page, "browse_output")
    assert len(output_calls) == 1

    # 6. Readiness Verification
    page.click("#chipStep6")
    expect_step_ready(page, 6, True)
    expect(page.locator("#connector1to2")).to_have_class(re.compile(r"\bready\b"))
    expect(page.locator("#connector2to3")).to_have_class(re.compile(r"\bready\b"))
    expect(page.locator("#processBtn")).to_be_enabled()

    # Timer invariant (IDLE): must be null
    assert page.evaluate("() => window.elapsedTimerInterval === null")

    # 7. Step 6: Generate Execution & Double-Click Debounce
    # Rapid double click via DOM dispatch
    page.locator("#processBtn").dispatch_event("click")
    page.locator("#processBtn").dispatch_event("click")

    gen_calls = get_api_calls(page, "run_generation")
    assert len(gen_calls) == 1, "Rapid double-click must debounce to exactly 1 run_generation call"

    # Assert exact structured API arguments and validate schema
    args = gen_calls[0]["args"]
    assert len(args) == 6
    type_overrides, date_overrides, selected_classes, enabled_engines, roster_configs, export_pdf = args
    assert export_pdf is False
    assert type_overrides == {"cls_1": "lecture_lab", "cls_2": "lecture_only"}
    assert date_overrides == {
        "startYear": 2026, "startMonth": 1, "startDay": 15,
        "endYear": 2026, "endMonth": 5, "endDay": 30
    }
    assert set(selected_classes) == {"cls_1", "cls_2"}
    assert set(enabled_engines) == {"attendance", "ceit", "grades"}
    validate_roster_configs_schema(roster_configs)
    assert roster_configs == {}, "Argument 5 (roster_configs) must be empty dict when no custom mappings configured"

    # Verify generation active UI state and running timer invariant
    expect(page.locator("#processBtn")).to_be_disabled()
    expect(page.locator("#processBtnLabel")).to_have_text("Compiling Documents...")
    expect(page.locator("#progressContainer")).to_be_visible()
    expect(page.locator("#btnCancelGeneration")).to_be_visible()
    assert page.evaluate("() => window.elapsedTimerInterval !== null"), "Timer interval must be active while running"
    active_gen_id = page.evaluate("() => window._activeGenerationId")
    assert active_gen_id is not None, "Generation token must be active"

    # Active Re-Entry Guard Assertion: triggering generate again while running must not call API
    page.evaluate("startGeneration()")
    assert len(get_api_calls(page, "run_generation")) == 1, "Active generation must block re-entry"

    # 8. Real-Time Telemetry Updates
    telemetry_payload = {
        "percent": 50,
        "current_class": "BSCS 1-1",
        "current_task": "Generating CEIT Forms",
        "step": 3,
        "total_steps": 6,
    }
    page.evaluate(f"window.onGenerationProgress({json.dumps(telemetry_payload)}, {active_gen_id})")
    expect(page.locator("#progressFill")).to_have_attribute("style", re.compile(r"width:\s*50%"))
    expect(page.locator("#progressPercent")).to_have_text("50%")
    expect(page.locator("#progressTaskLabel")).to_have_text("BSCS 1-1: Generating CEIT Forms (3/6)")
    expect(page.locator("#progressContainer")).to_have_attribute("aria-valuenow", "50")

    # 9. Completion & Subsequent Generation Readiness
    page.evaluate(f"window.onGenerationComplete({json.dumps(SUCCESS_GENERATION_PAYLOAD)}, {active_gen_id})")
    expect(page.locator("#progressFill")).to_have_attribute("style", re.compile(r"width:\s*100%"))
    expect(page.locator("#resultsCard")).to_be_visible()
    expect(page.locator("#resultsCard")).to_have_class(re.compile(r"\bresults-success\b"))
    expect(page.locator("#resultsTitleText")).to_have_text("Document Generation Succeeded!")
    expect(page.locator("#resultsMetricsPills")).to_contain_text("3 Total Files")
    expect_toast(page, "Documents Ready", "success")

    # Timer invariant (TERMINAL): must be cleaned up to null
    assert page.evaluate("() => window.elapsedTimerInterval === null"), "Timer interval must be cleared on success"
    assert page.evaluate("() => window._activeGenerationId === null"), "Generation token must be cleared to null"
    assert page.evaluate("() => window._generationState === 'idle'"), "State must return to idle"

    # Ready for subsequent generation
    expect(page.locator("#btnCancelGeneration")).to_be_hidden()
    expect(page.locator("#processBtn")).to_be_enabled()
    expect(page.locator("#processBtnLabel")).to_have_text("Initialize Workflow")


def test_playwright_failure_path_invalid_schedule(app_page):
    """
    Scenario 2: Failure paths for invalid or missing schedule.
    Asserts warning toasts and strict state integrity (no advancement, no run_generation).
    """
    page = app_page

    # Case A: Attempting to generate with empty schedule
    page.evaluate("startGeneration()")
    expect_toast(page, "Schedule Required", "warning")

    # State & API Integrity
    expect_step_ready(page, 1, False)
    expect_step_ready(page, 6, False)
    assert len(get_api_calls(page, "run_generation")) == 0, "run_generation must not be called without schedule"

    # Case B: Ingesting corrupt schedule where backend returns null metadata
    page.evaluate(f"window.__mockResponses.browse_schedule = {json.dumps(INVALID_SCHEDULE_RESPONSE)}")
    page.click("#scheduleDropzone")

    # State Integrity
    expect_step_ready(page, 1, False)
    expect(page.locator("#instructorBanner")).to_be_hidden()
    expect_step_ready(page, 6, False)
    assert len(get_api_calls(page, "run_generation")) == 0


def test_playwright_failure_path_missing_rosters(app_page):
    """
    Scenario 3: Failure path when schedule is loaded but rosters array is empty.
    Asserts generation blocked, warning toast, and state integrity.
    """
    page = app_page

    # Load schedule only
    page.click("#scheduleDropzone")
    expect_step_ready(page, 1, True)
    expect_step_ready(page, 2, False)

    # Attempt to generate
    page.evaluate("startGeneration()")
    expect_toast(page, "Rosters Required", "warning")

    # State & API Integrity
    expect_step_ready(page, 1, True)
    expect_step_ready(page, 2, False)
    expect_step_ready(page, 6, False)
    assert len(get_api_calls(page, "run_generation")) == 0


def test_playwright_failure_path_corrupt_template(app_page):
    """
    Scenario 4: Failure path when inspecting a corrupt or unsupported Word template.
    Asserts analysis error toast and template preview isolation.
    """
    page = app_page

    # Open Settings Modal and switch to Custom Templates tab
    page.click("#btnOpenSettings")
    expect(page.locator("#modalParserSettingsBackdrop")).to_be_visible()
    page.click("#cfgTabCustomTemplates")
    expect(page.locator("#cfgPaneCustomTemplates")).to_be_visible()

    # Configure mock browse_custom_template to return corrupt error
    page.evaluate(f"window.__mockResponses.browse_custom_template = {json.dumps(CORRUPT_TEMPLATE_RESPONSE)}")

    # Click Browse Template in dropzone
    page.click("#templateDropzone")
    expect_toast(page, "Analysis Error", "error")

    # State Integrity: preview card remains hidden and template is not saved
    expect(page.locator("#customTemplateResultCard")).to_be_hidden()
    assert len(get_api_calls(page, "save_custom_template")) == 0


def test_playwright_failure_path_no_packages_selected(app_page):
    """
    Scenario 5: Failure path when user deselects all packages (Attendance, CEIT, Grades).
    Asserts Step 3 marked incomplete, generate blocked, and toast warning.
    """
    page = app_page
    complete_steps_1_to_5(page)

    # Switch to Stage 3 and uncheck all three packages
    page.click("#chipStep3")
    page.uncheck("#checkAttendance")
    page.uncheck("#checkCeit")
    page.uncheck("#checkGrades")

    # State Integrity: Step 3 and Step 6 become incomplete
    expect_step_ready(page, 3, False)
    expect_step_ready(page, 6, False)

    # Attempt to generate
    page.evaluate("startGeneration()")
    expect_toast(page, "No Packages Selected", "warning")
    assert len(get_api_calls(page, "run_generation")) == 0


def test_playwright_edge_case_duplicate_files(app_page):
    """
    Scenario 6: 3-layer duplicate file handling and schedule reset.
    Asserts API response, state.rosters, and rendered DOM table rows.
    """
    page = app_page

    # 1. Ingest duplicate roster paths (same absolute path) on Stage 2
    page.click("#chipStep2")
    dup_response = {
        "cancelled": False,
        "count": 1,
        "rosters": ["C:/CvSU/Rosters/COSC 101.xlsx"],
        "validation": [
            {
                "filename": "COSC 101.xlsx",
                "file": "COSC 101.xlsx",
                "status": "ok",
                "student_count": 30,
                "matched_class": "COSC 101",
                "warnings": [],
            }
        ],
    }
    page.evaluate(f"window.__mockResponses.browse_rosters = {json.dumps(dup_response)}")
    page.click("#rostersDropzone")

    # 3-Layer Check:
    # Layer 1: API returned 1 de-duplicated item
    # Layer 2: state.rosters has exactly 1 item
    roster_count = page.evaluate("() => state.rosters.length")
    assert roster_count == 1
    # Layer 3: Rendered table has exactly 1 row
    expect(page.locator("#rosterRowsContainer .roster-row")).to_have_count(1)

    # 2. Distinct paths with same basename are preserved as 2 distinct items
    distinct_response = {
        "cancelled": False,
        "count": 2,
        "rosters": [
            "C:/DeptA/Rosters/COSC 101.xlsx",
            "C:/DeptB/Rosters/COSC 101.xlsx",
        ],
        "validation": [
            {"filename": "COSC 101.xlsx", "file": "COSC 101.xlsx", "status": "ok", "student_count": 25, "matched_class": "COSC 101", "warnings": []},
            {"filename": "COSC 101.xlsx", "file": "COSC 101.xlsx", "status": "ok", "student_count": 28, "matched_class": "COSC 101", "warnings": []},
        ],
    }
    page.evaluate(f"window.__mockResponses.browse_rosters = {json.dumps(distinct_response)}")
    page.click("#rostersDropzone")

    assert page.evaluate("() => state.rosters.length") == 2
    expect(page.locator("#rosterRowsContainer .roster-row")).to_have_count(2)

    # 3. Schedule Reset Button on Stage 1
    page.click("#chipStep1")
    page.click("#scheduleDropzone")  # load schedule first
    expect_step_ready(page, 1, True)
    expect(page.locator("#btnResetSchedule")).to_be_visible()

    page.click("#btnResetSchedule")
    expect_step_ready(page, 1, False)
    expect(page.locator("#instructorBanner")).to_be_hidden()
    expect(page.locator("#scheduleFilename")).to_be_hidden()
    expect_step_ready(page, 6, False)


def test_playwright_failure_path_generation_cancellation(app_page):
    """
    Scenario 7: User-requested generation cancellation.
    Asserts cancel button transition, cancel_generation API call, and results-error presentation.
    """
    page = app_page
    complete_steps_1_to_5(page)

    # Start generation
    page.click("#processBtn")
    expect(page.locator("#btnCancelGeneration")).to_be_visible()
    active_id = page.evaluate("() => window._activeGenerationId")

    # Click Cancel Generation
    page.click("#btnCancelGeneration")
    expect(page.locator("#btnCancelGeneration")).to_be_disabled()
    expect(page.locator("#btnCancelGeneration")).to_contain_text("Cancelling...")
    expect_toast(page, "Cancelling Generation", "warning")

    cancel_calls = get_api_calls(page, "cancel_generation")
    assert len(cancel_calls) == 1
    assert cancel_calls[0]["args"] == []

    # Python thread signals cancellation with matching token
    page.evaluate(f"window.onGenerationComplete({json.dumps(CANCELLED_GENERATION_PAYLOAD)}, {active_id})")
    expect(page.locator("#resultsCard")).to_be_visible()
    expect(page.locator("#resultsCard")).to_have_class(re.compile(r"\bresults-error\b"))
    expect(page.locator("#resultsTitleText")).to_have_text("Generation Cancelled")
    expect(page.locator("#resultsMessage")).to_contain_text("Generation stopped by user")

    # Invariant: timer must be null after cancellation
    assert page.evaluate("() => window.elapsedTimerInterval === null")
    assert page.evaluate("() => window._activeGenerationId === null")


def test_playwright_failure_path_generation_failure(app_page):
    """
    Scenario 8: Backend generation fault, synchronous throw, and bridge rejection recovery.
    Asserts:
      A. Promise rejection from run_generation() is caught, error presented, timer cleared, and lock reset.
      B. Immediate synchronous throw from run_generation() is caught and safely resets state and timer.
      C. Subsequent retry with multiple roster configs validates argument schema and succeeds.
      D. Background thread error payload via onGenerationComplete clears timer and displays issues.
    """
    page = app_page
    complete_steps_1_to_5(page)

    # Sub-case A: Bridge Promise rejection
    page.evaluate("window.__mockResponses.run_generation_reject = 'PyWebView bridge connection severed'")
    page.click("#processBtn")

    expect(page.locator("#resultsCard")).to_be_visible()
    expect(page.locator("#resultsCard")).to_have_class(re.compile(r"\bresults-error\b"))
    expect(page.locator("#resultsTitleText")).to_have_text("Generation Encountered Issues")
    expect(page.locator("#resultsMessage")).to_contain_text("Generation failed: PyWebView bridge connection severed")
    expect_toast(page, "Generation Encountered Issues", "error")

    # Concurrency and timer cleanup assertions
    assert page.evaluate("() => window._isGenerationRunning") is False
    assert page.evaluate("() => window.elapsedTimerInterval === null")
    assert page.evaluate("() => window._activeGenerationId === null")
    expect(page.locator("#processBtn")).to_be_enabled()

    # Sub-case B: Synchronous JavaScript throw
    page.evaluate("""() => {
        window.__mockResponses.run_generation_reject = null;
        window.__mockResponses.run_generation_sync_throw = 'Immediate synchronous bridge throw';
    }""")
    page.click("#processBtn")

    expect(page.locator("#resultsMessage")).to_contain_text("Generation failed: Immediate synchronous bridge throw")
    assert page.evaluate("() => window._isGenerationRunning") is False
    assert page.evaluate("() => window.elapsedTimerInterval === null")
    assert page.evaluate("() => window._activeGenerationId === null")
    expect(page.locator("#processBtn")).to_be_enabled()

    # Sub-case C: Retry subsequent generation with MULTIPLE populated rosterConfigs
    expected_multi_mappings = {
        "COSC 101 List of Students for 1001-Computer Programming 1.xlsx": {
            "linked_schedule_code": "1001",
            "schedule_code": "1001",
            "course_sec": "BSCS 1-1",
            "subject_name": "Computer Programming 1"
        },
        "ITEC 50 List of Students for 1002-Web Development.csv": {
            "linked_schedule_code": "1002",
            "schedule_code": "1002",
            "course_sec": "BSIT 2-1",
            "subject_name": "Web Development"
        }
    }
    validate_roster_configs_schema(expected_multi_mappings)

    page.evaluate(f"""() => {{
        window.__mockResponses.run_generation_sync_throw = null;
        window.__mockResponses.run_generation_reject = null;
        window.__mockResponses.run_generation = null;
        state.rosterConfigs = {json.dumps(expected_multi_mappings)};
    }}""")
    page.click("#processBtn")

    # Verify that run_generation was invoked again with exact multi-mapping schema
    gen_calls = get_api_calls(page, "run_generation")
    assert len(gen_calls) == 3, "Retry must dispatch third run_generation call"
    third_call_args = gen_calls[2]["args"]
    assert len(third_call_args) == 6
    _, _, _, _, retried_roster_configs, _ = third_call_args
    validate_roster_configs_schema(retried_roster_configs)
    assert retried_roster_configs == expected_multi_mappings
    active_token = page.evaluate("() => window._activeGenerationId")
    assert active_token is not None

    # Sub-case D: Background thread returns explicit error payload via onGenerationComplete
    page.evaluate(f"window.onGenerationComplete({json.dumps(ERROR_GENERATION_PAYLOAD)}, {active_token})")
    expect(page.locator("#resultsCard")).to_be_visible()
    expect(page.locator("#resultsCard")).to_have_class(re.compile(r"\bresults-error\b"))
    expect(page.locator("#resultsTitleText")).to_have_text("Generation Encountered Issues")
    expect(page.locator("#resultsMessage")).to_have_text("Fatal Generation Fault: Permission denied")

    # Final recovery check: concurrency lock cleared and timer null
    assert page.evaluate("() => window._isGenerationRunning") is False
    assert page.evaluate("() => window.elapsedTimerInterval === null")
    assert page.evaluate("() => window._activeGenerationId === null")
    expect(page.locator("#processBtn")).to_be_enabled()


def test_playwright_concurrency_stale_callback_and_duplicate_completion_immunity(app_page):
    """
    Scenario 10: Concurrency hardening: stale-callback rejection & duplicate-completion immunity.
    Verifies that:
      A. A late callback from a failed/previous Generation A arriving during Generation B is ignored.
      B. Duplicate onGenerationComplete invocations while IDLE are safely ignored without corrupting state.
    """
    page = app_page
    complete_steps_1_to_5(page)

    # 1. Start Generation A
    page.click("#processBtn")
    gen_id_a = page.evaluate("() => window._activeGenerationId")
    assert gen_id_a == 1

    # Simulate failure on Generation A -> transitions to IDLE
    page.evaluate(f"window.onGenerationComplete({json.dumps(ERROR_GENERATION_PAYLOAD)}, {gen_id_a})")
    assert page.evaluate("() => window._activeGenerationId === null")
    assert page.evaluate("() => window._generationState === 'idle'")

    # 2. Start Generation B
    page.click("#processBtn")
    gen_id_b = page.evaluate("() => window._activeGenerationId")
    assert gen_id_b == 2
    assert page.evaluate("() => window._isGenerationRunning") is True
    assert page.evaluate("() => window._generationState === 'running'")
    expect(page.locator("#processBtn")).to_be_disabled()

    # 3. Simulate late stale success callback from Generation A arriving during Generation B!
    page.evaluate(f"window.onGenerationComplete({json.dumps(SUCCESS_GENERATION_PAYLOAD)}, {gen_id_a})")

    # Assert that Generation B is NOT hijacked: still running, still token 2, timer still active
    assert page.evaluate("() => window._isGenerationRunning") is True
    assert page.evaluate("() => window._activeGenerationId") == 2
    assert page.evaluate("() => window._generationState === 'running'")
    assert page.evaluate("() => window.elapsedTimerInterval !== null")
    expect(page.locator("#processBtn")).to_be_disabled()

    # 4. Now let Generation B complete legitimately with matching token 2
    page.evaluate(f"window.onGenerationComplete({json.dumps(SUCCESS_GENERATION_PAYLOAD)}, {gen_id_b})")
    expect(page.locator("#resultsCard")).to_be_visible()
    expect(page.locator("#resultsTitleText")).to_have_text("Document Generation Succeeded!")
    assert page.evaluate("() => window._isGenerationRunning") is False
    assert page.evaluate("() => window._activeGenerationId === null")
    assert page.evaluate("() => window._generationState === 'idle'")
    assert page.evaluate("() => window.elapsedTimerInterval === null")

    # 5. Duplicate completion immunity: fire duplicate success or error while already IDLE
    page.evaluate(f"window.onGenerationComplete({json.dumps(SUCCESS_GENERATION_PAYLOAD)}, {gen_id_b})")
    page.evaluate(f"window.onGenerationComplete({json.dumps(ERROR_GENERATION_PAYLOAD)}, {gen_id_b})")

    # Assert state remains safely IDLE and uncorrupted
    assert page.evaluate("() => window._isGenerationRunning") is False
    assert page.evaluate("() => window._activeGenerationId === null")
    assert page.evaluate("() => window.elapsedTimerInterval === null")
    expect(page.locator("#processBtn")).to_be_enabled()


def test_playwright_lifecycle_window_close_cleanup():
    """
    Scenario 9: Browser teardown lifecycle safety.
    Verifies that page destruction during active generation does not produce
    uncaught application exceptions or timer errors before teardown.
    """
    uncaught_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.on("pageerror", lambda err: uncaught_errors.append(str(err)))

        page.add_init_script(MOCK_API_INIT_SCRIPT)
        page.goto(FILE_URL)

        # Start workflow into active generation
        complete_steps_1_to_5(page)
        page.click("#processBtn")
        expect(page.locator("#progressContainer")).to_be_visible()

        # Simulate ongoing stopwatch timer and progress ticks
        page.evaluate("""
            window.onGenerationProgress({
                percent: 30,
                current_class: 'BSCS 1-1',
                current_task: 'Writing CEIT Forms',
                step: 2,
                total_steps: 6
            });
        """)

        # Capture and verify no application errors occurred before teardown
        pre_teardown_errors = list(uncaught_errors)
        assert pre_teardown_errors == [], f"Application errors occurred before teardown: {pre_teardown_errors}"

        # Close/destroy page during active workflow
        page.close()
        browser.close()

    # Distinguish expected navigation/context-destruction messages from genuine application exceptions
    def is_expected_teardown_msg(msg: str) -> bool:
        expected_patterns = [
            "Target page, context or browser has been closed",
            "Execution context was destroyed",
            "Session closed",
        ]
        return any(pat in msg for pat in expected_patterns)

    app_errors = [e for e in uncaught_errors if not is_expected_teardown_msg(e)]
    assert app_errors == [], f"Unexpected application errors during teardown: {app_errors}"


def test_playwright_single_active_stage_workbench_and_inspector(app_page):
    """
    Scenario 11: Hybrid Guided Batch Workbench & Single-Active-Stage Architecture.
    Verifies:
      1. Genuine single-active-stage visibility (only 1 .stage-panel visible at a time)
         and 100% state preservation when switching back and forth across stages.
      2. Stage 3 8-column batch matrix (.packages-matrix-table), verified student counts,
         batch classification (#bulkClassTypeSelect + #btnApplyBulkType), and empty-selection guard.
      3. On-demand privacy-conscious Section Inspector (#classInspectorDrawer) with
         collapsed-by-default student disclosure (#inspectorStudentDisclosure) and zero gender display.
    """
    page = app_page

    # 1. Verify only Stage 1 is initially visible
    visible_stages = page.evaluate("""() => {
        return Array.from(document.querySelectorAll('.stage-panel'))
            .filter(el => window.getComputedStyle(el).display !== 'none')
            .map(el => el.id);
    }""")
    assert visible_stages == ["cardStep1"]

    # Complete steps 1 to 5 and verify state preservation across stage switches
    complete_steps_1_to_5(page)

    # Switch back to Stage 3 (Packages Batch Workbench)
    page.click("#chipStep3")
    visible_stages = page.evaluate("""() => {
        return Array.from(document.querySelectorAll('.stage-panel'))
            .filter(el => window.getComputedStyle(el).display !== 'none')
            .map(el => el.id);
    }""")
    assert visible_stages == ["cardStep3"]

    # 2. Verify 8-column class matrix headers and student counts
    headers = page.locator("#packagesMatrixTable thead th")
    expect(headers).to_have_count(8)
    expect(page.locator("#card_cls_1")).to_contain_text("28 students")
    expect(page.locator("#card_cls_2")).to_contain_text("32 students")

    # Verify batch classification apply
    page.select_option("#bulkClassTypeSelect", "lecture_only")
    page.click("#btnApplyBulkType")
    expect(page.locator("#type_cls_1")).to_have_value("lecture_only")
    expect(page.locator("#type_cls_2")).to_have_value("lecture_only")

    # Verify empty-selection guard blocks generation and prevents backend empty-list fallback
    page.uncheck("#selectAllClasses")
    expect_step_ready(page, 3, False)
    expect_step_ready(page, 6, False)
    page.evaluate("startGeneration()")
    expect_toast(page, "No Classes Selected", "warning")
    assert len(get_api_calls(page, "run_generation")) == 0

    # Re-select all classes
    page.check("#selectAllClasses")
    expect_step_ready(page, 3, True)
    expect_step_ready(page, 6, True)

    # 3. Verify On-Demand Privacy-Conscious Section Inspector
    page.evaluate("""() => {
        window.__mockResponses.inspect_roster = {
            status: "ok",
            format: "excel",
            raw_rows: [],
            available_columns: [],
            preview_students: [
                { student_number: "202400101", name: "DELA CRUZ, JUAN (SYNTHETIC)", gender: "MALE" },
                { student_number: "202400102", name: "SANTOS, MARIA (SYNTHETIC)", gender: "FEMALE" }
            ]
        };
    }""")

    page.click("#btnInspect_cls_1")
    expect(page.locator("#classInspectorDrawer")).to_be_visible()
    expect(page.locator("#inspCourseSec")).to_have_text("BSCS 1-1")
    expect(page.locator("#inspStudentCount")).to_contain_text("28 Students")

    # Student preview disclosure MUST be collapsed by default
    is_open = page.evaluate("() => document.getElementById('inspectorStudentDisclosure').open")
    assert is_open is False

    # Expand student disclosure and verify synthetic records render without gender
    page.click("#inspectorStudentDisclosure summary")
    expect(page.locator("#inspectorStudentTbody tr")).to_have_count(2)
    expect(page.locator("#inspectorStudentTbody")).to_contain_text("202400101")
    expect(page.locator("#inspectorStudentTbody")).to_contain_text("DELA CRUZ, JUAN (SYNTHETIC)")
    inspector_html = page.locator("#inspectorStudentTbody").inner_html()
    assert "MALE" not in inspector_html and "FEMALE" not in inspector_html

    # Close inspector
    page.click("#btnCloseClassInspector")
    expect(page.locator("#classInspectorDrawer")).to_be_hidden()

    # Verify switching back to Stage 4 and Stage 5 preserved previously entered values
    page.click("#chipStep4")
    expect(page.locator("#startDate")).to_have_value("2026-01-15")
    expect(page.locator("#endDate")).to_have_value("2026-05-30")
    page.click("#chipStep5")
    expect(page.locator("#outputDisplay")).to_have_value("C:/CvSU/Output")
