"""Check file imports, sample selection and cross-device interactions under /clockdrift/."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import shutil
import tempfile
import threading
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = b"""timestamp,offset_ms
2026-11-01T00:00:00Z,5
2026-11-01T12:00:00Z,48.2
2026-11-02T00:00:00Z,91.4
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(page, url, width):
    page.set_viewport_size({"width": width, "height": 920})
    page.goto(url)
    loc = page.locator
    expect(loc("#count")).to_have_text("169")
    expect(loc("#day")).to_have_text("+0.0531 s")
    assert loc("#examples").bounding_box()["y"] < 780
    assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
    page.screenshot(path=str(ROOT / f"browser-checks/{width}.png"), full_page=True)
    loc("#temp").click()
    expect(loc("#lowerTitle")).to_contain_text("°C")
    loc("#primary").click(position={"x": 65, "y": 41})
    expect(loc("#index")).to_have_text("1")
    loc("#reading").press("ArrowRight")
    expect(loc("#index")).to_have_text("2")
    loc("#pin").click()
    loc("#reading").press("Home")
    expect(loc("#compare")).to_contain_text("#1 → #2 in 1 h")
    loc("#slowest").click()
    expect(loc("#index")).to_have_text("26")
    expect(loc("#rtt")).to_have_attribute("aria-pressed","true")
    expect(loc("#network")).to_contain_text("113.33 ms")
    loc("#examples").select_option("1")
    expect(loc("#pin")).to_have_attribute("aria-pressed","false")
    loc("#step").click()
    expect(loc("#compare")).to_contain_text("Offset change +269.381 ms")
    expect(loc("#compare")).to_contain_text("Includes a possible clock jump")
    assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
    expect(loc("#message")).to_contain_text("1 possible clock jump")
    expect(loc("#ppm")).to_have_text("—")
    loc("#segment").click()
    expect(loc("#count")).to_have_text("31")
    expect(loc("#direction")).to_have_text("Losing time")
    loc("#window").select_option("24")
    expect(loc("#count")).to_have_text("25")
    loc("#filters summary").click()
    loc("#jump").fill("0")
    expect(loc("#save")).to_be_disabled()
    loc("#jump").fill("100")
    loc("#limit").fill("0")
    expect(loc("#save")).to_be_disabled()
    assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
    loc("#reset").click()
    expect(loc("#count")).to_have_text("73")
    loc("#file").set_input_files({"name":"<b>My log</b>.csv","mimeType":"text/csv","buffer": SAMPLE})
    expect(loc("#count")).to_have_text("3")
    expect(loc("#ppm")).to_have_text("+1")
    expect(loc("#day")).to_have_text("+0.0864 s")
    assert loc("#name b").count() == 0
    expect(loc("#secondary")).to_be_hidden()
    expect(loc("#slowest")).to_be_disabled()
    loc("#pin").click()
    loc("#reading").press("Home")
    expect(loc("#compare")).to_have_text("#1 → #3 in 24 h · Offset change +86.4 ms")
    loc("#jump").fill("20")
    expect(loc("#message")).to_contain_text("2 possible clock jumps")
    loc("#reset").click()
    loc("#file").set_input_files({"name":"bad.csv","mimeType":"text/csv","buffer": b"bad,header"})
    expect(loc("#error")).to_contain_text("CSV not loaded")
    expect(loc("#count")).to_have_text("3")
    with page.expect_download() as info:
        loc("#save").click()
    csv = info.value.path().read_text()
    assert len(csv.splitlines()) == 4 and "91.4" in csv
    with page.expect_download() as info:
        page.locator("a[download='clock_logger.py']").click()
    assert info.value.path().read_bytes() == (ROOT/"web/clock_logger.py").read_bytes()
    page.reload()
    expect(loc("#count")).to_have_text("169")


def main():
    (ROOT/"browser-checks").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as temporary:
        shutil.copytree(ROOT/"dist", Path(temporary)/"clockdrift")
        server = ThreadingHTTPServer(("127.0.0.1",0), partial(QuietHandler, directory=temporary))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
                page = browser.new_page()
                errors=[]
                page.on("pageerror", lambda error: errors.append(str(error)))
                url = os.environ.get("CLOCK_TEST_URL",f"http://127.0.0.1:{server.server_port}/clockdrift/")
                for width in [1280,360,320]:
                    check(page,url,width)
                assert not errors,errors
                browser.close()
            print("Passed offset, delay, correction, controls, upload, export and logger checks at all widths")
        finally:
            server.shutdown()


if __name__=="__main__":
    main()
