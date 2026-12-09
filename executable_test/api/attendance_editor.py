"""
PyWebView IPC Mixin for Offline-First In-App Attendance Sheet Editing,
QR Attendance Scanning, Sheet Synchronization, and Filled .docx Export.
"""

import os
from datetime import datetime
from typing import Any, Dict, List, Optional

import webview

from modules.common.attendance_store import AttendanceStore
from modules.common.logger import logger
from modules.generators.attendance_gen import (
    MONTHS,
    build_schedule_meetings,
    generate_attendance_for_month,
    get_default_template_path,
    parse_schedule_days,
)
from modules.parsers.roster_parser import load_students
from modules.services.qr_attendance import (
    build_instructor_portal_links,
    export_section_roster_csv,
    generate_student_token,
    normalize_event_id,
    record_qr_scan,
    sync_from_csso_webapp,
    sync_from_remote_sheet_url,
    sync_from_sheet_file,
)
from .base import sanitize_filename


class AttendanceEditorMixin:
    """Mixin exposing live attendance ledger, QR scanning, and sheet sync to the UI."""

    def _get_attendance_store(self) -> AttendanceStore:
        store = getattr(self, "_attendance_store", None)
        if store is None:
            store = AttendanceStore.get_instance()
            self._attendance_store = store
        return store

    def sync_classes_to_attendance_ledger(self, classes_payload: Optional[List[Dict[str, Any]]] = None):
        """
        Upsert detected classes & matched rosters into the offline SQLite attendance ledger
        so instructors can immediately log attendance without leaving the app.
        """
        store = self._get_attendance_store()
        synced = []
        errors = []
        for cls in (classes_payload or []):
            try:
                course_sec = str(cls.get("course_sec") or cls.get("course") or "").strip()
                sched_code = str(cls.get("sched_code") or cls.get("sched") or "").strip()
                if not course_sec:
                    continue
                section_key = f"{course_sec}|{sched_code}" if sched_code else course_sec

                students = cls.get("students")
                if not students:
                    roster_path = str(cls.get("roster_path") or "").strip()
                    approved_rosters = {os.path.abspath(r) for r in (self.rosters or []) if r}
                    if (
                        roster_path
                        and "\x00" not in roster_path
                        and not roster_path.startswith("\\\\")
                        and not roster_path.startswith("//")
                        and os.path.abspath(roster_path) in approved_rosters
                        and os.path.exists(roster_path)
                    ):
                        cfgs = self.roster_configs or {}
                        roster_cfg = cfgs.get(roster_path) or cfgs.get(os.path.basename(roster_path)) or {}
                        students = load_students(
                            roster_path,
                            name_col=roster_cfg.get("name_col"),
                            id_col=roster_cfg.get("id_col"),
                            header_row=roster_cfg.get("header_row"),
                        )
                    else:
                        students = []

                res = store.upsert_section(
                    section_key=section_key,
                    meta={
                        "course_sec": course_sec,
                        "sched_code": sched_code,
                        "subject": cls.get("subject") or cls.get("subject_title") or "",
                        "instructor": cls.get("instructor") or "",
                        "semester": cls.get("semester") or "",
                        "room": cls.get("room") or "",
                        "schedule": cls.get("schedule") or cls.get("time") or "",
                        "has_lab": bool(cls.get("has_lab")),
                    },
                    students=students,
                )
                synced.append(res)
            except Exception as exc:
                logger.warning(f"Failed syncing class to attendance ledger: {exc}")
                errors.append(str(exc))
        return {"ok": True, "synced": synced, "errors": errors, "sections": store.list_sections()}

    def list_attendance_sections(self):
        store = self._get_attendance_store()
        return {"ok": True, "sections": store.list_sections()}

    def get_attendance_ledger(self, section_key: str, extra_dates: Optional[List[str]] = None):
        store = self._get_attendance_store()
        try:
            ledger = store.get_section_ledger(section_key, extra_dates=extra_dates)
            sync_cfg = store.get_sync_config(section_key)
            return {
                "ok": True,
                "ledger": ledger,
                "sync_url": sync_cfg.get("sync_url", ""),
                "event_id": sync_cfg.get("event_id") or normalize_event_id(section_key),
            }
        except Exception as exc:
            logger.error(f"get_attendance_ledger failed: {exc}")
            return {"ok": False, "error": str(exc)}

    def set_attendance_mark(
        self,
        section_key: str,
        student_id: str,
        session_date: str,
        status: str,
        source: str = "manual",
        remarks: str = "",
    ):
        store = self._get_attendance_store()
        try:
            res = store.set_mark(
                section_key=section_key,
                student_id=student_id,
                session_date=session_date,
                status=status,
                source=source,
                remarks=remarks,
            )
            return {"ok": True, **res}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def bulk_mark_attendance_session(
        self,
        section_key: str,
        session_date: str,
        status: str,
        only_unmarked: bool = False,
    ):
        store = self._get_attendance_store()
        try:
            res = store.bulk_mark_session(
                section_key=section_key,
                session_date=session_date,
                status=status,
                only_unmarked=bool(only_unmarked),
            )
            return {"ok": True, **res}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def record_attendance_qr_scan(
        self,
        section_key: str,
        payload: str,
        session_date: str,
        status: str = "P",
        manual_mode: bool = False,
    ):
        store = self._get_attendance_store()
        try:
            cfg = store.get_sync_config(section_key)
            event_id = cfg.get("event_id") or normalize_event_id(section_key)
            salt = store.get_or_create_secret_salt(section_key)
            return record_qr_scan(
                store=store,
                section_key=section_key,
                payload=payload,
                session_date=session_date,
                status=status or "P",
                event_id=event_id,
                secret_salt=salt,
                manual_mode=bool(manual_mode),
            )
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def get_section_qr_passes(self, section_key: str):
        """
        Generate HMAC-SHA256 v2 QR payloads for all enrolled students in section_key.
        Never exposes secret_salt to the frontend.
        """
        store = self._get_attendance_store()
        try:
            meta = store.get_section_meta(section_key)
            if not meta:
                return {"ok": False, "error": f"Section not found: {section_key}"}
            cfg = store.get_sync_config(section_key)
            event_id = cfg.get("event_id") or normalize_event_id(section_key)
            salt = store.get_or_create_secret_salt(section_key)
            students = store.get_section_students(section_key)
            passes = []
            for st in students:
                token = generate_student_token(event_id, st["student_id"], salt)
                passes.append(
                    {
                        "student_id": st["student_id"],
                        "raw_student_id": st["raw_student_id"],
                        "student_name": st["student_name"],
                        "token": token,
                    }
                )
            return {"ok": True, "section": meta, "event_id": event_id, "passes": passes}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def sync_attendance_from_sheet_path(
        self,
        section_key: str,
        file_path: str,
        default_date: Optional[str] = None,
    ):
        store = self._get_attendance_store()
        try:
            return sync_from_sheet_file(store, section_key, file_path, default_date=default_date)
        except Exception as exc:
            return {"ok": False, "updated": 0, "error": str(exc)}

    def sync_attendance_from_sheet_dialog(self, section_key: str, default_date: Optional[str] = None):
        if not self._window:
            return {"ok": False, "cancelled": True, "error": "Window not ready"}
        file_types = (
            "Attendance Sheets (*.csv;*.xlsx;*.docx)",
            "All files (*.*)",
        )
        result = self._window.create_file_dialog(
            webview.OPEN_DIALOG,
            allow_multiple=False,
            file_types=file_types,
        )
        if not result or len(result) == 0:
            return {"ok": False, "cancelled": True}
        res = self.sync_attendance_from_sheet_path(section_key, result[0], default_date=default_date)
        res["cancelled"] = False
        res["path"] = result[0]
        return res

    def sync_attendance_from_remote_url(
        self,
        section_key: str,
        url: str,
        default_date: Optional[str] = None,
    ):
        store = self._get_attendance_store()
        try:
            res = sync_from_remote_sheet_url(store, section_key, url, default_date=default_date)
            if res.get("ok"):
                store.save_sync_config(section_key=section_key, sync_url=url)
            return res
        except Exception as exc:
            return {"ok": False, "updated": 0, "error": str(exc)}

    def sync_attendance_from_csso_sheet(
        self,
        section_key: str,
        exec_url: str,
        pin: str,
        session_date: str,
        mark_unseen_absent: bool = False,
    ):
        """
        Fetch scanned attendance directly from an instructor's CSSO Apps Script /exec
        Google Sheet Web App (login -> snapshot) into the offline SQLite ledger.
        """
        store = self._get_attendance_store()
        try:
            return sync_from_csso_webapp(
                store=store,
                section_key=section_key,
                exec_url=exec_url,
                pin=pin,
                session_date=session_date,
                mark_unseen_absent=bool(mark_unseen_absent),
            )
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def get_instructor_portal_links(
        self,
        exec_url: str,
        portal_base_url: Optional[str] = None,
    ):
        """Build zero-GitHub standalone HTTPS Student Pass & Phone Scanner links for an instructor's /exec URL."""
        try:
            return build_instructor_portal_links(exec_url=exec_url, portal_base_url=portal_base_url)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def export_attendance_roster_csv(
        self,
        section_key: str,
        output_path: Optional[str] = None,
    ):
        """Export a section's roster as a CSSO-ready CSV so any instructor can populate their copied Google Sheet."""
        store = self._get_attendance_store()
        try:
            meta = store.get_section_meta(section_key)
            if not meta:
                return {"ok": False, "error": f"Section not found: {section_key}"}
            if output_path:
                out_str = str(output_path)
                if "\x00" in out_str or out_str.startswith("\\\\") or out_str.startswith("//"):
                    return {"ok": False, "error": "Invalid or network output path rejected."}
                if not out_str.lower().endswith(".csv"):
                    return {"ok": False, "error": "Output path must end with .csv."}
            else:
                safe_sec = sanitize_filename(meta.get("course_sec") or "SECTION").replace(" ", "_")
                default_name = f"{safe_sec}_CSSO_ROSTER.csv"
                if self._window:
                    saved = self._window.create_file_dialog(
                        webview.SAVE_DIALOG,
                        directory=self.output_dir or os.path.expanduser("~"),
                        save_filename=default_name,
                        file_types=("CSV File (*.csv)",),
                    )
                    if not saved:
                        return {"ok": False, "cancelled": True}
                    output_path = saved if isinstance(saved, str) else saved[0]
                else:
                    output_path = os.path.join(self.output_dir or os.path.expanduser("~"), default_name)

            return export_section_roster_csv(store, section_key, output_path)
        except Exception as exc:
            logger.error(f"export_attendance_roster_csv failed: {exc}")
            return {"ok": False, "error": str(exc)}

    def export_filled_attendance_docx(
        self,
        section_key: str,
        month: Optional[str] = None,
        year: Optional[int] = None,
        class_day: Optional[str] = None,
        output_path: Optional[str] = None,
    ):
        """Export an official CvSU Attendance .docx pre-filled with recorded P/A/L/E marks."""
        store = self._get_attendance_store()
        try:
            meta = store.get_section_meta(section_key)
            if not meta:
                return {"ok": False, "error": f"Section not found: {section_key}"}
            students_rows = store.get_section_students(section_key)
            students = [(st["student_name"], st["raw_student_id"]) for st in students_rows]
            export_map, _ = store.get_records_for_export(section_key)

            # Determine default month/year from latest recorded date or today
            now = datetime.now()
            target_year = int(year) if year else now.year
            target_month = month
            if not target_month:
                ledger = store.get_section_ledger(section_key)
                if ledger["dates"]:
                    dt = datetime.strptime(ledger["dates"][-1], "%Y-%m-%d")
                    target_month = MONTHS[dt.month]
                    target_year = dt.year
                else:
                    target_month = MONTHS[now.month]

            # Determine weekday(s) from class_day or schedule string
            wd_names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
            if not class_day:
                sched_str = meta.get("schedule") or ""
                meetings = build_schedule_meetings(sched_str)
                parsed_days = list(dict.fromkeys(d for d, _ in meetings if d is not None))
                if not parsed_days:
                    parsed_days = parse_schedule_days(sched_str)
                class_day = ",".join(wd_names[d] for d in parsed_days) if parsed_days else "Monday"

            template_path = get_default_template_path(has_lab=bool(meta.get("has_lab")))
            if output_path:
                out_str = str(output_path)
                if "\x00" in out_str or out_str.startswith("\\\\") or out_str.startswith("//"):
                    return {"ok": False, "error": "Invalid or network output path rejected."}
                if not out_str.lower().endswith(".docx"):
                    return {"ok": False, "error": "Output path must end with .docx."}
            else:
                safe_sec = sanitize_filename(meta.get("course_sec") or "SECTION").replace(" ", "_")
                safe_sched = sanitize_filename(meta.get("sched_code") or "000")
                default_name = f"{safe_sec}_{safe_sched}_ATTENDANCE_{str(target_month).upper()}_FILLED.docx"
                if self._window:
                    saved = self._window.create_file_dialog(
                        webview.SAVE_DIALOG,
                        directory=self.output_dir or os.path.expanduser("~"),
                        save_filename=default_name,
                        file_types=("Word Document (*.docx)",),
                    )
                    if not saved:
                        return {"ok": False, "cancelled": True}
                    output_path = saved if isinstance(saved, str) else saved[0]
                else:
                    base_out = self.output_dir or os.path.expanduser("~")
                    output_path = os.path.join(base_out, default_name)

            os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
            status = generate_attendance_for_month(
                template_path=template_path,
                output_path=output_path,
                info={
                    "course": meta.get("course_sec", ""),
                    "subject": meta.get("subject", ""),
                    "schedule": meta.get("schedule", ""),
                    "semester": meta.get("semester", ""),
                    "room": meta.get("room", ""),
                    "instructor": meta.get("instructor", ""),
                },
                students=students,
                month=str(target_month),
                year=str(target_year),
                class_day=class_day,
                attendance_records=export_map,
            )
            return {"ok": status == "generated", "status": status, "output_path": output_path}
        except Exception as exc:
            logger.error(f"export_filled_attendance_docx failed: {exc}")
            return {"ok": False, "error": str(exc)}
