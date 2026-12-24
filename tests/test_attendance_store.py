"""
TDD test suite for the offline SQLite AttendanceStore (modules/common/attendance_store.py).
Covers schema initialization, section/student upserts, P/A/L/E marks, validation,
bulk marking, tallies, export maps, secret salt persistence, and audit logging.
"""

import os
import pytest


def test_store_initializes_and_upserts_section(tmp_path):
    from modules.common.attendance_store import AttendanceStore

    db_path = tmp_path / "ledger.db"
    store = AttendanceStore(db_path=str(db_path))

    result = store.upsert_section(
        section_key="BSCS 1-4|202612040",
        meta={
            "course_sec": "BSCS 1-4",
            "sched_code": "202612040",
            "subject": "DCIT 21 - INTRODUCTION TO COMPUTING",
            "instructor": "DAN JOSEPH A. ORTEGA",
            "semester": "1st Semester / 2026-2027",
            "room": "CL 201",
            "schedule": "M: 7:00-10:00AM",
            "has_lab": True,
        },
        students=[
            ("DELA CRUZ, JUAN", "202610001"),
            ("SANTOS, MARIA", "202610002"),
        ],
    )
    assert result["section_key"] == "BSCS 1-4|202612040"
    assert result["student_count"] == 2
    assert db_path.exists()

    sections = store.list_sections()
    assert len(sections) == 1
    assert sections[0]["course_sec"] == "BSCS 1-4"
    assert sections[0]["student_count"] == 2


def test_set_mark_validates_pale_and_updates_tallies(tmp_path):
    from modules.common.attendance_store import AttendanceStore

    store = AttendanceStore(db_path=str(tmp_path / "ledger.db"))
    store.upsert_section(
        section_key="BSCS 1-4|202612040",
        meta={"course_sec": "BSCS 1-4", "sched_code": "202612040"},
        students=[("DELA CRUZ, JUAN", "2026-10001"), ("SANTOS, MARIA", "2026-10002")],
    )

    # Mark P, L, A, E across dates
    store.set_mark("BSCS 1-4|202612040", "2026-10001", "2026-08-17", "P", source="qr")
    store.set_mark("BSCS 1-4|202612040", "2026-10001", "2026-08-24", "L", source="manual")
    store.set_mark("BSCS 1-4|202612040", "2026-10001", "2026-08-31", "A", source="manual")
    store.set_mark("BSCS 1-4|202612040", "2026-10001", "2026-09-07", "E", source="sheet_sync", remarks="Medical")

    ledger = store.get_section_ledger("BSCS 1-4|202612040")
    assert ledger["dates"] == ["2026-08-17", "2026-08-24", "2026-08-31", "2026-09-07"]

    norm_id = store.normalize_student_id("2026-10001")
    summary = ledger["summaries"][norm_id]
    assert summary == {"P": 1, "A": 1, "L": 1, "E": 1}

    # Invalid status raises ValueError
    with pytest.raises(ValueError, match="Invalid attendance status"):
        store.set_mark("BSCS 1-4|202612040", "2026-10001", "2026-08-17", "X")

    # Invalid date raises ValueError
    with pytest.raises(ValueError, match="Invalid ISO date"):
        store.set_mark("BSCS 1-4|202612040", "2026-10001", "08/17/2026", "P")


def test_bulk_mark_session_respects_only_unmarked(tmp_path):
    from modules.common.attendance_store import AttendanceStore

    store = AttendanceStore(db_path=str(tmp_path / "ledger.db"))
    store.upsert_section(
        section_key="BSCS 2-1|202612050",
        meta={"course_sec": "BSCS 2-1", "sched_code": "202612050"},
        students=[
            ("ALPHA, ONE", "20250001"),
            ("BETA, TWO", "20250002"),
            ("GAMMA, THREE", "20250003"),
        ],
    )
    # Pre-mark ALPHA as Late
    store.set_mark("BSCS 2-1|202612050", "20250001", "2026-08-18", "L", source="qr")

    # Bulk mark remaining unmarked as Absent
    res = store.bulk_mark_session(
        "BSCS 2-1|202612050",
        "2026-08-18",
        "A",
        only_unmarked=True,
    )
    assert res["updated"] == 2

    export_map, summaries = store.get_records_for_export("BSCS 2-1|202612050")
    assert export_map[("20250001", "2026-08-18")] == "L"
    assert export_map[("20250002", "2026-08-18")] == "A"
    assert export_map[("20250003", "2026-08-18")] == "A"
    assert summaries["20250001"]["L"] == 1
    assert summaries["20250002"]["A"] == 1


def test_secret_salt_and_audit_log(tmp_path):
    from modules.common.attendance_store import AttendanceStore

    store = AttendanceStore(db_path=str(tmp_path / "ledger.db"))
    salt1 = store.get_or_create_secret_salt()
    salt2 = store.get_or_create_secret_salt()
    assert len(salt1) >= 32
    assert salt1 == salt2

    store.upsert_section(
        section_key="BSCS 1-1|100",
        meta={"course_sec": "BSCS 1-1", "sched_code": "100"},
        students=[("DOE, JANE", "20260001")],
    )
    store.set_mark("BSCS 1-1|100", "20260001", "2026-09-01", "P", source="qr", note="scan_ok")
    logs = store.get_audit_log("BSCS 1-1|100")
    assert len(logs) == 1
    assert logs[0]["status"] == "P"
    assert logs[0]["source"] == "qr"
    assert logs[0]["token_or_note"] == "scan_ok"


def test_bulk_upsert_marks_and_paginated_audit_log(tmp_path):
    from modules.common.attendance_store import AttendanceStore

    store = AttendanceStore(db_path=str(tmp_path / "ledger.db"))
    students = [(f"STUDENT, {i:02d}", f"2026{i:04d}") for i in range(1, 11)]
    store.upsert_section(
        section_key="BSCS 3-1|300",
        meta={"course_sec": "BSCS 3-1", "sched_code": "300"},
        students=students,
    )

    entries = [
        {"student_id": f"2026{i:04d}", "session_date": "2026-08-17", "status": "P", "note": f"batch_{i}"}
        for i in range(1, 11)
    ]
    count = store.bulk_upsert_marks("BSCS 3-1|300", entries, default_source="sheet_sync")
    assert count == 10

    page1 = store.get_audit_log("BSCS 3-1|300", limit=4, offset=0)
    page2 = store.get_audit_log("BSCS 3-1|300", limit=4, offset=4)
    assert len(page1) == 4
    assert len(page2) == 4
    assert {r["id"] for r in page1}.isdisjoint({r["id"] for r in page2})
    store.close()
