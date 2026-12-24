import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

WORKSPACE = Path(".").resolve()
OUT = WORKSPACE / "dev" / "screenshots" / "concepts"
OUT.mkdir(parents=True, exist_ok=True)
PROTOS = WORKSPACE / "dev" / "prototypes"

CONCEPTS = [
    ("concept_1_progressive_studio.html", "concept_1_progressive_studio"),
    ("concept_2_master_detail.html", "concept_2_master_detail"),
    ("concept_3_manifest_grid.html", "concept_3_manifest_grid"),
]

VIEWPORTS = [
    (880, 640, "880px_min"),
    (1120, 780, "1120px_default"),
    (1920, 1080, "1920px_fullhd"),
]

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()

        for proto_file, name in CONCEPTS:
            url = (PROTOS / proto_file).resolve().as_uri()

            for w, h, vp_label in VIEWPORTS:
                page.set_viewport_size({"width": w, "height": h})

                # Light theme
                page.goto(url)
                page.evaluate("() => setTheme('light')")
                page.wait_for_timeout(200)
                page.screenshot(path=str(OUT / f"{name}_{vp_label}_light.png"))

                # Dark theme
                page.evaluate("() => setTheme('dark')")
                page.wait_for_timeout(200)
                page.screenshot(path=str(OUT / f"{name}_{vp_label}_dark.png"))

        browser.close()
    print("Concept screenshots captured successfully!")

if __name__ == "__main__":
    main()

