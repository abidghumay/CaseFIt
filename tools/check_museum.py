"""Exercise the built museum in Chromium, including the software WebGL and illustrated paths."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--screenshots', type=Path, help='Optional directory for visual review')
args = parser.parse_args()
dist = Path(__file__).resolve().parents[1] / 'app/ui/dist'
assert (dist / 'index.html').is_file(), 'Run npm run build first'


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def snapshot(page, name):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), name
    if args.screenshots:
        page.wait_for_timeout(400)
        page.screenshot(path=args.screenshots / (name + '.png'))
    print(name, flush=True)


def ready(page):
    page.locator('.museum.is-ready .mh-stage canvas').wait_for()
    page.locator('.mh-marker:visible').first.wait_for()


def desk(page):
    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    page.locator('.cd-orbit canvas').wait_for()
    button('Preview Case C').wait_for()
    assert '10 cm too narrow' in page.locator('.cd-decision').inner_text()
    snapshot(page, 'curator-desk')
    saved = page.evaluate('localStorage.getItem("casefit.studio.v1")')
    button('Compare cases').click()
    assert '40–42%' in page.locator('.cd-compare').inner_text()
    button('View Case A').click()
    assert '48–55%' in page.locator('.cd-decision').inner_text()
    assert not button('Apply to draft').count()
    button('Back to Case B').click()
    button('Preview Case C').click()
    assert '5 cm to spare' in page.locator('.cd-decision').inner_text()
    snapshot(page, 'curator-preview')
    button('Back').click()
    button('Preview Case C').click()
    button('Apply to draft').click()
    page.locator('.stage canvas').wait_for()
    assert page.locator('.stage .tag.chosen').get_attribute('aria-label') == 'Case C'
    assert 'Mounted textile' in page.locator('.inspector').inner_text()
    assert page.evaluate('localStorage.getItem("casefit.studio.v1")') == saved
    page.get_by_title('Undo', exact=True).click()
    button('Curator’s Desk').click()
    button('Preview Case C').click()
    button('Apply to draft').click()
    button('Save revision').click()
    page.get_by_text('Revision 2', exact=True).first.wait_for()
    page.goto(page.url.split('#')[0])
    page.reload()
    page.locator('.cd h1').wait_for()
    button('Open checks').wait_for()
    assert 'Revision 2' in page.locator('.cd-meta').text_content()
    assert page.locator('.cd-marker.active').get_attribute('aria-label') == 'Inspect Case C'
    button('Explore Collections').click()
    ready(page)
    button('Back to Curator’s Desk').click()
    page.locator('.cd-footer button').nth(2).click()
    page.get_by_text('Human review', exact=True).first.wait_for()
    print('Curator comparison, preview, undo, save, return and navigation passed.')


def visit(page):
    page.get_by_role('button', name='Explore Collections').click()
    ready(page)
    snapshot(page, 'hall')
    center = page.locator('.mh-marker').nth(1)
    before = center.bounding_box()
    page.keyboard.down('w')
    page.wait_for_function(
        "top => Math.abs(document.querySelectorAll('.mh-marker')[1].getBoundingClientRect().top-top)>2",
        arg=before['y'])
    page.keyboard.up('w')
    snapshot(page, 'walk-forward')
    page.get_by_label('Reset view').click()
    for index in range(3):
        ready(page)
        page.locator('.mh-marker').nth(index).click()
        page.locator('.mh-scene').wait_for()
        ready(page)
        snapshot(page, 'site-' + str(index))
        page.get_by_role('button', name='About this site').click()
        assert page.locator('.mh-history a').get_attribute('href').startswith('https://')
        page.keyboard.press('Escape')
        page.get_by_title('Guided tour', exact=True).click()
        for _ in range((index + 2) % 3):
            page.get_by_title('Next stop').click()
        page.locator('.mh-tour button').nth(1).click()
        page.locator('.mh-orbit canvas').wait_for()
        page.locator('.mh-orbit').press('ArrowRight')
        page.get_by_label('Zoom in').click()
        page.get_by_label('Zoom out').click()
        snapshot(page, 'object-' + str(index))
        page.locator('.mh-cta').click()
        page.get_by_title('Next stop').click()
        page.locator('.mh-return').click()
    ready(page)
    page.get_by_label('Collection, 3 selected').click()
    assert page.locator('.mh-list > div').count() == 3
    snapshot(page, 'collection')
    page.locator('.mh-cta').click()
    page.locator('.stage canvas').wait_for()
    snapshot(page, 'studio-draft')
    page.get_by_label('Spotlight brightness').fill('30')
    assert page.get_by_text('30%', exact=True).count() == 1
    page.get_by_label('Move or swap contents').select_option(value='vitrine-5')
    page.get_by_title('Undo', exact=True).click()
    page.get_by_title('Redo', exact=True).click()
    page.get_by_role('button', name='Save revision').click()
    page.get_by_text('Revision 2', exact=True).first.wait_for()
    page.reload()
    page.get_by_role('button', name='Curator’s Desk').click()
    page.get_by_text('4 objects · 6 cases').wait_for()
    page.get_by_role('button', name='Explore Collections').click()
    ready(page)
    page.get_by_label('Collection, 3 selected').click()
    assert page.locator('.mh-list > div').count() == 3
    print('Mixed collection persisted through a saved studio revision.')


def touch(page):
    page.get_by_text('Preview Case C', exact=True).wait_for()
    page.get_by_label('Inspect Case A', exact=True).wait_for()
    snapshot(page, 'curator-mobile')
    page.get_by_label('Inspect Case A', exact=True).tap()
    page.get_by_text('Back to Case B', exact=True).tap()
    page.get_by_role('button', name='Explore Collections').tap()
    ready(page)
    page.locator('.mh-pad').wait_for()
    snapshot(page, 'mobile')
    page.get_by_label('Focus Macedonia').tap()
    page.locator('.mh-tour button').nth(1).tap()
    page.locator('.mh-scene').wait_for()
    ready(page)
    snapshot(page, 'mobile-site')
    page.get_by_title('Guided tour', exact=True).tap()
    page.locator('.mh-tour button').nth(1).tap()
    page.locator('.mh-orbit canvas').wait_for()
    snapshot(page, 'mobile-object')
    page.locator('.mh-cta').tap()
    page.get_by_label('Collection, 1 selected').tap()
    snapshot(page, 'mobile-collection')


def illustrated(page):
    page.locator('.cd-flat').wait_for()
    page.get_by_text('Preview Case C', exact=True).click()
    page.get_by_role('button', name='Explore Collections').click()
    page.locator('.mh-fallback-art button').last.click()
    page.locator('.mh-scene').wait_for()
    page.locator('.mh-fallback-art button').first.click()
    page.locator('.mh-cta').click()
    page.get_by_label('Collection, 1 selected').click()
    page.locator('.mh-list').wait_for()
    snapshot(page, 'illustrated')


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(dist))) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as engine:
        browser = engine.chromium.launch(args=['--enable-unsafe-swiftshader'])
        for run in (desk, visit, touch, illustrated):
            mobile = run == touch
            page = browser.new_page(
                viewport={'width': 390, 'height': 844} if mobile else {'width': 1280, 'height': 760},
                has_touch=mobile, reduced_motion='reduce')
            page.set_default_timeout(30000)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('response', lambda r: errors.append(r.url) if r.status >= 400 else None)
            if run == illustrated:
                page.add_init_script("""
                    const get = HTMLCanvasElement.prototype.getContext;
                    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
                        return type.startsWith('webgl') ? null : get.call(this, type, ...args);
                    };
                """)
            page.goto(f'http://127.0.0.1:{server.server_port}/')
            run(page)
            assert not errors, errors
            page.close()
        browser.close()
    server.shutdown()
print('Museum desktop, touch and fallback checks passed.')
