import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const cache = process.env.npm_config_cache || process.env.NPM_CONFIG_CACHE ||
  resolve(process.env.LOCALAPPDATA || '.', 'npm-cache')
const candidates = [process.env.PLAYWRIGHT_PATH]
for (const root of [cache, resolve(cache, '_npx')]) {
  if (!existsSync(root)) continue
  if (existsSync(resolve(root, 'index.mjs'))) candidates.push(root)
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (item.isDirectory()) candidates.push(resolve(root, item.name, 'node_modules', 'playwright'))
  }
}
const lib = candidates.find(path => path && existsSync(resolve(path, 'index.mjs')))
if (!lib) throw Error('Set PLAYWRIGHT_PATH to a local Playwright package, or add Playwright to the npm cache.')
const { chromium } = await import(pathToFileURL(resolve(lib, 'index.mjs')).href)

const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4387/'
const browserPath = process.env.PLAYWRIGHT_EXECUTABLE_PATH
const live = await fetch(base).then(r => { if (!r.ok) throw Error('HTTP ' + r.status); return r.text() })
if (!live.includes('青竹')) throw Error('Live preview shell is missing')
const artifacts=resolve(import.meta.dirname,'.checks')
mkdirSync(artifacts,{recursive:true})
const browser = await chromium.launch({ headless: true, ...(browserPath ? { executablePath: browserPath } : {}) })
const page = await browser.newPage({ viewport:{ width:1600,height:1080 }, deviceScaleFactor:1 })
const errors = []
const ratio = (a,b) => {
  const l = hex => {
    const parts=hex.replace('#','').match(/.{2}/g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    return .2126*parts[0]+.7152*parts[1]+.0722*parts[2]
  }
  const values=[l(a),l(b)].sort((x,y)=>y-x)
  return +((values[0]+.05)/(values[1]+.05)).toFixed(2)
}
page.setDefaultTimeout(6000)
page.on('pageerror', e => errors.push(e.message))
await page.goto(base, { waitUntil:'networkidle' })
if(!await page.locator('.stage.together').count()) throw Error('Wide comparison did not render: '+JSON.stringify({body:(await page.locator('body').innerText()).slice(0,2000),errors}))
const phones = page.locator('.phone')
if (await phones.count() !== 3) throw Error('Wide layout must show three phone previews')
if (await page.locator('.tabbar button').count() !== 15) throw Error('Each preview must expose all five bottom destinations')
const layouts = await phones.evaluateAll(els => els.map(el => ({route:el.dataset.route,layout:el.querySelector('.home').innerHTML.length,
  hero:Math.round(el.querySelector('.cover').getBoundingClientRect().height)})))
if (new Set(layouts.map(x => x.hero)).size < 2) throw Error('The three phone tops have no meaningful layout distinction')
await page.screenshot({path:resolve(artifacts,'desktop.png'),fullPage:true})
const frameAt = i => page.locator('.phone').nth(i)
await frameAt(0).getByRole('button',{name:'后一天'}).click()
await frameAt(1).locator('.week button[aria-label="2027-01-03"]').click()
if (!await page.locator('[data-route="拾光"] .story-date').innerText().then(t=>t.includes('03'))) throw Error('Date change did not update all three routes')
await frameAt(0).getByRole('button',{name:'前一天'}).click()
await frameAt(0).getByRole('button',{name:'前一天'}).click()
await page.getByRole('button',{name:'并排'}).click()
const lightColors = await page.locator('.studio').evaluate(el => {
  const css=getComputedStyle(el)
  return ['--ink','--muted','--paper'].map(key=>css.getPropertyValue(key).trim())
})
const lightContrast = {body:ratio(lightColors[0],lightColors[2]), secondary:ratio(lightColors[1],lightColors[2])}
if(lightContrast.body<4.5||lightContrast.secondary<4.5) throw Error('Light theme text contrast is below 4.5:1: '+JSON.stringify(lightContrast))
await page.getByRole('button',{name:'切换深色'}).click()
if(await page.locator('.studio').getAttribute('data-dark')!=='true') throw Error('Theme switch failed')
const colors = await page.locator('.studio').evaluate(el => {
  const css=getComputedStyle(el)
  return ['--ink','--muted','--paper'].map(key=>css.getPropertyValue(key).trim())
})
const darkContrast = {body:ratio(colors[0],colors[2]), secondary:ratio(colors[1],colors[2])}
if(darkContrast.body<4.5||darkContrast.secondary<4.5) throw Error('Dark theme text contrast is below 4.5:1: '+JSON.stringify(darkContrast))
const route = page.locator('[data-route="刻度"]')
await route.getByRole('button',{name:'任务管理'}).click()
await route.getByRole('button',{name:/四象限/}).click()
if(await route.locator('.matrix > section').count()!==4) throw Error('The four-quadrant view is missing')
await route.getByRole('button',{name:/清单/}).click()
const task = route.getByRole('button',{name:/整理分布式系统期末重点笔记/})
await task.click()
await route.locator('.tasks').getByText('2/4',{exact:true}).waitFor()
await task.click()
await route.locator('.tasks').getByText('1/4',{exact:true}).waitFor()
await route.getByRole('button',{name:'AI 助手'}).click()
if(!await route.locator('.assistant').count()) throw Error('AI Assistant demonstration route is missing')
await route.getByRole('button',{name:'记录'}).click()
const hub = page.locator('[data-route="刻度"]')
await hub.getByRole('button',{name:'睡眠'}).first().click()
await hub.getByRole('button',{name:'保存睡眠'}).click()
await hub.getByRole('button',{name:'撤销'}).click()
await hub.getByRole('button',{name:'饮食'}).first().click()
await hub.getByRole('textbox',{name:'食物名称'}).fill('香蕉')
await hub.getByRole('button',{name:'记下加餐'}).click()
await hub.getByRole('button',{name:'健康记录'}).click()
await hub.getByText('香蕉').waitFor()
await hub.getByRole('button',{name:'撤销'}).click()
await hub.getByRole('button',{name:'首页'}).click()
await hub.getByRole('button',{name:/\+200 mL/}).click()
await hub.getByText('1400',{exact:false}).first().waitFor()
await hub.getByRole('button',{name:'撤销'}).click()
if(!await hub.getByText('1200',{exact:false}).count()) throw Error('Undo did not restore the seed')
await page.getByRole('button',{name:'切换浅色'}).click()
await page.locator('[data-route="竹笺"] .hero-title').getByRole('button',{name:/导出长图/}).click()
const posters=page.locator('.poster')
if(await posters.count()!==3) throw Error('All three 1080px poster layouts must be available together')
const sizes=await posters.evaluateAll(els=>els.map(el=>{
  const frame=el.parentElement.getBoundingClientRect(), poster=el.getBoundingClientRect()
  return {width:el.offsetWidth,height:el.offsetHeight,visible:frame.height+1>=poster.height}
}))
if(sizes.some(p=>p.width!==1080||!p.height||!p.visible)) throw Error('Poster width or content height failed '+JSON.stringify(sizes))
await page.getByRole('button',{name:'重置演示'}).click()
await page.getByRole('button',{name:'恢复演示数据'}).click()
if(!await page.locator('[data-route="拾光"] .story-date').innerText().then(t=>t.includes('01'))) throw Error('Reset did not restore the seed date')
const narrow=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1})
narrow.on('pageerror',e=>errors.push(e.message))
await narrow.goto(base,{waitUntil:'networkidle'})
await narrow.getByRole('button',{name:/拾光/}).click()
const frame=await narrow.locator('.phone').evaluate(el=>({overflow:el.scrollWidth>el.clientWidth+1,
 tab:el.querySelector('.tabbar').getBoundingClientRect().bottom>innerHeight}))
if(frame.overflow||frame.tab) throw Error('390px layout overflows or hides bottom navigation')
if(await narrow.evaluate(()=>document.documentElement.scrollWidth>innerWidth)) throw Error('390px toolbar has horizontal overflow')
await narrow.locator('.story-date').click()
await narrow.locator('.sheet[aria-label="选择日期"]').waitFor()
await narrow.keyboard.press('Escape')
if(await narrow.locator('.curtain').count()) throw Error('Escape dismissal failed')
await narrow.screenshot({path:resolve(artifacts,'mobile.png'),fullPage:true})
const report={anchor:'2027-01-01（星期五）',routes:layouts,posters:sizes,narrow:'390×844',lightContrast,darkContrast,chinese:await page.locator('body').evaluate(el=>(el.innerText.match(/[\u3400-\u9fff]/g)||[]).length),pageErrors:errors}
await browser.close()
if(errors.length) throw Error(JSON.stringify(report,null,2))
console.log(JSON.stringify(report,null,2))
