"""Exercise the local production build with actual drawing files and no Jira traffic."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

def exercise(page, base):
    def click(name):
        page.get_by_role('button', name=name, exact=True).click()
    page.goto(base + '/#parchment')
    click('Simulate 72 hours')
    click('72 h')
    forecast = page.locator('.rh-timeline').inner_text()
    assert '45–55%' in forecast and '55.57%' in forecast, forecast
    print('72-hour simulation verified', flush=True)
    click('Close simulation')
    click('Studio')
    click('Import floor plan')
    page.locator('.drawing-file input').set_input_files(str(root/'app/ui/src/east-gallery.dxf'))
    page.locator('.drawing-map polygon').first.wait_for()
    assert page.locator('.drawing-map polygon').count() == 2
    if os.environ.get('CASEFIT_PROOF'):
        page.screenshot(path=Path(os.environ['CASEFIT_PROOF']) / 'import.png')
    assert '96 m²' in page.locator('.drawing-list').inner_text()
    click('Apply floor plan')
    page.locator('.plan.viewport').wait_for()
    assert 'North Annex' in page.locator('.plan.viewport').text_content()
    page.get_by_title('Undo', exact=True).click()
    assert 'North Annex' not in page.locator('.plan.viewport').text_content()
    click('Import floor plan')
    click('Try East Gallery DXF')
    click('Apply floor plan')
    click('3D view')
    page.locator('.stage canvas').wait_for()
    if os.environ.get('CASEFIT_PROOF'):
        page.wait_for_timeout(550)
        page.screenshot(path=Path(os.environ['CASEFIT_PROOF']) / 'rooms.png')
    print('DXF file, undo, example and 3D verified', flush=True)
    click('Environment')
    page.get_by_label('Edit room').select_option(label='North Annex')
    page.get_by_label('Initial temperature').fill('19')
    page.get_by_label('Initial humidity').fill('50')
    page.get_by_label('Chart case').select_option(label='Case B')
    readings = page.get_by_label('Room comparison')
    readings.get_by_text('19 °C · 50% RH', exact=True).wait_for()
    assert '20 °C · 68% RH' in readings.inner_text()
    if os.environ.get('CASEFIT_PROOF'):
        page.screenshot(path=Path(os.environ['CASEFIT_PROOF']) / 'conditions.png')
    page.get_by_label('Chart metric').select_option('lux')
    assert 'Verified ceiling · 50 lux' in page.locator('.object-reading').inner_text()
    assert '85% transmission' in page.locator('.object-reading').inner_text()
    assert '38.8 lux' in page.locator('.object-reading').inner_text()
    if os.environ.get('CASEFIT_PROOF'):
        page.screenshot(path=Path(os.environ['CASEFIT_PROOF']) / 'light.png')
    click('Requirements')
    assert page.locator('.sheet').first.locator('article').count()==7
    page.locator('.loan-guide summary').click()
    if os.environ.get('CASEFIT_PROOF'):
        page.screenshot(path=Path(os.environ['CASEFIT_PROOF']) / 'limits.png')
    assert 'Display limits added' in page.locator('.loan-guide').inner_text()
    click('Save & run checks')
    page.wait_for_function("""() => JSON.parse(localStorage.getItem('casefit.parchment.v1')).job?.status === 'done'""", timeout=60000)
    board = page.evaluate("JSON.parse(localStorage.getItem('casefit.parchment.v1'))")
    assert len(board['draft']['plan']['layout']['zones']) == 2
    assert board['draft']['plan']['layout']['zones'][1]['baselineTempK'] == 292.15
    checks = board['job']['result']['validation']['findings']
    assert [f['metric'] for f in checks if f['status'] != 'meets_checked_conditions']==['relative_humidity'], checks
    print('Multiroom revision and all seven checks verified', flush=True)
    click('Curator’s Desk')
    click('Preview Case C')
    click('Apply to draft')
    click('Save & run checks')
    page.wait_for_function("""() => {
        const b = JSON.parse(localStorage.getItem('casefit.parchment.v1'));
        return b.draft.plan.revision === 3 && b.job?.status === 'done';
    }""", timeout=60000)
    board = page.evaluate("JSON.parse(localStorage.getItem('casefit.parchment.v1'))")
    assert board['draft']['plan']['layout']['objects'][0]['assignedCaseId'] == 'case-c'
    assert board['job']['result']['validation']['overallStatus'] == 'meets_checked_conditions'
    print('Case C passed after the multiroom move', flush=True)
    click('Designer')
    click('Import floor plan')
    # Generate an enclosed vector room in a one-page PDF with the browser.
    doc = page.context.browser.new_page()
    doc.set_content('<div style="margin:50px;border:6px solid black;width:480px;height:320px"></div>')
    for ext, mime in [('png','image/png'),('jpeg','image/jpeg')]:
        image = doc.screenshot(type=ext)
        page.locator('.drawing-file input').set_input_files({'name':'plan.'+ext,'mimeType':mime,'buffer':image})
        page.locator('.drawing-map polygon').first.wait_for()
        click('Cancel')
        click('Import floor plan')
    pdf = doc.pdf(width='640px',height='480px')
    doc.close()
    page.locator('.drawing-file input').set_input_files({'name':'plan.pdf','mimeType':'application/pdf','buffer':pdf})
    poly = page.locator('.drawing-map polygon').first
    poly.wait_for()
    box = poly.bounding_box()
    assert page.get_by_role('button',name='Apply floor plan').is_disabled()
    for x in [box['x']+1, box['x']+box['width']-1]:
        page.mouse.click(x, box['y']+box['height']/2)
    page.get_by_label('Known length (m)').fill('12')
    click('Apply floor plan')
    page.locator('.plan.viewport').wait_for()
    assert 'North Annex' not in page.locator('.plan.viewport').text_content()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    print('PNG, JPEG, PDF detection, scale calibration and 2D plan verified', flush=True)

with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'app/ui/dist'))) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as engine:
        browser=engine.chromium.launch(args=['--enable-unsafe-swiftshader'])
        page=browser.new_page(viewport={'width':1366,'height':768},reduced_motion='reduce')
        page.set_default_timeout(20000)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        try:
            exercise(page,'http://127.0.0.1:'+str(server.server_port))
            assert not errors, errors
        except Exception:
            print(page.locator('body').inner_text()[:1400],errors)
            raise
        finally:
            browser.close()
            server.shutdown()
