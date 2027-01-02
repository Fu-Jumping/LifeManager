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
const out = resolve(import.meta.dirname,'.checks','navigation-'+Date.now())
mkdirSync(out, { recursive:true })
console.log(out)
console.log('锚定',anchorDate,'星期五',anchorTime,'近七天复盘 2026-12-26 至 2027-01-01，含当天。周视图 2026-12-28 至 2027-01-03，周一至周日。补记日记 2026-12-30。')
const errors = []
const tap = (root, name) => root.getByRole('button',{name, exact:true}).click()
async function open(mode, width=390, height=844) {
  const page = await browser.newPage({viewport:{width,height}, hasTouch:width<1000, isMobile:width<1000,
    locale:'zh-CN', reducedMotion:'reduce',colorScheme:'light'})
  page.setDefaultTimeout(4500)
  page.on('pageerror', e=>errors.push(e.message))
  page.on('console', e=>{ if(e.type()==='error') errors.push(e.text()) })
  await page.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.protocol.startsWith('http')&&u.origin!==new URL(base).origin){ errors.push(u.href); return r.abort() }
    return r.continue()
  })
  await page.goto(mode ? base+'?study='+mode : base,{waitUntil:'networkidle'})
  assert.equal(await page.locator('.studio[data-study]').count(),mode ? 1 : 2,'缺少独立视觉样稿')
  assert.equal(await page.locator('.phone').first().locator('.tabbar button').count(),mode.includes('desk=1') ? 0 : 5)
  return page
}

async function reviewBrowseSpacing(phone) {
  const gap=await phone.evaluate(el=>el.querySelector('.ribbon').getBoundingClientRect().top-
    el.querySelector('.life-section').getBoundingClientRect().bottom)
  assert(gap>=6,'生活记录底部圆角被导航栏截断，间距 '+gap)
}
async function capture(page, name) {
  await page.evaluate(()=>document.fonts.ready)
  assert.deepEqual(await page.locator('.phone:visible .scroller, .phone:visible .screen, .phone:visible .tabbar, .phone:visible .sheet').evaluateAll(nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)),[],name+' 横向越界')
  await page.screenshot({path:resolve(out,name+'.png')})
}
try {
  const pair=await open('',1440,1000)
  const [left,right]=await pair.locator('.phone').all()
  assert.equal(await left.getAttribute('data-page'),'hub')
  assert.equal(await right.getAttribute('data-page'),'hub')
  await capture(pair,'pair')
  await reviewBrowseSpacing(left)
  await tap(left,'日记库')
  assert.equal(await right.getAttribute('data-page'),'hub')
  await tap(right,'四象限')
  await capture(pair,'pair-details')
  await tap(left,'返回')
  await tap(pair,'切换深色')
  await capture(pair,'pair-dark')
  await pair.close()
  for(const mode of ['browse','tasks']) {
    const page=await open(mode)
    const phone=page.locator('.phone'), nav=phone.locator('.tabbar')
    const fourth=mode==='browse'?'浏览':'任务'
    assert.deepEqual(await nav.locator('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['今日','专注','AI 助手',fourth,'我的'])
    const fourthTab=nav.getByRole('button',{name:fourth,exact:true})
    assert.equal(await fourthTab.getAttribute('aria-current'),'page')
    assert.equal(await nav.locator('img').count(),0,'底栏不应再加载贴图')
    const graphic=fourthTab.locator('svg')
    assert.equal(await graphic.getAttribute('data-glyph'),mode,fourth+' 选中时图形不符')
    const shape=await graphic.innerHTML()
    const filled=()=>graphic.evaluate(el=>[...el.children].some(node=>getComputedStyle(node).fill!=='none'))
    assert(await filled(),fourth+' 选中时缺少填色')
    await capture(page,mode)
    if(mode==='browse') {
      await reviewBrowseSpacing(phone)
      await tap(phone,'任务管理')
    }
    await tap(phone,'四象限')
    await capture(page,mode+'-matrix')
    await tap(phone,'清单')
    await tap(phone,'新建任务')
    await phone.getByLabel('任务名称').fill('整理课堂笔记')
    await tap(phone,'保存任务')
    await tap(phone,'完成 整理课堂笔记')
    await tap(nav,'今日')
    assert.equal(await fourthTab.locator('svg').getAttribute('data-glyph'),mode, fourth+' 未选中时线稿不符')
    assert.equal(await graphic.innerHTML(),shape,fourth+' 两态形状不同')
    assert(!await filled(),fourth+' 取消选中后仍有填色')
    await capture(page,mode+'-today')
    await tap(phone,'饮食与饮水')
    await capture(page,mode+'-health')
    await tap(phone,'返回')
    await tap(phone,'选择日期');await tap(phone.locator('dialog'),'昨日')
    if(mode==='browse') await tap(nav,'浏览')
    await tap(phone,'睡眠记录')
    await phone.getByLabel('近七天睡眠趋势').waitFor()
    await capture(page,mode+'-sleep')
    await tap(phone,'选择日期')
    await tap(phone.locator('dialog'),'今日')
    await tap(nav,'今日')
    assert.match(await phone.locator('.study-date').innerText(),/31/)
    await tap(phone,'回到今天')
    if(mode==='browse') await tap(nav,'浏览')
    await tap(phone,'搜索记录')
    await phone.getByLabel('搜索历史记录').fill('牛肉面')
    await page.setViewportSize({width:390,height:440})
    await page.locator('html[data-keyboard]').waitFor()
    assert(!await nav.isVisible())
    await capture(page,mode+'-search')
    await phone.locator('.found').first().click()
    await page.setViewportSize({width:390,height:844})
    await tap(phone,'关闭')
    await tap(nav,'我的')
    await capture(page,mode+'-mine')
    await tap(phone,'专注与提醒')
    await tap(phone,'45 分钟')
    await capture(page,mode+'-settings')
    await tap(nav,'专注')
    assert.match(await phone.locator('.face-time').innerText(),/45:00/)
    await tap(nav,'AI 助手')
    await capture(page,mode+'-assistant')
    await tap(nav,'我的')
    await tap(phone,'外观')
    await tap(phone,'深色')
    await tap(nav,fourth)
    await page.setViewportSize({width:320,height:568})
    await capture(page,mode+'-small-dark')
    await page.close()
  }
  assert.deepEqual(errors,[])
  console.log('两种导航及单机交互检查通过')
} finally { await browser.close() }
