"""
Cross-System Contract Parity Tests (SYS-01 / SYS-02):
Verifies Desktop generator outputs, Attendance Apps Script manifest scopes,
and Grade Portal OOXML / SW version contracts remain aligned.
"""

import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_attendance_appsscript_has_explicit_least_privilege_scopes():
    manifest = os.path.join(ROOT, "apps_script", "attendance", "appsscript.json")
    with open(manifest, "r", encoding="utf-8") as f:
        data = json.load(f)
    scopes = data.get("oauthScopes")
    assert isinstance(scopes, list) and len(scopes) >= 2, "Attendance appsscript.json must declare explicit oauthScopes"
    assert "https://www.googleapis.com/auth/spreadsheets.currentonly" in scopes
    assert "https://www.googleapis.com/auth/drive" not in scopes, "Attendance backend must not request full Drive scope"


def test_attendance_code_gs_hashes_pin_and_upserts_duplicates():
    src_path = os.path.join(ROOT, "apps_script", "attendance", "Code.gs")
    with open(src_path, "r", encoding="utf-8") as f:
        src = f.read()
    assert "hashUsherPin_" in src
    assert "USHER_PIN_HASH" in src
    assert "appendAuditLog_" in src
    assert "updatedExisting" in src
    assert "VALID_CLASS_MODES" in src
    assert '"LAB_ONLY"' in src


def test_grade_portal_ooxml_exports_and_version_format():
    ooxml_path = os.path.join(ROOT, "docs", "grades", "ooxml-browser.js")
    with open(ooxml_path, "r", encoding="utf-8") as f:
        ooxml = f.read()
    for fn in ("parseGradesXlsx", "parseAttendanceDocx", "stampDocx", "detectDocxColumnHoliday"):
        assert fn in ooxml, f"Missing expected OoxmlBrowser contract function: {fn}"

    cfg_path = os.path.join(ROOT, "apps_script", "grades", "00_Config.js")
    with open(cfg_path, "r", encoding="utf-8") as f:
        cfg = f.read()
    m_api = re.search(r"APP_VERSION:\s*'(\d+\.\d+\.\d+)'", cfg)
    assert m_api, "00_Config.js must declare semver APP_VERSION"

    sw_path = os.path.join(ROOT, "docs", "grades", "sw.js")
    with open(sw_path, "r", encoding="utf-8") as f:
        sw = f.read()
    m_sw = re.search(r"SHELL_CACHE\s*=\s*'cvsu-grade-portal-shell-v(\d+\.\d+\.\d+)'", sw)
    assert m_sw, "docs/grades/sw.js must declare semver SHELL_CACHE"
    # Shell patch may lead APP_VERSION on static-only fixes, but major.minor must match
    api_mm = ".".join(m_api.group(1).split(".")[:2])
    sw_mm = ".".join(m_sw.group(1).split(".")[:2])
    assert api_mm == sw_mm, f"Major.minor drift between APP_VERSION ({m_api.group(1)}) and SHELL_CACHE ({m_sw.group(1)})"


def test_ci_guards_verify_output_and_clasp_configs():
    ci_path = os.path.join(ROOT, ".github", "workflows", "ci.yml")
    with open(ci_path, "r", encoding="utf-8") as f:
        ci = f.read()
    assert "verify_output/" in ci
    assert "code-gs.test.js" in ci
    assert "attendance" in ci
