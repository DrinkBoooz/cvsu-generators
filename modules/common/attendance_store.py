"""
Offline-first SQLite Attendance Ledger Store for CvSU Document Generator.

Single authoritative writer for `%APPDATA%/CVSU_Generators/attendance/ledger.db`.
Stores per-section rosters, session attendance marks (P / A / L / E),
QR HMAC secret salts, optional sheet sync configuration, and scan audit logs.
"""

from __future__ import annotations

import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from modules.common.logger import logger

VALID_STATUSES = ("P", "A", "L", "E", "")
VALID_SOURCES = ("manual", "qr", "sheet_sync", "bulk", "import")
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SLOW_DB_THRESHOLD_MS = 500.0


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _default_db_path() -> str:
    appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(appdata, "CVSU_Generators", "attendance", "ledger.db")


class AttendanceStore:
    """Thread-safe, single-owner offline SQLite store for live attendance ledgers."""

    _instance: Optional["AttendanceStore"] = None
    _instance_lock = threading.Lock()

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = os.path.abspath(db_path) if db_path else _default_db_path()
        self._lock = threading.RLock()
        self._conn: Optional[sqlite3.Connection] = None
        os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        self._init_schema()

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None

    def __del__(self) -> None:
        try:
            self.close()
        except Exception:
            pass

    def _get_conn(self) -> sqlite3.Connection:
        if self._conn is None:
            conn = sqlite3.connect(self.db_path, timeout=15.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            conn.execute("PRAGMA temp_store = MEMORY;")
            conn.execute("PRAGMA foreign_keys = ON;")
            self._conn = conn
        return self._conn

    @classmethod
    def get_instance(cls) -> "AttendanceStore":
        with cls._instance_lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    @staticmethod
    def normalize_student_id(student_id: str) -> str:
        """Canonicalize student IDs across rosters, QR tokens, and external sheets."""
        return re.sub(r"[^A-Z0-9]", "", str(student_id or "").strip().upper())

    @staticmethod
    def validate_status(status: str) -> str:
        norm = str(status or "").strip().upper()
        if norm not in VALID_STATUSES:
            raise ValueError(
                f"Invalid attendance status {status!r}. Expected one of {VALID_STATUSES}."
            )
        return norm

    @staticmethod
    def validate_iso_date(session_date: str) -> str:
        s = str(session_date or "").strip()
        if not ISO_DATE_RE.match(s):
            raise ValueError(f"Invalid ISO date {session_date!r}. Expected YYYY-MM-DD.")
        try:
            datetime.strptime(s, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError(f"Invalid ISO date {session_date!r}: {exc}") from exc
        return s

    @contextmanager
    def _connect(self):
        with self._lock:
            conn = self._get_conn()
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sections (
                    section_key TEXT PRIMARY KEY,
                    course_sec TEXT NOT NULL,
                    sched_code TEXT NOT NULL DEFAULT '',
                    subject TEXT NOT NULL DEFAULT '',
                    instructor TEXT NOT NULL DEFAULT '',
                    semester TEXT NOT NULL DEFAULT '',
                    room TEXT NOT NULL DEFAULT '',
                    schedule TEXT NOT NULL DEFAULT '',
                    has_lab INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS section_students (
                    section_key TEXT NOT NULL,
                    student_id TEXT NOT NULL,
                    raw_student_id TEXT NOT NULL,
                    student_name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (section_key, student_id),
                    FOREIGN KEY (section_key) REFERENCES sections(section_key) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_students_section_sort
                    ON section_students (section_key, sort_order, student_name);

                CREATE TABLE IF NOT EXISTS attendance_records (
                    section_key TEXT NOT NULL,
                    student_id TEXT NOT NULL,
                    session_date TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('P', 'A', 'L', 'E', '')),
                    source TEXT NOT NULL DEFAULT 'manual',
                    remarks TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (section_key, student_id, session_date),
                    FOREIGN KEY (section_key) REFERENCES sections(section_key) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_attendance_section_date
                    ON attendance_records (section_key, session_date);

                CREATE INDEX IF NOT EXISTS idx_attendance_section_student
                    ON attendance_records (section_key, student_id);

                CREATE TABLE IF NOT EXISTS qr_config (
                    section_key TEXT PRIMARY KEY,
                    secret_salt TEXT NOT NULL,
                    event_id TEXT NOT NULL DEFAULT '',
                    sync_url TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS scan_audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    section_key TEXT NOT NULL,
                    student_id TEXT NOT NULL,
                    session_date TEXT NOT NULL,
                    status TEXT NOT NULL,
                    source TEXT NOT NULL,
                    token_or_note TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_audit_section
                    ON scan_audit_log (section_key, id DESC);
                """
            )

    def upsert_section(
        self,
        section_key: str,
        meta: Dict[str, Any],
        students: Iterable[Tuple[str, str]],
    ) -> Dict[str, Any]:
        """Insert or update a class section and synchronize its roster list."""
        key = str(section_key or "").strip()
        if not key:
            raise ValueError("section_key must be non-empty.")

        now = _utc_now_iso()
        course_sec = str(meta.get("course_sec") or meta.get("course") or key).strip()
        sched_code = str(meta.get("sched_code") or meta.get("sched") or "").strip()
        subject = str(meta.get("subject") or "").strip()
        instructor = str(meta.get("instructor") or "").strip()
        semester = str(meta.get("semester") or "").strip()
        room = str(meta.get("room") or "").strip()
        schedule = str(meta.get("schedule") or meta.get("time") or "").strip()
        has_lab = 1 if meta.get("has_lab") else 0

        normalized_students: List[Tuple[str, str, str, int]] = []
        seen_ids = set()
        for idx, item in enumerate(students or []):
            if isinstance(item, dict):
                name = str(item.get("student_name") or item.get("name") or "").strip()
                raw_id = str(item.get("student_number") or item.get("student_id") or "").strip()
            else:
                name = str(item[0] if len(item) > 0 else "").strip()
                raw_id = str(item[1] if len(item) > 1 else "").strip()
            norm_id = self.normalize_student_id(raw_id) or f"ROW{idx + 1}"
            if norm_id in seen_ids:
                continue
            seen_ids.add(norm_id)
            normalized_students.append((norm_id, raw_id or norm_id, name, idx))

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO sections (
                    section_key, course_sec, sched_code, subject, instructor,
                    semester, room, schedule, has_lab, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(section_key) DO UPDATE SET
                    course_sec = excluded.course_sec,
                    sched_code = excluded.sched_code,
                    subject = excluded.subject,
                    instructor = excluded.instructor,
                    semester = excluded.semester,
                    room = excluded.room,
                    schedule = excluded.schedule,
                    has_lab = excluded.has_lab,
                    updated_at = excluded.updated_at
                """,
                (
                    key,
                    course_sec,
                    sched_code,
                    subject,
                    instructor,
                    semester,
                    room,
                    schedule,
                    has_lab,
                    now,
                ),
            )
            conn.execute("DELETE FROM section_students WHERE section_key = ?", (key,))
            conn.executemany(
                """
                INSERT INTO section_students (
                    section_key, student_id, raw_student_id, student_name, sort_order
                ) VALUES (?, ?, ?, ?, ?)
                """,
                [(key, nid, raw_id, name, order) for nid, raw_id, name, order in normalized_students],
            )

        return {
            "section_key": key,
            "course_sec": course_sec,
            "sched_code": sched_code,
            "student_count": len(normalized_students),
            "updated_at": now,
        }

    def list_sections(self) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT s.section_key, s.course_sec, s.sched_code, s.subject, s.instructor,
                       s.semester, s.room, s.schedule, s.has_lab, s.updated_at,
                       COALESCE(st.student_count, 0) AS student_count,
                       COALESCE(ar.session_count, 0) AS session_count
                FROM sections s
                LEFT JOIN (
                    SELECT section_key, COUNT(*) AS student_count
                    FROM section_students
                    GROUP BY section_key
                ) st ON st.section_key = s.section_key
                LEFT JOIN (
                    SELECT section_key, COUNT(DISTINCT session_date) AS session_count
                    FROM attendance_records
                    WHERE status != ''
                    GROUP BY section_key
                ) ar ON ar.section_key = s.section_key
                ORDER BY s.course_sec ASC, s.sched_code ASC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def get_section_meta(self, section_key: str) -> Optional[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM sections WHERE section_key = ?",
                (section_key,),
            ).fetchone()
            return dict(row) if row else None

    def get_section_students(self, section_key: str) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT student_id, raw_student_id, student_name, sort_order
                FROM section_students
                WHERE section_key = ?
                ORDER BY sort_order ASC, student_name ASC
                """,
                (section_key,),
            ).fetchall()
            return [dict(r) for r in rows]

    def set_mark(
        self,
        section_key: str,
        student_id: str,
        session_date: str,
        status: str,
        source: str = "manual",
        remarks: str = "",
        note: str = "",
    ) -> Dict[str, Any]:
        norm_status = self.validate_status(status)
        iso_date = self.validate_iso_date(session_date)
        norm_id = self.normalize_student_id(student_id)
        if not norm_id:
            raise ValueError("student_id must be non-empty.")
        clean_source = source if source in VALID_SOURCES else "manual"
        now = _utc_now_iso()

        with self._lock, self._connect() as conn:
            if norm_status == "":
                conn.execute(
                    """
                    DELETE FROM attendance_records
                    WHERE section_key = ? AND student_id = ? AND session_date = ?
                    """,
                    (section_key, norm_id, iso_date),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO attendance_records (
                        section_key, student_id, session_date, status, source, remarks, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(section_key, student_id, session_date) DO UPDATE SET
                        status = excluded.status,
                        source = excluded.source,
                        remarks = CASE WHEN excluded.remarks != '' THEN excluded.remarks ELSE attendance_records.remarks END,
                        updated_at = excluded.updated_at
                    """,
                    (section_key, norm_id, iso_date, norm_status, clean_source, str(remarks or ""), now),
                )
            conn.execute(
                """
                INSERT INTO scan_audit_log (
                    section_key, student_id, session_date, status, source, token_or_note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (section_key, norm_id, iso_date, norm_status, clean_source, str(note or remarks or ""), now),
            )

            summary = self._compute_student_summary_conn(conn, section_key, norm_id)

        return {
            "section_key": section_key,
            "student_id": norm_id,
            "session_date": iso_date,
            "status": norm_status,
            "source": clean_source,
            "remarks": str(remarks or ""),
            "updated_at": now,
            "summary": summary,
        }

    def bulk_mark_session(
        self,
        section_key: str,
        session_date: str,
        status: str,
        student_ids: Optional[Iterable[str]] = None,
        source: str = "bulk",
        only_unmarked: bool = False,
    ) -> Dict[str, Any]:
        norm_status = self.validate_status(status)
        iso_date = self.validate_iso_date(session_date)
        clean_source = source if source in VALID_SOURCES else "bulk"
        now = _utc_now_iso()

        with self._lock, self._connect() as conn:
            if student_ids is None:
                rows = conn.execute(
                    "SELECT student_id FROM section_students WHERE section_key = ? ORDER BY sort_order ASC",
                    (section_key,),
                ).fetchall()
                target_ids = [r["student_id"] for r in rows]
            else:
                target_ids = [self.normalize_student_id(sid) for sid in student_ids if self.normalize_student_id(sid)]

            existing_marked = set()
            if only_unmarked:
                erows = conn.execute(
                    """
                    SELECT student_id FROM attendance_records
                    WHERE section_key = ? AND session_date = ? AND status != ''
                    """,
                    (section_key, iso_date),
                ).fetchall()
                existing_marked = {r["student_id"] for r in erows}

            updated = 0
            for norm_id in target_ids:
                if only_unmarked and norm_id in existing_marked:
                    continue
                if norm_status == "":
                    conn.execute(
                        "DELETE FROM attendance_records WHERE section_key = ? AND student_id = ? AND session_date = ?",
                        (section_key, norm_id, iso_date),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO attendance_records (
                            section_key, student_id, session_date, status, source, remarks, updated_at
                        ) VALUES (?, ?, ?, ?, ?, '', ?)
                        ON CONFLICT(section_key, student_id, session_date) DO UPDATE SET
                            status = excluded.status,
                            source = excluded.source,
                            updated_at = excluded.updated_at
                        """,
                        (section_key, norm_id, iso_date, norm_status, clean_source, now),
                    )
                updated += 1

        return {
            "section_key": section_key,
            "session_date": iso_date,
            "status": norm_status,
            "updated": updated,
        }

    def bulk_upsert_marks(
        self,
        section_key: str,
        entries: Iterable[Dict[str, Any]],
        default_source: str = "sheet_sync",
    ) -> int:
        """
        Batch-upsert attendance marks in a single SQLite transaction (eliminates N+1 commits
        and redundant summary queries during CSV/XLSX/DOCX/Google Sheet syncs).
        Each entry: {"student_id", "session_date", "status", optional "source", "remarks", "note"}.
        """
        t0 = time.perf_counter()
        now = _utc_now_iso()
        upsert_rows: List[Tuple[str, str, str, str, str, str, str]] = []
        audit_rows: List[Tuple[str, str, str, str, str, str, str]] = []

        for item in entries:
            norm_id = self.normalize_student_id(item.get("student_id") or "")
            if not norm_id:
                continue
            iso_date = self.validate_iso_date(item.get("session_date") or "")
            norm_status = self.validate_status(item.get("status") or "")
            if not norm_status:
                continue
            src = item.get("source") or default_source
            clean_src = src if src in VALID_SOURCES else default_source
            remarks = str(item.get("remarks") or "")
            note = str(item.get("note") or remarks or "")
            upsert_rows.append((section_key, norm_id, iso_date, norm_status, clean_src, remarks, now))
            audit_rows.append((section_key, norm_id, iso_date, norm_status, clean_src, note, now))

        if not upsert_rows:
            return 0

        with self._lock, self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO attendance_records (
                    section_key, student_id, session_date, status, source, remarks, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(section_key, student_id, session_date) DO UPDATE SET
                    status = excluded.status,
                    source = excluded.source,
                    remarks = CASE WHEN excluded.remarks != '' THEN excluded.remarks ELSE attendance_records.remarks END,
                    updated_at = excluded.updated_at
                """,
                upsert_rows,
            )
            conn.executemany(
                """
                INSERT INTO scan_audit_log (
                    section_key, student_id, session_date, status, source, token_or_note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                audit_rows,
            )

        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if elapsed_ms > SLOW_DB_THRESHOLD_MS:
            logger.warning(f"Slow SQLite bulk_upsert_marks ({len(upsert_rows)} rows): {elapsed_ms:.1f}ms")
        return len(upsert_rows)

    @staticmethod
    def _compute_student_summary_conn(conn: sqlite3.Connection, section_key: str, norm_id: str) -> Dict[str, int]:
        counts = {"P": 0, "A": 0, "L": 0, "E": 0}
        rows = conn.execute(
            """
            SELECT status, COUNT(*) AS cnt
            FROM attendance_records
            WHERE section_key = ? AND student_id = ? AND status != ''
            GROUP BY status
            """,
            (section_key, norm_id),
        ).fetchall()
        for r in rows:
            if r["status"] in counts:
                counts[r["status"]] = int(r["cnt"])
        return counts

    def get_section_ledger(
        self,
        section_key: str,
        extra_dates: Optional[Iterable[str]] = None,
    ) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            sec_row = conn.execute(
                "SELECT * FROM sections WHERE section_key = ?",
                (section_key,),
            ).fetchone()
            section = dict(sec_row) if sec_row else {"section_key": section_key}

            students = [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT student_id, raw_student_id, student_name, sort_order
                    FROM section_students
                    WHERE section_key = ?
                    ORDER BY sort_order ASC, student_name ASC
                    """,
                    (section_key,),
                ).fetchall()
            ]

            rec_rows = conn.execute(
                """
                SELECT student_id, session_date, status, source, remarks, updated_at
                FROM attendance_records
                WHERE section_key = ? AND status != ''
                ORDER BY session_date ASC
                """,
                (section_key,),
            ).fetchall()

            dates_set = set()
            if extra_dates:
                for d in extra_dates:
                    try:
                        dates_set.add(self.validate_iso_date(d))
                    except ValueError:
                        continue

            records: Dict[str, Dict[str, Dict[str, Any]]] = {}
            summaries: Dict[str, Dict[str, int]] = {
                st["student_id"]: {"P": 0, "A": 0, "L": 0, "E": 0} for st in students
            }

            for r in rec_rows:
                sid = r["student_id"]
                sdate = r["session_date"]
                st_val = r["status"]
                dates_set.add(sdate)
                records.setdefault(sid, {})[sdate] = {
                    "status": st_val,
                    "source": r["source"],
                    "remarks": r["remarks"],
                    "updated_at": r["updated_at"],
                }
                if sid not in summaries:
                    summaries[sid] = {"P": 0, "A": 0, "L": 0, "E": 0}
                if st_val in summaries[sid]:
                    summaries[sid][st_val] += 1

            return {
                "section": section,
                "students": students,
                "dates": sorted(dates_set),
                "records": records,
                "summaries": summaries,
            }

    def get_records_for_export(
        self,
        section_key: str,
    ) -> Tuple[Dict[Tuple[str, str], str], Dict[str, Dict[str, int]]]:
        """Return ((norm_student_id, iso_date) -> status, norm_student_id -> {P, A, L, E})."""
        ledger = self.get_section_ledger(section_key)
        export_map: Dict[Tuple[str, str], str] = {}
        for sid, date_map in ledger["records"].items():
            for iso_date, rec in date_map.items():
                export_map[(sid, iso_date)] = rec["status"]
        return export_map, ledger["summaries"]

    def get_or_create_secret_salt(self, section_key: str = "__GLOBAL__") -> str:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT secret_salt FROM qr_config WHERE section_key = ?",
                (section_key,),
            ).fetchone()
            if row and row["secret_salt"]:
                return row["secret_salt"]
            salt = secrets.token_hex(24)  # 48 hex chars
            now = _utc_now_iso()
            conn.execute(
                """
                INSERT INTO qr_config (section_key, secret_salt, event_id, sync_url, updated_at)
                VALUES (?, ?, '', '', ?)
                ON CONFLICT(section_key) DO UPDATE SET
                    secret_salt = excluded.secret_salt,
                    updated_at = excluded.updated_at
                """,
                (section_key, salt, now),
            )
            return salt

    def get_sync_config(self, section_key: str = "__GLOBAL__") -> Dict[str, str]:
        self.get_or_create_secret_salt(section_key)
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT section_key, event_id, sync_url, updated_at FROM qr_config WHERE section_key = ?",
                (section_key,),
            ).fetchone()
            return {
                "section_key": section_key,
                "event_id": row["event_id"] if row else "",
                "sync_url": row["sync_url"] if row else "",
                "updated_at": row["updated_at"] if row else "",
            }

    def save_sync_config(
        self,
        section_key: str = "__GLOBAL__",
        sync_url: str = "",
        event_id: Optional[str] = None,
    ) -> Dict[str, str]:
        self.get_or_create_secret_salt(section_key)
        now = _utc_now_iso()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "SELECT event_id FROM qr_config WHERE section_key = ?",
                (section_key,),
            ).fetchone()
            final_event_id = (
                str(event_id).strip()
                if event_id is not None
                else (cur["event_id"] if cur else "")
            )
            conn.execute(
                """
                UPDATE qr_config
                SET sync_url = ?, event_id = ?, updated_at = ?
                WHERE section_key = ?
                """,
                (str(sync_url or "").strip(), final_event_id, now, section_key),
            )
        return {
            "section_key": section_key,
            "event_id": final_event_id,
            "sync_url": str(sync_url or "").strip(),
            "updated_at": now,
        }

    def get_audit_log(self, section_key: str, limit: int = 100, offset: int = 0) -> List[Dict[str, Any]]:
        safe_limit = max(1, min(int(limit), 500))
        safe_offset = max(0, int(offset))
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, section_key, student_id, session_date, status, source, token_or_note, created_at
                FROM scan_audit_log
                WHERE section_key = ?
                ORDER BY id DESC
                LIMIT ? OFFSET ?
                """,
                (section_key, safe_limit, safe_offset),
            ).fetchall()
            return [dict(r) for r in rows]
