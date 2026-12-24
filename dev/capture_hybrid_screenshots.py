import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

WORKSPACE = Path(".").resolve()
OUT = WORKSPACE / "dev" / "screenshots" / "hybrid"
OUT.mkdir(parents=True, exist_ok=True)
PROTOS = WORKSPACE / "dev" / "prototypes"

VIEWPORTS = [
    (880, 640, "880px_min"),
    (1120, 780, "1120px_default"),
    (1920, 1080, "1920px_fullhd"),
]

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        url = (PROTOS / "hybrid_workbench_prototype.html").resolve().as_uri()

        for w, h, vp_label in VIEWPORTS:
            page.set_viewport_size({"width": w, "height": h})

            # Light theme (default Packages stage)
            page.goto(url)
            page.evaluate("() => setTheme('light')")
            page.wait_for_timeout(250)
            page.screenshot(path=str(OUT / f"hybrid_workbench_{vp_label}_light.png"))

            # Dark theme
            page.evaluate("() => setTheme('dark')")
            page.wait_for_timeout(250)
            page.screenshot(path=str(OUT / f"hybrid_workbench_{vp_label}_dark.png"))

            # Open Inspector Drawer in Light theme
            page.evaluate("() => setTheme('light')")
            page.evaluate("() => openClassInspector('BSCS 3-1', 'COSC 101 - Advanced Database Systems', 'BSCS_3-1_ROSTER_OFFICIAL.xlsx', 36)")
            page.wait_for_timeout(250)
            page.screenshot(path=str(OUT / f"hybrid_workbench_inspector_{vp_label}_light.png"))

            # Open Inspector Drawer in Dark theme
            page.evaluate("() => setTheme('dark')")
            page.wait_for_timeout(250)
            page.screenshot(path=str(OUT / f"hybrid_workbench_inspector_{vp_label}_dark.png"))

        browser.close()
    print("Hybrid Workbench screenshots captured successfully!")

if __name__ == "__main__":
    main()

