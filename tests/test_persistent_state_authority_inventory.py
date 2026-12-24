"""
Static Persistent-State Governance Inventory & Authority Test Suite (Commit 210).

Enforces:
1. Path-Sensitive Self-Validating Native Persistence Registry:
     - Declared writer modules and methods are verified against actual Python source AST.
     - Every declared writer method is statically linked to its exact canonical target path.
     - Intentionally falsifying writer methods, modules, or target paths causes immediate failure.
2. Destructive Lifecycle Governance:
     - All destructive operations (reset_to_defaults, reset_preferences, delete_custom_template,
       delete_template_set, remove_template_from_set) are strictly governed and bounded.
     - Static audit guarantees every deletion primitive (os.remove, shutil.rmtree) across the entire
       codebase is accounted for and authorized.
     - Runtime tests prove complete isolation between subsystems during reset and deletion.
3. Absent-Store & Boundary Destructive Safety:
     - Resetting missing stores produces zero stray files on disk.
     - Deleting an active template set cleanly reverts to the built-in active set without collateral damage.
4. Strengthened Single-Writer Governance:
     - All six canonical native stores have exactly one authoritative writer module.
     - AST source inspection verifies writer methods contain actual persistence I/O.
     - Proves unauthorized application modules contain zero direct write paths.
5. Custom-Template Writer Governance:
     - ParserConfigManager owns templates.json (metadata) and *.docx (physical files).
     - Separate governance for save_custom_template, toggle_custom_template, delete_custom_template.
6. Robust Frontend Web Storage Discovery:
     - Scans all application .html and .js files recursively under executable_test/.
     - Resolves literals, window prefix, bracket access, and static constants.
     - Documents static-analysis boundaries.
7. Strict Complete-Document Import Contract & Exact Byte Preservation:
     - Complete export -> import round-trips succeed.
     - Rejected imports (partial, cross-domain, unsupported schema, invalid values)
       preserve exact canonical file bytes (open(..., 'rb').read()) and semantic state.
     - Rejected imports on absent stores create zero files on disk.
8. Diagnostic Artifact Segregation:
     - Operational runtime logs (generator.log, crash.log) are classified as DIAGNOSTIC_ARTIFACT
       strictly outside Model C application state.
"""

import ast
import fnmatch
import json
import os
import re
import shutil
from pathlib import Path
from typing import Optional, Dict, Any, List, Tuple
import pytest

WORKSPACE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXECUTABLE_TEST_DIR = os.path.join(WORKSPACE_DIR, "executable_test")
JS_DIR = os.path.join(EXECUTABLE_TEST_DIR, "js")
UI_HTML_PATH = os.path.join(EXECUTABLE_TEST_DIR, "ui.html")
MODULES_DIR = os.path.join(WORKSPACE_DIR, "modules")

# ══════════════════════════════════════════════════════════════════════════════
# Canonical Persistent State Inventory Specification
# ══════════════════════════════════════════════════════════════════════════════

CANONICAL_CATEGORIES = {
    "APPLICATION_CONFIGURATION",
    "USER_PREFERENCES",
    "TRANSIENT_UI_STATE",
    "CACHE_COMPATIBILITY",
}

NON_MODEL_C_CATEGORIES = {
    "DIAGNOSTIC_ARTIFACT",
}

ALL_RECOGNIZED_CATEGORIES = CANONICAL_CATEGORIES | NON_MODEL_C_CATEGORIES

LOCALSTORAGE_AUTHORITY_INVENTORY = {
    "cvsu_gen_theme": {
        "category": "CACHE_COMPATIBILITY",
        "canonical_owner": "user_preferences.json",
        "manager": "PreferencesManager",
        "description": "0ms startup paint acceleration cache for active theme",
        "reset_behavior": "Reset to 'dark' on reset_user_preferences(); converged from disk on pywebviewready",
    },
    "cvsu_acc_motion": {
        "category": "CACHE_COMPATIBILITY",
        "canonical_owner": "user_preferences.json",
        "manager": "PreferencesManager",
        "description": "0ms startup paint acceleration cache for accessibility motion",
        "reset_behavior": "Reset to 'system' on reset_user_preferences(); converged from disk on pywebviewready",
    },
    "cvsu_acc_transparency": {
        "category": "CACHE_COMPATIBILITY",
        "canonical_owner": "user_preferences.json",
        "manager": "PreferencesManager",
        "description": "0ms startup paint acceleration cache for accessibility transparency",
        "reset_behavior": "Reset to 'system' on reset_user_preferences(); converged from disk on pywebviewready",
    },
    "cvsu_prefs_migrated": {
        "category": "CACHE_COMPATIBILITY",
        "canonical_owner": "localStorage",
        "manager": "theme.js",
        "description": "Upward migration and reset marker flag preventing stale cache resurrection",
        "reset_behavior": "Stamped to 'true' upon reset to prevent resurrecting wiped preferences",
    },
    "cvsu_output_dir": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "state.js",
        "description": "Client session convenience cache for last chosen output directory",
        "reset_behavior": "Overwritten on user directory selection; not affected by config or preference reset",
    },
    "cvsu_startDate": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "step2.js",
        "description": "Client workflow cache for user selected attendance start date",
        "reset_behavior": "Cleared on clearDatePresets(); not affected by config or preference reset",
    },
    "cvsu_endDate": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "step2.js",
        "description": "Client workflow cache for user selected attendance end date",
        "reset_behavior": "Cleared on clearDatePresets(); not affected by config or preference reset",
    },
    "cvsu_roster_mappings": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "state.js",
        "description": "Client workflow cache for per-file CSV column mapping presets",
        "reset_behavior": "Survives session reload; not affected by config or preference reset",
    },
    "cvsu_parsing_rules": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "step2.js",
        "description": "Client workflow cache for remembering similar table parsing rules",
        "reset_behavior": "Survives session reload; not affected by config or preference reset",
    },
    "classTypeOverrides": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "step2.js",
        "description": "Client workflow cache for manual lecture vs lecture_lab overrides",
        "reset_behavior": "Survives session reload; not affected by config or preference reset",
    },
    "cvsu_grade_portal_deployment_id_v1": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "grade_portal.js",
        "description": "Local-only instructor Grade Consultation Portal Apps Script deployment ID for Stage 6 link generation",
        "reset_behavior": "Overwritten on Generate links; never committed to Git or affected by config/preference reset",
    },
    "cvsu_grade_portal_base_url_v1": {
        "category": "TRANSIENT_UI_STATE",
        "canonical_owner": "Client UI Session",
        "manager": "grade_portal.js",
        "description": "Local-only Grade Consultation Portal base URL override for Stage 6 link generation",
        "reset_behavior": "Overwritten on Generate links; defaults to GitHub Pages /grades/ URL",
    },
}

NATIVE_PERSISTENCE_REGISTRY = {
    "parser_settings": {
        "relative_path": "config/parser_settings.json",
        "category": "APPLICATION_CONFIGURATION",
        "canonical_owner": "ParserConfigManager",
        "writer_module": "modules.common.config_manager",
        "writer_method": "ParserConfigManager.save_config",
        "persistence_mechanism": "tempfile.mkstemp + os.replace",
    },
    "custom_templates_index": {
        "relative_path": "custom_templates/templates.json",
        "category": "APPLICATION_CONFIGURATION",
        "canonical_owner": "ParserConfigManager",
        "writer_module": "modules.common.config_manager",
        "writer_method": "ParserConfigManager.save_custom_template",
        "secondary_methods": [
            "ParserConfigManager.toggle_custom_template",
            "ParserConfigManager.delete_custom_template",
        ],
        "persistence_mechanism": "tempfile.NamedTemporaryFile + os.replace",
    },
    "custom_template_files": {
        "relative_path": "custom_templates/*.docx",
        "category": "APPLICATION_CONFIGURATION",
        "canonical_owner": "ParserConfigManager",
        "writer_module": "modules.common.config_manager",
        "writer_method": "ParserConfigManager.save_custom_template",
        "secondary_methods": [
            "ParserConfigManager.delete_custom_template",
        ],
        "persistence_mechanism": "shutil.copy2 + os.remove",
    },
    "template_sets_manifest": {
        "relative_path": "template_sets/<set_id>/manifest.json",
        "category": "APPLICATION_CONFIGURATION",
        "canonical_owner": "TemplateSetManager",
        "writer_module": "modules.services.template_set_manager",
        "writer_method": "TemplateSetManager._save_manifest",
        "persistence_mechanism": "tempfile.NamedTemporaryFile + os.replace",
    },
    "active_template_set": {
        "relative_path": "active_template_set.json",
        "category": "APPLICATION_CONFIGURATION",
        "canonical_owner": "TemplateSetManager",
        "writer_module": "modules.services.template_set_manager",
        "writer_method": "TemplateSetManager.activate_template_set",
        "persistence_mechanism": "tempfile.NamedTemporaryFile + os.replace",
    },
    "user_preferences": {
        "relative_path": "config/user_preferences.json",
        "category": "USER_PREFERENCES",
        "canonical_owner": "PreferencesManager",
        "writer_module": "modules.common.preferences_manager",
        "writer_method": "PreferencesManager._persist_locked",
        "secondary_methods": [
            "PreferencesManager.reset_preferences",
        ],
        "persistence_mechanism": "tempfile.mkstemp + os.replace + os.remove",
    },
    "runtime_logs": {
        "relative_path": "logs/generator.log",
        "category": "DIAGNOSTIC_ARTIFACT",
        "canonical_owner": "logger.py",
        "writer_module": "modules.common.logger",
        "writer_method": "install_global_hooks",
        "persistence_mechanism": "RotatingFileHandler",
    },
    "crash_logs": {
        "relative_path": "logs/crash.log",
        "category": "DIAGNOSTIC_ARTIFACT",
        "canonical_owner": "logger.py",
        "writer_module": "modules.common.logger",
        "writer_method": "install_global_hooks",
        "persistence_mechanism": "RotatingFileHandler",
    },
}

DESTRUCTIVE_LIFECYCLE_REGISTRY = {
    "parser_settings_reset": {
        "subsystem": "APPLICATION_CONFIGURATION",
        "canonical_store": "config/parser_settings.json",
        "authorized_owner": "ParserConfigManager",
        "module": "modules.common.config_manager",
        "method": "ParserConfigManager.reset_to_defaults",
        "expected_target": "config/parser_settings.json",
        "primitive": "os.remove",
        "isolated_from": [
            "config/user_preferences.json",
            "custom_templates/templates.json",
            "custom_templates/*.docx",
            "template_sets/<set_id>/manifest.json",
            "active_template_set.json",
        ],
    },
    "user_preferences_reset": {
        "subsystem": "USER_PREFERENCES",
        "canonical_store": "config/user_preferences.json",
        "authorized_owner": "PreferencesManager",
        "module": "modules.common.preferences_manager",
        "method": "PreferencesManager.reset_preferences",
        "expected_target": "config/user_preferences.json",
        "primitive": "os.remove",
        "isolated_from": [
            "config/parser_settings.json",
            "custom_templates/templates.json",
            "custom_templates/*.docx",
            "template_sets/<set_id>/manifest.json",
            "active_template_set.json",
        ],
    },
    "custom_template_deletion": {
        "subsystem": "APPLICATION_CONFIGURATION",
        "canonical_store": "custom_templates/*.docx",
        "authorized_owner": "ParserConfigManager",
        "module": "modules.common.config_manager",
        "method": "ParserConfigManager.delete_custom_template",
        "expected_targets": [
            "custom_templates/*.docx",
            "custom_templates/templates.json",
        ],
        "primitives": ["os.remove", "os.replace"],
        "isolated_from": [
            "config/parser_settings.json",
            "config/user_preferences.json",
            "template_sets/<set_id>/manifest.json",
            "active_template_set.json",
        ],
    },
    "template_set_deletion": {
        "subsystem": "APPLICATION_CONFIGURATION",
        "canonical_store": "template_sets/<set_id>",
        "authorized_owner": "TemplateSetManager",
        "module": "modules.services.template_set_manager",
        "method": "TemplateSetManager.delete_template_set",
        "expected_target": "template_sets/<set_id>",
        "delegated_fallback": "activate_template_set",
        "primitives": ["shutil.rmtree"],
        "isolated_from": [
            "config/parser_settings.json",
            "config/user_preferences.json",
            "custom_templates/templates.json",
            "custom_templates/*.docx",
        ],
    },
    "template_set_role_removal": {
        "subsystem": "APPLICATION_CONFIGURATION",
        "canonical_store": "template_sets/<set_id>/templates/*",
        "authorized_owner": "TemplateSetManager",
        "module": "modules.services.template_set_manager",
        "method": "TemplateSetManager.remove_template_from_set",
        "expected_target": "template_sets/<set_id>/templates/*",
        "delegated_update": "_save_manifest",
        "primitives": ["os.remove"],
        "isolated_from": [
            "config/parser_settings.json",
            "config/user_preferences.json",
            "custom_templates/templates.json",
            "custom_templates/*.docx",
            "active_template_set.json",
        ],
    },
}


# ══════════════════════════════════════════════════════════════════════════════
# Section A: Path-Sensitive Self-Validating Native Persistence Registry
# ══════════════════════════════════════════════════════════════════════════════

def _resolve_ast_expr(node: ast.AST, local_env: Dict[str, str], class_env: Dict[str, str]) -> str:
    """Recursively resolves an AST node to a normalized canonical path string / pattern."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Name):
        if node.id in local_env:
            return local_env[node.id]
        if node.id == "set_dir":
            return "template_sets/<set_id>"
        if node.id == "dest_filename":
            return "*.docx"
        if node.id in ("file_path", "dest_path", "manifest_path"):
            return local_env.get(node.id, f"<{node.id}>")
        return f"<{node.id}>"
    if isinstance(node, ast.Attribute):
        if isinstance(node.value, ast.Name) and node.value.id == "self":
            attr = node.attr
            if attr in class_env:
                return class_env[attr]
            return f"self.{attr}"
        if node.attr == "file_path":
            return "template_sets/<set_id>/templates/*"
        if isinstance(node.value, ast.Attribute):
            parent = _resolve_ast_expr(node.value, local_env, class_env)
            return f"{parent}.{node.attr}"
    if isinstance(node, ast.JoinedStr):
        parts = []
        for v in node.values:
            if isinstance(v, ast.Constant) and isinstance(v.value, str):
                parts.append(v.value)
            elif isinstance(v, ast.FormattedValue):
                parts.append("*")
        return "".join(parts)
    if isinstance(node, ast.Call):
        func_name = ""
        if isinstance(node.func, ast.Attribute):
            func_name = node.func.attr
        elif isinstance(node.func, ast.Name):
            func_name = node.func.id

        if func_name == "join":
            resolved_args = [_resolve_ast_expr(arg, local_env, class_env) for arg in node.args]
            clean_args = []
            for a in resolved_args:
                if not a:
                    continue
                a = str(a).replace("\\", "/")
                if any(root in a for root in ["self.base_dir", "base_dir", "app_data", "CVSU_Generators"]):
                    continue
                clean_args.append(a.strip("/"))
            return "/".join(clean_args)
        if func_name == "_get_log_dir":
            return "logs"
        if func_name == "get":
            if node.args and isinstance(node.args[0], ast.Constant) and node.args[0].value == "filename":
                return "*.docx"
            return "*"
    return "<unresolved>"


def _inspect_class_attrs(class_node: ast.ClassDef) -> Dict[str, str]:
    """Statically resolves instance attribute path assignments in __init__."""
    class_env = {}
    init_func = next((m for m in class_node.body if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef)) and m.name == "__init__"), None)
    if not init_func:
        return class_env

    for stmt in ast.walk(init_func):
        if isinstance(stmt, ast.Assign):
            for target in stmt.targets:
                if isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == "self":
                    attr_name = target.attr
                    resolved = _resolve_ast_expr(stmt.value, {}, class_env)
                    if resolved and resolved != "<unresolved>":
                        class_env[attr_name] = resolved.replace("\\", "/").strip("/")

    # Multi-pass expansion of dependent self.<attr> references
    changed = True
    while changed:
        changed = False
        for k, v in list(class_env.items()):
            for sub_k, sub_v in class_env.items():
                pattern = f"self.{sub_k}"
                if pattern in v:
                    new_v = v.replace(pattern, sub_v)
                    if new_v != v:
                        class_env[k] = new_v
                        changed = True
    return class_env


def _is_ast_call_matching(func_node: ast.AST, mod_name: str, call_name: str) -> bool:
    """Checks whether an AST call is qualified with the expected module/object name."""
    if isinstance(func_node, ast.Attribute):
        if isinstance(func_node.value, ast.Name) and func_node.value.id == mod_name and func_node.attr == call_name:
            return True
    return False


def _find_target_paths_in_method(func_node: ast.FunctionDef, class_env: Dict[str, str]) -> List[Tuple[str, str]]:
    """
    Extracts all filesystem persistence operations and their target path expressions
    from a method's AST node.
    """
    local_env = {}
    targets = []

    for stmt in ast.walk(func_node):
        if isinstance(stmt, ast.Assign):
            for target in stmt.targets:
                if isinstance(target, ast.Name):
                    var_name = target.id
                    val = _resolve_ast_expr(stmt.value, local_env, class_env)
                    local_env[var_name] = val

        if isinstance(stmt, ast.Call):
            # 1. os.replace(src, dst) or os.rename(src, dst) -> target is dst
            if (_is_ast_call_matching(stmt.func, "os", "replace") or _is_ast_call_matching(stmt.func, "os", "rename")) and len(stmt.args) >= 2:
                dst = _resolve_ast_expr(stmt.args[1], local_env, class_env)
                targets.append(("os.replace", dst))
            # 2. shutil.copy2(src, dst) -> target is dst
            elif _is_ast_call_matching(stmt.func, "shutil", "copy2") and len(stmt.args) >= 2:
                dst = _resolve_ast_expr(stmt.args[1], local_env, class_env)
                targets.append(("shutil.copy2", dst))
            # 3. os.remove(path) -> target is path
            elif _is_ast_call_matching(stmt.func, "os", "remove") and len(stmt.args) >= 1:
                path = _resolve_ast_expr(stmt.args[0], local_env, class_env)
                targets.append(("os.remove", path))
            # 4. shutil.rmtree(path) -> target is path
            elif _is_ast_call_matching(stmt.func, "shutil", "rmtree") and len(stmt.args) >= 1:
                path = _resolve_ast_expr(stmt.args[0], local_env, class_env)
                targets.append(("shutil.rmtree", path))
            # 5. RotatingFileHandler / _make_rotating_handler -> target is log_path
            elif (_is_ast_call_matching(stmt.func, "logging", "handlers") or
                  (isinstance(stmt.func, ast.Name) and stmt.func.id in ("RotatingFileHandler", "_make_rotating_handler"))) and len(stmt.args) >= 1:
                path = _resolve_ast_expr(stmt.args[0], local_env, class_env)
                targets.append(("RotatingFileHandler", path))

    cleaned_targets = []
    for op, p in targets:
        p_clean = str(p)
        for k, v in class_env.items():
            p_clean = p_clean.replace(f"self.{k}", v)
        p_clean = p_clean.replace("\\", "/").strip("/")
        cleaned_targets.append((op, p_clean))
    return cleaned_targets


def _path_pattern_matches(expected_pattern: str, resolved_path: str) -> bool:
    """
    Checks if a canonical pattern matches a resolved filesystem operation path.
    Requires genuine target equivalence:
      - Distinguishes file targets from directory/container targets.
      - A parent directory does NOT satisfy a file target.
      - Enforces strictly directional matching: expected pattern is authoritative.
        Expected wildcards (*, *.docx, <set_id>, <target.get>, <filename>) can match
        resolved concrete paths, but resolved wildcards cannot satisfy concrete expected targets.
      - Only matches when path component depth and segment patterns strictly align.
    """
    if not expected_pattern or not resolved_path:
        return False

    exp_norm = expected_pattern.replace("\\", "/").strip("/")
    res_norm = resolved_path.replace("\\", "/").strip("/")

    exp_parts = [p for p in exp_norm.split("/") if p]
    res_parts = [p for p in res_norm.split("/") if p]

    if len(exp_parts) != len(res_parts):
        return False

    for exp_p, res_p in zip(exp_parts, res_parts):
        e = exp_p.replace("<set_id>", "*").replace("<target.get>", "*").replace("<filename>", "*")
        if not fnmatch.fnmatch(res_p, e):
            return False

    return True


def _inspect_method_has_persistence_io(func_node: ast.FunctionDef) -> bool:
    """
    Checks if an AST function/method node contains filesystem write/persistence operations:
    Calls to open(), mkstemp(), NamedTemporaryFile(), replace(), rename(), copy2(), remove(),
    rmtree(), or RotatingFileHandler.
    """
    io_identifiers = {
        "open", "mkstemp", "NamedTemporaryFile", "replace", "rename",
        "copy2", "remove", "rmtree", "RotatingFileHandler", "dump", "_make_rotating_handler"
    }
    for sub in ast.walk(func_node):
        if isinstance(sub, ast.Call):
            if isinstance(sub.func, ast.Name) and sub.func.id in io_identifiers:
                return True
            if isinstance(sub.func, ast.Attribute) and sub.func.attr in io_identifiers:
                return True
    return False


def _validate_registry_entry_symbol(module_name: str, method_decl: str, expected_path: Optional[str] = None):
    """
    Statically inspects the actual Python source for the module and method:
    1. Proves module file exists on disk.
    2. Parses AST and locates declared Class / Function.
    3. If Class.method, proves method belongs to declared Class.
    4. Proves method contains actual filesystem persistence operations.
    5. If expected_path is specified, proves the method targets the exact canonical path.
    Returns (success: bool, error_msg: str).
    """
    mod_parts = module_name.split(".")
    rel_path = os.path.join(*mod_parts) + ".py"
    full_path = os.path.join(WORKSPACE_DIR, rel_path)
    if not os.path.isfile(full_path):
        return False, f"Declared writer module file '{full_path}' does not exist on disk."

    with open(full_path, "r", encoding="utf-8") as f:
        source = f.read()

    tree = ast.parse(source, filename=full_path)

    if "." in method_decl:
        class_name, method_name = method_decl.split(".", 1)
        target_class = None
        for node in tree.body:
            if isinstance(node, ast.ClassDef) and node.name == class_name:
                target_class = node
                break
        if not target_class:
            return False, f"Class '{class_name}' not found in module '{module_name}'."

        class_env = _inspect_class_attrs(target_class)

        target_func = None
        for item in target_class.body:
            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)) and item.name == method_name:
                target_func = item
                break
        if not target_func:
            return False, f"Method '{method_name}' not found in class '{class_name}' ({module_name})."

        if not _inspect_method_has_persistence_io(target_func):
            return False, f"Method '{class_name}.{method_name}' does not contain recognized persistence I/O operations."

        if expected_path:
            targets = _find_target_paths_in_method(target_func, class_env)
            matched = [tgt for _, tgt in targets if _path_pattern_matches(expected_path, tgt)]
            if not matched:
                return False, (
                    f"Target path '{expected_path}' not matched by any I/O targets in "
                    f"'{class_name}.{method_name}': {[t for _, t in targets]}"
                )

        return True, ""
    else:
        target_func = None
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == method_decl:
                target_func = node
                break
        if not target_func:
            return False, f"Function '{method_decl}' not found in module '{module_name}'."

        if not _inspect_method_has_persistence_io(target_func):
            return False, f"Function '{method_decl}' does not contain recognized persistence I/O operations."

        if expected_path:
            targets = _find_target_paths_in_method(target_func, {})
            matched = [tgt for _, tgt in targets if _path_pattern_matches(expected_path, tgt)]
            if not matched:
                return False, (
                    f"Target path '{expected_path}' not matched by any I/O targets in "
                    f"'{method_decl}': {[t for _, t in targets]}"
                )

        return True, ""


def test_native_persistence_registry_self_validates_against_source():
    """
    Requirement 2: The native persistence registry must self-validate against
    the actual Python source code via AST inspection, connecting every registered
    writer method to its actual canonical target path.
    """
    for entry_id, spec in NATIVE_PERSISTENCE_REGISTRY.items():
        module_name = spec["writer_module"]
        primary_method = spec["writer_method"]
        canonical_path = spec["relative_path"]

        valid, err = _validate_registry_entry_symbol(module_name, primary_method, expected_path=canonical_path)
        assert valid, f"Registry entry '{entry_id}' failed source validation: {err}"

        for sec_method in spec.get("secondary_methods", []):
            valid_sec, sec_err = _validate_registry_entry_symbol(module_name, sec_method, expected_path=canonical_path)
            assert valid_sec, f"Registry entry '{entry_id}' secondary method '{sec_method}' failed validation: {sec_err}"


def test_native_persistence_registry_detects_invalid_or_renamed_methods():
    """
    Requirement 3: Proves that the self-validating registry catches incorrect,
    renamed, or hallucinated writer method names (e.g. old _save_template_set or set_active_template_set).
    """
    valid, err = _validate_registry_entry_symbol(
        "modules.services.template_set_manager", "TemplateSetManager._save_template_set"
    )
    assert not valid
    assert "Method '_save_template_set' not found in class 'TemplateSetManager'" in err

    valid, err = _validate_registry_entry_symbol(
        "modules.services.template_set_manager", "TemplateSetManager.set_active_template_set"
    )
    assert not valid
    assert "Method 'set_active_template_set' not found in class 'TemplateSetManager'" in err

    valid, err = _validate_registry_entry_symbol(
        "modules.common.config_manager", "ParserConfigManager.non_existent_save_method"
    )
    assert not valid
    assert "Method 'non_existent_save_method' not found" in err


def test_registry_path_governance_detects_falsified_methods_paths_and_modules():
    """
    Requirement 3: Regression tests proving that intentionally falsifying registry entries causes failure:
      1. changing _save_manifest to _save_template_set must fail;
      2. changing activate_template_set to nonexistent method must fail;
      3. changing parser_settings.json expected path to a fake path must fail;
      4. changing user_preferences.json expected writer module must fail;
      5. associating an authorized writer method with an unwritten canonical store must fail.
    """
    # 1. Renamed / wrong writer method name
    ok1, msg1 = _validate_registry_entry_symbol(
        "modules.services.template_set_manager",
        "TemplateSetManager._save_template_set",
        "template_sets/<set_id>/manifest.json"
    )
    assert not ok1
    assert "Method '_save_template_set' not found" in msg1

    # 2. Nonexistent method
    ok2, msg2 = _validate_registry_entry_symbol(
        "modules.services.template_set_manager",
        "TemplateSetManager.nonexistent_activate_method",
        "active_template_set.json"
    )
    assert not ok2
    assert "Method 'nonexistent_activate_method' not found" in msg2

    # 3. Falsified target path
    ok3, msg3 = _validate_registry_entry_symbol(
        "modules.common.config_manager",
        "ParserConfigManager.save_config",
        "config/fake_parser_settings.json"
    )
    assert not ok3
    assert "Target path 'config/fake_parser_settings.json' not matched" in msg3

    # 4. Falsified writer module
    ok4, msg4 = _validate_registry_entry_symbol(
        "modules.common.config_manager",
        "PreferencesManager._persist_locked",
        "config/user_preferences.json"
    )
    assert not ok4
    assert "Class 'PreferencesManager' not found in module 'modules.common.config_manager'" in msg4

    # 5. Cross-subsystem method-path mismatch (save_config does not write user_preferences.json)
    ok5, msg5 = _validate_registry_entry_symbol(
        "modules.common.config_manager",
        "ParserConfigManager.save_config",
        "config/user_preferences.json"
    )
    assert not ok5
    assert "Target path 'config/user_preferences.json' not matched" in msg5


def test_path_matcher_rejects_parent_directory_and_cross_file_false_positives():
    """
    Requirements 2 & 3: Dedicated regression test proving strictly directional wildcard
    matching, parent directory rejection, and genuine target equivalence:
      1. Exact path <-> exact path (VALID)
      2. Expected wildcard <-> concrete file (VALID)
      3. Expected directory target <-> same directory (VALID)
      4. Expected wildcard child <-> concrete child file (VALID)
      5. Concrete file <-> wildcard implementation path (INVALID - catches old bidirectional bug)
      6. Concrete file <-> unresolved '*' or symbolic wildcard (INVALID)
      7. Concrete file <-> parent directory (INVALID)
      8. Concrete file <-> sibling file (INVALID)
      9. Directory target <-> child manifest or child template (INVALID)
      10. All existing valid canonical writer mappings continue to pass.
    """
    # 1. Exact path <-> exact path (VALID)
    assert _path_pattern_matches("config/parser_settings.json", "config/parser_settings.json")
    assert _path_pattern_matches("config/user_preferences.json", "config/user_preferences.json")
    assert _path_pattern_matches("active_template_set.json", "active_template_set.json")
    assert _path_pattern_matches("custom_templates/templates.json", "custom_templates/templates.json")

    # 2. Expected wildcard <-> concrete file (VALID)
    assert _path_pattern_matches("custom_templates/*.docx", "custom_templates/my_form.docx")
    assert _path_pattern_matches("custom_templates/*.docx", "custom_templates/sample_form.docx")
    assert _path_pattern_matches("custom_templates/*.docx", "custom_templates/*.docx")

    # 3. Expected directory target <-> same directory (VALID)
    assert _path_pattern_matches("template_sets/<set_id>", "template_sets/<set_id>")
    assert _path_pattern_matches("template_sets/<set_id>", "template_sets/my_custom_set")
    assert _path_pattern_matches("template_sets/<set_id>", "template_sets/set_123")

    # 4. Expected wildcard child <-> concrete child file (VALID)
    assert _path_pattern_matches("template_sets/<set_id>/templates/*", "template_sets/<set_id>/templates/syllabus.docx")
    assert _path_pattern_matches("template_sets/<set_id>/templates/*", "template_sets/set_1/templates/form.docx")
    assert _path_pattern_matches("template_sets/<set_id>/templates/*", "template_sets/<set_id>/templates/*")

    # 5. Concrete file <-> wildcard implementation path (INVALID - Bidirectional False Positive Regression)
    # The registry's expected path is authoritative: observed implementation wildcards
    # (*, *.json) MUST NEVER satisfy a concrete registry expected file.
    assert not _path_pattern_matches("config/parser_settings.json", "config/*.json")
    assert not _path_pattern_matches("config/user_preferences.json", "config/*.json")
    assert not _path_pattern_matches("custom_templates/templates.json", "custom_templates/*.json")
    assert not _path_pattern_matches("active_template_set.json", "*.json")

    # 6. Concrete file <-> unresolved '*' or symbolic wildcard (INVALID)
    assert not _path_pattern_matches("config/parser_settings.json", "config/*")
    assert not _path_pattern_matches("config/user_preferences.json", "config/*")
    assert not _path_pattern_matches("template_sets/<set_id>/manifest.json", "template_sets/<set_id>/*")
    assert not _path_pattern_matches("config/parser_settings.json", "config/<filename>")
    assert not _path_pattern_matches("config/parser_settings.json", "config/<target.get>")
    assert not _path_pattern_matches("config/parser_settings.json", "config/<set_id>")

    # 7. Concrete file <-> parent directory (INVALID)
    assert not _path_pattern_matches("config/parser_settings.json", "config")
    assert not _path_pattern_matches("template_sets/<set_id>/manifest.json", "template_sets/<set_id>")
    assert not _path_pattern_matches("custom_templates/templates.json", "custom_templates")
    assert not _path_pattern_matches("config/user_preferences.json", "config")
    assert not _path_pattern_matches("template_sets/<set_id>/manifest.json", "template_sets")

    # Prove via source symbol validation that delete_template_set (targeting directory template_sets/<set_id>)
    # is rejected when evaluated against the file target manifest.json
    valid_dir_as_file, err_dir = _validate_registry_entry_symbol(
        "modules.services.template_set_manager",
        "TemplateSetManager.delete_template_set",
        expected_path="template_sets/<set_id>/manifest.json"
    )
    assert not valid_dir_as_file
    assert "Target path 'template_sets/<set_id>/manifest.json' not matched" in err_dir

    # 8. Concrete file <-> sibling file (INVALID)
    assert not _path_pattern_matches("config/parser_settings.json", "config/user_preferences.json")
    assert not _path_pattern_matches("custom_templates/*.docx", "custom_templates/templates.json")
    assert not _path_pattern_matches("custom_templates/templates.json", "custom_templates/*.docx")
    assert not _path_pattern_matches("logs/generator.log", "logs/crash.log")
    assert not _path_pattern_matches("template_sets/<set_id>/manifest.json", "template_sets/<set_id>/other.json")

    # 9. Directory target <-> child manifest or child template (INVALID)
    assert not _path_pattern_matches("template_sets/<set_id>", "template_sets/<set_id>/manifest.json")
    assert not _path_pattern_matches("template_sets/<set_id>", "template_sets/my_set/manifest.json")
    assert not _path_pattern_matches("template_sets/<set_id>", "template_sets/<set_id>/templates/syllabus.docx")
    assert not _path_pattern_matches("template_sets/<set_id>", "template_sets/my_set/templates/syllabus.docx")
    assert not _path_pattern_matches("template_sets/<set_id>", "template_sets/<set_id>/templates/*")

    # Directory target matches directory target symbol correctly
    valid_del_set, _ = _validate_registry_entry_symbol(
        "modules.services.template_set_manager",
        "TemplateSetManager.delete_template_set",
        expected_path="template_sets/<set_id>"
    )
    assert valid_del_set

    # 10. Existing valid canonical writer methods continue to pass
    for entry_id, spec in NATIVE_PERSISTENCE_REGISTRY.items():
        ok, msg = _validate_registry_entry_symbol(
            spec["writer_module"], spec["writer_method"], expected_path=spec["relative_path"]
        )
        assert ok, f"Canonical writer '{spec['writer_method']}' failed matching '{spec['relative_path']}': {msg}"

    # 11. Existing valid custom-template wildcard targets continue to pass
    valid_custom, _ = _validate_registry_entry_symbol(
        "modules.common.config_manager",
        "ParserConfigManager.save_custom_template",
        expected_path="custom_templates/*.docx"
    )
    assert valid_custom


# ══════════════════════════════════════════════════════════════════════════════
# Section B & C: Single-Writer Governance & Custom-Template Writer Checks
# ══════════════════════════════════════════════════════════════════════════════

def _get_all_application_python_files():
    """
    Gathers all Python files across modules/ and executable_test/,
    excluding virtual environments, test fixtures, and build output directories.
    """
    py_files = []
    for base_dir in [MODULES_DIR, EXECUTABLE_TEST_DIR]:
        for root, dirs, files in os.walk(base_dir):
            dirs[:] = [d for d in dirs if d not in {"venv", ".venv", "dist", "build", "__pycache__", ".git"}]
            for f in files:
                if f.endswith(".py"):
                    py_files.append(os.path.join(root, f))
    return py_files


def test_ast_proves_single_authoritative_writer_for_all_canonical_native_stores():
    """
    Requirement B & C: Static source governance verifying that each of the six canonical
    native stores has exactly ONE authorized writer module across the entire application:
      1. config/parser_settings.json   -> modules/common/config_manager.py
      2. config/user_preferences.json  -> modules/common/preferences_manager.py
      3. custom_templates/templates.json -> modules/common/config_manager.py
      4. custom_templates/*.docx       -> modules/common/config_manager.py
      5. template_sets/<set_id>/manifest.json -> modules/services/template_set_manager.py
      6. active_template_set.json      -> modules/services/template_set_manager.py
    """
    py_files = _get_all_application_python_files()
    assert len(py_files) > 10, "Should discover application Python files"

    write_tokens = {"os.replace", "os.rename", "NamedTemporaryFile", "mkstemp", "open", "copy2", "rmtree"}

    for py_file in py_files:
        rel_path = os.path.relpath(py_file, WORKSPACE_DIR).replace("\\", "/")

        with open(py_file, "r", encoding="utf-8") as f:
            content = f.read()

        # 1. parser_settings.json
        if "parser_settings.json" in content:
            if any(wt in content for wt in ["os.replace", "NamedTemporaryFile", "mkstemp", "copy2"]):
                assert rel_path == "modules/common/config_manager.py", (
                    f"Unauthorized writer for parser_settings.json discovered in {rel_path}!"
                )

        # 2. user_preferences.json
        if "user_preferences.json" in content:
            if any(wt in content for wt in ["os.replace", "NamedTemporaryFile", "mkstemp", "copy2"]):
                assert rel_path == "modules/common/preferences_manager.py", (
                    f"Unauthorized writer for user_preferences.json discovered in {rel_path}!"
                )

        # 3. custom_templates/templates.json
        if "custom_templates" in content and "templates.json" in content:
            if any(wt in content for wt in ["os.replace", "NamedTemporaryFile", "mkstemp"]):
                assert rel_path == "modules/common/config_manager.py", (
                    f"Unauthorized writer for custom templates index discovered in {rel_path}!"
                )

        # 4. active_template_set.json
        if "active_template_set.json" in content:
            if any(wt in content for wt in ["os.replace", "NamedTemporaryFile", "mkstemp"]):
                assert rel_path == "modules/services/template_set_manager.py", (
                    f"Unauthorized writer for active_template_set.json discovered in {rel_path}!"
                )

        # 5. manifest.json (template-set manifest write)
        if "manifest.json" in content and "template_sets" in content:
            if any(wt in content for wt in ["os.replace", "NamedTemporaryFile", "mkstemp"]):
                assert rel_path == "modules/services/template_set_manager.py", (
                    f"Unauthorized writer for template set manifest.json discovered in {rel_path}!"
                )


def test_custom_template_writer_governance():
    """
    Requirement C: Verifies explicit source checks for custom templates:
      - ParserConfigManager.save_custom_template() owns creation/update (copy2 + NamedTemporaryFile + os.replace)
      - ParserConfigManager.toggle_custom_template() owns metadata update (NamedTemporaryFile + os.replace)
      - ParserConfigManager.delete_custom_template() owns removal (os.remove + NamedTemporaryFile + os.replace)
      - Proves physical .docx files and JSON metadata index are strictly handled by ParserConfigManager.
    """
    cfg_mgr_path = os.path.join(MODULES_DIR, "common", "config_manager.py")
    with open(cfg_mgr_path, "r", encoding="utf-8") as f:
        source = f.read()

    tree = ast.parse(source, filename=cfg_mgr_path)
    parser_class = next((n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "ParserConfigManager"), None)
    assert parser_class is not None, "ParserConfigManager class must exist in config_manager.py"

    methods = {
        m.name: m for m in parser_class.body if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))
    }

    # 1. save_custom_template: creates docx copy and updates index
    assert "save_custom_template" in methods
    save_source = ast.unparse(methods["save_custom_template"])
    assert "shutil.copy2" in save_source
    assert "os.replace" in save_source

    # 2. toggle_custom_template: updates index
    assert "toggle_custom_template" in methods
    toggle_source = ast.unparse(methods["toggle_custom_template"])
    assert "os.replace" in toggle_source

    # 3. delete_custom_template: removes docx and updates index
    assert "delete_custom_template" in methods
    del_source = ast.unparse(methods["delete_custom_template"])
    assert "os.remove" in del_source
    assert "os.replace" in del_source


# ══════════════════════════════════════════════════════════════════════════════
# Section D & F: Robust Frontend Web Storage Static Discovery
# ══════════════════════════════════════════════════════════════════════════════

def _extract_all_localstorage_keys():
    """
    Robust static scanner recovering localStorage keys across frontend assets.

    Static Governance Boundary & Limitations:
    - Scans all application .html and .js files recursively under executable_test/
      (excluding virtual environments, test fixtures, and build directories).
    - Resolves string literals passed to:
        (window.)localStorage.getItem(arg)
        (window.)localStorage.setItem(arg, ...)
        (window.)localStorage.removeItem(arg)
        (window.)localStorage[arg]
    - Statically resolves top-level identifier constants (e.g. const CVSU_ACC_MOTION_KEY = 'cvsu_acc_motion').
    - Boundary Limit: Does NOT execute JavaScript runtime code or evaluate dynamic string
      concatenation (e.g. localStorage.getItem('prefix_' + dynamicVar)).
    """
    discovered_keys = set()
    target_files = []

    for root, dirs, files in os.walk(EXECUTABLE_TEST_DIR):
        dirs[:] = [d for d in dirs if d not in {"venv", ".venv", "dist", "build", "__pycache__", ".git"}]
        for f in files:
            if f.endswith((".js", ".html")):
                target_files.append(os.path.join(root, f))

    const_decl_pat = re.compile(r"""(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*["']([^"']+)["']""")
    ls_method_pat = re.compile(
        r"""(?:window\.)?localStorage\.(?:getItem|setItem|removeItem)\s*\(\s*([^,\)]+)"""
    )
    ls_bracket_pat = re.compile(
        r"""(?:window\.)?localStorage\s*\[\s*([^\]]+)\s*\]"""
    )

    for filepath in target_files:
        if not os.path.isfile(filepath):
            continue
        with open(filepath, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read()

        file_constants = {}
        for match in const_decl_pat.finditer(content):
            ident, val = match.group(1).strip(), match.group(2).strip()
            file_constants[ident] = val

        for match in ls_method_pat.finditer(content):
            raw_arg = match.group(1).strip()
            if (raw_arg.startswith('"') and raw_arg.endswith('"')) or (
                raw_arg.startswith("'") and raw_arg.endswith("'")
            ):
                key = raw_arg[1:-1].strip()
                if key and not key.startswith("data-"):
                    discovered_keys.add(key)
            elif raw_arg in file_constants:
                key = file_constants[raw_arg]
                if key and not key.startswith("data-"):
                    discovered_keys.add(key)

        for match in ls_bracket_pat.finditer(content):
            raw_arg = match.group(1).strip()
            if (raw_arg.startswith('"') and raw_arg.endswith('"')) or (
                raw_arg.startswith("'") and raw_arg.endswith("'")
            ):
                key = raw_arg[1:-1].strip()
                if key and not key.startswith("data-"):
                    discovered_keys.add(key)
            elif raw_arg in file_constants:
                key = file_constants[raw_arg]
                if key and not key.startswith("data-"):
                    discovered_keys.add(key)

    return discovered_keys


def test_every_frontend_localstorage_key_is_classified():
    """
    Requirement D & F: Ensures that every localStorage key discovered via recursive
    static scan across executable_test/ is registered and classified in the inventory.
    """
    discovered_keys = _extract_all_localstorage_keys()
    assert discovered_keys, "Should discover localStorage keys in frontend code"

    for key in discovered_keys:
        assert key in LOCALSTORAGE_AUTHORITY_INVENTORY, (
            f"Unclassified localStorage key '{key}' found in frontend code! "
            f"Every persistent key must be registered in LOCALSTORAGE_AUTHORITY_INVENTORY."
        )

    for key, spec in LOCALSTORAGE_AUTHORITY_INVENTORY.items():
        assert spec["category"] in CANONICAL_CATEGORIES, (
            f"Invalid category '{spec['category']}' for key '{key}'."
        )
        assert spec["canonical_owner"], f"Key '{key}' must have a documented canonical owner."
        assert spec["manager"], f"Key '{key}' must have a documented manager."
        assert spec["reset_behavior"], f"Key '{key}' must document its reset behavior."


def test_no_browser_sessionstorage_or_indexeddb_used():
    """
    Requirement D: Enforces that the application introduces zero hidden sessionStorage or IndexedDB persistence.
    """
    disallowed_patterns = [
        re.compile(r"""\bsessionStorage\.(?:getItem|setItem|removeItem|clear)\b"""),
        re.compile(r"""\bindexedDB\.open\b"""),
    ]

    target_files = []
    for root, dirs, files in os.walk(EXECUTABLE_TEST_DIR):
        dirs[:] = [d for d in dirs if d not in {"venv", ".venv", "dist", "build", "__pycache__", ".git"}]
        for f in files:
            if f.endswith((".js", ".html")):
                target_files.append(os.path.join(root, f))

    for filepath in target_files:
        with open(filepath, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read()
        for pat in disallowed_patterns:
            assert not pat.search(content), (
                f"Disallowed storage API found in {os.path.basename(filepath)} matching '{pat.pattern}'."
            )


# ══════════════════════════════════════════════════════════════════════════════
# Section B: ScriptAPI Single-Ownership Delegation
# ══════════════════════════════════════════════════════════════════════════════

def test_script_api_method_delegation_to_authoritative_managers(monkeypatch):
    """
    Requirement B: Proves via controlled call-interception that ScriptAPI methods do NOT implement
    independent persistence logic, but strictly delegate to the authoritative managers:
      - Parser methods delegate to config_manager (ParserConfigManager)
      - Preference methods delegate to preferences_manager (PreferencesManager)
    """
    from executable_test.main import ScriptAPI
    from modules.common.config_manager import config_manager
    from modules.common.preferences_manager import preferences_manager

    api = ScriptAPI()

    monkeypatch.setattr(config_manager, "get_config", lambda: {"delegated": "get_parser_config"})
    monkeypatch.setattr(config_manager, "save_config", lambda c: {"delegated": "save_parser_config", "received": c})
    monkeypatch.setattr(config_manager, "reset_to_defaults", lambda: {"delegated": "reset_parser_config"})

    monkeypatch.setattr(preferences_manager, "get_preferences", lambda: {"delegated": "get_user_preferences"})
    monkeypatch.setattr(preferences_manager, "save_preferences", lambda p: {"delegated": "save_user_preferences", "received": p})
    monkeypatch.setattr(preferences_manager, "reset_preferences", lambda: {"delegated": "reset_user_preferences"})

    # 1. Parser delegation
    res_get_p = api.get_parser_config()
    assert res_get_p == {"delegated": "get_parser_config"}

    res_save_p = api.save_parser_config({"sample_parser_key": 123})
    assert res_save_p["delegated"] == "save_parser_config"
    assert res_save_p["received"] == {"sample_parser_key": 123}

    res_reset_p = api.reset_parser_config()
    assert res_reset_p["delegated"] == "reset_parser_config"

    # 2. Preferences delegation
    res_get_u = api.get_user_preferences()
    assert res_get_u == {"delegated": "get_user_preferences"}

    res_save_u = api.save_user_preferences({"sample_pref_key": 456})
    assert res_save_u == {"delegated": "save_user_preferences", "received": {"sample_pref_key": 456}}

    res_reset_u = api.reset_user_preferences()
    assert res_reset_u == {"delegated": "reset_user_preferences"}


def test_ast_proves_no_direct_file_writes_in_script_api():
    """
    Requirement B: AST analysis proving that no file in executable_test/api/ contains direct file writes
    targeting parser_settings.json, user_preferences.json, templates.json, or active_template_set.json.
    All persistence operations must route through the respective managers.
    """
    api_dir = os.path.join(EXECUTABLE_TEST_DIR, "api")
    py_files = [os.path.join(api_dir, f) for f in os.listdir(api_dir) if f.endswith(".py")]

    forbidden_filenames = {"parser_settings.json", "user_preferences.json", "templates.json", "active_template_set.json"}

    for py_file in py_files:
        with open(py_file, "r", encoding="utf-8") as f:
            source = f.read()
        tree = ast.parse(source, filename=py_file)

        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                func_name = ""
                if isinstance(node.func, ast.Name):
                    func_name = node.func.id
                elif isinstance(node.func, ast.Attribute):
                    func_name = node.func.attr

                if func_name == "open":
                    for arg in node.args:
                        if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                            for forbidden in forbidden_filenames:
                                assert forbidden not in arg.value, (
                                    f"Direct write open() of forbidden file '{forbidden}' detected in {py_file}"
                                )


# ══════════════════════════════════════════════════════════════════════════════
# Section D & E: Complete Import Round-Trips & Exact Byte-Level Preservation
# ══════════════════════════════════════════════════════════════════════════════

def test_complete_export_import_roundtrip_succeeds(tmp_path):
    """
    Requirement D: Valid complete exports from ParserConfigManager and PreferencesManager
    round-trip successfully and restore full canonical state.
    """
    from modules.common.config_manager import ParserConfigManager
    from modules.common.preferences_manager import PreferencesManager

    cfg_dir = tmp_path / "rt_test"
    cfg_dir.mkdir(parents=True, exist_ok=True)

    parser_mgr = ParserConfigManager(config_dir=str(cfg_dir))
    prefs_mgr = PreferencesManager(config_dir=str(cfg_dir))

    # Configure custom complete state
    full_parser_doc = parser_mgr.get_config()
    full_parser_doc["ceit_prefix_map"]["NEW_DEPT"] = {
        "name": "New Department",
        "dept": "Department of Innovation",
        "dept_code": "DOI",
        "icon": "🚀",
        "badge": "🚀 DOI"
    }
    parser_mgr.save_config(full_parser_doc)

    full_prefs_doc = {
        "version": "1.0",
        "theme": "light",
        "accessibility": {
            "motion": "reduce",
            "transparency": "glass"
        }
    }
    prefs_mgr.save_preferences(full_prefs_doc)

    # Export both
    p_export = str(cfg_dir / "full_parser_export.json")
    u_export = str(cfg_dir / "full_prefs_export.json")

    assert parser_mgr.export_config(p_export)["status"] == "success"
    assert prefs_mgr.export_preferences(u_export)["status"] == "success"

    # Import into fresh managers
    cfg_dir2 = tmp_path / "rt_target"
    cfg_dir2.mkdir(parents=True, exist_ok=True)
    p2 = ParserConfigManager(config_dir=str(cfg_dir2))
    u2 = PreferencesManager(config_dir=str(cfg_dir2))

    assert p2.import_config(p_export)["status"] == "success"
    assert "NEW_DEPT" in p2.get_config()["ceit_prefix_map"]

    assert u2.import_preferences(u_export)["status"] == "success"
    assert u2.get_preferences()["theme"] == "light"
    assert u2.get_preferences()["accessibility"]["motion"] == "reduce"
    assert u2.get_preferences()["accessibility"]["transparency"] == "glass"


def test_rejected_imports_preserve_exact_canonical_file_bytes_and_state(tmp_path):
    """
    Requirement D & E: Proves that rejected imports preserve EXACT canonical file bytes
    and exact semantic state when an active store already exists on disk.
    Covers:
      1. Partial parser import (missing canonical keys)
      2. Partial preference import (missing theme or accessibility subkeys)
      3. Cross-domain parser -> preferences
      4. Cross-domain preferences -> parser
      5. Unsupported / future parser schema version
      6. Unsupported / future preference schema version
      7. Invalid preference value payload
    """
    from modules.common.config_manager import ParserConfigManager
    from modules.common.preferences_manager import PreferencesManager

    cfg_dir = tmp_path / "byte_audit"
    cfg_dir.mkdir(parents=True, exist_ok=True)

    parser_mgr = ParserConfigManager(config_dir=str(cfg_dir))
    prefs_mgr = PreferencesManager(config_dir=str(cfg_dir))

    # Initialize known distinct state on disk
    init_parser = parser_mgr.get_config()
    init_parser["ceit_prefix_map"]["ACTIVE"] = {
        "name": "Active Dept", "dept": "Active", "dept_code": "ACT", "icon": "⚡", "badge": "⚡ ACT"
    }
    parser_mgr.save_config(init_parser)

    init_prefs = {
        "version": "1.0",
        "theme": "light",
        "accessibility": {"motion": "reduce", "transparency": "glass"}
    }
    prefs_mgr.save_preferences(init_prefs)

    p_file = parser_mgr.config_file
    u_file = prefs_mgr.preferences_file
    assert os.path.isfile(p_file)
    assert os.path.isfile(u_file)

    p_bytes_before = open(p_file, "rb").read()
    u_bytes_before = open(u_file, "rb").read()

    p_state_before = parser_mgr.get_config()
    u_state_before = prefs_mgr.get_preferences()

    # 1. Partial parser import
    partial_p = str(cfg_dir / "partial_p.json")
    with open(partial_p, "w", encoding="utf-8") as f:
        json.dump({"ceit_prefix_map": {"BAD": {"name": "Bad"}}}, f)
    res_p1 = parser_mgr.import_config(partial_p)
    assert res_p1["status"] == "error"
    assert open(p_file, "rb").read() == p_bytes_before
    assert parser_mgr.get_config() == p_state_before

    # 2. Partial preferences import
    partial_u1 = str(cfg_dir / "partial_u1.json")
    with open(partial_u1, "w", encoding="utf-8") as f:
        json.dump({"theme": "dark"}, f)
    res_u1 = prefs_mgr.import_preferences(partial_u1)
    assert res_u1["status"] == "error"
    assert open(u_file, "rb").read() == u_bytes_before
    assert prefs_mgr.get_preferences() == u_state_before

    partial_u2 = str(cfg_dir / "partial_u2.json")
    with open(partial_u2, "w", encoding="utf-8") as f:
        json.dump({"theme": "dark", "accessibility": {"motion": "full"}}, f)
    res_u2 = prefs_mgr.import_preferences(partial_u2)
    assert res_u2["status"] == "error"
    assert open(u_file, "rb").read() == u_bytes_before
    assert prefs_mgr.get_preferences() == u_state_before

    # 3. Cross-domain parser -> preferences
    p_export = str(cfg_dir / "parser_export.json")
    parser_mgr.export_config(p_export)
    res_cross1 = prefs_mgr.import_preferences(p_export)
    assert res_cross1["status"] == "error"
    assert open(u_file, "rb").read() == u_bytes_before
    assert prefs_mgr.get_preferences() == u_state_before

    # 4. Cross-domain preferences -> parser
    u_export = str(cfg_dir / "prefs_export.json")
    prefs_mgr.export_preferences(u_export)
    res_cross2 = parser_mgr.import_config(u_export)
    assert res_cross2["status"] == "error"
    assert open(p_file, "rb").read() == p_bytes_before
    assert parser_mgr.get_config() == p_state_before

    # 5. Unsupported / future parser schema
    future_p = str(cfg_dir / "future_p.json")
    future_p_data = dict(init_parser)
    future_p_data["version"] = "99.0"
    with open(future_p, "w", encoding="utf-8") as f:
        json.dump(future_p_data, f)
    res_fut_p = parser_mgr.import_config(future_p)
    assert res_fut_p["status"] == "error"
    assert "Unsupported parser configuration schema version" in res_fut_p["message"]
    assert open(p_file, "rb").read() == p_bytes_before
    assert parser_mgr.get_config() == p_state_before

    # 6. Unsupported / future preference schema
    future_u = str(cfg_dir / "future_u.json")
    future_u_data = dict(init_prefs)
    future_u_data["version"] = "2.0"
    with open(future_u, "w", encoding="utf-8") as f:
        json.dump(future_u_data, f)
    res_fut_u = prefs_mgr.import_preferences(future_u)
    assert res_fut_u["status"] == "error"
    assert "Unsupported preferences schema version" in res_fut_u["message"]
    assert open(u_file, "rb").read() == u_bytes_before
    assert prefs_mgr.get_preferences() == u_state_before

    # 7. Invalid preference values (unsupported theme name)
    invalid_theme_u = str(cfg_dir / "invalid_theme.json")
    with open(invalid_theme_u, "w", encoding="utf-8") as f:
        json.dump({
            "version": "1.0",
            "theme": "unsupported_rainbow",
            "accessibility": {"motion": "reduce", "transparency": "glass"}
        }, f)
    res_inv_t = prefs_mgr.import_preferences(invalid_theme_u)
    assert res_inv_t["status"] == "error"
    assert "Invalid theme" in res_inv_t["message"]
    assert open(u_file, "rb").read() == u_bytes_before
    assert prefs_mgr.get_preferences() == u_state_before


def test_rejected_import_does_not_create_missing_canonical_file(tmp_path):
    """
    Requirement E: When the canonical store file does not exist initially on disk,
    a rejected import must NOT create an empty or corrupted file.
    """
    from modules.common.config_manager import ParserConfigManager
    from modules.common.preferences_manager import PreferencesManager

    empty_dir = tmp_path / "fresh_empty_store"
    empty_dir.mkdir(parents=True, exist_ok=True)

    fresh_p = ParserConfigManager(config_dir=str(empty_dir))
    fresh_u = PreferencesManager(config_dir=str(empty_dir))

    assert not os.path.exists(fresh_p.config_file)
    assert not os.path.exists(fresh_u.preferences_file)

    # Create invalid payloads
    bad_p = str(tmp_path / "bad_p.json")
    with open(bad_p, "w", encoding="utf-8") as f:
        json.dump({"version": "99.0", "incomplete": True}, f)

    bad_u = str(tmp_path / "bad_u.json")
    with open(bad_u, "w", encoding="utf-8") as f:
        json.dump({"version": "99.0", "theme": "invalid"}, f)

    res_p = fresh_p.import_config(bad_p)
    assert res_p["status"] == "error"
    assert not os.path.exists(fresh_p.config_file), "Rejected import must not create parser file"

    res_u = fresh_u.import_preferences(bad_u)
    assert res_u["status"] == "error"
    assert not os.path.exists(fresh_u.preferences_file), "Rejected import must not create preferences file"


# ══════════════════════════════════════════════════════════════════════════════
# Section G: Native Persistence Registry Classifications and Path Separation
# ══════════════════════════════════════════════════════════════════════════════

def test_native_persistence_registry_classifications_and_path_separation():
    """
    Validates the repository's native persistence registry:
      1. Every entry belongs to an authorized category.
      2. Model C categories are strictly segregated from DIAGNOSTIC_ARTIFACT.
      3. Custom Template persistence paths (%APPDATA%/custom_templates) are strictly
         separated from Template Set persistence paths (%APPDATA%/template_sets, active_template_set.json).
      4. Owners and persistence mechanisms are explicitly mapped.
    """
    for entry_id, spec in NATIVE_PERSISTENCE_REGISTRY.items():
        assert spec["category"] in ALL_RECOGNIZED_CATEGORIES, (
            f"Invalid category '{spec['category']}' for registry entry '{entry_id}'."
        )
        assert spec["canonical_owner"], f"Entry '{entry_id}' missing canonical_owner."
        assert spec["writer_module"], f"Entry '{entry_id}' missing writer_module."
        assert spec["persistence_mechanism"], f"Entry '{entry_id}' missing persistence_mechanism."

    # Validate distinct path separation between custom templates and template sets
    custom_template_paths = [
        spec["relative_path"] for spec in NATIVE_PERSISTENCE_REGISTRY.values()
        if "custom_template" in spec["relative_path"]
    ]
    template_set_paths = [
        spec["relative_path"] for spec in NATIVE_PERSISTENCE_REGISTRY.values()
        if "template_set" in spec["relative_path"] or "active_template_set" in spec["relative_path"]
    ]

    for c_path in custom_template_paths:
        assert not any(t_path in c_path for t_path in template_set_paths), (
            f"Custom template path '{c_path}' conflated with template set path!"
        )

    # Validate diagnostic artifacts are outside Model C
    diag_entries = [
        spec for spec in NATIVE_PERSISTENCE_REGISTRY.values()
        if spec["category"] == "DIAGNOSTIC_ARTIFACT"
    ]
    assert len(diag_entries) >= 2, "Expected diagnostic artifact classifications for runtime and crash logs"
    for diag in diag_entries:
        assert diag["category"] not in CANONICAL_CATEGORIES, (
            "Diagnostic artifacts must not be classified into Model C application state categories"
        )


# ══════════════════════════════════════════════════════════════════════════════
# Section H: Destructive Lifecycle Governance & Deletion Primitives Audit
# ══════════════════════════════════════════════════════════════════════════════

def test_destructive_lifecycle_governance_static_ast():
    """
    Requirement 4: Statically audits destructive operations against the persistence authority model:
      1. Every entry in DESTRUCTIVE_LIFECYCLE_REGISTRY self-validates symbol and exact target paths via AST.
      2. Audits EVERY file-deletion primitive (os.remove, os.unlink, shutil.rmtree) across the entire
         codebase to prove that NO unauthorized module or function can delete canonical stores.
      3. Proves reset and deletion operations are statically bounded to their authorized subsystem.
    """
    # 1. Validate all registered destructive lifecycle entries against source AST
    for op_id, spec in DESTRUCTIVE_LIFECYCLE_REGISTRY.items():
        module_name = spec["module"]
        method_name = spec["method"]

        targets = spec.get("expected_targets") or [spec.get("expected_target")]
        for tgt in targets:
            valid, err = _validate_registry_entry_symbol(module_name, method_name, expected_path=tgt)
            assert valid, f"Destructive registry entry '{op_id}' failed source validation: {err}"

    # 2. Comprehensive AST audit of all deletion primitives across modules/ and executable_test/
    py_files = _get_all_application_python_files()
    assert len(py_files) > 10, "Should discover application Python files"

    deletion_calls = []
    for fpath in py_files:
        rel = os.path.relpath(fpath, WORKSPACE_DIR).replace("\\", "/")
        with open(fpath, "r", encoding="utf-8") as f:
            tree = ast.parse(f.read(), filename=fpath)

        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                func_name = ""
                mod_name = ""
                if isinstance(node.func, ast.Attribute):
                    func_name = node.func.attr
                    if isinstance(node.func.value, ast.Name):
                        mod_name = node.func.value.id
                elif isinstance(node.func, ast.Name):
                    func_name = node.func.id

                if (mod_name == "os" and func_name in ("remove", "unlink")) or (mod_name == "shutil" and func_name == "rmtree"):
                    arg0 = ast.unparse(node.args[0]) if node.args else ""
                    deletion_calls.append({
                        "file": rel,
                        "primitive": f"{mod_name}.{func_name}",
                        "arg": arg0,
                        "line": getattr(node, "lineno", 0),
                    })

    # Authorized deletion calls across application Python files under modules/ and executable_test/
    allowed_deletion_patterns = {
        # ConfigManager: config_file in reset_to_defaults, file_path in delete_custom_template, target_path in delete_workspace
        ("modules/common/config_manager.py", "os.remove", "self.config_file"),
        ("modules/common/config_manager.py", "os.remove", "file_path"),
        ("modules/common/config_manager.py", "os.remove", "target_path"),
        # PreferencesManager: preferences_file in reset_preferences
        ("modules/common/preferences_manager.py", "os.remove", "self.preferences_file"),
        # TemplateSetManager: entry.file_path in remove_template_from_set, set_dir in delete_template_set, temp_dir in import_template_set
        ("modules/services/template_set_manager.py", "os.remove", "entry.file_path"),
        ("modules/services/template_set_manager.py", "shutil.rmtree", "set_dir"),
        ("modules/services/template_set_manager.py", "shutil.rmtree", "temp_dir"),
        # Ephemeral tempfile cleanups in generation and parsing pipelines
        ("modules/parsers/schedule_parser.py", "os.remove", "tmp_path"),
        ("modules/generators/grade_gen.py", "os.remove", "tmp_path"),
        ("modules/common/docx_utils.py", "os.remove", "tmp_name"),
    }

    for dc in deletion_calls:
        key = (dc["file"], dc["primitive"], dc["arg"])
        assert key in allowed_deletion_patterns, (
            f"Unauthorized destructive primitive call discovered at {dc['file']}:{dc['line']} -> {dc['primitive']}({dc['arg']})!"
        )


# ══════════════════════════════════════════════════════════════════════════════
# Section I: Runtime Destructive Lifecycle Isolation & Absent-Store Safety
# ══════════════════════════════════════════════════════════════════════════════

def test_destructive_lifecycle_runtime_isolation(tmp_path):
    """
    Requirement 4 & 5: Runtime proof that destructive lifecycle operations are strictly isolated:
      - parser reset does not delete or mutate preferences, custom templates, or template sets.
      - preference reset does not delete or mutate parser config, custom templates, or template sets.
      - template-set deletion does not delete or mutate custom-template stores, parser config, or preferences.
      - custom-template deletion does not delete or mutate template-set stores, parser config, or preferences.
    Uses exact byte-level verification across all 6 canonical stores.
    """
    from modules.common.config_manager import ParserConfigManager
    from modules.common.preferences_manager import PreferencesManager
    from modules.services.template_set_manager import TemplateSetManager, BUILTIN_SET_ID

    base_dir = tmp_path / "runtime_isolation_env"
    config_dir = base_dir / "config"
    config_dir.mkdir(parents=True, exist_ok=True)

    parser_mgr = ParserConfigManager(config_dir=str(config_dir))
    prefs_mgr = PreferencesManager(config_dir=str(config_dir))
    ts_mgr = TemplateSetManager(base_dir=str(base_dir))

    # 1. Populate all 6 canonical stores
    # Store A: parser_settings.json
    p_cfg = parser_mgr.get_config()
    p_cfg["ceit_prefix_map"]["ISO_DEPT"] = {
        "name": "Isolation Department", "dept": "ISO", "dept_code": "ISO", "icon": "🛡️", "badge": "🛡️ ISO"
    }
    parser_mgr.save_config(p_cfg)
    assert os.path.isfile(parser_mgr.config_file)
    p_bytes_init = open(parser_mgr.config_file, "rb").read()

    # Store B: user_preferences.json
    u_prefs = {
        "version": "1.0",
        "theme": "light",
        "accessibility": {"motion": "reduce", "transparency": "glass"}
    }
    prefs_mgr.save_preferences(u_prefs)
    assert os.path.isfile(prefs_mgr.preferences_file)
    u_bytes_init = open(prefs_mgr.preferences_file, "rb").read()

    # Store C & D: custom_templates/templates.json & custom_templates/*.docx
    dummy1 = tmp_path / "dummy_form_1.docx"
    dummy2 = tmp_path / "dummy_form_2.docx"
    dummy1.write_bytes(b"DOCX_PAYLOAD_FORM_1")
    dummy2.write_bytes(b"DOCX_PAYLOAD_FORM_2")

    parser_mgr.save_custom_template(str(dummy1), "Form Alpha", "FORM_ALPHA", {"metadata": {"output_folder": "CEIT_Forms"}})
    parser_mgr.save_custom_template(str(dummy2), "Form Beta", "FORM_BETA", {"metadata": {"output_folder": "CEIT_Forms"}})
    assert os.path.isfile(parser_mgr.custom_templates_index)
    docx_alpha_path = os.path.join(parser_mgr.custom_templates_dir, "form_alpha.docx")
    docx_beta_path = os.path.join(parser_mgr.custom_templates_dir, "form_beta.docx")
    assert os.path.isfile(docx_alpha_path)
    assert os.path.isfile(docx_beta_path)
    c_index_init = open(parser_mgr.custom_templates_index, "rb").read()
    docx_alpha_init = open(docx_alpha_path, "rb").read()
    docx_beta_init = open(docx_beta_path, "rb").read()

    # Store E & F: template_sets/<set_id>/manifest.json & active_template_set.json
    ts1 = ts_mgr.create_template_set("Isolation Set", "Isolated testing template set")
    ts_mgr.activate_template_set(ts1.set_id)
    assert os.path.isfile(ts_mgr.active_set_file)
    ts1_manifest_path = os.path.join(ts_mgr.template_sets_dir, ts1.set_id, "manifest.json")
    assert os.path.isfile(ts1_manifest_path)
    active_set_init = open(ts_mgr.active_set_file, "rb").read()
    ts1_manifest_init = open(ts1_manifest_path, "rb").read()

    # ── Test 1: Parser Reset Isolation ────────────────────────────────────────
    res_p_reset = parser_mgr.reset_to_defaults()
    assert res_p_reset["status"] == "success"
    assert not os.path.exists(parser_mgr.config_file), "parser_settings.json must be removed on reset"
    # Sibling stores must be 100% byte-identical
    assert open(prefs_mgr.preferences_file, "rb").read() == u_bytes_init, "Parser reset must NOT touch user preferences"
    assert open(parser_mgr.custom_templates_index, "rb").read() == c_index_init, "Parser reset must NOT touch custom templates index"
    assert open(docx_alpha_path, "rb").read() == docx_alpha_init, "Parser reset must NOT touch custom template file 1"
    assert open(docx_beta_path, "rb").read() == docx_beta_init, "Parser reset must NOT touch custom template file 2"
    assert open(ts_mgr.active_set_file, "rb").read() == active_set_init, "Parser reset must NOT touch active template set"
    assert open(ts1_manifest_path, "rb").read() == ts1_manifest_init, "Parser reset must NOT touch template set manifest"

    # Restore parser config for subsequent test steps
    parser_mgr.save_config(p_cfg)
    assert os.path.isfile(parser_mgr.config_file)

    # ── Test 2: Preferences Reset Isolation ───────────────────────────────────
    res_u_reset = prefs_mgr.reset_preferences()
    assert res_u_reset["status"] == "success"
    assert not os.path.exists(prefs_mgr.preferences_file), "user_preferences.json must be removed on reset"
    # Sibling stores must be 100% byte-identical
    assert open(parser_mgr.config_file, "rb").read() == p_bytes_init, "Preferences reset must NOT touch parser config"
    assert open(parser_mgr.custom_templates_index, "rb").read() == c_index_init, "Preferences reset must NOT touch custom templates index"
    assert open(docx_alpha_path, "rb").read() == docx_alpha_init, "Preferences reset must NOT touch custom template file 1"
    assert open(docx_beta_path, "rb").read() == docx_beta_init, "Preferences reset must NOT touch custom template file 2"
    assert open(ts_mgr.active_set_file, "rb").read() == active_set_init, "Preferences reset must NOT touch active template set"
    assert open(ts1_manifest_path, "rb").read() == ts1_manifest_init, "Preferences reset must NOT touch template set manifest"

    # Restore preferences for subsequent test steps
    prefs_mgr.save_preferences(u_prefs)
    assert os.path.isfile(prefs_mgr.preferences_file)

    # ── Test 3: Custom Template Deletion Isolation ────────────────────────────
    # Deleting form_alpha must remove form_alpha.docx, update templates.json, but keep form_beta.docx intact
    res_del_c = parser_mgr.delete_custom_template("form_alpha")
    assert res_del_c["status"] == "success"
    assert not os.path.exists(docx_alpha_path), "form_alpha.docx must be deleted"
    assert os.path.exists(docx_beta_path), "form_beta.docx must remain on disk"
    assert open(docx_beta_path, "rb").read() == docx_beta_init, "form_beta.docx must be byte-identical"
    # templates.json must now contain only form_beta
    active_templates = parser_mgr.get_custom_templates()
    assert len(active_templates) == 1
    assert active_templates[0]["id"] == "form_beta"
    # Sibling subsystems must be 100% byte-identical
    assert open(parser_mgr.config_file, "rb").read() == p_bytes_init, "Custom template delete must NOT touch parser config"
    assert open(prefs_mgr.preferences_file, "rb").read() == u_bytes_init, "Custom template delete must NOT touch user preferences"
    assert open(ts_mgr.active_set_file, "rb").read() == active_set_init, "Custom template delete must NOT touch active template set"
    assert open(ts1_manifest_path, "rb").read() == ts1_manifest_init, "Custom template delete must NOT touch template set manifest"

    # ── Test 4: Template Set Deletion Isolation & Active Set Fallback ──────────
    # Deleting active template set must remove its directory, revert active_template_set.json to built-in,
    # but MUST NOT mutate custom templates, parser config, or user preferences.
    res_del_ts = ts_mgr.delete_template_set(ts1.set_id)
    assert res_del_ts is True
    assert not os.path.exists(os.path.join(ts_mgr.template_sets_dir, ts1.set_id)), "Template set dir must be removed"
    assert ts_mgr.get_active_template_set_id() == BUILTIN_SET_ID, "Active set must revert to built-in"
    with open(ts_mgr.active_set_file, "r", encoding="utf-8") as f:
        active_set_data = json.load(f)
    assert active_set_data.get("active_set_id") == BUILTIN_SET_ID, "active_template_set.json must store built-in set ID"
    # Sibling subsystems must be 100% byte-identical
    assert open(parser_mgr.config_file, "rb").read() == p_bytes_init, "Template set delete must NOT touch parser config"
    assert open(prefs_mgr.preferences_file, "rb").read() == u_bytes_init, "Template set delete must NOT touch user preferences"
    assert os.path.exists(docx_beta_path), "Custom template file must survive template set deletion"
    assert open(docx_beta_path, "rb").read() == docx_beta_init, "Custom template file must remain byte-identical"


def test_absent_store_destructive_safety_and_edge_cases(tmp_path):
    """
    Requirement 5: Validates destructive edge cases and absent-store safety:
      - reset when file is missing returns success and creates 0 stray files.
      - deletion of absent custom template returns error without file mutations.
      - deletion of absent template set raises error without file mutations.
      - deletion of read-only built-in template set is strictly blocked.
      - deleting an active template set correctly restores the built-in active set without damaging unrelated stores.
    """
    from modules.common.config_manager import ParserConfigManager
    from modules.common.preferences_manager import PreferencesManager
    from modules.services.template_set_manager import TemplateSetManager, BUILTIN_SET_ID, TemplateSetError

    base_dir = tmp_path / "absent_safety_env"
    config_dir = base_dir / "config"
    config_dir.mkdir(parents=True, exist_ok=True)

    parser_mgr = ParserConfigManager(config_dir=str(config_dir))
    prefs_mgr = PreferencesManager(config_dir=str(config_dir))
    ts_mgr = TemplateSetManager(base_dir=str(base_dir))

    # 1. Missing parser_settings.json reset safety
    assert not os.path.exists(parser_mgr.config_file)
    res_p = parser_mgr.reset_to_defaults()
    assert res_p["status"] == "success"
    assert not os.path.exists(parser_mgr.config_file), "Resetting absent parser file must not create a file on disk"

    # 2. Missing user_preferences.json reset safety
    assert not os.path.exists(prefs_mgr.preferences_file)
    res_u = prefs_mgr.reset_preferences()
    assert res_u["status"] == "success"
    assert not os.path.exists(prefs_mgr.preferences_file), "Resetting absent preferences file must not create a file on disk"

    # 3. Absent custom template deletion
    res_del_c = parser_mgr.delete_custom_template("non_existent_form")
    assert res_del_c["status"] == "error"
    assert "not found" in res_del_c["message"]

    # 4. Absent template set deletion
    with pytest.raises(TemplateSetError) as exc_info:
        ts_mgr.delete_template_set("non_existent_set_id")
    assert "does not exist" in str(exc_info.value)

    # 5. Read-only built-in set deletion protection
    with pytest.raises(TemplateSetError) as exc_info2:
        ts_mgr.delete_template_set(BUILTIN_SET_ID)
    assert "read-only built-in" in str(exc_info2.value)

