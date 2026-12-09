"""
Integration tests for ScriptAPI AttendanceEditorMixin:
End-to-end offline ledger sync -> P/A/L/E editing -> QR pass generation & scan ->
sheet sync -> filled CvSU .docx export.
"""

import csv
import os

from executable_test.api import ScriptAPI
from modules.common.attendance_store import AttendanceStore


def test_script_api_attendance_editor_end_to_end(tmp_path):
    api = ScriptAPI()
    api._attendance_store = AttendanceStore(db_path=str(tmp_path / "api_ledger.db"))

    # 1. Sync detected classes into offline ledger
    sync_res = api.sync_classes_to_attendance_ledger(
        [
            {
                "course_sec": "BSCS 1-4",
                "sched_code": "202612040",
                "subject": "DCIT 21",
                "instructor": "DAN JOSEPH A. ORTEGA",
                "semester": "1st Semester / 2026-2027",
                "room": "CL 201",
                "schedule": "M: 7:00-10:00AM",
                "has_lab": False,
                "students": [
                    ("DELA CRUZ, JUAN", "2026-10001"),
                    ("SANTOS, MARIA", "2026-10002"),
                ],
            }
        ]
    )
    assert sync_res["ok"] is True
    assert len(sync_res["sections"]) == 1
    sec_key = "BSCS 1-4|202612040"

    # 2. Generate QR passes and verify secret_salt is never exposed
    passes_res = api.get_section_qr_passes(sec_key)
    assert passes_res["ok"] is True
    assert "secret_salt" not in passes_res
    assert len(passes_res["passes"]) == 2
    juan_token = passes_res["passes"][0]["token"]
    assert juan_token.startswith("v2|")

    # 3. Record QR scan for Juan on Aug 3, 2026
    scan_res = api.record_attendance_qr_scan(sec_key, juan_token, "2026-08-03", status="P")
    assert scan_res["ok"] is True
    assert scan_res["student_name"] == "DELA CRUZ, JUAN"
    assert scan_res["status"] == "P"

    # 4. Bulk mark unmarked students Absent for Aug 3
    bulk_res = api.bulk_mark_attendance_session(sec_key, "2026-08-03", "A", only_unmarked=True)
    assert bulk_res["ok"] is True
    assert bulk_res["updated"] == 1

    # 5. Sync additional marks FROM a CSV sheet
    csv_path = tmp_path / "external_sheet.csv"
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Student ID", "2026-08-10"])
        w.writerow(["2026-10001", "L"])
        w.writerow(["2026-10002", "E"])

    sheet_res = api.sync_attendance_from_sheet_path(sec_key, str(csv_path))
    assert sheet_res["ok"] is True
    assert sheet_res["updated"] == 2

    # 6. Export filled official .docx
    out_docx = str(tmp_path / "BSCS_1-4_FILLED_AUG.docx")
    exp_res = api.export_filled_attendance_docx(
        sec_key,
        month="August",
        year=2026,
        class_day="Monday",
        output_path=out_docx,
    )
    assert exp_res["ok"] is True
    assert os.path.exists(out_docx)

    # 7. Generate reproducible instructor portal links & export CSSO-ready Roster CSV
    exec_url = "https://script.google.com/macros/s/AKfycbx1234567890_AbCdEfGh/exec"
    links_res = api.get_instructor_portal_links(exec_url)
    assert links_res["ok"] is True
    assert "pass.html?api=" in links_res["student_pass_url"]
    assert "/?api=" in links_res["scanner_url"]

    out_csv = str(tmp_path / "BSCS_1-4_ROSTER.csv")
    csv_res = api.export_attendance_roster_csv(sec_key, output_path=out_csv)
    assert csv_res["ok"] is True
    assert csv_res["count"] == 2
    assert os.path.exists(out_csv)
