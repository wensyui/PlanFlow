import subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
code=subprocess.check_output(['node','--input-type=module','-e',"""import {buildSync} from 'esbuild';process.stdout.write(buildSync({stdin:{contents:"import {createRoot} from 'react-dom/client';import {TrafficCard} from './src/components/traffic';createRoot(document.body).render(<TrafficCard token={async()=> 'mock'}/>)",loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic'}).outputFiles[0].text)"""]).decode()
ext=Path('extensions/v2free').resolve()
calls=[]
saved={}
def mock(route):
    url=route.request.url
    if url=='https://cdn.maxo.top/user':
        calls.append(url)
        text='主套餐剩余:[VIP2]0B 流量包剩余:99.98GB 今日已用:486.32MB 下次重置:2027-01-17' if len(calls)==1 else '<input type=password>'
        route.fulfill(content_type='text/html; charset=utf-8',body='<body>'+text+'</body>')
    elif url=='https://planflow-c6a.pages.dev/api/traffic':
        if route.request.post_data:
            saved.update(route.request.post_data_json,updated=1798528000000)
        route.fulfill(json={'snapshot':saved or None})
    elif url=='https://planflow-c6a.pages.dev/':
        route.fulfill(content_type='text/html',body='<body></body>')
    else:
        route.abort()
with sync_playwright() as pw, tempfile.TemporaryDirectory() as profile:
    # The extension's initial tabs.create navigation precedes Playwright routing.
    # Start on a blank tab and let Playwright supply the simulated navigation.
    fixture=Path(profile)/'extension'
    fixture.mkdir()
    for f in ext.iterdir():
        if f.is_file():
            (fixture/f.name).write_text(f.read_text(encoding='utf8').replace("url:'https://cdn.maxo.top/user'","url:'about:blank'"),encoding='utf8')
    ext=fixture
    ctx=pw.chromium.launch_persistent_context(profile,channel='msedge',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    try:
        ctx.route('**/*',mock)
        page=ctx.new_page()
        page.set_default_timeout(8500)
        page.goto('https://planflow-c6a.pages.dev/')
        page.evaluate("(css)=>{let s=document.createElement('style');s.textContent=css;document.head.append(s)}",Path('src/styles.css').read_text(encoding='utf8'))
        page.add_script_tag(content=code)
        button=page.locator('[data-planflow-traffic]')
        button.wait_for()
        ctx.on('page',lambda tab:tab.goto('https://cdn.maxo.top/user'))
        assert not calls
        button.click()
        page.wait_for_function("document.body.innerText.includes('99.98')")
        assert len(calls)==1 and saved['pack']=='99.98GB'
        button.click()
        page.wait_for_function("document.body.innerText.includes('登录后')")
        assert len(calls)==2 and saved['pack']=='99.98GB'
        page.set_viewport_size(dict(width=360,height=740))
        assert not button.is_visible()
        print('manual query, expired login, mobile passed')
    finally:
        print(page.locator('body').inner_text(),len(calls))
        ctx.close()
