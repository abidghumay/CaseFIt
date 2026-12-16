"""Run the built Forge UI with a controlled bridge. No credentials or Jira requests."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = root / 'app/forge/static'
assert (dist / 'index.html').exists(), 'Build Forge first'
bridge = """
const ctx = {moduleKey:'casefit-issue-panel',extension:{project:{id:'1'},issue:{key:'MUS-77'}}};
const access = {actor:'demo',project:'1',id:'77',key:'MUS-77',edit:true,review:true,verify:true};
globalThis.__bridge={callBridge:async (name,args)=>{
  if(name==='getContext')return ctx;
  if(name==='invoke' && args.functionKey==='workspace'){
    const p=args.payload;
    if(p.issue!=='MUS-77')throw Error('Issue mismatch');
    if(p.action==='open')return {data:{access,changedSources:[]}};
    if(p.action==='save' && p.expected===0){
      const d=p.draft;
      globalThis.savedIds = d.plan.layout.objects.map(o => o.objectId);
      d.plan.revision=1;
      return {data:{access,changedSources:[],board:{draft:d,history:[],reviews:[]}}};
    }
    throw Error('Unexpected action');
  }
}};
"""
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
                    page.get_by_role('button', name='Studio', exact=True).click()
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
print('Forge Custom UI passed panel, project-page and museum save checks using a simulated bridge.')
