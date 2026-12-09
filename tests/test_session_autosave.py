"""
TDD tests for Automatic Session Save-State & Graceful Startup Auto-Restore:
- ParserConfigManager.save_last_session() / get_last_session()
- _last_session.json excluded from list_workspaces()
- Corrupt JSON recovery (returns None without crashing)
- ScriptAPI.save_last_session() / load_last_session() missing-file pruning & UNC rejection
"""

import os
import json
import pytest

from modules.common.config_manager import ParserConfigManager
from executable_test.api import ScriptAPI


def test_config_manager_saves_and_loads_last_session_and_hides_from_list(tmp_path):
    mgr = ParserConfigManager(config_dir=str(tmp_path))
    sched = tmp_path / "schedule.xlsx"
    sched.write_bytes(b"fake")
    roster = tmp_path / "roster.csv"
    roster.write_text("Name,Student number\nDELA CRUZ JUAN,2026-10001\n", encoding="utf-8")

    saved = mgr.save_last_session(
        {
            "active_workspace_id": "ws_sem1",
            "active_workspace_name": "1st Sem 2026",
            "schedule_path": str(sched),
            "rosters": [str(roster)],
            "roster_configs": {"roster.csv": {"name_col": 0, "id_col": 1}},
            "output_dir": str(tmp_path / "out"),
            "engines": {"attendance": True, "ceit": False, "grades": True},
            "active_stage": 3,
            "last_attendance_section_key": "BSCS 1-4|202612040",
        }
    )
    assert saved["status"] == "success"
    assert saved["session"]["active_workspace_id"] == "ws_sem1"
    assert saved["session"]["last_attendance_section_key"] == "BSCS 1-4|202612040"

    # Must NOT appear in list_workspaces()
    assert mgr.list_workspaces() == []

    loaded = mgr.get_last_session()
    assert loaded is not None
    assert loaded["schedule_path"] == str(sched)
    assert loaded["rosters"] == [str(roster)]
    assert loaded["active_stage"] == 3
    assert loaded["engines"] == {"attendance": True, "ceit": False, "grades": True}


def test_config_manager_recovers_gracefully_from_corrupt_last_session(tmp_path):
    mgr = ParserConfigManager(config_dir=str(tmp_path))
    ws_dir = mgr.get_workspaces_dir()
    os.makedirs(ws_dir, exist_ok=True)
    with open(os.path.join(ws_dir, "_last_session.json"), "w", encoding="utf-8") as f:
        f.write("{corrupt json!!")

    assert mgr.get_last_session() is None


def test_script_api_load_last_session_prunes_missing_and_unc_paths(tmp_path, monkeypatch):
    import sys
    import modules.common.config_manager  # ensure loaded

    cm_mod = sys.modules["modules.common.config_manager"]
    mgr = ParserConfigManager(config_dir=str(tmp_path))
    monkeypatch.setattr(cm_mod, "config_manager", mgr)

    existing_roster = tmp_path / "valid_roster.csv"
    existing_roster.write_text("Name,Student number\nSANTOS MARIA,2026-10002\n", encoding="utf-8")
    missing_sched = str(tmp_path / "deleted_schedule.xlsx")
    missing_roster = str(tmp_path / "deleted_roster.csv")
    unc_roster = r"\\attacker\share\evil.csv"

    api = ScriptAPI()
    save_res = api.save_last_session(
        {
            "schedule_path": missing_sched,
            "rosters": [str(existing_roster), missing_roster, unc_roster],
            "output_dir": str(tmp_path / "out"),
            "engines": {"attendance": True, "ceit": True, "grades": False},
            "active_stage": 2,
            "last_attendance_section_key": "BSCS 1-4|202612040",
        }
    )
    assert save_res["status"] == "success"

    # Fresh ScriptAPI simulating app restart
    api2 = ScriptAPI()
    load_res = api2.load_last_session()
    assert load_res["status"] == "success"
    assert load_res["has_session"] is True
    session = load_res["session"]

    # Missing schedule and missing/UNC rosters must be pruned gracefully
    assert session["schedule_path"] == ""
    assert session["rosters"] == [str(existing_roster)]
    assert api2.rosters == [str(existing_roster)]
    assert missing_sched in load_res["missing_files"]
    assert missing_roster in load_res["missing_files"]
    assert unc_roster not in session["rosters"]
    assert session["last_attendance_section_key"] == "BSCS 1-4|202612040"
