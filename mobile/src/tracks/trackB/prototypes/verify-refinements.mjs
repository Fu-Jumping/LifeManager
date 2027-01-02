import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { anchorDate, anchorTime } from './testClock.mjs'

const cache = process.env.npm_config_cache || process.env.NPM_CONFIG_CACHE || resolve(process.env.LOCALAPPDATA || '.', 'npm-cache')
const candidates = [process.env.PLAYWRIGHT_PATH]
for (const root of [cache, resolve(cache, '_npx')]) {
  if (!existsSync(root)) continue
  for (const item of readdirSync(root, { withFileTypes:true })) {
    if (item.isDirectory()) candidates.push(resolve(root,item.name,'node_modules','playwright'))
  }
}
const path = candidates.find(p => p && existsSync(resolve(p, 'index.mjs')))
assert(path, '请把 PLAYWRIGHT_PATH 指向本机 Playwright 包')
const { chromium } = await import(pathToFileURL(resolve(path,'index.mjs')).href)
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4387/'
const browser = await chromium.launch({ headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH })
const out = resolve(import.meta.dirname,'.checks','refinements-'+Date.now())
mkdirSync(out, { recursive:true })
console.log(out)
console.log('锚定',anchorDate,'星期五',anchorTime,'近七天复盘 2026-12-26 至 2027-01-01，含当天。周视图 2026-12-28 至 2027-01-03，周一至周日。补记日记 2026-12-30。')
const errors = []
const tap = (root, name) => root.getByRole('button',{name, exact:true}).click()
async function open(mode, width=390, height=844) {
  const page = await browser.newPage({viewport:{width,height}, hasTouch:width<1000, isMobile:width<1000,
    locale:'zh-CN',timeZone:'Asia/Shanghai', reducedMotion:'reduce',colorScheme:'light'})
  page.setDefaultTimeout(4500)
  page.on('pageerror', e=>errors.push(e.message))
  page.on('console', e=>{ if(e.type()==='error') errors.push(e.text()) })
  await page.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.protocol.startsWith('http')&&u.origin!==new URL(base).origin){ errors.push(u.href); return r.abort() }
    return r.continue()
  })
  const modules=[]
  page.on('request',r=>modules.push(new URL(r.url()).pathname))
  await page.goto(base+'?study='+mode,{waitUntil:'networkidle'})
  assert.deepEqual(modules.filter(path=>/\/(?:mobile\/src\/(?:tracks\/trackA|storage|ai|sync)|node_modules\/react-native)\//.test(path)),[],'浏览器预览加载了原生依赖')
  assert(modules.some(path=>path.endsWith('/previewBootstrap.ts')),'未加载浏览器演示入口')
  assert.equal(await page.locator('.studio[data-study]').count(),1,'缺少独立视觉样稿')
  assert.equal(await page.locator('.phone').first().locator('.tabbar button').count(),mode.includes('desk=1') ? 0 : 5)
  return page
}
async function capture(page, name) {
  await page.evaluate(()=>document.fonts.ready)
  await page.waitForTimeout(180)
  const overflow=await page.locator('.phone,.scroller,.pref-detail,.sheet,.planner,.sample-diary,.ribbon').evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className))
  assert.deepEqual(overflow,[],name+' 横向溢出')
  await page.screenshot({path:resolve(out,name+'.png')})
}
async function noStroke(field) {
  await field.focus()
  const invalid=await field.evaluate(el=>[el,el.closest('.lookup,.compose,.key-entry')].filter(Boolean).flatMap(node=>{
    const s=getComputedStyle(node)
    return (s.outlineStyle!=='none' && parseFloat(s.outlineWidth)>0) || /0px 0px 0px [1-9]/.test(s.boxShadow) || (s.borderTopWidth!=='0px' && s.borderTopColor!=='rgba(0, 0, 0, 0)') ? [[node.className,s.outline,s.boxShadow,s.borderTop]]:[]
  }))
  assert.deepEqual(invalid,[],'输入框仍有实线聚焦描边')
}
async function activePaint(nav, expected) {
  const paint=await nav.locator('[aria-current=page] svg .tab-fill').evaluateAll(parts=>parts.map(node=>getComputedStyle(node).fill))
  assert(paint.length>0 && paint.every(color=>color===expected),'底栏主色与外观色样不同 '+paint+' / '+expected)
  assert.equal(await nav.locator('img,image,linearGradient,radialGradient').count(),0)
  const outlines=await nav.locator('button:not([aria-current]) svg').evaluateAll(icons=>icons.map(icon=>[...icon.children].every(child=>getComputedStyle(child).fill==='none')))
  assert.deepEqual(outlines,[true,true,true,true],'未选中项必须保持纯线条')
}
const currentSwatch=phone=>phone.locator('.swatches [aria-pressed=true] i').evaluate(el=>getComputedStyle(el).backgroundColor)

async function colorReview(){
  const page=await open('quick')
  const phone=page.locator('.phone'),nav=phone.locator('.ribbon')
  await tap(nav,'我的')
  for(const mode of ['浅色','深色']){
    await tap(phone,'外观');await tap(phone,mode);await tap(phone,'返回')
    const colors=new Set()
    for(const name of ['晨雾','朝阳','晴空','翠叶','暮光','沃土']){
      await tap(phone,name)
      const color=await currentSwatch(phone)
      colors.add(color);await activePaint(nav,color)
      for(const title of ['今日','专注','AI 助手','浏览','我的']) {
        await tap(nav,title);await activePaint(nav,color)
        if(['朝阳','翠叶','暮光'].includes(name)) await nav.screenshot({path:resolve(out,[mode,name,title].join('-')+'.png')})
      }
    }
    assert.equal(colors.size,6,'手动选色没有覆盖六个不同色样')
  }
  await page.setViewportSize({width:568,height:320})
  const selected=await currentSwatch(phone)
  for(const title of ['今日','AI 助手','我的']) {
    await tap(nav,title);await activePaint(nav,selected);await capture(page,'rail-landscape-'+title)
  }
  assert(!await page.evaluate(()=>performance.getEntriesByType('resource').some(e=>/\/nav-[a-z]+[.]png/.test(e.name))),'浏览器仍在请求底栏贴图')
  await page.close()
}
async function review(width,height) {
  const page=await open('browse',width,height)
  const phone=page.locator('.phone'),nav=phone.locator('.ribbon')
  const button=name=>phone.getByRole('button',{name,exact:true})
  const field=name=>phone.getByLabel(name,{exact:true})
  const shot=name=>capture(page,name+'-'+width)
  await tap(phone,'任务管理')
  assert.equal(await button('全部任务').locator('.icon').count(),0,'任务范围仍在用方向箭头切换')
  await tap(phone,'今日任务')
  assert.equal(await button('今日任务').getAttribute('aria-pressed'),'true')
  await tap(phone,'选择日期'); await tap(phone.locator('dialog'),'昨日'); await shot('tasks-date')
  await tap(phone,'全部任务'); await shot('tasks')
  await tap(phone,'返回'); await tap(phone,'专注记录')
  const log=phone.locator('.study-intervals button').first()
  await log.evaluate(el=>el.scrollIntoView({block:'center'}))
  const point=await log.boundingBox()
  await page.mouse.move(point.x+40,point.y+20);await page.mouse.down();await shot('pressed')
  assert(await log.evaluate(el=>Math.min(parseFloat(getComputedStyle(el).paddingLeft),parseFloat(getComputedStyle(el).paddingRight))>=12))
  await page.mouse.up(); await tap(phone,'关闭');await tap(nav,'今日'); await shot('home')
  assert.equal(await phone.locator('article .study-action').count(),0)
  const quick=await button('快记').boundingBox(),bar=await nav.boundingBox()
  assert(quick.width>=100&&quick.height>=52&&quick.x+quick.width>=width-26&&bar.y-quick.y-quick.height>=6&&bar.y-quick.y-quick.height<=22)
  const scroll=phone.locator('.scroller')
  const checkQuick=async()=>{
    const list=await scroll.boundingBox()
    assert(list.y+list.height<=quick.y+.1,'快记遮住滚动列表')
    assert.deepEqual(await button('快记').boundingBox(),quick,'滚动或提示使快记偏移')
    await button('快记').tap({trial:true})
  }
  await checkQuick()
  await phone.locator('.today-tasks .toggle-check').first().tap()
  await checkQuick();await shot('undo')
  const undo=await button('撤销').boundingBox()
  assert(undo.x+undo.width<quick.x,'快记挡住撤销')
  await tap(phone,'撤销')
  await phone.locator('.today-habits').evaluate(el=>el.scrollIntoView({block:'center'}))
  await checkQuick();await shot('habits')
  await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);await shot('home-end')
  await checkQuick()
  assert(await phone.locator('.day-events button').last().evaluate(el=>el.getBoundingClientRect().bottom<document.querySelector('.study-action').getBoundingClientRect().top))
  await tap(phone,'快记');assert(!await button('快记').isVisible());await tap(phone,'关闭')
  await scroll.evaluate(el=>el.scrollTop=0)
  const note=field('今日日记正文')
  await note.tap();await noStroke(note);await note.fill('第一行\n第二行')
  await page.setViewportSize({width,height:Math.round(height*.6)});await page.locator('html[data-keyboard]').waitFor()
  assert(!await button('快记').isVisible());await shot('inline');await tap(phone,'全屏编辑日记'); await page.setViewportSize({width,height})
  await shot('expanded');assert.equal(await field('日记正文').inputValue(),'第一行\n第二行')
  await noStroke(field('日记正文'));await field('日记正文').fill('第三行');await tap(phone,'保存日记')
  assert.equal(await note.inputValue(),'第三行');assert.equal(await phone.locator('.sample-days').count(),0)
  await tap(phone,'选择日期');await tap(phone.locator('dialog'),'昨日');assert.notEqual(await note.inputValue(),'第三行');await shot('previous')
  await tap(phone,'回到今天');assert.equal(await note.inputValue(),'第三行')
  await tap(nav,'AI 助手');await noStroke(field('消息输入框'));await shot('composer')
  await tap(nav,'我的');await shot('profile');await tap(phone,'搜索设置');await noStroke(field('搜索设置项'));await tap(phone,'关闭搜索')
  await tap(phone,'时间与日程');await phone.locator('.pref-choice').last().scrollIntoViewIfNeeded();await shot('schedule');await tap(phone,'返回')
  await tap(phone,'专注与提醒');await shot('defaults')
  assert.match(await phone.innerText(),/默认番茄钟循环/)
  const toggle=async name=>{const row=phone.getByRole('switch',{name,exact:true});if(await row.getAttribute('aria-checked')!=='true')await row.click()}
  await toggle('每日总结提醒');await toggle('专注久坐提醒');await tap(phone,'90 分钟')
  await shot('reminders');const time=button('提醒时间');const original=await time.innerText()
  await time.click();await shot('wheel')
  const minutes=field('分钟')
  const first=Number(await minutes.getAttribute('aria-valuenow'))
  const next=first===59?first-1:first+1
  await minutes.locator('span').nth(next).tap()
  assert.equal(await minutes.getAttribute('aria-valuenow'),String(next))
  await minutes.evaluate(el=>{el.scrollTop=el.firstElementChild.clientHeight*38})
  await phone.locator('.time-wheel[aria-valuenow="38"]').waitFor()
  await tap(phone,'取消')
  assert.equal(await time.innerText(),original); await time.click();await field('小时').press('ArrowDown');await field('分钟').press('ArrowDown');await tap(phone,'确定');assert.notEqual(await time.innerText(),original)
  await tap(phone,'返回');await tap(phone,'外观');await shot('appearance')
  const auto=phone.getByRole('switch',{name:'随一天时间流转'})
  await auto.click();await tap(phone,'昼夜自动')
  for(const [hm,name] of [['06:59','晨雾'],['07:00','朝阳'],['11:30','晴空'],['14:00','翠叶'],['17:30','暮光'],['19:00','暮光'],['20:30','沃土'],['00:00','晨雾']]){
    await page.clock.setFixedTime(new Date(anchorDate+'T'+hm+':00+08:00'))
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await phone.locator('.swatches [aria-pressed=true][aria-label="'+name+'"]').waitFor()
    await page.locator('.studio[data-dark="'+(hm<'07:00'||hm>='19:00')+'"]').waitFor()
    await activePaint(nav,await currentSwatch(phone))
    if(hm==='19:00') await shot('evening')
  }
  await tap(phone,'跟随系统')
  for(const scheme of ['light','dark','light']){
    await page.emulateMedia({colorScheme:scheme})
    await page.locator('.studio[data-dark="'+(scheme==='dark')+'"]').waitFor()
  }
  await tap(phone,'晨雾');assert.equal(await auto.getAttribute('aria-checked'),'false')
  await tap(phone,'暮光');await tap(phone,'深色');await shot('appearance-night');await tap(phone,'返回');await shot('night')
  await tap(phone.locator('.pref-group').first(),'AI 助手');await shot('ai-settings')
  await tap(phone,'模型接入');await shot('api');await noStroke(field('接口地址'));await noStroke(field('API Key'))
  await field('API Key').fill('mock-preview-only');await field('接口地址').fill('https://preview.invalid/v1')
  assert.equal(await field('API Key').inputValue(),'');assert(await button('保存配置').isDisabled())
  await field('服务商').selectOption('dashscope-qwen');await tap(phone,'国际区');assert.match(await field('接口地址').inputValue(),/dashscope-intl/)
  await field('API Key').fill('mock-preview-only');await tap(phone,'显示密钥');await tap(phone,'隐藏密钥')
  await field('API Key').focus();await page.setViewportSize({width,height:Math.round(height*.6)})
  await page.locator('html[data-keyboard]').waitFor();await field('API Key').scrollIntoViewIfNeeded();await shot('api-keyboard')
  assert.equal(await field('API Key').getAttribute('type'),'password');assert(!await nav.isVisible())
  await page.setViewportSize({width,height});await tap(phone,'测试连接');assert.match(await phone.innerText(),/未联网/)
  await tap(phone,'保存配置');await tap(phone,'模型接入');assert.equal(await field('API Key').inputValue(),'')
  await tap(phone,'清除密钥');await tap(phone,'确认清除');assert(await button('测试连接').isDisabled())
  await tap(phone,'返回');await tap(phone,'返回');await tap(phone,'数据与同步');await shot('data')
  await tap(phone,'与电脑同步');await shot('pair')
  await field('电脑地址').fill('http://192.168.1.100:39200');await field('6 位配对码').fill('12345');assert(await button('配对并同步').isDisabled())
  await field('6 位配对码').fill('123456');await tap(phone,'配对并同步');await button('立即同步').waitFor();await shot('receipt');await tap(phone,'立即同步');await tap(phone,'返回')
  await tap(phone,'导出备份');await shot('backup');await tap(phone,'确认导出');await phone.getByText(/qingzhu-backup-.*zip/).first().waitFor();await shot('file')
  assert.equal(await page.evaluate(()=>Object.values(localStorage).join().includes('mock-preview-only')||Object.values(sessionStorage).join().includes('mock-preview-only')),false)
  await page.reload({waitUntil:'networkidle'});await tap(nav,'我的');await tap(phone,'数据与同步');await tap(phone,'与电脑同步')
  await tap(phone,'扫码配对');await shot('scan');await tap(phone,'模拟扫码配对');await button('立即同步').waitFor()
  await page.close()
}
try {
  await colorReview()
  await review(390,844)
  await review(320,568)
  assert.deepEqual(errors,[])
  console.log('原位编辑、设置、主题、按压及离线流程检查通过')
} finally {await browser.close()}
