"""Optional visual regression exercise against the production UI build."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = root / "app/ui/dist"
assert (dist/"index.html").exists(), "Run the UI build first"
out = root / "tools/cfd/runs"
out.mkdir(exist_ok=True)
with ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(dist))) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width":1150,"height":1040})
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.set_default_timeout(8000)
        page.goto(f"http://127.0.0.1:{server.server_port}/#physics")
        page.wait_for_load_state("networkidle")
        page.get_by_text("CFD snapshot matched",exact=False).wait_for()
        page.screenshot(path=str(out/"room.png"),full_page=True)
        page.get_by_text("First sample above 55% at 32 h 21 min").wait_for()
        page.get_by_label("Air exchanges per day").press("Home")
        page.get_by_text("No crossing in 96 h").wait_for()
        page.get_by_label("Time of day").press("End")
        assert "24:00 UTC" in page.locator(".cf-clock").inner_text()
        for position in ("B","A"):
            page.get_by_label("Case position").select_option(position)
            for setting in ("closed","open"):
                page.get_by_label("North window").select_option(setting)
                page.get_by_role("button",name="Airflow").click()
                page.get_by_text("Saved 2D CFD",exact=False).wait_for()
                assert "matched" in page.get_by_role("status").inner_text()
        page.screenshot(path=str(out/"airflow.png"),full_page=True)
        page.get_by_label("Room conditioning").select_option("off")
        page.get_by_text("Multizone only",exact=False).wait_for()
        assert page.get_by_role("button",name="Airflow").is_disabled()
        page.get_by_role("button",name="Humidity").click()
        page.set_viewport_size({"width":390,"height":844})
        page.screenshot(path=str(out/"mobile.png"),full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        page.context.set_offline(True)
        page.goto((root.parent / "CaseFit-Twin.html").as_uri())
        page.get_by_text("CFD snapshot matched",exact=False).wait_for()
        page.get_by_role("button",name="Airflow").click()
        page.get_by_text("Saved 2D CFD",exact=False).wait_for()
        page.get_by_text("First sample above 55% at 32 h 21 min").wait_for()
        assert not errors, errors
        print("Offline HTML passed with network disabled")
        browser.close()
        print("Passed all four saved CFD views, clock, outage fallback, humidity and mobile width")
    server.shutdown()
