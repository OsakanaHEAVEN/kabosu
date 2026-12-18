from playwright.sync_api import sync_playwright
from pathlib import Path
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=__import__('os').getenv('CHROME_PATH'),args=['--no-sandbox','--disable-gpu'])
 t=b.new_page();t.set_default_timeout(2500);errs=[];t.on('pageerror',lambda e:errs.append(str(e)))
 t.goto(Path(__file__).resolve().with_name('index.html').resolve().as_uri())
 def key(k):
  t.wait_for_timeout(65);t.keyboard.press(k)
 def click(x):t.get_by_text(x,exact=True).first.click()
 key('Enter');key('f');key('1');t.reload();key('Enter')
 for i in range(9):key('2')
 print(t.locator('main').inner_text()[:100],errs)
 click('誤答・印を確認')
 for i in range(3):key('Space')
 click('別の1問');key('1');click('元の解説へ');key('Escape');click('ホーム');click('実戦演習')
 for i in range(10):key('3')
 key('1');key('Enter')
 print(t.locator('main').inner_text()[:100],errs)
 assert t.evaluate('s.history.length')==21 and not errs
 click('ホーム')
 with t.expect_download() as d:click('進捗を書き出す')
 t.on('dialog',lambda dialog:dialog.accept())
 t.locator('input').set_input_files(d.value.path())
 t.wait_for_timeout(150)
 assert t.evaluate('s.history.length')==21 and not errs
 key('Enter');key('Space')
 assert t.evaluate("s.pos===1&&s.choices[0]===-1")
 print('PASS')
