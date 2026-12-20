"""Run the built Forge UI with a controlled bridge. No credentials or Jira requests."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from subprocess import check_output
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = root / 'app/forge/static'
assert (dist / 'index.html').exists(), 'Build Forge first'
assessment = check_output([
    "node", "--input-type=module", "-e",
    """import {assess, localAccess, saveRevision, starter} from '@casefit/studio';
    const {draft} = saveRevision(undefined, starter(localAccess), 0, localAccess, 'now');
    console.log(JSON.stringify(assess(draft)));"""
], cwd=root, text=True)
bridge = "const result = " + assessment + ";\n" + """
const ctx = {moduleKey:'casefit-issue-panel',extension:{project:{id:'1'},issue:{key:'MUS-77'}}};
const access = {actor:'demo',project:'1',id:'77',key:'MUS-77',edit:true,review:true,verify:true};
let board;
function workspace(){
  return {data:structuredClone({access,changedSources:[],board})};
}
globalThis.__bridge={callBridge:async (name,args)=>{
  if(name==='getContext')return ctx;
  if(name==='invoke' && args.functionKey==='workspace'){
    const p=args.payload;
    if(p.issue!=='MUS-77')throw Error('Issue mismatch');
    if(p.action==='open')return workspace();
    if(p.action==='save' && p.expected===0){
      const d=structuredClone(p.draft);
      globalThis.savedIds = d.plan.layout.objects.map(o => o.objectId);
      d.plan.revision=1;
      board={draft:d,history:[],reviews:[]};
      return workspace();
    }
    if(p.action==='run' && p.expected===1){
      // Storage can return the same document with a different property order.
      board.draft.plan=Object.fromEntries(Object.entries(board.draft.plan).reverse());
      board.job={id:'1',status:'queued',started:new Date().toISOString()};
      return workspace();
    }
    if(p.action==='status'){
      if (globalThis.pending) await globalThis.pending;
      board.draft=Object.fromEntries(Object.entries(board.draft).reverse());
      board.job={...board.job,status:'done',result};
      return {data:{revision:1,status:'done'}};
    }
    throw Error('Unexpected action');
  }
}};
"""
def navigate_from_bottom(page, target):
    page.evaluate('scrollTo(0, document.body.scrollHeight)')
    assert page.evaluate('scrollY') > 0
    # A native click would scroll the control into view and mask a stale scroll offset.
    target.evaluate('el => el.click()')
    page.wait_for_function('scrollY === 0', timeout=3000)

with ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(dist))) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as p:
        browser=p.chromium.launch(args=['--enable-unsafe-swiftshader'])
        for panel,museum in [(True, False), (False, False), (False, True)]:
            page=browser.new_page(reduced_motion='reduce', viewport={'width': 480 if panel else 1280, 'height':900})
            page.set_default_timeout(30000)
            errors=[]
            page.on('pageerror',lambda err: errors.append(str(err)))
            page.add_init_script(bridge if panel else bridge.replace('casefit-issue-panel','casefit-project-page').replace(",issue:{key:'MUS-77'}",""))
            page.goto(f'http://127.0.0.1:{server.server_port}/')
            if not panel:
                page.get_by_label('Jira issue key').fill('MUS-77')
                if not museum:
                    page.wait_for_load_state('networkidle')
                    size = page.evaluate('performance.getEntriesByType("resource").reduce((n,r)=>n+r.decodedBodySize,0)')
                    assert size < 1_000_000, f'Opening the issue picker loaded {size} bytes'
                    assert not page.evaluate('performance.getEntriesByType("resource").some(r=>r.name.includes("/Studio-"))')
                page.get_by_role('button',name='Open plan').click()
            if museum:
                page.get_by_role('button',name='Explore Collections').click()
                page.locator('.mh-marker').nth(1).click()
                page.locator('.mh-scene').wait_for()
                page.locator('.mh-marker').nth(1).click()
                page.locator('.mh-orbit canvas').wait_for()
                page.get_by_role('button',name='Add to collection').click()
                page.get_by_label('Collection, 1 selected').click()
                page.get_by_role('button',name='Design exhibition').click()
            else:
                page.get_by_role('button',name='Load synthetic gallery').click()
                if not panel:
                    page.get_by_role('button', name='Preview Case C').click()
                    assert 'MUS-77' in page.locator('.cd-meta').inner_text()
                    page.get_by_role('button', name='Back', exact=True).click()
                    page.set_viewport_size({'width': 960, 'height': 480})
                    navigate_from_bottom(page, page.get_by_role('button', name='Full checks', exact=False))
                    page.get_by_text('Current layout', exact=True).wait_for()
                    navigate_from_bottom(page, page.locator('nav').get_by_text('Designer', exact=True))
            if panel:
                page.locator('.actions').get_by_role('button',name='Save & run checks').click()
                page.get_by_role('button',name='Cancel checks').wait_for()
                assert not page.locator('.unsaved').count(), 'Queued job made a clean draft dirty'
                page.get_by_text('Forge assessment · Revision 1',exact=True).wait_for()
                assert page.get_by_role('button',name='Save revision').is_disabled()
                page.locator('nav').get_by_text('Review',exact=True).click()
                page.get_by_label('Review decision').wait_for()
                page.locator('nav').get_by_text('Checks',exact=True).click()
                # A real edit while checks run must survive the final refresh.
                page.evaluate('() => { window.pending = new Promise(resolve => window.complete = resolve) }')
                page.locator('.actions').get_by_role('button',name='Run checks',exact=True).click()
                page.get_by_role('button',name='Cancel checks').wait_for()
                page.get_by_title('Plan settings',exact=True).click()
                page.get_by_label('Exhibition name').fill('Changed during checks')
                page.get_by_role('button',name='Done',exact=True).click()
                page.evaluate('window.complete()')
                page.get_by_role('button',name='Cancel checks').wait_for(state='hidden')
                page.get_by_text('Changed during checks',exact=True).wait_for()
                assert page.locator('.unsaved').is_visible()
                assert not page.get_by_text('Forge assessment · Revision 1',exact=True).count()
                page.get_by_title('Undo',exact=True).click()
                page.get_by_text('Forge assessment · Revision 1',exact=True).wait_for()
            else:
                page.get_by_role('button',name='Save revision').click()
            page.get_by_text('Revision 1',exact=True).first.wait_for()
            if museum:
                assert page.evaluate("savedIds.includes('museum-4')")
            if not panel:
                page.locator('.stage canvas, .stage svg.plan').first.wait_for()
            page.get_by_text('Case B fails opening width', exact=False).first.wait_for()
            assert 'Local demo' not in page.locator('main').inner_text()
            assert page.evaluate('localStorage.length')==0
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert not errors,errors
            page.close()
        browser.close()
    server.shutdown()
print('Forge UI passed startup, navigation, panel, queued checks, draft edits, review and museum save checks.')
