"""
Integrity & Protocol Parity Tests for CvSU Generators Self-Contained
Google Apps Script Backend (apps_script/) and GitHub Pages Offline-First Portal (docs/).

Verifies:
1. All required Apps Script and GitHub Pages portal files exist.
2. Zero external CDN dependencies in docs/ (100% self-hosted offline-first).
3. Classroom P/A/L/E + LEC/LAB protocol (no 3-stage event Check-In/Mid-Event/Check-Out).
4. Valid JavaScript syntax via `node -c` when Node.js is available.
"""

import json
import os
import re
import shutil
import subprocess
import pytest

WORKSPACE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APPS_SCRIPT_DIR = os.path.join(WORKSPACE_DIR, "apps_script", "attendance")
GRADES_APPS_SCRIPT_DIR = os.path.join(WORKSPACE_DIR, "apps_script", "grades")
DOCS_DIR = os.path.join(WORKSPACE_DIR, "docs")
GRADES_DOCS_DIR = os.path.join(DOCS_DIR, "grades")


def test_apps_script_and_docs_files_exist():
    required_files = [
        os.path.join(APPS_SCRIPT_DIR, "Code.gs"),
        os.path.join(APPS_SCRIPT_DIR, "appsscript.json"),
        os.path.join(APPS_SCRIPT_DIR, "SETUP_GUIDE.md"),
        os.path.join(DOCS_DIR, "index.html"),
        os.path.join(DOCS_DIR, "pass.html"),
        os.path.join(DOCS_DIR, "common.js"),
        os.path.join(DOCS_DIR, "config.js"),
        os.path.join(DOCS_DIR, "scanner.js"),
        os.path.join(DOCS_DIR, "pass.js"),
        os.path.join(DOCS_DIR, "styles.css"),
        os.path.join(DOCS_DIR, "sw.js"),
        os.path.join(DOCS_DIR, "vendor", "html5-qrcode.min.js"),
        os.path.join(DOCS_DIR, "vendor", "qr-encoder.js"),
        os.path.join(GRADES_APPS_SCRIPT_DIR, "00_Config.js"),
        os.path.join(GRADES_APPS_SCRIPT_DIR, "appsscript.json"),
        os.path.join(GRADES_DOCS_DIR, "index.html"),
        os.path.join(GRADES_DOCS_DIR, "styles.css"),
        os.path.join(GRADES_DOCS_DIR, "sw.js"),
        os.path.join(GRADES_DOCS_DIR, "manifest.json"),
    ]
    missing = [p for p in required_files if not os.path.exists(p)]
    assert not missing, f"Missing required Apps Script / GitHub Pages files: {missing}"


def test_appsscript_manifest_is_valid_json():
    manifest_path = os.path.join(APPS_SCRIPT_DIR, "appsscript.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    assert data.get("runtimeVersion") == "V8"
    assert data.get("webapp", {}).get("executeAs") == "USER_DEPLOYING"
    assert data.get("webapp", {}).get("access") == "ANYONE_ANONYMOUS"


def test_code_gs_implements_classroom_pale_lec_lab_protocol():
    code_path = os.path.join(APPS_SCRIPT_DIR, "Code.gs")
    with open(code_path, "r", encoding="utf-8") as f:
        src = f.read()

    # Must support required doPost actions
    for action in ("ping", "login", "snapshot", "scan", "manualScan", "scanBatch", "lookupPass"):
        assert f'"{action}"' in src, f"Code.gs missing doPost action: {action}"

    # Must support classroom P/A/L/E marks and LEC/LAB session types
    assert "LEC" in src and "LAB" in src, "Code.gs must support LEC and LAB session types"
    for mark in ('"P"', '"A"', '"L"', '"E"'):
        assert mark in src, f"Code.gs missing P/A/L/E mark: {mark}"

    # Must NOT be a 3-stage campus event checkpoint system
    assert "Mid-Event" not in src, "Classroom Code.gs should not use 3-stage Mid-Event checkpoints"

    # Batch handler must write via single setValues() RPC rather than N+1 appendRow() loop
    assert (".setValues(rowsToAppend)" in src or ".setValues(newRows)" in src), "recordClassroomBatch_ must batch-write rows via setValues()"


def test_docs_portal_is_zero_cdn_and_offline_first():
    cdn_re = re.compile(r"https?://(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|jsdelivr\.net)", re.I)
    for fname in ("index.html", "pass.html", "common.js", "scanner.js", "pass.js", "sw.js", "styles.css"):
        fpath = os.path.join(DOCS_DIR, fname)
        with open(fpath, "r", encoding="utf-8") as f:
            content = f.read()
        assert not cdn_re.search(content), f"External CDN reference found in docs/{fname}"

    # Service worker must cache the core shell and vendored QR libraries
    with open(os.path.join(DOCS_DIR, "sw.js"), "r", encoding="utf-8") as f:
        sw = f.read()
    for asset in ("index.html", "pass.html", "scanner.js", "pass.js", "html5-qrcode.min.js", "qr-encoder.js"):
        assert asset in sw, f"docs/sw.js must precache {asset} for offline-first use"


def test_docs_and_code_gs_js_syntax():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js not installed")

    js_files = [
        os.path.join(DOCS_DIR, "config.js"),
        os.path.join(DOCS_DIR, "common.js"),
        os.path.join(DOCS_DIR, "scanner.js"),
        os.path.join(DOCS_DIR, "pass.js"),
        os.path.join(DOCS_DIR, "sw.js"),
    ]
    for jf in js_files:
        res = subprocess.run([node, "-c", jf], capture_output=True, text=True)
        assert res.returncode == 0, f"JS syntax error in {jf}: {res.stderr}"

    # Validate Code.gs syntax by checking via node --check on a temp copy or stdin
    with open(os.path.join(APPS_SCRIPT_DIR, "Code.gs"), "r", encoding="utf-8") as f:
        gs_src = f.read()
    res = subprocess.run(
        [node, "-e", "new Function(require('fs').readFileSync(0,'utf8'))"],
        input=gs_src,
        capture_output=True,
        text=True,
    )
    assert res.returncode == 0, f"Syntax error in apps_script/Code.gs: {res.stderr}"
