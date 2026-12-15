"""Optional visual regression exercise against the production UI build."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = root / "app/ui/dist"
assert (dist/"index.html").exists(), "Run the UI build first"
out = root / "tools/cfd/runs"
out.mkdir(exist_ok=True)
def check_assignment(page):
    page.get_by_text("unassigned -> Case C", exact=False).wait_for()
    summary = page.get_by_role("region", name="Current plan simulation")
    assert "90 days" in summary.inner_text()
    assignment = page.get_by_label("assigned case", exact=False)
    assignment.select_option("case-a")
    page.get_by_text("conflicts_with_checked_conditions", exact=True).wait_for()
    page.get_by_text("Case A -> Case C", exact=False).wait_for()
    assignment.select_option("case-c")
    page.get_by_text("meets_checked_conditions", exact=True).wait_for()
    page.get_by_text("No object reassignments", exact=False).wait_for()
    before = summary.inner_text()
    assert "Case C" in before and "Predicted RH" in before
    page.get_by_role("button", name="Environmental Twin").click()
    assert summary.inner_text() == before
    page.get_by_role("button", name="Constraints & Candidates").click()
    assert assignment.input_value() == "case-c"
    page.get_by_role("button", name="Amend Upper RH").click()
    page.get_by_text("No verified feasible candidate found.").wait_for()
    assert page.get_by_text("cand-1", exact=True).count() == 0
    page.get_by_role("button", name="Reset Fixture").click()
    extract = page.get_by_role("button", name="Extract Proposed Clauses")
    extract.click()
    extract.click()
    verify = page.get_by_role("button", name="Verify", exact=True)
    assert verify.count() == 3, "Repeated extraction must not duplicate proposals"
    verify.first.click()
    assert verify.count() == 2
    for _ in range(2):
        page.get_by_role("button", name="Reject", exact=True).first.click()
    assignment.select_option("case-c")
    page.get_by_text("meets_checked_conditions", exact=True).wait_for()
    print("Passed assignment, revalidation, proposal identity, rejection and recommendation invalidation")

def check_study(page):
    study = page.get_by_role("region", name="Layout stress test")
    study.get_by_role("button", name="Compare both positions").click()
    study.get_by_text("60 runs", exact=False).first.wait_for(timeout=45000)
    assert "50 usable" in study.inner_text()
    assert "0/25" in study.inner_text()
    study.get_by_role("button", name="Cold arrival").click()
    assert "10 of 10" in study.inner_text()
    assert "−2.66" in study.inner_text() or "-2.66" in study.inner_text()
    study.get_by_role("button", name="HVAC outage").click()
    assert "No reading above" in study.inner_text()
    study.get_by_label("Illustrative RH limit").press("Home")
    assert "0 min" in study.inner_text()
    study.get_by_role("button", name="Humidity spike").click()
    assert "5/5" in study.inner_text()
    assert "25/25" in study.inner_text()
    study.get_by_label("Illustrative RH limit").fill("49.5")
    assert "49.5%" in study.inner_text()
    assert "NaN" not in study.inner_text()
    assert "Infinity" not in study.inner_text()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

with ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(dist))) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        assignment_page = browser.new_page()
        assignment_errors = []
        assignment_page.on("pageerror", lambda err: assignment_errors.append(str(err)))
        assignment_page.goto(f"http://127.0.0.1:{server.server_port}/")
        check_assignment(assignment_page)
        assert not assignment_errors, assignment_errors
        assignment_page.close()
        page = browser.new_page(viewport={"width":1150,"height":1040})
        errors = []
        fields = []
        workers = []
        page.on("request", lambda req: workers.append(req.url) if "study.worker-" in req.url else None)
        page.on("request", lambda req: fields.append(req.url) if "/airflow/" in req.url else None)
        page.on("pageerror", lambda err: errors.append(str(err)))
        previews = []
        page.on("worker", lambda w: previews.append(w.url) if "preview.worker" in w.url else None)
        page.set_default_timeout(8000)
        page.goto(f"http://127.0.0.1:{server.server_port}/#physics")
        page.wait_for_load_state("networkidle")
        page.get_by_text("CFD snapshot matched",exact=False).wait_for()
        page.get_by_text("First sample above 55% at 32 h 21 min").wait_for()
        assert previews, "Preview and experiment must run in workers"
        page.get_by_label("Room humidity").fill("80")
        page.get_by_label("Room humidity").fill("50")
        page.get_by_text("No crossing in 96 h").wait_for()
        page.get_by_label("Room humidity").fill("65")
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
                page.get_by_text("CFD snapshot matched",exact=False).wait_for()
        page.screenshot(path=str(out/"airflow.png"),full_page=True)
        assert len(fields) == len(set(fields)) == 4, fields
        page.get_by_text("Mesh sensitivity", exact=False).first.wait_for()
        page.get_by_text("0.033 pp",exact=False).wait_for()
        assert not workers
        check_study(page)
        assert len(workers) == 1
        study = page.get_by_role("region", name="Layout stress test")
        study.screenshot(path=str(out/"study.png"))
        page.get_by_label("North window").select_option("closed")
        study.get_by_role("button", name="Compare both positions").wait_for()
        study.get_by_role("button", name="Compare both positions").click()
        study.get_by_role("button", name="Cancel study").click()
        study.get_by_role("button", name="Compare both positions").wait_for()
        page.get_by_label("Room conditioning").select_option("off")
        page.get_by_text("Multizone only",exact=False).wait_for()
        assert page.get_by_role("button",name="Airflow").is_disabled()
        page.get_by_role("button",name="Humidity").click()
        page.set_viewport_size({"width":390,"height":844})
        page.screenshot(path=str(out/"mobile.png"),full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        # A structurally valid but differently encoded field must fail its
        # build pin. The independent room preview must remain available.
        altered = (dist/"airflow/A-open.json").read_text().replace('{"status"', '{ "status"', 1)
        assert altered != (dist/"airflow/A-open.json").read_text()
        page.route("**/airflow/A-open.json",lambda route: route.fulfill(body=altered, content_type="application/json"))
        page.reload()
        page.get_by_text("Unverified CFD artifact",exact=False).wait_for()
        assert page.get_by_role("button",name="Airflow").is_disabled()
        assert page.get_by_role("button",name="Humidity").is_enabled()
        page.unroute("**/airflow/A-open.json")
        page.context.set_offline(True)
        offline = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root.parent / "CaseFit-Twin.html"
        page.goto(offline.as_uri())
        page.get_by_text("CFD snapshot matched",exact=False).wait_for()
        page.get_by_role("button",name="Airflow").click()
        page.get_by_text("Saved 2D CFD",exact=False).wait_for()
        page.get_by_text("First sample above 55% at 32 h 21 min").wait_for()
        check_study(page)
        page.get_by_role("region", name="Layout stress test").screenshot(path=str(out/"study-mobile.png"))
        assert not errors, errors
        print("Offline HTML passed with network disabled")
        browser.close()
        print("Passed all four saved CFD views, mesh warning, clock, outage fallback, humidity, cancellation and 60-run studies on desktop and offline mobile")
    server.shutdown()
