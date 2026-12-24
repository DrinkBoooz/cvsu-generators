import os
import hashlib
import tempfile
import unittest
import openpyxl

from grade_generator import GradeGenerator
from modules.services.template_recipe_service import TemplateRecipeResolver
from modules.models.recipe import ValidatedTemplateRecipe

class GradeGeneratorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        cls.templates_dir = os.path.join(cls.repo_dir, "templates")
        cls.resolver = TemplateRecipeResolver.get_instance()
        cls.l_template = os.path.join(cls.templates_dir, "GRADING_LECTURE_TEMPLATE.xlsx")
        cls.ll_template = os.path.join(cls.templates_dir, "GRADING_LECTURE_LAB_TEMPLATE.xlsx")
        cls.l_recipe = cls.resolver.resolve(cls.l_template, "grade_sheet_xlsx")
        cls.ll_recipe = cls.resolver.resolve(cls.ll_template, "grade_sheet_xlsx")
        cls.generator = GradeGenerator(cls.l_template, cls.l_recipe)
        cls.generator_ll = GradeGenerator(cls.ll_template, cls.ll_recipe)
        
        # Original hashes of root reference files
        cls.ll_root = os.path.join(cls.repo_dir, "Lecture and Lab.xlsx")
        cls.l_root = os.path.join(cls.repo_dir, "Lecture only.xlsx")
        with open(cls.ll_root, "rb") as f:
            cls.ll_root_hash = hashlib.sha256(f.read()).hexdigest()
        with open(cls.l_root, "rb") as f:
            cls.l_root_hash = hashlib.sha256(f.read()).hexdigest()

    def test_construction_guard_requires_validated_recipe(self):
        """Verify GradeGenerator strictly requires a ValidatedTemplateRecipe instance."""
        with self.assertRaises(TypeError):
            GradeGenerator(self.l_template, None)
        with self.assertRaises(TypeError):
            GradeGenerator(self.templates_dir, "not_a_recipe")

    def test_parse_subject(self):
        code, title = self.generator._parse_subject("DCIT 21A - INTRODUCTION TO COMPUTING")
        self.assertEqual(code, "DCIT 21A")
        self.assertEqual(title, "INTRODUCTION TO COMPUTING")

        # Unicode en-dash
        code_en, title_en = self.generator._parse_subject("ITEC 50 – WEB SYSTEMS AND TECHNOLOGY")
        self.assertEqual(code_en, "ITEC 50")
        self.assertEqual(title_en, "WEB SYSTEMS AND TECHNOLOGY")

        # Unicode em-dash
        code_em, title_em = self.generator._parse_subject("COSC 101 — ADVANCED DATABASE")
        self.assertEqual(code_em, "COSC 101")
        self.assertEqual(title_em, "ADVANCED DATABASE")

        code2, title2 = self.generator._parse_subject("COSC 111A-C S ELECTIVE 3 (IOT)")
        self.assertEqual(code2, "COSC 111A")
        self.assertEqual(title2, "C S ELECTIVE 3 (IOT)")

        code3, title3 = self.generator._parse_subject("CVSU 101")
        self.assertEqual(code3, "CVSU 101")
        self.assertEqual(title3, "")

    def test_parse_semester_and_year(self):
        sem, yr = self.generator._parse_semester_and_year("FIRST SEMESTER, AY 2026 - 2027")
        self.assertEqual(sem, "1st Semester")
        self.assertEqual(yr, "2026-2027")

        sem2, yr2 = self.generator._parse_semester_and_year("SECOND SEMESTER, SY 2025 - 2026")
        self.assertEqual(sem2, "2nd Semester")
        self.assertEqual(yr2, "2025-2026")

        sem3, yr3 = self.generator._parse_semester_and_year("1st Semester / 2026-2027")
        self.assertEqual(sem3, "1st Semester")
        self.assertEqual(yr3, "2026-2027")

    def test_normalize_course_section(self):
        self.assertEqual(self.generator._normalize_course_section("BSCS1-4"), "BSCS 1-4")
        self.assertEqual(self.generator._normalize_course_section("BSCS 1-4"), "BSCS 1-4")
        self.assertEqual(self.generator._normalize_course_section("BSIT1-1"), "BSIT 1-1")

    def test_generate_lecture_only(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_lecture.xlsx")
            info = {
                "instructor": "DAN JOSEPH A. ORTEGA",
                "course": "BSCS 1-4",
                "sched": "202612040",
                "subject": "DCIT 21A - INTRODUCTION TO COMPUTING",
                "semester": "FIRST SEMESTER, AY 2026 - 2027",
                "time": "Mon: 07:00AM-09:00AM / LEC: CL2",
                "has_lab": False
            }
            # Test with list of tuples
            students = [
                ("ARCA, BRENCH LORENZ L.", "261014253"),
                ("BERNAL, RUTHERFORD Q.", "261013992"),
            ]
            success = self.generator.generate(info, students, out_path)
            self.assertTrue(success)
            self.assertTrue(os.path.exists(out_path))

            wb = openpyxl.load_workbook(out_path, data_only=False)
            ws_lec = wb["Lecture"]
            self.assertEqual(ws_lec["C1"].value, 202612040)
            self.assertEqual(ws_lec["M1"].value, "BSCS 1-4")
            self.assertEqual(ws_lec["C2"].value, "DCIT 21A")
            self.assertEqual(ws_lec["M2"].value, "1st Semester")
            self.assertEqual(ws_lec["C3"].value, "INTRODUCTION TO COMPUTING")
            self.assertEqual(ws_lec["M3"].value, "2026-2027")
            self.assertEqual(ws_lec["M4"].value, "DAN JOSEPH A. ORTEGA")

            # Student 1 starts at row 11 in Lecture Only
            self.assertEqual(ws_lec.cell(11, 1).value, 1)
            self.assertEqual(ws_lec.cell(11, 2).value, "ARCA, BRENCH LORENZ L.")
            self.assertEqual(ws_lec.cell(11, 3).value, 261014253)

            # Student 2 at row 12
            self.assertEqual(ws_lec.cell(12, 1).value, 2)
            self.assertEqual(ws_lec.cell(12, 2).value, "BERNAL, RUTHERFORD Q.")

            # Row 13 should be blank for name and number
            self.assertIsNone(ws_lec.cell(13, 2).value)
            self.assertIsNone(ws_lec.cell(13, 3).value)

            # Grading Sheet checks (2 students -> 38 excess rows pruned, footer shifted up by 38)
            ws_grd = wb["Grading Sheet"]
            self.assertEqual(ws_grd["A18"].value, "=Lecture!B11")
            self.assertEqual(ws_grd["B18"].value, "=Lecture!C11")
            self.assertEqual(ws_grd["C18"].value, '=IF(OR(B18="",B18=0),"",Lecture!CA11)')
            self.assertEqual(ws_grd["D22"].value, "=UPPER(Lecture!M4)")
            self.assertEqual(ws_grd["A39"].value, "PROF. CHARLOTTE B. CARANDANG")

    def test_generate_lecture_and_lab(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_lecture_lab.xlsx")
            info = {
                "instructor": "DAN JOSEPH A. ORTEGA",
                "course": "BSCS 4-2",
                "sched": "202612736",
                "subject": "COSC 111A - C S ELECTIVE 3 (INTERNET OF THINGS)",
                "semester": "FIRST SEMESTER, AY 2026 - 2027",
                "time": "Tue: 09:00AM-11:00AM / LAB: CCL 303; Wed: 07:00AM-10:30AM / LEC: HOURS",
                "has_lab": True
            }
            # Test with list of dicts
            students = [
                {"student_name": "ACASIO, ARRON M.", "student_number": "202300022"},
                {"student_name": "AMBROCIO, EMMAN S.", "student_number": "202300348"},
            ]
            gen = GradeGenerator.for_class(self.templates_dir, info)
            success = gen.generate(info, students, out_path)
            self.assertTrue(success)
            self.assertTrue(os.path.exists(out_path))

            wb = openpyxl.load_workbook(out_path, data_only=False)
            ws_lec = wb["Lecture"]
            self.assertEqual(ws_lec["C1"].value, 202612736)
            self.assertEqual(ws_lec["M1"].value, "BSCS 4-2")
            self.assertEqual(ws_lec["C2"].value, "COSC 111A")
            self.assertEqual(ws_lec["M2"].value, "1st Semester")
            self.assertEqual(ws_lec["C3"].value, "C S ELECTIVE 3 (INTERNET OF THINGS)")
            self.assertEqual(ws_lec["M3"].value, "2026-2027")
            self.assertEqual(ws_lec["M4"].value, "DAN JOSEPH A. ORTEGA")
            self.assertEqual(ws_lec["BI57"].value, "DAN JOSEPH A. ORTEGA")

            # Student 1 starts at row 12 in Lecture and Lab
            self.assertEqual(ws_lec.cell(12, 1).value, 1)
            self.assertEqual(ws_lec.cell(12, 2).value, "ACASIO, ARRON M.")
            self.assertEqual(ws_lec.cell(12, 3).value, 202300022)

            # Laboratory Sheet
            ws_lab = wb["Laboratory"]
            self.assertEqual(ws_lab.cell(12, 1).value, 1)
            self.assertEqual(ws_lab.cell(12, 2).value, "=Lecture!B12")
            self.assertEqual(ws_lab.cell(12, 3).value, "=Lecture!C12")
            self.assertEqual(ws_lab["AO59"].value, "DAN JOSEPH A. ORTEGA")

            # Consolidated Sheet
            ws_con = wb["Consolidated"]
            self.assertEqual(ws_con.cell(10, 1).value, 1)
            self.assertEqual(ws_con.cell(10, 2).value, "=Lecture!B12")
            self.assertEqual(ws_con.cell(10, 3).value, "=Lecture!C12")
            self.assertEqual(ws_con["J56"].value, "DAN JOSEPH A. ORTEGA")

            # Grading Sheet (2 students -> 38 excess rows pruned, footer shifted up by 38)
            ws_grd = wb["Grading Sheet"]
            self.assertEqual(ws_grd["A18"].value, "=Lecture!B12")
            self.assertEqual(ws_grd["B18"].value, "=Lecture!C12")
            self.assertEqual(ws_grd["C18"].value, '=IF(OR(B18="",B18=0),"",Consolidated!V10)')
            self.assertEqual(ws_grd["C19"].value, '=IF(OR(B19="",B19=0),"",Consolidated!V11)')
            self.assertEqual(ws_grd["D22"].value, "=UPPER(Lecture!M4)")
            self.assertEqual(ws_grd["A39"].value, "PROF. CHARLOTTE B. CARANDANG")

    def test_detect_classes(self):
        import glob
        import process_schedule
        sched_path = os.path.join(self.repo_dir, "dev", "1st sem 25-26.xls")
        rosters = glob.glob(os.path.join(self.repo_dir, "schedules", "*.xlsx"))
        detected = process_schedule.detect_classes(sched_path, rosters)
        self.assertEqual(len(detected), len(rosters))
        
        # Check specific classes
        lookup = {d["course_sec"]: d for d in detected}
        
        # BSCS4-2 has both LAB and LEC in ORTEGA_SCHEDULE
        if "BSCS4-2" in lookup:
            self.assertEqual(lookup["BSCS4-2"]["detected_type"], "lecture_lab")
            self.assertTrue(lookup["BSCS4-2"]["has_lab"])
            
        # BSCS1-4 has only LEC
        if "BSCS1-4" in lookup:
            self.assertEqual(lookup["BSCS1-4"]["detected_type"], "lecture_only")
            self.assertFalse(lookup["BSCS1-4"]["has_lab"])

    def test_subject_type_override(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_override.xlsx")
            info = {
                "instructor": "DAN JOSEPH A. ORTEGA",
                "course": "BSCS 1-4",
                "sched": "202612040",
                "subject": "DCIT 21A",
                "semester": "1st Semester / 2026-2027",
                "time": "SEE SCHEDULE",
                "subject_type": "lecture_lab"  # User override from lecture_only to lecture_lab
            }
            students = [("TEST STUDENT", "123456")]
            gen = GradeGenerator.for_class(self.templates_dir, info)
            success = gen.generate(info, students, out_path)
            self.assertTrue(success)
            wb = openpyxl.load_workbook(out_path)
            # When forced to lecture_lab, it must contain Laboratory sheet
            self.assertIn("Laboratory", wb.sheetnames)
            self.assertIn("Consolidated", wb.sheetnames)

    def test_clamp_max_students_overflow(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_overflow.xlsx")
            info = {
                "instructor": "DAN JOSEPH A. ORTEGA",
                "course": "BSCS 4-2",
                "sched": "202612736",
                "subject": "COSC 111A - C S ELECTIVE 3 (IOT)",
                "semester": "FIRST SEMESTER, AY 2026 - 2027",
                "time": "Tue: 09:00AM-11:00AM / LAB: CCL 303; Wed: 07:00AM-10:30AM / LEC: HOURS",
                "has_lab": True
            }
            # 45 students (exceeds max capacity of 40)
            students = [
                {"student_name": f"STUDENT {i:02d}", "student_number": f"2026000{i:02d}"}
                for i in range(1, 46)
            ]
            gen = GradeGenerator.for_class(self.templates_dir, info)
            success = gen.generate(info, students, out_path)
            self.assertTrue(success)

            wb = openpyxl.load_workbook(out_path, data_only=False)
            ws_lec = wb["Lecture"]
            # Student 1 is at row 12
            self.assertEqual(ws_lec.cell(12, 2).value, "STUDENT 01")
            # Student 40 is at row 51
            self.assertEqual(ws_lec.cell(51, 2).value, "STUDENT 40")
            # Student 41 (row 52) must NOT be written - row 52 remains None
            self.assertIsNone(ws_lec.cell(52, 2).value)
            self.assertIsNone(ws_lec.cell(52, 3).value)

    def test_clamp_max_students_overflow_lecture_only(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_overflow_lec.xlsx")
            info = {
                "instructor": "DAN JOSEPH A. ORTEGA",
                "course": "BSCS 1-4",
                "sched": "202612040",
                "subject": "DCIT 21A - INTRODUCTION TO COMPUTING",
                "semester": "FIRST SEMESTER, AY 2026 - 2027",
                "time": "Mon: 07:00AM-09:00AM / LEC: CL2",
                "has_lab": False
            }
            # 65 students (exceeds lecture only max capacity of 40)
            students = [
                {"student_name": f"STUDENT {i:02d}", "student_number": f"2026000{i:02d}"}
                for i in range(1, 66)
            ]
            success = self.generator.generate(info, students, out_path)
            self.assertTrue(success)

            wb = openpyxl.load_workbook(out_path, data_only=False)
            ws_lec = wb["Lecture"]
            # Student 1 is at row 11 in Lecture Only
            self.assertEqual(ws_lec.cell(11, 2).value, "STUDENT 01")
            # Student 40 is at row 50
            self.assertEqual(ws_lec.cell(50, 2).value, "STUDENT 40")
            # Student 41 (row 51) must NOT be written - row 51 remains None
            self.assertIsNone(ws_lec.cell(51, 2).value)
            self.assertIsNone(ws_lec.cell(51, 3).value)

    def test_metadata_formula_injection_sanitization(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_injection.xlsx")
            info = {
                "instructor": "=CMD|' /C calc'!A0",
                "course": "+BSCS 1-4",
                "sched": "-202612040",
                "subject": "@DCIT 21A - INTRODUCTION TO COMPUTING",
                "semester": "=FIRST SEMESTER, AY 2026 - 2027",
                "time": "Mon: 07:00AM-09:00AM / LEC: CL2",
                "has_lab": False
            }
            students = [("=DDE('cmd';'calc')", "+261014253")]
            success = self.generator.generate(info, students, out_path)
            self.assertTrue(success)

            wb = openpyxl.load_workbook(out_path, data_only=False)
            ws_lec = wb["Lecture"]
            # Metadata fields must be prefixed with single quote
            self.assertTrue(str(ws_lec["M4"].value).startswith("'="))
            self.assertTrue(str(ws_lec["M1"].value).startswith("'+"))
            self.assertTrue(str(ws_lec["C1"].value).startswith("'-"))
            self.assertTrue(str(ws_lec["C2"].value).startswith("'@"))
            # Student fields must be prefixed with single quote
            self.assertTrue(str(ws_lec.cell(11, 2).value).startswith("'="))

    def test_root_files_remain_untouched(self):
        with open(self.ll_root, "rb") as f:
            current_ll_hash = hashlib.sha256(f.read()).hexdigest()
        with open(self.l_root, "rb") as f:
            current_l_hash = hashlib.sha256(f.read()).hexdigest()

        self.assertEqual(current_ll_hash, self.ll_root_hash, "Lecture and Lab.xlsx was modified!")
        self.assertEqual(current_l_hash, self.l_root_hash, "Lecture only.xlsx was modified!")

    def _assert_lecture_lab_formula_spec(self, wb, expected_active_count: int):
        """Strict specification audit for Lecture+Lab formulas (F-01..F-05, G-01..G-03)."""
        ws_l = wb["Lecture"]
        ws_b = wb["Laboratory"]
        ws_c = wb["Consolidated"]
        ws_g = wb["Grading Sheet"]

        # F-01 & F-02: Lecture formulas on all 40 rows (rows 12..51), zero hardcoded 0s or AP+AN double-count
        for r in range(12, 52):
            self.assertEqual(ws_l[f"F{r}"].value, f"=IF(E{r}>$E$11,$E$11,E{r})/$E$11*10")
            self.assertEqual(ws_l[f"S{r}"].value, f"=IF(SUM(I{r}:R{r})>$S$11,$S$11,SUM(I{r}:R{r}))")
            self.assertEqual(ws_l[f"T{r}"].value, f"=S{r}/$S$11*15")
            self.assertEqual(ws_l[f"AE{r}"].value, f"=IF(SUM(U{r}:AD{r})>$AE$11,$AE$11,SUM(U{r}:AD{r}))")
            self.assertEqual(ws_l[f"AF{r}"].value, f"=AE{r}/$AE$11*25")
            aq = ws_l[f"AQ{r}"].value
            self.assertNotIn("+AN", str(aq))
            self.assertEqual(aq, f"=IF(AP{r}>$AP$11,$AP$11,AP{r})/$AP$11*10")

        # F-04: Laboratory!Q must include column G (SUM(G{r}:P{r})) matching Q11
        self.assertEqual(ws_b["Q11"].value, "=SUM(G11:P11)")
        for r in range(12, 52):
            self.assertEqual(
                ws_b[f"Q{r}"].value,
                f"=IF(SUM(G{r}:P{r})>$Q$11,$Q$11,SUM(G{r}:P{r}))",
            )

        # F-03 & F-05 & G-03: Consolidated 1-to-1 alignment (Row 10+i -> Lecture Row 12+i) and VLOOKUP guard
        for idx in range(40):
            cr = 10 + idx
            lr = 12 + idx
            self.assertEqual(ws_c[f"D{cr}"].value, f"=Lecture!AM{lr}")
            self.assertEqual(ws_c[f"E{cr}"].value, f"=Lecture!AQ{lr}")
            self.assertEqual(ws_c[f"F{cr}"].value, f"=Lecture!BD{lr}")
            self.assertEqual(ws_c[f"G{cr}"].value, f"=Lecture!BQ{lr}")
            self.assertEqual(ws_c[f"H{cr}"].value, f"=Lecture!AH{lr}")
            self.assertEqual(ws_c[f"I{cr}"].value, f"=Lecture!BS{lr}")
            self.assertEqual(
                ws_c[f"V{cr}"].value,
                f'=IF(OR(B{cr}="",B{cr}=0),"",IF(U{cr}<>"",VLOOKUP(U{cr},\'Transmutation Table\'!$A$3:$C$13,3),""))',
            )

        # G-01, G-02, G-03: Grading Sheet active rows, Summary COUNTIF/COUNTIFS, and D73 SUM excluding header
        gs_rows = [
            r for r in range(18, ws_g.max_row + 1)
            if isinstance(ws_g.cell(r, 2).value, str) and ws_g.cell(r, 2).value.startswith("=Lecture!C")
        ]
        self.assertEqual(len(gs_rows), expected_active_count)
        first_g, last_g = gs_rows[0], gs_rows[-1]
        expected_range = f"C{first_g}:C{last_g}"
        shift = 40 - expected_active_count

        for idx, gr in enumerate(gs_rows):
            self.assertEqual(ws_g[f"A{gr}"].value, f"=Lecture!B{12 + idx}")
            self.assertEqual(ws_g[f"B{gr}"].value, f"=Lecture!C{12 + idx}")
            self.assertEqual(ws_g[f"C{gr}"].value, f'=IF(OR(B{gr}="",B{gr}=0),"",Consolidated!V{10 + idx})')

        # Nothing Follows immediately after last active student row
        self.assertIn("Nothing Follows", str(ws_g.cell(last_g + 1, 1).value))
        self.assertEqual(ws_g[f"D{60 - shift}"].value, "=UPPER(Lecture!M4)")

        # Summary COUNTIF/COUNTIFS ranges must match C18:C{last_g} and D{73-shift} must exclude header D{65-shift}
        import re as _re
        found_countifs = 0
        for r in range(last_g + 1, ws_g.max_row + 1):
            f = ws_g.cell(r, 2).value
            if isinstance(f, str) and "COUNTIF" in f:
                found_countifs += 1
                ranges = _re.findall(r"C\d+:C\d+", f)
                self.assertTrue(ranges)
                for rng in ranges:
                    self.assertEqual(rng, expected_range)
        self.assertEqual(found_countifs, 7)

        total_row = 73 - shift
        self.assertEqual(ws_g[f"B{total_row}"].value, f"=SUM(B{66 - shift}:C{72 - shift})")
        self.assertEqual(ws_g[f"D{total_row}"].value, f"=SUM(D{66 - shift}:E{72 - shift})")

    def test_lecture_lab_formula_integrity_specification(self):
        """Verify template and freshly generated 30-student & 39-student Lecture+Lab workbooks pass full formula spec."""
        wb_tpl = openpyxl.load_workbook(self.ll_template, data_only=False)
        self._assert_lecture_lab_formula_spec(wb_tpl, expected_active_count=40)
        wb_tpl.close()

        for count in (30, 39):
            with tempfile.TemporaryDirectory() as tmpdir:
                out_path = os.path.join(tmpdir, f"ll_{count}.xlsx")
                info = {
                    "instructor": "DAN JOSEPH A. ORTEGA",
                    "course": "BSCS 3-1",
                    "sched": "202612736",
                    "subject": "COSC 111A - C S ELECTIVE 3",
                    "semester": "FIRST SEMESTER, AY 2026 - 2027",
                    "time": "Tue: 09:00AM-11:00AM / LAB: CCL 303",
                    "has_lab": True,
                }
                students = [(f"STUDENT, TEST {i:02d}", f"2026000{i:02d}") for i in range(1, count + 1)]
                self.assertTrue(self.generator_ll.generate(info, students, out_path))
                wb = openpyxl.load_workbook(out_path, data_only=False)
                self._assert_lecture_lab_formula_spec(wb, expected_active_count=count)
                wb.close()

    def test_lecture_only_grading_sheet_pruning_and_summary(self):
        """Verify Lecture-only 30-student workbook prunes excess Grading Sheet rows and excludes D65 header from SUM."""
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "lec_30.xlsx")
            info = {
                "instructor": "DAN JOSEPH A. ORTEGA",
                "course": "BSCS 1-4",
                "sched": "202612040",
                "subject": "DCIT 21A - INTRODUCTION TO COMPUTING",
                "semester": "FIRST SEMESTER, AY 2026 - 2027",
                "time": "Mon: 07:00AM-09:00AM / LEC: CL2",
                "has_lab": False,
            }
            students = [(f"STUDENT, TEST {i:02d}", f"2026000{i:02d}") for i in range(1, 31)]
            self.assertTrue(self.generator.generate(info, students, out_path))
            wb = openpyxl.load_workbook(out_path, data_only=False)
            ws_g = wb["Grading Sheet"]
            gs_rows = [
                r for r in range(18, ws_g.max_row + 1)
                if isinstance(ws_g.cell(r, 2).value, str) and ws_g.cell(r, 2).value.startswith("=Lecture!C")
            ]
            self.assertEqual(len(gs_rows), 30)
            self.assertEqual(gs_rows[-1], 47)
            self.assertIn("Nothing Follows", str(ws_g["A48"].value))
            self.assertEqual(ws_g["B56"].value, '=COUNTIF(C18:C47,"<1.76")')
            self.assertEqual(ws_g["B63"].value, "=SUM(B56:C62)")
            self.assertEqual(ws_g["D63"].value, "=SUM(D56:E62)")
            wb.close()


if __name__ == "__main__":
    unittest.main()
