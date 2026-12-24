"""
Offline-First QR Attendance Engine & Sheet Synchronization Service.

Implements:
1. CSSO-compatible HMAC-SHA256 v2 QR tokens (`v2|<EVENT_ID>|<STUDENT_ID>|<HMAC16>`).
2. QR scan verification & recording into AttendanceStore (with duplicate detection and manual fallback).
3. Sheet-to-App synchronization from:
   - Wide attendance matrices (.csv / .xlsx)
   - CSSO-style tall attendance logs (.csv / .xlsx / JSON)
   - Filled CvSU Attendance .docx sheets (round-trip recovery)
   - Optional HTTPS remote Google Sheet CSV / CSSO JSON feed URL (SSRF-hardened).
"""

from __future__ import annotations

import csv
import hashlib
import hmac
import io
import ipaddress
import json
import os
import re
import socket
import time
import urllib.error
import urllib.request
from datetime import datetime
from typing import Any, Dict, List, Optional, Sequence, Tuple
from urllib.parse import quote, urlparse

import openpyxl

from modules.common.attendance_store import AttendanceStore
from modules.common.docx_utils import get_full_text, load_docx, w
from modules.common.logger import logger
from modules.generators.attendance_gen import MONTHS

MAX_REMOTE_BYTES = 5 * 1024 * 1024  # 5 MB safety cap
MAX_LOCAL_SHEET_BYTES = 20 * 1024 * 1024  # 20 MB safety cap
MAX_SHEET_ROWS = 50_000
MAX_REDIRECTS = 3
DEFAULT_CSSO_PORTAL_BASE = "https://drinkboooz.github.io/cvsu-generators"
_CSSO_EXEC_RE = re.compile(r"^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$")

_STATUS_ALIASES = {
    "P": "P",
    "PRESENT": "P",
    "ACCEPTED": "P",
    "QUALIFIED": "P",
    "YES": "P",
    "1": "P",
    "✓": "P",
    "✔": "P",
    "A": "A",
    "ABSENT": "A",
    "NO": "A",
    "0": "A",
    "✗": "A",
    "✘": "A",
    "L": "L",
    "LATE": "L",
    "TARDY": "L",
    "E": "E",
    "EXCUSED": "E",
    "EXCUSE": "E",
}

_IGNORED_STATUSES = {"", "REJECTED", "INCOMPLETE", "INVALID", "DUPLICATE", "NONE", "NULL", "-"}

_MONTH_NAME_TO_NUM = {name.upper(): num for num, name in MONTHS.items()}
for num, name in MONTHS.items():
    _MONTH_NAME_TO_NUM[name[:3].upper()] = num


def normalize_event_id(event_id: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]", "", str(event_id or "").strip().upper())
    return clean or "CVSU-CLASS"


def normalize_attendance_status(raw: Any) -> str:
    """Map sheet/log status strings to canonical P/A/L/E or empty string if ignored."""
    if raw is None:
        return ""
    text = str(raw).strip().upper()
    if text in _IGNORED_STATUSES:
        return ""
    return _STATUS_ALIASES.get(text, "")


def _compute_v2_hmac(event_id: str, norm_student_id: str, secret_salt: str) -> str:
    msg = f"v2|{event_id}|{norm_student_id}".encode("utf-8")
    key = str(secret_salt).encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()[:16].upper()


def derive_totp_seed(event_id: str, student_id: str, secret_salt: str) -> str:
    """Derive a per-student TOTP seed (64-char uppercase hex) without exposing master secret_salt."""
    if not secret_salt:
        raise ValueError("secret_salt is required.")
    evt = normalize_event_id(event_id)
    norm_id = AttendanceStore.normalize_student_id(student_id)
    if not norm_id:
        raise ValueError("student_id must be non-empty.")
    msg = f"totp-seed|{evt}|{norm_id}".encode("utf-8")
    key = str(secret_salt).encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest().upper()


def _compute_v3_hmac(event_id: str, norm_student_id: str, step: int, totp_seed: str) -> str:
    msg = f"v3|{event_id}|{norm_student_id}|{step}".encode("utf-8")
    key = str(totp_seed).upper().encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()[:16].upper()


def generate_rotating_token(
    event_id: str,
    student_id: str,
    totp_seed: str,
    timestamp: Optional[float] = None,
    period_sec: int = 30,
) -> str:
    """Generate a time-windowed v3|<EVENT_ID>|<STUDENT_ID>|<STEP>|<HMAC16> rotating QR token."""
    if not totp_seed:
        raise ValueError("totp_seed is required.")
    evt = normalize_event_id(event_id)
    norm_id = AttendanceStore.normalize_student_id(student_id)
    if not norm_id:
        raise ValueError("student_id must be non-empty.")
    period = max(10, int(period_sec or 30))
    ts = int(time.time() if timestamp is None else timestamp)
    step = ts // period
    sig = _compute_v3_hmac(evt, norm_id, step, totp_seed)
    return f"v3|{evt}|{norm_id}|{step}|{sig}"


def verify_rotating_token(
    payload: str,
    expected_event_id: str,
    secret_salt: str,
    now_ts: Optional[float] = None,
    period_sec: int = 30,
    skew_steps: int = 1,
) -> Dict[str, Any]:
    """Verify a v3 rotating QR token against secret_salt and time window (with configurable skew)."""
    if not secret_salt or not isinstance(secret_salt, str):
        return {"valid": False, "student_id": "", "event_id": "", "step": 0, "reason": "Missing verification key"}

    raw = str(payload or "").strip()
    parts = raw.split("|")
    if len(parts) != 5 or parts[0] != "v3":
        return {"valid": False, "student_id": "", "event_id": "", "step": 0, "reason": "Malformed v3 QR payload"}

    _, evt, sid, step_raw, provided_sig = parts
    norm_evt = normalize_event_id(evt)
    exp_evt = normalize_event_id(expected_event_id)
    if norm_evt != exp_evt:
        return {
            "valid": False,
            "student_id": sid,
            "event_id": norm_evt,
            "step": 0,
            "reason": f"Event mismatch (got {norm_evt}, expected {exp_evt})",
        }

    norm_id = AttendanceStore.normalize_student_id(sid)
    if not norm_id:
        return {"valid": False, "student_id": "", "event_id": norm_evt, "step": 0, "reason": "Empty student ID"}

    if not re.fullmatch(r"\d+", step_raw.strip()):
        return {"valid": False, "student_id": norm_id, "event_id": norm_evt, "step": 0, "reason": "Invalid time step"}
    step = int(step_raw.strip())

    sig_upper = provided_sig.strip().upper()
    if not re.fullmatch(r"[0-9A-F]{16}", sig_upper):
        return {"valid": False, "student_id": norm_id, "event_id": norm_evt, "step": step, "reason": "Invalid HMAC signature format"}

    seed = derive_totp_seed(norm_evt, norm_id, secret_salt)
    expected_sig = _compute_v3_hmac(norm_evt, norm_id, step, seed)
    if not hmac.compare_digest(sig_upper, expected_sig):
        return {
            "valid": False,
            "student_id": norm_id,
            "event_id": norm_evt,
            "step": step,
            "reason": "Invalid HMAC signature",
        }

    period = max(10, int(period_sec or 30))
    ref_ts = int(time.time() if now_ts is None else now_ts)
    current_step = ref_ts // period
    if abs(step - current_step) > max(0, int(skew_steps)):
        return {
            "valid": False,
            "student_id": norm_id,
            "event_id": norm_evt,
            "step": step,
            "reason": "Rotating QR code expired. Ask student to show current pass (or check device clock).",
        }

    return {"valid": True, "student_id": norm_id, "event_id": norm_evt, "step": step, "reason": "OK"}


def generate_student_token(event_id: str, student_id: str, secret_salt: str) -> str:
    """Generate a CSSO-compatible v2 signed QR payload for a student."""
    if not secret_salt:
        raise ValueError("secret_salt is required.")
    evt = normalize_event_id(event_id)
    norm_id = AttendanceStore.normalize_student_id(student_id)
    if not norm_id:
        raise ValueError("student_id must be non-empty.")
    sig = _compute_v2_hmac(evt, norm_id, secret_salt)
    return f"v2|{evt}|{norm_id}|{sig}"


def verify_student_token(
    payload: str,
    expected_event_id: str,
    secret_salt: str,
) -> Dict[str, Any]:
    """Verify a v2|<EVENT>|<STUDENT_ID>|<HMAC> token using constant-time HMAC comparison."""
    if not secret_salt or not isinstance(secret_salt, str):
        return {"valid": False, "student_id": "", "event_id": "", "reason": "Missing verification key"}

    raw = str(payload or "").strip()
    parts = raw.split("|")
    if len(parts) != 4 or parts[0] != "v2":
        return {"valid": False, "student_id": "", "event_id": "", "reason": "Malformed v2 QR payload"}

    _, evt, sid, provided_sig = parts
    norm_evt = normalize_event_id(evt)
    exp_evt = normalize_event_id(expected_event_id)
    if norm_evt != exp_evt:
        return {
            "valid": False,
            "student_id": sid,
            "event_id": norm_evt,
            "reason": f"Event mismatch (got {norm_evt}, expected {exp_evt})",
        }

    norm_id = AttendanceStore.normalize_student_id(sid)
    if not norm_id:
        return {"valid": False, "student_id": "", "event_id": norm_evt, "reason": "Empty student ID"}

    sig_upper = provided_sig.strip().upper()
    if not re.fullmatch(r"[0-9A-F]{16}", sig_upper):
        return {"valid": False, "student_id": norm_id, "event_id": norm_evt, "reason": "Invalid HMAC signature format"}

    expected_sig = _compute_v2_hmac(norm_evt, norm_id, secret_salt)
    if not hmac.compare_digest(sig_upper, expected_sig):
        return {
            "valid": False,
            "student_id": norm_id,
            "event_id": norm_evt,
            "reason": "Invalid HMAC signature",
        }

    return {"valid": True, "student_id": norm_id, "event_id": norm_evt, "reason": "OK"}


def record_qr_scan(
    store: AttendanceStore,
    section_key: str,
    payload: str,
    session_date: str,
    status: str = "P",
    event_id: Optional[str] = None,
    secret_salt: Optional[str] = None,
    manual_mode: bool = False,
    scanned_at: Optional[float] = None,
    now_ts: Optional[float] = None,
    period_sec: int = 30,
    skew_steps: int = 1,
    token_mode: str = "HYBRID",
    max_offline_days: int = 30,
) -> Dict[str, Any]:
    """
    Verify a QR token (v2 static or v3 rotating TOTP, or manual Student ID when manual_mode=True),
    validate roster membership in section_key, and record P/A/L/E in AttendanceStore.
    """
    iso_date = store.validate_iso_date(session_date)
    norm_status = store.validate_status(status or "P")
    if not norm_status:
        return {"ok": False, "error": "Status must be P, A, L, or E."}

    raw = str(payload or "").strip()
    if not raw:
        return {"ok": False, "error": "Empty scan payload."}

    delayed = False
    mode_norm = str(token_mode or "HYBRID").strip().upper()
    if manual_mode:
        student_id = store.normalize_student_id(raw)
        if not student_id:
            return {"ok": False, "error": "Invalid Student ID."}
        source = "manual"
        note = "manual_checkin"
    elif raw.startswith("v3|"):
        salt = secret_salt or store.get_or_create_secret_salt(section_key)
        exp_evt = event_id or normalize_event_id(section_key)
        ref_now = int(time.time() if now_ts is None else now_ts)
        ref_scan = int(ref_now if scanned_at is None else scanned_at)
        age_sec = ref_now - ref_scan
        max_age_sec = max(1, int(max_offline_days)) * 86400
        if age_sec > max_age_sec:
            return {"ok": False, "error": f"Offline scan is too old (exceeds {max_offline_days}-day sync window)."}
        check = verify_rotating_token(
            raw,
            expected_event_id=exp_evt,
            secret_salt=salt,
            now_ts=ref_scan,
            period_sec=period_sec,
            skew_steps=skew_steps,
        )
        if not check["valid"]:
            return {"ok": False, "error": check["reason"]}
        student_id = check["student_id"]
        delayed = age_sec > 86400
        source = "qr-delayed" if delayed else "qr"
        note = f"qr3:{check['event_id']}:{check['step']}" + (":delayed" if delayed else "")
    else:
        if not raw.startswith("v2|"):
            return {"ok": False, "error": "Unsigned QR payload rejected. Use a signed v2/v3 QR pass or Manual Check-In."}
        if mode_norm == "TOTP_ONLY":
            return {"ok": False, "error": "Static v2 QR pass is disabled. Use the rotating v3 QR pass app."}
        salt = secret_salt or store.get_or_create_secret_salt(section_key)
        exp_evt = event_id or normalize_event_id(section_key)
        check = verify_student_token(raw, expected_event_id=exp_evt, secret_salt=salt)
        if not check["valid"]:
            return {"ok": False, "error": check["reason"]}
        student_id = check["student_id"]
        source = "qr"
        note = f"qr:{check['event_id']}"

    students = store.get_section_students(section_key)
    student_map = {st["student_id"]: st for st in students}
    if student_id not in student_map:
        return {"ok": False, "error": f"Student ID {student_id} not found in section roster."}

    student = student_map[student_id]
    ledger = store.get_section_ledger(section_key)
    existing = ledger["records"].get(student_id, {}).get(iso_date)
    is_duplicate = bool(existing and existing.get("status") == norm_status)

    saved = store.set_mark(
        section_key=section_key,
        student_id=student_id,
        session_date=iso_date,
        status=norm_status,
        source=source,
        note=note,
    )
    return {
        "ok": True,
        "duplicate": is_duplicate,
        "student_id": student_id,
        "raw_student_id": student["raw_student_id"],
        "student_name": student["student_name"],
        "session_date": iso_date,
        "status": norm_status,
        "source": source,
        "delayed": delayed,
        "summary": saved["summary"],
    }


def _try_parse_date(val: Any) -> Optional[str]:
    """Parse common spreadsheet date headers or timestamp strings into YYYY-MM-DD."""
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.strftime("%Y-%m-%d")
    s = str(val).strip()
    if not s:
        return None
    # ISO prefix: 2026-08-17 or 2026-08-17 07:05:12 or 2026-08-17T07:05:12Z
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
    if m:
        try:
            datetime.strptime(m.group(1), "%Y-%m-%d")
            return m.group(1)
        except ValueError:
            return None
    for fmt in ("%m/%d/%Y", "%m-%d-%Y", "%Y/%m/%d", "%b %d, %Y", "%B %d, %Y", "%d %b %Y"):
        try:
            return datetime.strptime(s.split(" ")[0] if "/" in fmt else s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def _sync_rows_into_store(
    store: AttendanceStore,
    section_key: str,
    headers: Sequence[Any],
    rows: Sequence[Sequence[Any]],
    default_date: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Auto-detect Wide Matrix (date columns) vs CSSO Tall Log (Timestamp + Student ID + Result/Status)
    and update AttendanceStore with source='sheet_sync'.
    """
    norm_headers = [str(h or "").strip() for h in headers]
    lower_headers = [h.lower() for h in norm_headers]

    id_col = None
    for idx, h in enumerate(lower_headers):
        if any(k in h for k in ("student id", "student_id", "student number", "student no", "id number", "id_no", "stnum")):
            id_col = idx
            break
    if id_col is None:
        return {"ok": False, "updated": 0, "skipped": 0, "error": "Could not locate a Student ID column in sheet."}

    # Check if wide matrix (one or more header cells parse as dates)
    date_cols: List[Tuple[int, str]] = []
    for idx, h in enumerate(headers):
        if idx == id_col:
            continue
        parsed = _try_parse_date(h)
        if parsed:
            date_cols.append((idx, parsed))

    students = store.get_section_students(section_key)
    known_ids = {st["student_id"] for st in students}
    skipped = 0
    batch_entries: List[Dict[str, Any]] = []

    if date_cols:
        # Wide matrix layout
        for row in rows:
            if id_col >= len(row):
                continue
            sid = store.normalize_student_id(row[id_col])
            if not sid or (known_ids and sid not in known_ids):
                skipped += 1
                continue
            for c_idx, iso_date in date_cols:
                if c_idx >= len(row):
                    continue
                status = normalize_attendance_status(row[c_idx])
                if not status:
                    continue
                batch_entries.append(
                    {
                        "student_id": sid,
                        "session_date": iso_date,
                        "status": status,
                        "source": "sheet_sync",
                        "note": "wide_sheet_sync",
                    }
                )
        updated = store.bulk_upsert_marks(section_key, batch_entries, default_source="sheet_sync")
        return {"ok": True, "mode": "wide_matrix", "updated": updated, "skipped": skipped}

    # Tall log layout (e.g. CSSO Attendance Log / Verified Attendance)
    date_col = None
    status_col = None
    for idx, h in enumerate(lower_headers):
        if date_col is None and any(k in h for k in ("timestamp", "date", "scanned", "time")):
            date_col = idx
        if status_col is None and any(k in h for k in ("result", "status", "mark", "attendance", "qualification")):
            status_col = idx

    for row in rows:
        if id_col >= len(row):
            continue
        sid = store.normalize_student_id(row[id_col])
        if not sid or (known_ids and sid not in known_ids):
            skipped += 1
            continue
        iso_date = None
        if date_col is not None and date_col < len(row):
            iso_date = _try_parse_date(row[date_col])
        if not iso_date and default_date:
            iso_date = store.validate_iso_date(default_date)
        if not iso_date:
            skipped += 1
            continue
        raw_status = row[status_col] if (status_col is not None and status_col < len(row)) else "P"
        status = normalize_attendance_status(raw_status)
        if not status:
            skipped += 1
            continue
        batch_entries.append(
            {
                "student_id": sid,
                "session_date": iso_date,
                "status": status,
                "source": "sheet_sync",
                "note": "tall_log_sync",
            }
        )

    updated = store.bulk_upsert_marks(section_key, batch_entries, default_source="sheet_sync")
    return {"ok": True, "mode": "tall_log", "updated": updated, "skipped": skipped}


def sync_from_docx(
    store: AttendanceStore,
    section_key: str,
    docx_path: str,
    year_override: Optional[int] = None,
) -> Dict[str, Any]:
    """Read a filled CvSU Attendance .docx sheet and sync P/A/L/E marks back into AttendanceStore."""
    if not os.path.exists(docx_path):
        return {"ok": False, "updated": 0, "error": f"File not found: {docx_path}"}

    zin, _, body = load_docx(docx_path)
    try:
        tables = body.findall(w("tbl"))
        if len(tables) < 2:
            return {"ok": False, "updated": 0, "error": "Document does not contain expected attendance tables."}

        # 1. Extract Month and Year from info table / body cells
        month_num = None
        year_num = year_override
        for tbl in tables:
            cell_texts = [get_full_text(tc).strip().upper() for tc in tbl.findall(".//" + w("tc"))]
            joined_text = " ".join(t for t in cell_texts if t)
            m_match = re.search(
                r"\b(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+(\d{4})\b",
                joined_text,
            )
            if m_match:
                month_num = _MONTH_NAME_TO_NUM.get(m_match.group(1))
                year_num = year_override or int(m_match.group(2))
                break

        if not month_num or not year_num:
            return {"ok": False, "updated": 0, "error": "Could not detect Month and Year in attendance .docx header."}

        # 2. Locate matrix table (largest table with header row containing day numbers)
        matrix_tbl = max(tables, key=lambda t: len(t.findall(w("tr"))))
        trs = matrix_tbl.findall(w("tr"))
        if len(trs) < 3:
            return {"ok": False, "updated": 0, "error": "Attendance matrix table has insufficient rows."}

        # Row 1 has day numbers in date columns
        row1_texts = [get_full_text(tc).strip() for tc in trs[1].findall(w("tc"))]
        col_to_iso: Dict[int, str] = {}
        for c_idx, txt in enumerate(row1_texts):
            if re.fullmatch(r"\d{1,2}", txt):
                day_int = int(txt)
                if 1 <= day_int <= 31:
                    try:
                        iso_d = f"{year_num:04d}-{month_num:02d}-{day_int:02d}"
                        store.validate_iso_date(iso_d)
                        col_to_iso[c_idx] = iso_d
                    except ValueError:
                        continue

        if not col_to_iso:
            return {"ok": False, "updated": 0, "error": "No valid session date columns detected in .docx matrix."}

        # Detect student ID column from header row 0 or row 1
        row0_texts = [get_full_text(tc).strip().upper() for tc in trs[0].findall(w("tc"))]
        id_col = 2
        for idx, h in enumerate(row0_texts):
            if "STUDENT" in h and ("NO" in h or "NUM" in h or "ID" in h):
                id_col = idx
                break

        known_ids = {st["student_id"] for st in store.get_section_students(section_key)}
        skipped = 0
        batch_entries: List[Dict[str, Any]] = []

        for tr in trs[2:]:
            cells = [get_full_text(tc).strip() for tc in tr.findall(w("tc"))]
            if id_col >= len(cells):
                continue
            sid = store.normalize_student_id(cells[id_col])
            if not sid or (known_ids and sid not in known_ids):
                if sid:
                    skipped += 1
                continue
            for c_idx, iso_date in col_to_iso.items():
                if c_idx >= len(cells):
                    continue
                status = normalize_attendance_status(cells[c_idx])
                if not status:
                    continue
                batch_entries.append(
                    {
                        "student_id": sid,
                        "session_date": iso_date,
                        "status": status,
                        "source": "sheet_sync",
                        "note": "docx_sync",
                    }
                )

        updated = store.bulk_upsert_marks(section_key, batch_entries, default_source="sheet_sync")
        return {"ok": True, "mode": "docx", "updated": updated, "skipped": skipped}
    finally:
        zin.close()


def sync_from_sheet_file(
    store: AttendanceStore,
    section_key: str,
    file_path: str,
    default_date: Optional[str] = None,
) -> Dict[str, Any]:
    """Synchronize attendance marks into AttendanceStore from a local .csv, .xlsx, or .docx file."""
    if not file_path or "\x00" in str(file_path):
        return {"ok": False, "updated": 0, "error": "Invalid file path."}
    if str(file_path).startswith("\\\\") or str(file_path).startswith("//"):
        return {"ok": False, "updated": 0, "error": "Network UNC paths are not permitted."}
    if not os.path.exists(file_path):
        return {"ok": False, "updated": 0, "error": f"File not found: {file_path}"}
    if os.path.getsize(file_path) > MAX_LOCAL_SHEET_BYTES:
        return {"ok": False, "updated": 0, "error": "Sheet file exceeds 20 MB safety limit."}

    ext = os.path.splitext(file_path)[1].lower()
    if ext == ".docx":
        return sync_from_docx(store, section_key, file_path)

    if ext == ".csv":
        all_rows = []
        with open(file_path, "r", encoding="utf-8-sig", newline="") as f:
            for idx, row in enumerate(csv.reader(f)):
                if idx > MAX_SHEET_ROWS:
                    break
                all_rows.append(row)
        if not all_rows:
            return {"ok": False, "updated": 0, "error": "CSV file is empty."}
        return _sync_rows_into_store(store, section_key, all_rows[0], all_rows[1:], default_date=default_date)

    if ext in (".xlsx", ".xlsm"):
        wb = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
        try:
            ws = wb.active
            all_rows = []
            for idx, row in enumerate(ws.iter_rows(values_only=True)):
                if idx > MAX_SHEET_ROWS:
                    break
                all_rows.append(list(row))
        finally:
            wb.close()
        if not all_rows:
            return {"ok": False, "updated": 0, "error": "Excel sheet is empty."}
        return _sync_rows_into_store(store, section_key, all_rows[0], all_rows[1:], default_date=default_date)

    return {"ok": False, "updated": 0, "error": f"Unsupported sheet format: {ext}"}


def _check_global_ip(ip_obj: ipaddress._BaseAddress) -> None:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    if not ip_obj.is_global or ip_obj.is_multicast or ip_obj.is_unspecified or ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local:
        raise ValueError("Remote sync URL cannot target non-global, private, or loopback IP addresses.")


def validate_remote_sync_url(url: str, resolve_dns: bool = False) -> str:
    """Enforce HTTPS-only public hosts (port 443, no userinfo, global IPs only) to prevent SSRF."""
    raw = str(url or "").strip()
    parsed = urlparse(raw)
    if parsed.scheme.lower() != "https":
        raise ValueError("Remote sync URL must use https://.")
    if parsed.username or parsed.password:
        raise ValueError("Remote sync URL must not contain embedded credentials.")
    if parsed.port not in (None, 443):
        raise ValueError("Remote sync URL must use standard HTTPS port 443.")

    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if (
        not host
        or "%" in host
        or host in ("localhost", "localhost.localdomain")
        or host.endswith(".localhost")
        or host.endswith(".local")
        or host.endswith(".internal")
    ):
        raise ValueError("Remote sync URL cannot target localhost or internal domains.")

    try:
        ip = ipaddress.ip_address(host)
        _check_global_ip(ip)
    except ValueError as exc:
        if "cannot target" in str(exc):
            raise
        if resolve_dns:
            try:
                infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            except OSError as dns_exc:
                raise ValueError(f"Could not resolve remote host {host}: {dns_exc}") from dns_exc
            if not infos:
                raise ValueError(f"Could not resolve remote host {host}.")
            for info in infos:
                resolved_ip = ipaddress.ip_address(info[4][0].split("%")[0])
                _check_global_ip(resolved_ip)
    return raw


class _SafeHTTPSRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Enforces HTTPS-only SSRF validation on every redirect hop with a strict hop cap."""

    def __init__(self, max_redirects: int = MAX_REDIRECTS):
        self._max_redirects = max_redirects
        self._hops = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self._hops += 1
        if self._hops > self._max_redirects:
            raise ValueError("Too many redirects while syncing remote sheet.")
        validate_remote_sync_url(newurl, resolve_dns=True)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def sync_from_remote_sheet_url(
    store: AttendanceStore,
    section_key: str,
    url: str,
    default_date: Optional[str] = None,
    timeout: int = 10,
) -> Dict[str, Any]:
    """
    Pull attendance updates from an HTTPS Google Sheet CSV export URL or CSSO JSON feed.
    Strictly validates initial URL and all redirect hops against SSRF, and enforces a 5 MB cap.
    """
    safe_url = validate_remote_sync_url(url, resolve_dns=True)
    req = urllib.request.Request(
        safe_url,
        headers={"User-Agent": "CvSU-Document-Generator/1.1"},
    )
    opener = urllib.request.build_opener(_SafeHTTPSRedirectHandler(MAX_REDIRECTS))
    with opener.open(req, timeout=timeout) as resp:
        data = resp.read(MAX_REMOTE_BYTES + 1)
        if len(data) > MAX_REMOTE_BYTES:
            return {"ok": False, "updated": 0, "error": "Remote sheet exceeds 5 MB safety limit."}
        text = data.decode("utf-8-sig", errors="replace").strip()

    if not text:
        return {"ok": False, "updated": 0, "error": "Remote sheet returned empty response."}

    # JSON array/object feed (e.g. CSSO Apps Script JSON export)
    if text.startswith("{") or text.startswith("["):
        try:
            payload = json.loads(text)
            items = payload if isinstance(payload, list) else (payload.get("rows") or payload.get("records") or [])
            if not items or not isinstance(items, list):
                return {"ok": False, "updated": 0, "error": "Remote JSON contains no attendance records."}
            headers = list(items[0].keys())
            rows = [[item.get(h, "") for h in headers] for item in items if isinstance(item, dict)]
            return _sync_rows_into_store(store, section_key, headers, rows, default_date=default_date)
        except Exception as exc:
            return {"ok": False, "updated": 0, "error": f"Invalid remote JSON payload: {exc}"}

    # CSV feed (e.g. Google Sheets published CSV)
    all_rows = list(csv.reader(io.StringIO(text)))
    if not all_rows:
        return {"ok": False, "updated": 0, "error": "Remote CSV is empty."}
    return _sync_rows_into_store(store, section_key, all_rows[0], all_rows[1:], default_date=default_date)


def validate_csso_exec_url(url: str, resolve_dns: bool = False) -> str:
    """Strictly validate a Google Apps Script /exec Web App URL (matches CSSO gasExecRe)."""
    safe_url = validate_remote_sync_url(url, resolve_dns=resolve_dns)
    if not _CSSO_EXEC_RE.fullmatch(safe_url):
        raise ValueError(
            "CSSO Web App URL must match https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec"
        )
    return safe_url


def build_instructor_portal_links(
    exec_url: str,
    portal_base_url: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Build reproducible, zero-GitHub standalone HTTPS links for any instructor's own
    Google Sheet /exec deployment (counters Apps Script iframe camera blocking).
    """
    safe_exec = validate_csso_exec_url(exec_url, resolve_dns=False)
    base = (portal_base_url or DEFAULT_CSSO_PORTAL_BASE).strip().rstrip("/")
    validate_remote_sync_url(base, resolve_dns=False)
    encoded = quote(safe_exec, safe="")
    return {
        "ok": True,
        "exec_url": safe_exec,
        "portal_base_url": base,
        "student_pass_url": f"{base}/pass.html?api={encoded}",
        "scanner_url": f"{base}/?api={encoded}",
    }


def _post_csso_json(url: str, payload: Dict[str, Any], timeout: int = 20) -> Dict[str, Any]:
    """
    POST text/plain JSON to a CSSO Apps Script /exec endpoint, following Google's
    302 script.google.com -> script.googleusercontent.com hop safely via SSRF-checked opener.
    """
    safe_url = validate_csso_exec_url(url, resolve_dns=True)
    body_bytes = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        safe_url,
        data=body_bytes,
        headers={
            "Content-Type": "text/plain; charset=utf-8",
            "User-Agent": "CvSU-Document-Generator/1.1",
        },
        method="POST",
    )
    t0 = time.perf_counter()
    opener = urllib.request.build_opener(_SafeHTTPSRedirectHandler(MAX_REDIRECTS))
    with opener.open(req, timeout=timeout) as resp:
        data = resp.read(MAX_REMOTE_BYTES + 1)
        if len(data) > MAX_REMOTE_BYTES:
            raise ValueError("CSSO Web App response exceeds 5 MB safety limit.")
        raw_text = data.decode("utf-8-sig", errors="replace").strip()
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    if elapsed_ms > 500.0:
        logger.warning(f"Slow Apps Script POST ({payload.get('action')}): {elapsed_ms:.0f}ms")
    if not raw_text:
        return {"ok": False, "message": "Empty response from Google Apps Script."}
    return json.loads(raw_text)


def _post_with_cold_start_retry(url: str, payload: Dict[str, Any], timeout: int = 20) -> Dict[str, Any]:
    """Retry once on transient timeout/5xx to absorb Apps Script V8 cold starts."""
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        try:
            return _post_csso_json(url, payload, timeout=timeout)
        except (TimeoutError, urllib.error.URLError, OSError) as exc:
            last_exc = exc
            if isinstance(exc, urllib.error.HTTPError) and 400 <= exc.code < 500:
                raise
            if attempt == 0:
                continue
            raise
    if last_exc:
        raise last_exc
    return {"ok": False, "message": "Request failed."}


def sync_from_csso_webapp(
    store: AttendanceStore,
    section_key: str,
    exec_url: str,
    pin: str,
    session_date: str,
    mark_unseen_absent: bool = False,
    timeout: int = 20,
) -> Dict[str, Any]:
    """
    Authenticate against an instructor's CSSO Apps Script /exec endpoint (login -> snapshot)
    and non-destructively merge scanned students as 'P' into the offline SQLite ledger.
    USHER_PIN and sessionToken are never persisted or returned.
    """
    safe_exec = validate_csso_exec_url(exec_url, resolve_dns=False)
    iso_date = store.validate_iso_date(session_date)
    clean_pin = str(pin or "").strip()
    if not clean_pin:
        return {"ok": False, "error": "USHER_PIN is required to fetch from Google Sheet."}

    try:
        login_res = _post_with_cold_start_retry(
            safe_exec,
            {"action": "login", "pin": clean_pin, "usherName": "CvSU Gen Desktop"},
            timeout=timeout,
        )
    except Exception as exc:
        return {"ok": False, "error": f"Could not connect to Google Sheet Web App: {exc}"}

    if not isinstance(login_res, dict) or not login_res.get("ok") or not login_res.get("sessionToken"):
        return {
            "ok": False,
            "error": (login_res.get("message") if isinstance(login_res, dict) else None)
            or "Invalid USHER_PIN or unauthorized.",
        }

    session_token = str(login_res["sessionToken"])
    try:
        snap_res = _post_with_cold_start_retry(
            safe_exec,
            {"action": "snapshot", "sessionToken": session_token},
            timeout=timeout,
        )
    except Exception as exc:
        return {"ok": False, "error": f"Failed fetching attendance snapshot: {exc}"}

    if not isinstance(snap_res, dict) or not snap_res.get("ok"):
        return {
            "ok": False,
            "error": (snap_res.get("message") if isinstance(snap_res, dict) else None)
            or "Snapshot fetch failed.",
        }

    seen_raw = snap_res.get("seen") or {}
    records_raw = snap_res.get("records") or []
    event_id = str(snap_res.get("classId") or snap_res.get("eventId") or "").strip()
    event_title = str(snap_res.get("classTitle") or snap_res.get("eventTitle") or "").strip()

    # Build normalized (student_id -> mark) map for iso_date supporting both
    # CvSU Classroom Code.gs `records` (P/A/L/E + LEC/LAB) and legacy CSSO `seen` bitmasks.
    incoming_marks: Dict[str, str] = {}
    if isinstance(records_raw, list) and records_raw:
        for rec in records_raw:
            if not isinstance(rec, dict):
                continue
            r_date = str(rec.get("sessionDate") or "").strip()
            if r_date and r_date != iso_date:
                continue
            nid = store.normalize_student_id(rec.get("studentId") or "")
            mark = normalize_attendance_status(rec.get("mark") or "P")
            if nid and mark:
                incoming_marks[nid] = mark
    elif isinstance(seen_raw, dict):
        for raw_sid, val in seen_raw.items():
            nid = store.normalize_student_id(raw_sid)
            if not nid:
                continue
            if isinstance(val, str):
                mark = normalize_attendance_status(val)
                if mark:
                    incoming_marks[nid] = mark
            else:
                try:
                    if int(val or 0) > 0:
                        incoming_marks[nid] = "P"
                except (TypeError, ValueError):
                    continue

    ledger = store.get_section_ledger(section_key)
    enrolled = {st["student_id"] for st in ledger.get("students", [])}
    existing_records = ledger.get("records", {})

    preserved_overrides = 0
    batch_entries: List[Dict[str, Any]] = []
    for sid, mark in sorted(incoming_marks.items()):
        if enrolled and sid not in enrolled:
            continue
        cur_status = (existing_records.get(sid, {}).get(iso_date) or {}).get("status", "")
        if cur_status in ("L", "E") and mark == "P":
            preserved_overrides += 1
            continue
        batch_entries.append(
            {
                "student_id": sid,
                "session_date": iso_date,
                "status": mark,
                "source": "sheet_sync",
                "note": f"sheet:{event_id or 'classroom'}",
            }
        )
    scanned_matched = store.bulk_upsert_marks(section_key, batch_entries, default_source="sheet_sync")

    marked_absent = 0
    if mark_unseen_absent:
        bulk_res = store.bulk_mark_session(
            section_key=section_key,
            session_date=iso_date,
            status="A",
            source="sheet_sync",
            only_unmarked=True,
        )
        marked_absent = int(bulk_res.get("updated", 0))

    # Persist only the non-secret exec URL & event_id (NEVER pin or sessionToken)
    store.save_sync_config(section_key=section_key, sync_url=safe_exec, event_id=event_id or None)

    return {
        "ok": True,
        "event_id": event_id,
        "event_title": event_title,
        "session_date": iso_date,
        "scanned_matched": scanned_matched,
        "preserved_overrides": preserved_overrides,
        "marked_absent": marked_absent,
        "total_seen_in_sheet": len(incoming_marks),
    }


def _sanitize_csv_cell(val: Any) -> str:
    s = str(val or "").strip()
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def export_section_roster_csv(
    store: AttendanceStore,
    section_key: str,
    output_path: str,
) -> Dict[str, Any]:
    """Export a section's roster as a CSSO-ready CSV (Student ID, Full Name, Section)."""
    out_str = str(output_path or "").strip()
    if not out_str or "\x00" in out_str or out_str.startswith("\\\\") or out_str.startswith("//"):
        return {"ok": False, "count": 0, "error": "Invalid or network output path rejected."}

    meta = store.get_section_meta(section_key)
    if not meta:
        return {"ok": False, "count": 0, "error": f"Section not found: {section_key}"}

    students = store.get_section_students(section_key)
    course_sec = _sanitize_csv_cell(meta.get("course_sec") or section_key)

    os.makedirs(os.path.dirname(os.path.abspath(out_str)), exist_ok=True)
    with open(out_str, "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["Student ID", "Full Name", "Section"])
        for st in students:
            writer.writerow(
                [
                    _sanitize_csv_cell(st["raw_student_id"]),
                    _sanitize_csv_cell(st["student_name"]),
                    course_sec,
                ]
            )

    return {"ok": True, "count": len(students), "output_path": out_str}
