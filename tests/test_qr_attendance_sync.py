"""
TDD tests for modules/services/qr_attendance.py:
- CSSO-compatible HMAC-SHA256 v2 QR token signing & constant-time verification
- QR scan recording (valid, duplicate, tampered, unknown student, manual fallback)
- Sheet synchronization FROM CSV (wide matrix & CSSO tall log), XLSX, and filled CvSU .docx
- SSRF-safe remote HTTPS sheet URL validation
"""

import csv
import os
import openpyxl
import pytest

from modules.common.attendance_store import AttendanceStore
from modules.generators.attendance_gen import generate_attendance_for_month, get_default_template_path


def _seed_store(tmp_path):
    store = AttendanceStore(db_path=str(tmp_path / "ledger.db"))
    store.upsert_section(
        section_key="BSCS 1-4|202612040",
        meta={
            "course_sec": "BSCS 1-4",
            "sched_code": "202612040",
            "subject": "DCIT 21",
            "instructor": "DAN JOSEPH A. ORTEGA",
            "semester": "1st Semester / 2026-2027",
            "room": "CL 201",
            "schedule": "M: 7:00-10:00AM",
        },
        students=[
            ("DELA CRUZ, JUAN", "2026-10001"),
            ("SANTOS, MARIA", "2026-10002"),
            ("REYES, PEDRO", "2026-10003"),
        ],
    )
    return store


def test_qr_token_sign_and_verify():
    from modules.services.qr_attendance import generate_student_token, verify_student_token

    salt = "a" * 48
    token = generate_student_token("BSCS14-2026", "2026-10001", salt)
    assert token.startswith("v2|BSCS14-2026|202610001|")

    ok = verify_student_token(token, expected_event_id="BSCS14-2026", secret_salt=salt)
    assert ok["valid"] is True
    assert ok["student_id"] == "202610001"

    # Tampered signature rejected
    tampered = token[:-4] + "FFFF"
    bad = verify_student_token(tampered, expected_event_id="BSCS14-2026", secret_salt=salt)
    assert bad["valid"] is False
    assert "signature" in bad["reason"].lower()

    # Wrong event rejected
    wrong_evt = verify_student_token(token, expected_event_id="OTHER-EVENT", secret_salt=salt)
    assert wrong_evt["valid"] is False


def test_record_qr_scan_and_duplicate_detection(tmp_path):
    from modules.services.qr_attendance import generate_student_token, record_qr_scan

    store = _seed_store(tmp_path)
    salt = store.get_or_create_secret_salt("BSCS 1-4|202612040")
    token = generate_student_token("BSCS14", "2026-10001", salt)

    res1 = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload=token,
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
    )
    assert res1["ok"] is True
    assert res1["duplicate"] is False
    assert res1["student_name"] == "DELA CRUZ, JUAN"
    assert res1["status"] == "P"

    # Second scan same day with same status reports duplicate=True
    res2 = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload=token,
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
    )
    assert res2["ok"] is True
    assert res2["duplicate"] is True

    # Unknown student rejected
    ghost_token = generate_student_token("BSCS14", "99999999", salt)
    res_ghost = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload=ghost_token,
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
    )
    assert res_ghost["ok"] is False
    assert "not found" in res_ghost["error"].lower()

    # Unsigned plain Student ID rejected when manual_mode=False (prevents QR HMAC bypass)
    res_unsigned = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload="2026-10001",
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
        manual_mode=False,
    )
    assert res_unsigned["ok"] is False
    assert "unsigned" in res_unsigned["error"].lower()

    # Plain Student ID accepted when manual_mode=True
    res_manual = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload="2026-10002",
        session_date="2026-08-17",
        status="L",
        manual_mode=True,
    )
    assert res_manual["ok"] is True
    assert res_manual["source"] == "manual"
    assert res_manual["status"] == "L"


def test_v3_rotating_totp_sign_verify_and_skew():
    from modules.services.qr_attendance import (
        derive_totp_seed,
        generate_rotating_token,
        verify_rotating_token,
    )

    salt = "b" * 48
    seed = derive_totp_seed("BSCS14-2026", "2026-10001", salt)
    assert len(seed) == 64
    # Deterministic per student, different across students
    assert seed == derive_totp_seed("BSCS14-2026", "2026-10001", salt)
    assert seed != derive_totp_seed("BSCS14-2026", "2026-10002", salt)

    base_ts = 1_760_000_000
    tok = generate_rotating_token("BSCS14-2026", "2026-10001", seed, timestamp=base_ts, period_sec=30)
    assert tok.startswith(f"v3|BSCS14-2026|202610001|{base_ts // 30}|")

    # Exact step accepted
    ok_now = verify_rotating_token(tok, "BSCS14-2026", salt, now_ts=base_ts, period_sec=30, skew_steps=1)
    assert ok_now["valid"] is True
    assert ok_now["student_id"] == "202610001"
    assert ok_now["step"] == base_ts // 30

    # +-1 step skew accepted (minor clock drift)
    ok_plus = verify_rotating_token(tok, "BSCS14-2026", salt, now_ts=base_ts + 30, period_sec=30, skew_steps=1)
    assert ok_plus["valid"] is True
    ok_minus = verify_rotating_token(tok, "BSCS14-2026", salt, now_ts=base_ts - 30, period_sec=30, skew_steps=1)
    assert ok_minus["valid"] is True

    # Expired (>1 step away) rejected
    expired = verify_rotating_token(tok, "BSCS14-2026", salt, now_ts=base_ts + 90, period_sec=30, skew_steps=1)
    assert expired["valid"] is False
    assert "expired" in expired["reason"].lower()

    # Tampered signature rejected
    bad_sig = verify_rotating_token(tok[:-4] + "AAAA", "BSCS14-2026", salt, now_ts=base_ts)
    assert bad_sig["valid"] is False
    assert "signature" in bad_sig["reason"].lower()

    # Wrong class rejected
    wrong_cls = verify_rotating_token(tok, "OTHER-CLASS", salt, now_ts=base_ts)
    assert wrong_cls["valid"] is False


def test_v3_delayed_offline_sync_and_token_mode(tmp_path):
    from modules.services.qr_attendance import (
        derive_totp_seed,
        generate_rotating_token,
        generate_student_token,
        record_qr_scan,
    )

    store = _seed_store(tmp_path)
    salt = store.get_or_create_secret_salt("BSCS 1-4|202612040")
    seed = derive_totp_seed("BSCS14", "2026-10001", salt)

    # Scan captured 48h ago (instructor forgot to sync within 24h) -> STILL ACCEPTED, marked delayed
    now_ts = 1_760_500_000
    scan_ts_48h = now_ts - (48 * 3600)
    tok_48h = generate_rotating_token("BSCS14", "2026-10001", seed, timestamp=scan_ts_48h)
    res_delayed = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload=tok_48h,
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
        scanned_at=scan_ts_48h,
        now_ts=now_ts,
    )
    assert res_delayed["ok"] is True
    assert res_delayed["delayed"] is True
    assert res_delayed["source"] == "qr-delayed"

    # Scan captured 35 days ago -> rejected (>30-day offline ceiling)
    scan_ts_35d = now_ts - (35 * 86400)
    tok_35d = generate_rotating_token("BSCS14", "2026-10001", seed, timestamp=scan_ts_35d)
    res_too_old = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload=tok_35d,
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
        scanned_at=scan_ts_35d,
        now_ts=now_ts,
    )
    assert res_too_old["ok"] is False
    assert "30" in res_too_old["error"] or "old" in res_too_old["error"].lower()

    # TOTP_ONLY rejects static v2 pass
    static_v2 = generate_student_token("BSCS14", "2026-10002", salt)
    res_v2_blocked = record_qr_scan(
        store=store,
        section_key="BSCS 1-4|202612040",
        payload=static_v2,
        session_date="2026-08-17",
        status="P",
        event_id="BSCS14",
        secret_salt=salt,
        token_mode="TOTP_ONLY",
    )
    assert res_v2_blocked["ok"] is False
    assert "rotating" in res_v2_blocked["error"].lower() or "v3" in res_v2_blocked["error"].lower()


def test_sync_from_wide_matrix_csv_and_xlsx(tmp_path):
    from modules.services.qr_attendance import sync_from_sheet_file

    store = _seed_store(tmp_path)
    csv_path = tmp_path / "sheet_wide.csv"
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Student ID", "Full Name", "2026-08-17", "2026-08-24"])
        w.writerow(["2026-10001", "DELA CRUZ, JUAN", "P", "Late"])
        w.writerow(["2026-10002", "SANTOS, MARIA", "Absent", "Excused"])

    res = sync_from_sheet_file(store, "BSCS 1-4|202612040", str(csv_path))
    assert res["ok"] is True
    assert res["updated"] == 4

    export_map, _ = store.get_records_for_export("BSCS 1-4|202612040")
    assert export_map[("202610001", "2026-08-17")] == "P"
    assert export_map[("202610001", "2026-08-24")] == "L"
    assert export_map[("202610002", "2026-08-17")] == "A"
    assert export_map[("202610002", "2026-08-24")] == "E"

    # Also test XLSX wide matrix
    xlsx_path = tmp_path / "sheet_wide.xlsx"
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Student Number", "Name", "2026-08-31"])
    ws.append(["2026-10003", "REYES, PEDRO", "P"])
    wb.save(xlsx_path)

    res_xlsx = sync_from_sheet_file(store, "BSCS 1-4|202612040", str(xlsx_path))
    assert res_xlsx["ok"] is True
    assert res_xlsx["updated"] == 1
    export_map2, _ = store.get_records_for_export("BSCS 1-4|202612040")
    assert export_map2[("202610003", "2026-08-31")] == "P"


def test_sync_from_csso_tall_attendance_log_csv(tmp_path):
    from modules.services.qr_attendance import sync_from_sheet_file

    store = _seed_store(tmp_path)
    csv_path = tmp_path / "csso_log.csv"
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Timestamp", "Student ID", "Full Name", "Stage", "Result"])
        w.writerow(["2026-08-17 07:05:12", "2026-10001", "DELA CRUZ, JUAN", "Check-In", "ACCEPTED"])
        w.writerow(["2026-08-17 07:25:00", "2026-10002", "SANTOS, MARIA", "Check-In", "L"])
        w.writerow(["2026-08-17 07:30:00", "2026-10003", "REYES, PEDRO", "Check-In", "REJECTED"])

    res = sync_from_sheet_file(store, "BSCS 1-4|202612040", str(csv_path))
    assert res["ok"] is True
    assert res["updated"] == 2  # REJECTED ignored

    export_map, _ = store.get_records_for_export("BSCS 1-4|202612040")
    assert export_map[("202610001", "2026-08-17")] == "P"
    assert export_map[("202610002", "2026-08-17")] == "L"
    assert ("202610003", "2026-08-17") not in export_map


def test_sync_from_filled_docx_roundtrip(tmp_path):
    from modules.services.qr_attendance import sync_from_docx

    template_path = get_default_template_path(has_lab=False)
    docx_path = str(tmp_path / "filled_aug.docx")
    students = [
        ("DELA CRUZ, JUAN", "2026-10001"),
        ("SANTOS, MARIA", "2026-10002"),
    ]
    records = {
        ("202610001", "2026-08-03"): "P",
        ("202610001", "2026-08-10"): "L",
        ("202610002", "2026-08-03"): "A",
        ("202610002", "2026-08-10"): "E",
    }
    status = generate_attendance_for_month(
        template_path=template_path,
        output_path=docx_path,
        info={
            "course": "BSCS 1-4",
            "subject": "DCIT 21",
            "schedule": "M: 7:00-10:00AM",
            "semester": "1st Semester / 2026-2027",
            "room": "CL 201",
            "instructor": "DAN JOSEPH A. ORTEGA",
        },
        students=students,
        month="August",
        year="2026",
        class_day="Monday",
        attendance_records=records,
    )
    assert status == "generated"

    fresh_store = _seed_store(tmp_path)
    res = sync_from_docx(fresh_store, "BSCS 1-4|202612040", docx_path)
    assert res["ok"] is True
    assert res["updated"] == 4

    export_map, _ = fresh_store.get_records_for_export("BSCS 1-4|202612040")
    assert export_map[("202610001", "2026-08-03")] == "P"
    assert export_map[("202610001", "2026-08-10")] == "L"
    assert export_map[("202610002", "2026-08-03")] == "A"
    assert export_map[("202610002", "2026-08-10")] == "E"


def test_validate_remote_sync_url_blocks_ssrf():
    from modules.services.qr_attendance import validate_remote_sync_url

    assert validate_remote_sync_url("https://docs.google.com/spreadsheets/d/abc/export?format=csv")
    assert validate_remote_sync_url("https://script.google.com/macros/s/abc/exec")

    for bad_url in [
        "http://docs.google.com/spreadsheets/d/abc",
        "file:///C:/Windows/win.ini",
        "https://localhost/secret",
        "https://localhost./secret",
        "https://sub.localhost/secret",
        "https://127.0.0.1/admin",
        "https://169.254.169.254/latest/meta-data/",
        "https://192.168.1.1/config",
        "https://10.0.0.1/internal",
        "https://100.64.0.1/cgnat",
        "https://user:pass@docs.google.com/spreadsheets/d/abc",
        "https://docs.google.com:8443/spreadsheets/d/abc",
    ]:
        with pytest.raises(ValueError):
            validate_remote_sync_url(bad_url)


def test_validate_csso_exec_url_and_portal_links():
    from modules.services.qr_attendance import (
        build_instructor_portal_links,
        validate_csso_exec_url,
    )

    valid_exec = "https://script.google.com/macros/s/AKfycbx1234567890_AbCdEfGh/exec"
    assert validate_csso_exec_url(valid_exec) == valid_exec

    for bad in [
        "http://script.google.com/macros/s/AKfycbx123/exec",
        "https://evil.example.com/macros/s/AKfycbx123/exec",
        "https://script.google.com/macros/s/AKfycbx123/dev",
        "https://user:pass@script.google.com/macros/s/AKfycbx123/exec",
    ]:
        with pytest.raises(ValueError):
            validate_csso_exec_url(bad)

    links = build_instructor_portal_links(valid_exec)
    assert links["student_pass_url"].startswith(
        "https://drinkboooz.github.io/cvsu-generators/pass.html?api=https%3A%2F%2Fscript.google.com"
    )
    assert links["scanner_url"].startswith(
        "https://drinkboooz.github.io/cvsu-generators/?api=https%3A%2F%2Fscript.google.com"
    )


def test_sync_from_csso_webapp_non_destructive_and_cold_start_retry(tmp_path, monkeypatch):
    from modules.services import qr_attendance

    store = _seed_store(tmp_path)
    sec_key = "BSCS 1-4|202612040"
    # Pre-mark Maria as Late manually — CSSO sync must NOT overwrite L with P
    store.set_mark(sec_key, "2026-10002", "2026-08-17", "L", source="manual")

    calls = []

    def fake_post(url, payload, timeout=20):
        calls.append((url, payload["action"]))
        if payload["action"] == "login":
            # Simulate 1 cold-start timeout on first attempt
            if len(calls) == 1:
                raise TimeoutError("V8 cold start")
            return {"ok": True, "sessionToken": "tok_abc123", "usherLabel": "CvSU Gen Desktop"}
        if payload["action"] == "snapshot":
            assert payload["sessionToken"] == "tok_abc123"
            return {
                "ok": True,
                "eventId": "BSCS14-AUG17",
                "eventTitle": "DCIT 21 Lecture",
                "seen": {
                    "202610001": 1,  # Juan scanned -> should become P
                    "202610002": 1,  # Maria scanned, but already manually L -> keep L
                },
            }
        return {"ok": False, "message": "Unknown"}

    monkeypatch.setattr(qr_attendance, "_post_csso_json", fake_post)

    exec_url = "https://script.google.com/macros/s/AKfycbx1234567890_AbCdEfGh/exec"
    res = qr_attendance.sync_from_csso_webapp(
        store=store,
        section_key=sec_key,
        exec_url=exec_url,
        pin="987654",
        session_date="2026-08-17",
        mark_unseen_absent=True,
    )
    assert res["ok"] is True
    assert res["scanned_matched"] == 1  # Juan marked P; Maria preserved as L
    assert res["preserved_overrides"] == 1
    assert res["marked_absent"] == 1  # Pedro unmarked -> A
    assert res["event_id"] == "BSCS14-AUG17"
    assert "pin" not in res
    assert "sessionToken" not in res

    export_map, _ = store.get_records_for_export(sec_key)
    assert export_map[("202610001", "2026-08-17")] == "P"
    assert export_map[("202610002", "2026-08-17")] == "L"
    assert export_map[("202610003", "2026-08-17")] == "A"

    # Verify PIN was NEVER written to SQLite config
    cfg = store.get_sync_config(sec_key)
    assert "987654" not in str(cfg)
    assert cfg["sync_url"] == exec_url


def test_export_section_roster_csv_sanitizes_formulas(tmp_path):
    from modules.services.qr_attendance import export_section_roster_csv

    store = AttendanceStore(db_path=str(tmp_path / "ledger.db"))
    store.upsert_section(
        section_key="BSCS 1-4|202612040",
        meta={"course_sec": "BSCS 1-4", "sched_code": "202612040"},
        students=[
            ("=CMD|' /C calc'!A0", "2026-10001"),
            ("SANTOS, MARIA", "2026-10002"),
        ],
    )
    out_csv = str(tmp_path / "roster_for_sheet.csv")
    res = export_section_roster_csv(store, "BSCS 1-4|202612040", out_csv)
    assert res["ok"] is True
    assert res["count"] == 2

    with open(out_csv, "r", encoding="utf-8", newline="") as f:
        rows = list(csv.reader(f))
    assert rows[0] == ["Student ID", "Full Name", "Section"]
    assert rows[1][1].startswith("'=CMD")  # formula injection neutralized
    assert rows[2] == ["2026-10002", "SANTOS, MARIA", "BSCS 1-4"]
