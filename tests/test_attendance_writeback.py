"""
TDD tests for P/A/L/E attendance writeback into official CvSU .docx attendance sheets.
Verifies:
1. When attendance_records is provided, student date cells contain exact P/A/L/E marks.
2. Summary columns (LC/LB/R) reflect absence / late / excused tallies when marks exist.
3. When attendance_records is None, cells remain blank (100% backwards-compatible).
"""

import os
from modules.common.docx_utils import load_docx, w, get_full_text
from modules.generators.attendance_gen import (
    build_attendance_sheet,
    generate_attendance_for_month,
    get_default_template_path,
)


def _extract_student_row_texts(docx_path: str, student_name_substr: str):
    zin, root, body = load_docx(docx_path)
    try:
        tables = body.findall(w("tbl"))
        # Matrix table is the larger table with student rows
        for tbl in tables:
            for tr in tbl.findall(w("tr")):
                cells = [get_full_text(tc).strip() for tc in tr.findall(w("tc"))]
                if any(student_name_substr in c for c in cells):
                    return cells
        return []
    finally:
        zin.close()


def test_attendance_docx_populates_pale_marks_and_summary(tmp_path):
    template_path = get_default_template_path(has_lab=False)
    assert os.path.exists(template_path), f"Template missing: {template_path}"

    out_path = str(tmp_path / "BSCS_1-4_ATTENDANCE_August.docx")
    students = [
        ("DELA CRUZ, JUAN", "2026-10001"),
        ("SANTOS, MARIA", "2026-10002"),
    ]
    # August 2026 Mondays: Aug 3, Aug 10, Aug 17, Aug 24, Aug 31
    attendance_records = {
        ("202610001", "2026-08-03"): "P",
        ("202610001", "2026-08-10"): "L",
        ("202610001", "2026-08-17"): "A",
        ("202610001", "2026-08-24"): "E",
        ("202610002", "2026-08-03"): "P",
        ("202610002", "2026-08-10"): "P",
    }

    status = generate_attendance_for_month(
        template_path=template_path,
        output_path=out_path,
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
        attendance_records=attendance_records,
    )
    assert status == "generated"
    assert os.path.exists(out_path)

    juan_cells = _extract_student_row_texts(out_path, "DELA CRUZ, JUAN")
    assert "P" in juan_cells
    assert "L" in juan_cells
    assert "A" in juan_cells
    assert "E" in juan_cells
    # Summary should reflect 1 absence (LC = "1")
    assert "1" in juan_cells[-3:]

    maria_cells = _extract_student_row_texts(out_path, "SANTOS, MARIA")
    assert maria_cells.count("P") == 2


def test_attendance_docx_without_records_remains_blank(tmp_path):
    template_path = get_default_template_path(has_lab=False)
    out_path = str(tmp_path / "BSCS_1-4_BLANK_August.docx")
    build_attendance_sheet(
        template_path=template_path,
        output_path=out_path,
        course_code_title="BSCS 1-4 - DCIT 21",
        class_schedule="M: 7:00-10:00AM",
        semester_ay="1st Semester / 2026-2027",
        room_assignment="CL 201",
        instructor="DAN JOSEPH A. ORTEGA",
        months=[8],
        year=2026,
        weekdays=[0],
        students=[("DELA CRUZ, JUAN", "2026-10001")],
    )
    juan_cells = _extract_student_row_texts(out_path, "DELA CRUZ, JUAN")
    # Lead cells are [No, Name, StNum]; all date & summary cells after index 2 should be blank
    assert all(c == "" for c in juan_cells[3:])
