#!/usr/bin/env python3
"""
CvSU Class Attendance Sheet Generator
Cavite State University — Don Severino delas Alas Campus

Generates attendance sheets from Word templates (.docx) with dynamic week
columns, session groupings, date boundaries, and font scaling.
"""

import argparse
import calendar
import copy
import io
import os
import re
import sys
import zipfile
from datetime import date
from lxml import etree

from modules.common.docx_utils import (
    W,
    W14,
    w,
    wt,
    get_full_text,
    auto_scale_font,
    _auto_scale_font,
    load_docx,
    save_docx,
)
from modules.common.logger import logger
from modules.parsers.schedule_parser import normalize_room
from modules.parsers.roster_parser import (
    load_students,
    load_students_excel,
    load_students_csv,
    _fix_encoding,
    _is_id_header,
    _is_name_header,
    _detect_roster_columns,
)

from modules.models.recipe import (
    TemplateError,
    ValidatedAttendanceTemplateRecipe,
)

class EmptyDateError(Exception):
    pass

MONTHS = {
    1: "JANUARY", 2: "FEBRUARY", 3: "MARCH", 4: "APRIL",
    5: "MAY", 6: "JUNE", 7: "JULY", 8: "AUGUST",
    9: "SEPTEMBER", 10: "OCTOBER", 11: "NOVEMBER", 12: "DECEMBER"
}

# Fixed non-date column width budget in WordprocessingML pct units (5000 = 100%)
# Columns: NO (248) + NAME (1277) + STNUM (499) + LB (212) + LC (208) + R (133) = 2577
FIXED_PCT = 248 + 1277 + 499 + 212 + 208 + 133  # 2577
DATE_POOL = 5000 - FIXED_PCT  # 2423
MIN_PRINTABLE_DATE_W = 25
GENERATOR_MIN_STUDENT_ROWS = 40

# ── Date helpers ──────────────────────────────────────────────────────────────

def get_class_dates(months: list, year: int, weekday: int) -> list:
    dates = []
    for m in months:
        _, ndays = calendar.monthrange(year, m)
        for d in range(1, ndays + 1):
            dt = date(year, m, d)
            if dt.weekday() == weekday:
                dates.append(dt)
    return sorted(dates)

def dates_to_weeks(dates: list) -> list:
    from collections import OrderedDict
    buckets = OrderedDict()
    for d in dates:
        key = (d.isocalendar()[0], d.isocalendar()[1])
        buckets.setdefault(key, []).append(d)
    return list(buckets.values())

def month_label(months: list, year: int) -> str:
    names = [MONTHS[m] for m in months]
    return f"{names[0]} {year}" if len(names) == 1 else f"{names[0]} - {names[-1]} {year}"

def parse_weekday(s: str) -> int:
    mapping = {
        "mon":0,"monday":0,"tue":1,"tues":1,"tuesday":1,
        "wed":2,"wednesday":2,"thu":3,"thur":3,"thurs":3,"thursday":3,
        "fri":4,"friday":4,"sat":5,"saturday":5,"sun":6,"sunday":6,
    }
    s = s.strip().lower()
    if s in mapping: return mapping[s]
    try:
        v = int(s)
        if 0 <= v <= 6: return v
    except ValueError: pass
    raise ValueError(f"Unknown weekday: {s!r}")

def parse_months(s: str) -> list:
    month_map = {}
    for i, name in MONTHS.items():
        month_map[str(i)] = i
        month_map[name[:3].lower()] = i
        month_map[name.lower()] = i
    s = s.strip()
    if "-" in s:
        parts = [p.strip() for p in s.split("-")]
        if len(parts) == 2:
            a = month_map.get(parts[0].lower(), month_map.get(parts[0]))
            b = month_map.get(parts[1].lower(), month_map.get(parts[1]))
            if a and b: return list(range(a, b+1))
    if "," in s:
        result = []
        for p in s.split(","):
            p = p.strip()
            m = month_map.get(p.lower(), month_map.get(p))
            if m: result.append(m)
        return result
    m = month_map.get(s.lower(), month_map.get(s))
    if m: return [m]
    raise ValueError(f"Cannot parse month(s): {s!r}")

def extract_weekday_from_schedule(schedule: str):
    days = {
        "mon":0,"monday":0,"tue":1,"tues":1,"tuesday":1,
        "wed":2,"wednesday":2,"thu":3,"thur":3,"thurs":3,"thursday":3,
        "fri":4,"friday":4,"sat":5,"saturday":5,"sun":6,"sunday":6,
    }
    for token in re.split(r"[\s/,]+", schedule.lower()):
        if token in days: return days[token]
    return None

def parse_schedule_days(schedule: str) -> list:
    days = {
        "mon":0,"monday":0,"tue":1,"tues":1,"tuesday":1,
        "wed":2,"wednesday":2,"thu":3,"thur":3,"thurs":3,"thursday":3,
        "fri":4,"friday":4,"sat":5,"saturday":5,"sun":6,"sunday":6,
    }
    day_part = schedule.split("/", 1)[1] if "/" in schedule else schedule
    parsed = []
    for token in re.split(r"[\s,]+", day_part.lower()):
        token = token.strip()
        if token in days and days[token] not in parsed:
            parsed.append(days[token])

    if parsed:
        return parsed

    fallback = extract_weekday_from_schedule(schedule)
    return [fallback] if fallback is not None else []

def parse_schedule_slots(schedule: str) -> list:
    if "/" not in schedule:
        return []
    time_part = schedule.split("/", 1)[0]
    return [slot.strip() for slot in time_part.split(",") if slot.strip()]

def parse_explicit_schedule_meetings(schedule: str) -> list:
    if ":" not in schedule:
        return []

    days = {
        "mon":0,"monday":0,"tue":1,"tues":1,"tuesday":1,
        "wed":2,"wednesday":2,"thu":3,"thur":3,"thurs":3,"thursday":3,
        "fri":4,"friday":4,"sat":5,"saturday":5,"sun":6,"sunday":6,
    }
    meetings = []
    for segment in re.split(r"[;\n|]+", schedule):
        segment = segment.strip()
        if not segment or ":" not in segment:
            continue
        day_part, slot_part = segment.split(":", 1)
        slot_label = slot_part.split("/", 1)[0].strip()
        day_tokens = [tok.strip().lower() for tok in re.split(r"[\s,]+", day_part) if tok.strip()]
        matched_days = [days[tok] for tok in day_tokens if tok in days]
        if not matched_days or not slot_label:
            continue
        for day_idx in matched_days:
            meetings.append((day_idx, slot_label))

    return meetings

def build_schedule_meetings(schedule: str) -> list:
    explicit = parse_explicit_schedule_meetings(schedule)
    if explicit:
        return explicit

    days = parse_schedule_days(schedule)
    slots = parse_schedule_slots(schedule) or [""]
    return [(day_idx, slot_label) for day_idx in days for slot_label in slots]

def build_schedule_label(schedule: str) -> str:
    meetings = build_schedule_meetings(schedule)
    if not meetings:
        return schedule

    day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    if ":" in schedule:
        return "; ".join(f"{day_names[d]}: {slot}" for d, slot in meetings)

    days = []
    slots = []
    for day_idx, slot_label in meetings:
        if day_idx not in days:
            days.append(day_idx)
        if slot_label and slot_label not in slots:
            slots.append(slot_label)

    day_text = ", ".join(day_names[d] for d in days) if days else ""
    slot_text = ", ".join(slots) if slots else ""
    if day_text and slot_text:
        return f"{slot_text} / {day_text}"
    return day_text or slot_text or schedule

def build_semester_label(semester_term: str, year: int) -> str:
    return f"{semester_term} Semester / A.Y. {year - 1}-{year}"

def get_class_dates_for_weekdays(months: list, year: int, weekdays: list, start_bound=None, end_bound=None) -> list:
    weekday_set = set(weekdays)
    dates = []
    
    first_m = months[0] if months else 1
    for m in months:
        y = year + 1 if m < first_m else year
        _, ndays = calendar.monthrange(y, m)
        for d in range(1, ndays + 1):
            if start_bound and m == start_bound[0] and d < start_bound[1]:
                continue
            if end_bound and m == end_bound[0] and d > end_bound[1]:
                continue
                
            dt = date(y, m, d)
            if dt.weekday() in weekday_set:
                dates.append(dt)
    return sorted(dates)

# ── XML text helpers ──────────────────────────────────────────────────────────

def _auto_scale_attendance_name(r_el, text: str, para=None):
    """
    Progressively scale font for student names in the attendance table
    so names fit on a single line and prevent row height expansion.
    The attendance table name column is ~1.76 inches (1277 pct) with standard 8pt (sz=16) bold Arial.
      - <= 24 chars: 8pt (sz="16", default template font)
      - 25-28 chars: 7pt (sz="14")
      - 29-33 chars: 6.5pt (sz="13")
      - 34-37 chars: 5.5pt (sz="11")
      - >= 38 chars: 5pt (sz="10")
    """
    length = len(text.strip())
    unbold = False
    if length >= 38:
        target_sz = "10"  # 5pt
        unbold = True
    elif length >= 34:
        target_sz = "11"  # 5.5pt
        unbold = True
    elif length >= 29:
        target_sz = "13"  # 6.5pt
    elif length >= 25:
        target_sz = "14"  # 7pt
    else:
        return

    rpr = r_el.find(w("rPr"))
    if rpr is None:
        rpr = etree.Element(w("rPr"))
        r_el.insert(0, rpr)
    sz = rpr.find(w("sz"))
    if sz is None:
        sz = etree.SubElement(rpr, w("sz"))
    sz.set(w("val"), target_sz)
    sz_cs = rpr.find(w("szCs"))
    if sz_cs is None:
        sz_cs = etree.SubElement(rpr, w("szCs"))
    sz_cs.set(w("val"), target_sz)

    if unbold:
        b = rpr.find(w("b"))
        if b is not None:
            rpr.remove(b)
        b_cs = rpr.find(w("bCs"))
        if b_cs is not None:
            rpr.remove(b_cs)

    if para is not None:
        ppr = para.find(w("pPr"))
        if ppr is not None:
            ppr_rpr = ppr.find(w("rPr"))
            if ppr_rpr is not None:
                psz = ppr_rpr.find(w("sz"))
                if psz is not None:
                    psz.set(w("val"), target_sz)
                psz_cs = ppr_rpr.find(w("szCs"))
                if psz_cs is not None:
                    psz_cs.set(w("val"), target_sz)
                if unbold:
                    pb = ppr_rpr.find(w("b"))
                    if pb is not None:
                        ppr_rpr.remove(pb)
                    pb_cs = ppr_rpr.find(w("bCs"))
                    if pb_cs is not None:
                        ppr_rpr.remove(pb_cs)

def set_para_text(para, text: str, shrink_threshold: int = 0, shrink_sz: str = "18", is_attendance_student: bool = False):
    """
    Replace text content of a paragraph while preserving the formatting
    of the first run found. Removes all runs then writes one clean run.
    """
    ppr = para.find(w("pPr"))
    if ppr is not None:
        ind = ppr.find(w("ind"))
        if ind is not None:
            ppr.remove(ind)
        jc = ppr.find(w("jc"))
        if jc is not None and jc.get(w("val")) == "both":
            jc.set(w("val"), "left")

    # Find first run to clone its rPr
    first_run = para.find(w("r"))
    rpr_clone = None
    if first_run is not None:
        rpr = first_run.find(w("rPr"))
        if rpr is not None:
            rpr_clone = copy.deepcopy(rpr)

    # Remove all runs and bookmarks
    for child in list(para):
        tag = child.tag.split("}")[-1] if "}" in child.tag else child.tag
        if tag in ("r", "hyperlink", "ins", "del"):
            para.remove(child)

    # Build a new run
    r = etree.SubElement(para, w("r"))
    if rpr_clone is not None:
        r.insert(0, rpr_clone)
        
    if is_attendance_student:
        _auto_scale_attendance_name(r, text, para=para)
    else:
        _auto_scale_font(r, text, shrink_threshold, shrink_sz)
        
    t = etree.SubElement(r, w("t"))
    t.text = text
    if text and (text[0] == " " or text[-1] == " "):
        t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")

def set_cell_width(tc, pct: int):
    tcpr = tc.find(w("tcPr"))
    if tcpr is None: return
    tcw = tcpr.find(w("tcW"))
    if tcw is None:
        tcw = etree.SubElement(tcpr, w("tcW"))
    tcw.set(w("w"), str(pct))
    tcw.set(w("type"), "pct")

def set_gridspan(tc, span: int):
    tcpr = tc.find(w("tcPr"))
    if tcpr is None: return
    gs = tcpr.find(w("gridSpan"))
    if span > 1:
        if gs is None:
            gs = etree.SubElement(tcpr, w("gridSpan"))
        gs.set(w("val"), str(span))
    else:
        if gs is not None:
            tcpr.remove(gs)

def clone_student_row(template_row) -> etree._Element:
    row = copy.deepcopy(template_row)
    cells = row.findall(w("tc"))
    for tc in cells[1:]:
        for p in tc.findall(w("p")):
            for r in p.findall(w("r")):
                for t in r.findall(w("t")):
                    t.text = ""
    return row

def _format_merged_column_header_cell(tc, tag: str, date_w: int):
    """
    Formats the top cell (Student 1) of a vertically merged non-working column.
    Merges across all student rows via <w:vMerge w:val="restart"/>, vertically centered,
    with vertical bottom-to-top text direction to ensure standard single-page attendance fit.
    """
    tcpr = tc.find(w("tcPr"))
    if tcpr is None:
        tcpr = etree.Element(w("tcPr"))
        tc.insert(0, tcpr)

    vmerge = tcpr.find(w("vMerge"))
    if vmerge is None:
        vmerge = etree.SubElement(tcpr, w("vMerge"))
    vmerge.set(w("val"), "restart")

    valign = tcpr.find(w("vAlign"))
    if valign is None:
        valign = etree.SubElement(tcpr, w("vAlign"))
    valign.set(w("val"), "center")

    text_dir = tcpr.find(w("textDirection"))
    if text_dir is None:
        text_dir = etree.SubElement(tcpr, w("textDirection"))
    text_dir.set(w("val"), "btLr")

    p = tc.find(w("p"))
    if p is not None:
        set_para_text(p, tag)
        ppr = p.find(w("pPr"))
        if ppr is None:
            ppr = etree.Element(w("pPr"))
            p.insert(0, ppr)
        jc = ppr.find(w("jc"))
        if jc is None:
            jc = etree.SubElement(ppr, w("jc"))
        jc.set(w("val"), "center")

        spacing = ppr.find(w("spacing"))
        if spacing is None:
            spacing = etree.SubElement(ppr, w("spacing"))
        spacing.set(w("before"), "0")
        spacing.set(w("after"), "0")

        for r in p.findall(w("r")):
            rpr = r.find(w("rPr"))
            if rpr is None:
                rpr = etree.SubElement(r, w("rPr"))
            if rpr.find(w("b")) is None:
                etree.SubElement(rpr, w("b"))
            sz = rpr.find(w("sz"))
            if sz is None:
                sz = etree.SubElement(rpr, w("sz"))
            sz.set(w("val"), "18")  # 9pt
            sz_cs = rpr.find(w("szCs"))
            if sz_cs is None:
                sz_cs = etree.SubElement(rpr, w("szCs"))
            sz_cs.set(w("val"), "18")
            color = rpr.find(w("color"))
            if color is None:
                color = etree.SubElement(rpr, w("color"))
            color.set(w("val"), "4B5563")


def _format_merged_column_continuation_cell(tc):
    """
    Formats continuation cells (Students 2 to 40) of a vertically merged column.
    Declares <w:vMerge/> without a value to merge seamlessly into the header cell,
    with zero text and zero paragraph margins to prevent vertical row stretching.
    """
    tcpr = tc.find(w("tcPr"))
    if tcpr is None:
        tcpr = etree.Element(w("tcPr"))
        tc.insert(0, tcpr)

    vmerge = tcpr.find(w("vMerge"))
    if vmerge is None:
        vmerge = etree.SubElement(tcpr, w("vMerge"))
    vmerge.attrib.pop(w("val"), None)

    p = tc.find(w("p"))
    if p is not None:
        set_para_text(p, "")
        ppr = p.find(w("pPr"))
        if ppr is not None:
            spacing = ppr.find(w("spacing"))
            if spacing is not None:
                spacing.set(w("before"), "0")
                spacing.set(w("after"), "0")


def _format_stamp_cell(tc, tag: str, date_w: int):
    """Formats attendance matrix cells for non-working stamped dates with font auto-scaling and centered alignment."""
    _format_merged_column_header_cell(tc, tag, date_w)

# ── Core builder ─────────────────────────────────────────────────────────────

# ── Attendance Generator (Authoritative Recipe-Driven) ──────────────────────

class AttendanceGenerator:
    """
    Authoritative, recipe-driven attendance generator engine.
    Constructed ONLY with a ValidatedAttendanceTemplateRecipe.
    The inspector determines WHERE. The generator determines WHAT.
    No production generator may establish, repair, or guess a template binding
    independently of a validated recipe.
    """

    def __init__(self, template_path: str, recipe: ValidatedAttendanceTemplateRecipe):
        if not isinstance(recipe, ValidatedAttendanceTemplateRecipe):
            raise TypeError(
                f"AttendanceGenerator requires a ValidatedAttendanceTemplateRecipe, "
                f"got {type(recipe).__name__}."
            )
        if not os.path.exists(template_path):
            raise FileNotFoundError(f"Template file not found: {template_path}")

        self.template_path = os.path.abspath(template_path)
        self.recipe = recipe

    def generate(
        self,
        output_path: str,
        course_code_title: str,
        class_schedule: str,
        semester_ay: str,
        room_assignment: str,
        instructor: str,
        months: list,
        year: int,
        weekdays: list,
        students: list,
        start_bound=None,
        end_bound=None,
        calendar_resolver=None,
        attendance_records=None,
    ) -> None:
        class_dates = get_class_dates_for_weekdays(
            months, year, weekdays, start_bound=start_bound, end_bound=end_bound
        )
        if not class_dates:
            raise EmptyDateError("No class dates found for the given months/year/weekdays.")

        if calendar_resolver is not None:
            class_dates, _ = calendar_resolver.filter_or_stamp_dates(class_dates, class_time_range=class_schedule)
            if not class_dates:
                raise EmptyDateError("No active class dates found after calendar resolution.")

        week_groups = dates_to_weeks(class_dates)
        n_weeks = len(week_groups)
        schedule_meetings = build_schedule_meetings(class_schedule)
        if not schedule_meetings:
            schedule_meetings = [(day_idx, "") for day_idx in (weekdays or [0])]
        session_count = len(schedule_meetings)
        n_date_cols = n_weeks * session_count
        month_year_label = month_label(months, year)
        schedule_label = build_schedule_label(class_schedule)

        # Capacity policy check:
        # Fixed non-date percentage widths sum to 2577 pct units (NO: 248, NAME: 1277, STNUM: 499, LB: 212, LC: 208, R: 133)
        # DATE_POOL = 5000 - 2577 = 2423 pct units
        matrix_binding = self.recipe.matrix_binding
        extra_lead_cols = max(0, matrix_binding.date_columns_start - 3)
        extra_lead_w = extra_lead_cols * 200
        fixed_pct = 2577 + extra_lead_w
        date_pool = max(500, 5000 - fixed_pct)
        MIN_PRINTABLE_DATE_W = 25
        GENERATOR_MIN_STUDENT_ROWS = 40

        date_w = date_pool // n_date_cols if n_date_cols > 0 else date_pool
        if n_date_cols > 0 and date_w < MIN_PRINTABLE_DATE_W:
            raise TemplateError(
                f"Insufficient generation capacity: requested {n_date_cols} sessions "
                f"exceeds printable page width capacity (column width {date_w} < {MIN_PRINTABLE_DATE_W} pct)."
            )

        zin, root, body = load_docx(self.template_path)
        tables = body.findall(w("tbl"))

        # 1. Target information table authoritatively via recipe with dynamic topological resolution
        info_binding = self.recipe.info_binding
        info_tbl_idx = info_binding.table_index
        from modules.parsers.template_analyzer import DeterministicTemplateAnalyzer
        manifest = DeterministicTemplateAnalyzer().analyze_docx_tree(root, body, docx_path=self.template_path)
        if manifest and manifest.metadata_table_index is not None and manifest.metadata_table_index < len(tables):
            info_tbl_idx = manifest.metadata_table_index

        if info_tbl_idx >= len(tables):
            raise TemplateError(f"Info table index {info_tbl_idx} not found in template.")
        info_tbl = tables[info_tbl_idx]
        info_rows = info_tbl.findall(w("tr"))

        def get_info_para(r_idx: int, c_idx: int):
            if r_idx >= len(info_rows):
                raise TemplateError(f"Info table missing row {r_idx}")
            cells = info_rows[r_idx].findall(w("tc"))
            if c_idx >= len(cells):
                raise TemplateError(f"Info table missing cell at row {r_idx}, col {c_idx}")
            p = cells[c_idx].find(w("p"))
            if p is None:
                p = etree.SubElement(cells[c_idx], w("p"))
            return p

        # Clean room assignment
        if instructor and room_assignment:
            cleaned_rooms = []
            for part in room_assignment.split(","):
                part_str = part.strip()
                if ":" in part_str:
                    typ_prefix, r_val = part_str.split(":", 1)
                    norm_r = normalize_room(r_val.strip(), instructor)
                    cleaned_rooms.append(f"{typ_prefix.strip()}: {norm_r}")
                else:
                    cleaned_rooms.append(normalize_room(part_str, instructor))
            room_assignment = ", ".join(cleaned_rooms)

        # Populate discovered header fields driven purely by recipe bindings
        field_values = {
            "course_code_title": (course_code_title, 40, "16"),
            "month_year": (month_year_label, 0, "18"),
            "class_schedule": (schedule_label, 45, "16"),
            "semester_ay": (semester_ay, 0, "18"),
            "room_assignment": (room_assignment, 0, "18"),
            "instructor": (instructor, 35, "16"),
        }

        for field_name, (val, shrink_thresh, shrink_sz) in field_values.items():
            if field_name in info_binding.bindings:
                r_idx, c_idx = info_binding.bindings[field_name]
                p = get_info_para(r_idx, c_idx)
                set_para_text(p, val, shrink_threshold=shrink_thresh, shrink_sz=shrink_sz)

        # 2. Target attendance matrix table authoritatively via recipe with dynamic topological resolution
        matrix_binding = self.recipe.matrix_binding
        matrix_tbl_idx = matrix_binding.table_index
        if manifest and manifest.roster_table is not None and manifest.roster_table.table_index < len(tables):
            matrix_tbl_idx = manifest.roster_table.table_index

        if matrix_tbl_idx >= len(tables):
            raise TemplateError(f"Matrix table index {matrix_tbl_idx} not found in template.")
        attn_tbl = tables[matrix_tbl_idx]

        remainder = date_pool - (date_w * n_date_cols) if n_date_cols > 0 else date_pool
        NO_W = 248
        NAME_W = 1277 + remainder
        STNUM_W = 499
        LB_W = 212
        LC_W = 208
        R_W = 133
        WEEK_W = date_w * session_count

        summary_widths = list(matrix_binding.summary_column_widths)
        SUM_W = sum(summary_widths)

        lead_widths = [NO_W, NAME_W, STNUM_W]
        if extra_lead_cols > 0:
            lead_widths += [200] * extra_lead_cols

        orig_rows = attn_tbl.findall(w("tr"))
        if (
            matrix_binding.header_row0_index >= len(orig_rows)
            or matrix_binding.header_row1_index >= len(orig_rows)
            or matrix_binding.student_template_row_index >= len(orig_rows)
        ):
            raise TemplateError("Matrix table row indices exceed table rows count.")

        orig_header0 = orig_rows[matrix_binding.header_row0_index]
        orig_header1 = orig_rows[matrix_binding.header_row1_index]
        orig_student = orig_rows[matrix_binding.student_template_row_index]

        for tr in orig_rows:
            attn_tbl.remove(tr)

        tblgrid = attn_tbl.find(w("tblGrid"))
        if tblgrid is not None:
            attn_tbl.remove(tblgrid)
        tblgrid = etree.SubElement(attn_tbl, w("tblGrid"))
        for cw in lead_widths + [date_w] * n_date_cols + summary_widths:
            gc = etree.SubElement(tblgrid, w("gridCol"))
            gc.set(w("w"), str(cw))

        # Reconstruct header row 0 (weeks) explicitly by region
        orig_header0_cells = orig_header0.findall(w("tc"))
        if (
            matrix_binding.week_template_cell_col < 0
            or matrix_binding.week_template_cell_col >= len(orig_header0_cells)
        ):
            raise TemplateError(
                f"Invalid week_template_cell_col {matrix_binding.week_template_cell_col} "
                f"out of range [0, {len(orig_header0_cells)})."
            )
        if (
            matrix_binding.summary_header0_cell_col < 0
            or matrix_binding.summary_header0_cell_col >= len(orig_header0_cells)
        ):
            raise TemplateError(
                f"Invalid summary_header0_cell_col {matrix_binding.summary_header0_cell_col} "
                f"out of range [0, {len(orig_header0_cells)})."
            )
        if matrix_binding.date_columns_start > len(orig_header0_cells):
            raise TemplateError(
                f"date_columns_start {matrix_binding.date_columns_start} exceeds header row 0 cell count {len(orig_header0_cells)}."
            )

        week_cell_template = orig_header0_cells[matrix_binding.week_template_cell_col]
        summary_header0_template = orig_header0_cells[matrix_binding.summary_header0_cell_col]

        row0 = copy.deepcopy(orig_header0)
        for tc in row0.findall(w("tc")):
            row0.remove(tc)

        # Region 1: Lead / extra columns
        for c in range(matrix_binding.date_columns_start):
            lead_tc = copy.deepcopy(orig_header0_cells[c])
            if c == matrix_binding.no_col:
                set_cell_width(lead_tc, NO_W)
            elif c == matrix_binding.name_col:
                set_cell_width(lead_tc, NAME_W)
            elif c == matrix_binding.id_col:
                set_cell_width(lead_tc, STNUM_W)
            else:
                set_cell_width(lead_tc, 200)
            row0.append(lead_tc)

        # Region 2: Date / session region (weeks)
        for wi, wg in enumerate(week_groups, 1):
            tc = copy.deepcopy(week_cell_template)
            set_cell_width(tc, WEEK_W)
            set_gridspan(tc, session_count)
            p = tc.find(w("p"))
            if p is not None:
                set_para_text(p, f"WEEK {wi}")
            row0.append(tc)

        # Region 3: Summary region
        sum_tc = copy.deepcopy(summary_header0_template)
        set_cell_width(sum_tc, SUM_W)
        set_gridspan(sum_tc, matrix_binding.summary_columns_count)
        p = sum_tc.find(w("p"))
        if p is not None:
            set_para_text(p, "")
        row0.append(sum_tc)
        attn_tbl.append(row0)

        # Reconstruct header row 1 (dates / session numbers / summary names) explicitly by region
        orig_header1_cells = orig_header1.findall(w("tc"))
        if (
            matrix_binding.date_template_cell_col < 0
            or matrix_binding.date_template_cell_col >= len(orig_header1_cells)
        ):
            raise TemplateError(
                f"Invalid date_template_cell_col {matrix_binding.date_template_cell_col} "
                f"out of range [0, {len(orig_header1_cells)})."
            )
        if matrix_binding.date_columns_start > len(orig_header1_cells):
            raise TemplateError(
                f"date_columns_start {matrix_binding.date_columns_start} exceeds header row 1 cell count {len(orig_header1_cells)}."
            )
        date_cell_template = orig_header1_cells[matrix_binding.date_template_cell_col]

        row1 = copy.deepcopy(orig_header1)
        for tc in row1.findall(w("tc")):
            row1.remove(tc)

        # Region 1: Lead / extra columns
        for c in range(matrix_binding.date_columns_start):
            lead_tc = copy.deepcopy(orig_header1_cells[c])
            if c == matrix_binding.no_col:
                set_cell_width(lead_tc, NO_W)
            elif c == matrix_binding.name_col:
                set_cell_width(lead_tc, NAME_W)
            elif c == matrix_binding.id_col:
                set_cell_width(lead_tc, STNUM_W)
            else:
                set_cell_width(lead_tc, 200)
            row1.append(lead_tc)

        # Region 2: Date / session region
        column_dates = []
        column_slots = []
        for wg in week_groups:
            week_dates = {dt.weekday(): dt for dt in wg}
            for session_idx, (day_idx, slot_label) in enumerate(schedule_meetings, 1):
                dt = week_dates.get(day_idx)
                column_dates.append(dt)
                column_slots.append(slot_label)
                day_num = str(dt.day) if dt is not None else ""
                tc = copy.deepcopy(date_cell_template)
                set_cell_width(tc, date_w)
                paras = tc.findall(w("p"))
                if len(paras) >= 2:
                    set_para_text(paras[0], day_num)
                    set_para_text(paras[1], "")
                elif len(paras) == 1:
                    set_para_text(paras[0], day_num)
                row1.append(tc)

        # Region 3: Summary region
        for sum_name, sum_col, wval in zip(
            matrix_binding.summary_column_names,
            matrix_binding.summary_header1_cell_cols,
            summary_widths,
        ):
            if sum_col < 0 or sum_col >= len(orig_header1_cells):
                raise TemplateError(
                    f"Invalid summary_header1_cell_cols index {sum_col} out of range [0, {len(orig_header1_cells)})."
                )
            source_tc = orig_header1_cells[sum_col]
            tc = copy.deepcopy(source_tc)
            set_cell_width(tc, wval)
            p = tc.find(w("p"))
            if p is not None:
                set_para_text(p, sum_name)
            row1.append(tc)

        attn_tbl.append(row1)

        # 3. Student rows explicitly constructed by region
        orig_student_cells = orig_student.findall(w("tc"))
        if (
            matrix_binding.student_date_template_cell_col < 0
            or matrix_binding.student_date_template_cell_col >= len(orig_student_cells)
        ):
            raise TemplateError(
                f"Invalid student_date_template_cell_col {matrix_binding.student_date_template_cell_col} "
                f"out of range [0, {len(orig_student_cells)})."
            )
        if matrix_binding.date_columns_start > len(orig_student_cells):
            raise TemplateError(
                f"date_columns_start {matrix_binding.date_columns_start} exceeds student row cell count {len(orig_student_cells)}."
            )
        if (
            matrix_binding.no_col >= len(orig_student_cells)
            or matrix_binding.name_col >= len(orig_student_cells)
            or matrix_binding.id_col >= len(orig_student_cells)
        ):
            raise TemplateError("Lead student column indices exceed student row cell count.")

        att_cell_template = orig_student_cells[matrix_binding.student_date_template_cell_col]

        target_rows = max(matrix_binding.template_student_row_capacity, GENERATOR_MIN_STUDENT_ROWS, len(students))
        for row_idx in range(target_rows):
            name, stnum = students[row_idx] if row_idx < len(students) else ("", "")

            tr = copy.deepcopy(orig_student)
            for tc in tr.findall(w("tc")):
                tr.remove(tc)

            trpr = tr.find(w("trPr"))
            if trpr is None:
                trpr = etree.SubElement(tr, w("trPr"))
            if trpr.find(w("cantSplit")) is None:
                etree.SubElement(trpr, w("cantSplit"))

            # Region 1: Lead / extra columns
            for c in range(matrix_binding.date_columns_start):
                lead_tc = copy.deepcopy(orig_student_cells[c])
                if c == matrix_binding.no_col:
                    set_cell_width(lead_tc, NO_W)
                    p = lead_tc.find(w("p"))
                    if p is not None:
                        set_para_text(p, str(row_idx + 1))
                elif c == matrix_binding.name_col:
                    set_cell_width(lead_tc, NAME_W)
                    tcpr1 = lead_tc.find(w("tcPr"))
                    if tcpr1 is not None:
                        tcmar = tcpr1.find(w("tcMar"))
                        if tcmar is None:
                            tcmar = etree.SubElement(tcpr1, w("tcMar"))
                        left = tcmar.find(w("left"))
                        if left is None:
                            left = etree.SubElement(tcmar, w("left"))
                        left.set(w("w"), "50")
                        left.set(w("type"), "dxa")
                        right = tcmar.find(w("right"))
                        if right is None:
                            right = etree.SubElement(tcmar, w("right"))
                        right.set(w("w"), "50")
                        right.set(w("type"), "dxa")
                    p = lead_tc.find(w("p"))
                    if p is not None:
                        set_para_text(p, name, is_attendance_student=True)
                elif c == matrix_binding.id_col:
                    set_cell_width(lead_tc, STNUM_W)
                    p = lead_tc.find(w("p"))
                    if p is not None:
                        set_para_text(p, stnum)
                else:
                    set_cell_width(lead_tc, 200)
                    p = lead_tc.find(w("p"))
                    if p is not None:
                        set_para_text(p, "")
                tr.append(lead_tc)

            # Region 2: Date / session region
            norm_stnum = re.sub(r"[^A-Z0-9]", "", str(stnum or "").strip().upper())
            row_lec_absences = 0
            row_lab_absences = 0
            row_lates = 0
            row_excused = 0
            row_has_marks = False

            for col_idx in range(n_date_cols):
                tc = copy.deepcopy(att_cell_template)
                set_cell_width(tc, date_w)
                tag = ""
                dt = column_dates[col_idx] if col_idx < len(column_dates) else None
                slot_label = column_slots[col_idx] if col_idx < len(column_slots) else ""
                if dt is not None and calendar_resolver is not None:
                    res = calendar_resolver.resolve_date(dt, class_time_range=slot_label or class_schedule)
                    if not res.is_working_session:
                        tag = res.format_stamp_text() if hasattr(res, "format_stamp_text") else (res.display_tag or "Suspension")
                if tag:
                    if row_idx == 0:
                        _format_merged_column_header_cell(tc, tag, date_w)
                    else:
                        _format_merged_column_continuation_cell(tc)
                else:
                    mark = ""
                    if attendance_records and norm_stnum and dt is not None:
                        iso_d = dt.isoformat()
                        raw_mark = attendance_records.get((norm_stnum, iso_d)) or attendance_records.get((stnum, iso_d)) or ""
                        mark = str(raw_mark).strip().upper()
                        if mark in ("P", "A", "L", "E"):
                            row_has_marks = True
                            if mark == "A":
                                if "LAB" in (slot_label or "").upper():
                                    row_lab_absences += 1
                                else:
                                    row_lec_absences += 1
                            elif mark == "L":
                                row_lates += 1
                            elif mark == "E":
                                row_excused += 1
                        else:
                            mark = ""
                    p = tc.find(w("p"))
                    if p is not None:
                        set_para_text(p, mark)
                        if mark:
                            ppr = p.find(w("pPr"))
                            if ppr is None:
                                ppr = etree.Element(w("pPr"))
                                p.insert(0, ppr)
                            jc = ppr.find(w("jc"))
                            if jc is None:
                                jc = etree.SubElement(ppr, w("jc"))
                            jc.set(w("val"), "center")
                tr.append(tc)

            # Region 3: Summary region
            for sum_name, sum_col, wval in zip(
                matrix_binding.summary_column_names,
                matrix_binding.student_summary_cell_cols,
                summary_widths,
            ):
                if sum_col < 0 or sum_col >= len(orig_student_cells):
                    raise TemplateError(
                        f"Invalid student_summary_cell_cols index {sum_col} out of range [0, {len(orig_student_cells)})."
                    )
                source_tc = orig_student_cells[sum_col]
                tc = copy.deepcopy(source_tc)
                set_cell_width(tc, wval)
                summary_val = ""
                if attendance_records and row_has_marks:
                    sn = (sum_name or "").strip().upper()
                    if sn == "LC" and row_lec_absences > 0:
                        summary_val = str(row_lec_absences)
                    elif sn == "LB" and row_lab_absences > 0:
                        summary_val = str(row_lab_absences)
                    elif sn in ("R", "REMARKS"):
                        parts = []
                        if row_lates > 0:
                            parts.append(f"L:{row_lates}")
                        if row_excused > 0:
                            parts.append(f"E:{row_excused}")
                        summary_val = " ".join(parts)
                p = tc.find(w("p"))
                if p is not None:
                    set_para_text(p, summary_val)
                tr.append(tc)

            attn_tbl.append(tr)

        save_docx(zin, root, output_path)
        logger.info(f"Generated attendance sheet: {output_path}")


# ── Public Compatibility Wrappers ──────────────────────────────────────────

def build_attendance_sheet(
    template_path: str,
    output_path: str,
    course_code_title: str,
    class_schedule: str,
    semester_ay: str,
    room_assignment: str,
    instructor: str,
    months: list,
    year: int,
    weekdays: list,
    students: list,
    start_bound=None,
    end_bound=None,
    recipe: Optional[ValidatedAttendanceTemplateRecipe] = None,
    calendar_resolver=None,
    attendance_records=None,
):
    """
    Public compatibility entrypoint.
    Resolves ValidatedAttendanceTemplateRecipe via TemplateRecipeResolver
    and delegates to AttendanceGenerator.
    """
    if recipe is None:
        from modules.services.template_recipe_service import TemplateRecipeResolver
        recipe = TemplateRecipeResolver.get_instance().resolve(template_path, profile_id="attendance_docx")

    gen = AttendanceGenerator(template_path, recipe)
    gen.generate(
        output_path=output_path,
        course_code_title=course_code_title,
        class_schedule=class_schedule,
        semester_ay=semester_ay,
        room_assignment=room_assignment,
        instructor=instructor,
        months=months,
        year=year,
        weekdays=weekdays,
        students=students,
        start_bound=start_bound,
        end_bound=end_bound,
        calendar_resolver=calendar_resolver,
        attendance_records=attendance_records,
    )


def get_default_template_path(has_lab: bool = False) -> str:
    script_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    template_name = "template lab and lec.docx" if has_lab else "template lec.docx"
    repo_root_template = os.path.join(script_dir, template_name)
    bundled_template = os.path.join(script_dir, "attendance", template_name)
    if os.path.exists(repo_root_template):
        return repo_root_template
    if os.path.exists(bundled_template):
        return bundled_template
    return bundled_template


def generate_attendance_for_month(template_path, output_path, info, students, month, year, class_day, start_bound=None, end_bound=None, calendar_resolver=None, attendance_records=None):
    """
    Wrapper for process_schedule.py / orchestrator to generate a single month attendance sheet.
    info: dict containing course, schedule, semester, room, instructor, subject
    """
    try:
        months = parse_months(month)
    except ValueError:
        months = [1]
        for k, v in MONTHS.items():
            if v.lower() == month.lower():
                months = [k]
                break
                
    schedule_days = []
    for d in class_day.split(","):
        try:
            schedule_days.append(parse_weekday(d.strip()))
        except ValueError:
            pass
    if not schedule_days:
        schedule_days = [0]
    year_int = int(year)
    
    try:
        build_attendance_sheet(
            template_path=template_path,
            output_path=output_path,
            course_code_title=f"{info.get('course', '')} - {info.get('subject', '')}",
            class_schedule=info.get('schedule', ''),
            semester_ay=info.get('semester', ''),
            room_assignment=info.get('room', ''),
            instructor=info.get('instructor', ''),
            months=months,
            year=year_int,
            weekdays=schedule_days,
            students=students,
            start_bound=start_bound,
            end_bound=end_bound,
            calendar_resolver=calendar_resolver,
            attendance_records=attendance_records,
        )
        return "generated"
    except EmptyDateError:
        return "skipped_empty"


def prompt(label: str, default: str = "") -> str:
    if default:
        val = input(f"  {label} [{default}]: ").strip()
        return val if val else default
    while True:
        val = input(f"  {label}: ").strip()
        if val: return val
        print("    (required — please enter a value)")


def main():
    parser = argparse.ArgumentParser(description="CvSU Attendance Sheet Generator")
    parser.add_argument("--csv", help="Path to student list (.xlsx or .csv)")
    parser.add_argument("--template", default=get_default_template_path(),
        help="Path to template .docx")
    args = parser.parse_args()

    print("\n╔══════════════════════════════════════════════════════╗")
    print("║   CvSU CLASS ATTENDANCE SHEET GENERATOR              ║")
    print("║   Cavite State University — VPAA-QF-09               ║")
    print("╚══════════════════════════════════════════════════════╝\n")

    course    = prompt("Course Code and Title",
                       "DCIT25 - DATA STRUCTURES AND ALGORITHMS")
    schedule  = prompt("Class Schedule",
                       "07:00AM-09:00AM, 01:00PM-03:00PM / Thurs, Fri")
    semester_term = prompt("Semester (1st/2nd)", "2nd")
    room      = prompt("Room Assignment",
                       "LAB: CCL 204, LEC: ITC 404")
    instructor= prompt("Name of Instructor", "DAN JOSEPH ORTEGA")

    while True:
        try:
            months = parse_months(prompt("Month (e.g. February, Feb-Mar, 2-3)", "February"))
            break
        except ValueError as e:
            print(f"    ⚠  {e}")

    year = int(prompt("Year", "2026"))
    sem_ay = build_semester_label(semester_term, year)

    schedule_days = parse_schedule_days(schedule)
    if not schedule_days:
        schedule_days = [day_idx for day_idx, _ in build_schedule_meetings(schedule) if day_idx is not None]
    if schedule_days:
        wd_names = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]
        print(f"  (Detected class day(s): {', '.join(wd_names[d] for d in schedule_days)})")
    else:
        auto_wd = extract_weekday_from_schedule(schedule)
        wd_names = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]
        if auto_wd is not None:
            print(f"  (Auto-detected class day: {wd_names[auto_wd]})")
            wd_raw = input(f"  Class day [{wd_names[auto_wd]}]: ").strip()
            schedule_days = [auto_wd if not wd_raw else parse_weekday(wd_raw)]
        else:
            schedule_days = [parse_weekday(prompt("Class day (Mon/Tue/Wed/Thu/Fri/Sat/Sun)"))]

    student_file = args.csv
    if not student_file:
        print()
        while True:
            student_file = input("  Student list file (.xlsx or .csv): ").strip().strip('"').strip("'")
            if not student_file:
                print("    (required)")
                continue
            if not os.path.exists(student_file):
                print(f"    ⚠  File not found: {student_file!r}")
                continue
            break

    students = load_students(student_file)
    print(f"  ✔  Loaded {len(students)} students from {student_file}")

    script_dir = os.path.dirname(os.path.abspath(__file__))
    if len(months) > 1:
        default_folder = os.path.join(script_dir, "attendance_output")
        folder_raw = input(f"\n  Output folder [{default_folder}]: ").strip().strip('"').strip("'")
        out_folder = folder_raw if folder_raw else default_folder
    else:
        out_folder = script_dir
    os.makedirs(out_folder, exist_ok=True)

    print()
    for m in months:
        dates = get_class_dates_for_weekdays([m], year, schedule_days)
        print(f"  📅  {MONTHS[m]} {year}: {len(dates)} class date(s)")
        for d in dates:
            print(f"       {d.strftime('%B %d, %Y (%A)')}")

    print(f"\n  👥  Students: {len(students)}")
    files_to_gen = []
    for m in months:
        fname = f"{MONTHS[m]}_{year}_ATTENDANCE.docx"
        fpath = os.path.join(out_folder, fname)
        print(f"  📄  {fpath}")
        files_to_gen.append((m, fpath))

    confirm = input("\n  Generate? [Y/n]: ").strip().lower()
    if confirm in ("n", "no"):
        print("  Cancelled.")
        sys.exit(0)

    template = args.template
    if not os.path.exists(template):
        print(f"\n  ⚠  Template not found at: {template}")
        alt = input("  Enter path to template .docx: ").strip().strip('"').strip("'")
        if not alt or not os.path.exists(alt):
            print("  Template not found. Exiting.")
            sys.exit(1)
        template = alt

    print()
    for m, fpath in files_to_gen:
        build_attendance_sheet(
            template_path     = template,
            output_path       = fpath,
            course_code_title = course,
            class_schedule    = schedule,
            semester_ay       = sem_ay,
            room_assignment   = room,
            instructor        = instructor,
            months            = [m],
            year              = year,
            weekdays          = schedule_days,
            students          = students,
        )

    print(f"\n[DONE] All {len(files_to_gen)} file(s) generated in: {out_folder}\n")


if __name__ == "__main__":
    main()
