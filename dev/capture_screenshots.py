"""
Automated Screenshot Capture Engine for CvSU Gen UI/UX Redesign.
Captures baseline production screens and redesigned prototype screens across
all required viewports (880, 900, 1024, 1082, 1120, 1280, 1366, 1920px)
and both Light and Dark themes.
"""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright

WORKSPACE = Path(__file__).resolve().parent.parent
UI_HTML = (WORKSPACE / "executable_test" / "ui.html").resolve().as_uri()
PROTOS_DIR = WORKSPACE / "dev" / "prototypes"
SCREENSHOTS_DIR = WORKSPACE / "dev" / "screenshots"

BASELINE_DIR = SCREENSHOTS_DIR / "baseline"
PROTOS_OUT_DIR = SCREENSHOTS_DIR / "prototypes"

BASELINE_DIR.mkdir(parents=True, exist_ok=True)
PROTOS_OUT_DIR.mkdir(parents=True, exist_ok=True)

VIEWPORTS = [
    (880, 640, "880px_min"),
    (900, 650, "900px"),
    (1024, 768, "1024px"),
    (1082, 750, "1082px"),
    (1120, 780, "1120px_default"),
    (1280, 800, "1280px"),
    (1366, 768, "1366px"),
    (1920, 1080, "1920px_fullhd"),
]

def capture_baseline(page):
    print("Capturing Baseline Screenshots...")
    # Canonical viewports across both themes
    for w, h, name in VIEWPORTS:
        page.set_viewport_size({"width": w, "height": h})

        # Light theme
        page.goto(UI_HTML)
        page.evaluate("() => document.documentElement.setAttribute('data-theme', 'light')")
        page.wait_for_timeout(200)
        page.screenshot(path=str(BASELINE_DIR / f"baseline_{name}_light.png"))

        # Dark theme
        page.evaluate("() => document.documentElement.setAttribute('data-theme', 'dark')")
        page.wait_for_timeout(200)
        page.screenshot(path=str(BASELINE_DIR / f"baseline_{name}_dark.png"))

    # Capture Settings Modal & Drawers at 1120x780
    page.set_viewport_size({"width": 1120, "height": 780})
    page.goto(UI_HTML)
    page.wait_for_timeout(200)

    # Settings Modal
    page.evaluate("() => openSettingsModal()")
    page.wait_for_timeout(300)
    page.screenshot(path=str(BASELINE_DIR / "baseline_settings_modal_light.png"))

    page.evaluate("() => document.documentElement.setAttribute('data-theme', 'dark')")
    page.wait_for_timeout(200)
    page.screenshot(path=str(BASELINE_DIR / "baseline_settings_modal_dark.png"))

    # Close modal & open Help drawer
    page.evaluate("() => closeSettingsModal()")
    page.wait_for_timeout(200)
    page.evaluate("() => openHelpDrawer()")
    page.wait_for_timeout(300)
    page.screenshot(path=str(BASELINE_DIR / "baseline_help_drawer_dark.png"))

    # Open Logs drawer
    page.evaluate("() => closeAllDrawers()")
    page.wait_for_timeout(200)
    page.evaluate("() => openLogsDrawer()")
    page.wait_for_timeout(300)
    page.screenshot(path=str(BASELINE_DIR / "baseline_logs_drawer_dark.png"))

def capture_prototypes(page):
    print("Capturing Prototype Screenshots...")
    prototypes = [
        ("mockup_a_empty_workflow.html", "mockup_a_empty"),
        ("mockup_b_mid_workflow.html", "mockup_b_mid"),
        ("mockup_c_generation_progress.html", "mockup_c_progress"),
    ]

    key_viewports = [
        (880, 640, "880px_min"),
        (1024, 768, "1024px"),
        (1120, 780, "1120px_default"),
        (1280, 800, "1280px"),
        (1920, 1080, "1920px_fullhd"),
    ]

    for proto_file, prefix in prototypes:
        proto_url = (PROTOS_DIR / proto_file).resolve().as_uri()

        for w, h, vp_name in key_viewports:
            page.set_viewport_size({"width": w, "height": h})

            # Light
            page.goto(proto_url)
            page.evaluate("() => setTheme('light')")
            page.wait_for_timeout(200)
            page.screenshot(path=str(PROTOS_OUT_DIR / f"{prefix}_{vp_name}_light.png"))

            # Dark
            page.evaluate("() => document.documentElement.setAttribute('data-theme', 'dark')")
            page.wait_for_timeout(200)
            page.screenshot(path=str(PROTOS_OUT_DIR / f"{prefix}_{vp_name}_dark.png"))

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        try:
            capture_baseline(page)
            capture_prototypes(page)
            print("Screenshot capture successfully completed!")
        finally:
            browser.close()

if __name__ == "__main__":
    main()
