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
const out = resolve(import.meta.dirname,'.checks','study-'+Date.now())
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
  await page.goto(base+'?study='+mode,{waitUntil:'networkidle'})
  assert.equal(await page.locator('.studio[data-study]').count(),1,'缺少独立视觉样稿')
  assert.equal(await page.locator('.phone').first().locator('.tabbar button').count(),mode.includes('desk=1') ? 0 : 5)
  return page
}
// Inspect the rendered controls, including those inside shared forms. Do not count
// the screen behind a modal or the empty area around the icon as a separate button.
async function reviewButtons(page, name) {
  const issues=await page.locator('.phone').evaluateAll(phones=>{
    const circles='.study-expand,.study-friend,.clock-stop,.clock-toggle:has(+.clock-stop),.chat-header button,.compose-line button,.sheet-title .tool,.study-length .tool,.study-week footer button'
    const pills='.study-action,.study-write,.study-summary-link,.sample-diary article header button:not(.study-expand),.study-welcome button,.feelings button,.mode-chip,.primary,.outlined,.solid-small,.water-actions button,.study-picker > button,.clock-toggle:not(:has(+.clock-stop)),.archive-kinds button,.archive-date'
    return phones.flatMap(phone=>{
      const scope=phone.querySelector('.sheet')||phone
      const buttons=scope.querySelectorAll(circles+','+pills)
      return [...buttons].flatMap(b=>{
        const {x,y,width:w,height:h}=b.getBoundingClientRect()
        if(!w || !h) return []
        const label=b.getAttribute('aria-label')||b.innerText
        const style=getComputedStyle(b)
        const error=[]
        const r=style.borderTopLeftRadius
        if(r.endsWith('%') ? parseFloat(r)<50 : parseFloat(r)<b.offsetHeight/2-.5) error.push('圆角不足')
        if(b.matches(circles) ? Math.abs(w-h)>1 : w<=h) error.push('长宽不符')
        if(b.scrollWidth>b.clientWidth+1) error.push('内容越界')
        if(b.matches('.study-welcome button')) {
          const img=b.querySelector('img').getBoundingClientRect()
          const log=b.closest('.chat-log').getBoundingClientRect()
          if((img.width<34 && innerWidth<=620) || style.flexDirection!=='row') error.push('图文排布')
          if(y<log.top || y+h>log.bottom+1) error.push('被输入栏遮住')
        }
        for(const node of b.childNodes) {
          if(node.nodeType!==Node.TEXT_NODE || !node.textContent.trim()) continue
          const range=document.createRange()
          range.selectNodeContents(node)
          const box=range.getBoundingClientRect()
          if(box.height>parseFloat(style.fontSize)*1.7 || box.left<x || box.right>x+w) error.push('文字换行或裁切')
          if(b.matches('.study-welcome button') && x+w-box.right<10*w/b.offsetWidth) error.push('文字贴近圆弧')
        }
        if(innerWidth<=620 || (innerWidth<=1040 && innerHeight<=540)) {
          if(Math.min(h,w)<43.99) error.push('触摸区域不足')
          if(!scope.matches('.sheet') && !b.disabled && !b.contains(document.elementFromPoint(x+w/2,y+h/2))) error.push('无法直接点按')
        }
        return error.length ? [{label,w,h,r,error}] : []
      })
    })
  })
  assert.deepEqual(issues,[],name+' 按钮检查')
}
async function checkFields(page, name) {
  const issues = await page.locator('.sheet .entry').evaluateAll(forms=>forms.flatMap(form=>{
    const fields=form.querySelector('.entry-fields')
    if (!fields) return []
    const footer=form.lastElementChild.getBoundingClientRect()
    const area=fields.getBoundingClientRect()
    const bad=[]
    if (form.scrollWidth>form.clientWidth+2 || fields.scrollWidth>fields.clientWidth+2) bad.push('表单超宽')
    if (footer.top<area.bottom || footer.bottom>innerHeight || area.height<44) bad.push('固定按钮和填写区域重叠')
    const required=fields.scrollTop===0 && innerHeight>=568 ? '.quality-row button,.choice-grid button' : ''
    for(const b of form.querySelectorAll(required ? required+',.primary' : '.primary')) {
      const r=b.getBoundingClientRect()
      if(r.height<44 || !b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) ||
        (fields.contains(b) && (r.bottom>area.bottom+.5 || r.top<area.top-.5))) bad.push(b.innerText)
    }
    return bad
  }))
  assert.deepEqual(issues,[],name+' 表单选项或保存键被遮住')
}
async function shot(page, name) {
  await page.evaluate(async()=>{
    await document.fonts.ready
    await Promise.all([...document.images].map(el=>el.decode()))
  })
  const clipped=await page.locator('.phone, .screen, .ambient, .clock-controls, .compose, .study-grid, .sheet, .sample-quick, .tabbar, .chat-log').evaluateAll(nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+2 || (n.matches('.phone,.screen,.ambient') && n.scrollHeight>n.clientHeight+2)).map(n=>n.className))
  assert.deepEqual(clipped,[],name+' 内容越出手机')
  assert(!/�|锟斤拷|undefined|NaN/.test(await page.locator('body').innerText()),name+' 文字或数字异常')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' 页面超出屏幕宽度')
  assert.equal(await page.locator('.phone img[src*="emoji-replacements"]').count(),0)
  await page.screenshot({path:resolve(out,name+'.png'),animations:'disabled'})
  const mobile = page.viewportSize().width<=620 || (page.viewportSize().height<=540 && page.viewportSize().width<=1040)
  if (mobile) {
    assert.equal(await page.locator('.toolbar').isVisible(),false,name+' 手机视口不显示比较工具')
    const bounds=await page.locator('.phone').first().boundingBox()
    assert.equal(bounds.y,0,name+' 顶部不留出审稿区')
    assert.equal(bounds.height,page.viewportSize().height,name+' 手机未用满可见高度')
  }
  assert.equal(await page.locator('.phone [placeholder]').count(),0,name+' 表单含占位文字')
  for (const phone of await page.locator('.phone').all()) {
    const text=await phone.innerText()
    assert.doesNotMatch(await phone.getAttribute('aria-label') ?? '',/样稿|原型|演示/,name+' 不向读屏软件报出比较信息')
    assert.doesNotMatch(text,/演示范围|演示记录|演示数据|仅供阅读|选填|想记一笔|第一句话|未连接模型|本地模拟回复|正在试听，|直接输入，/,name)
    if (await phone.locator('.assistant').count()) {
      assert.equal(text.split('本地模拟').length,2,name+' 助手应有且只有一处本地模拟状态')
      assert(await phone.getByText('本地模拟',{exact:true}).isVisible())
    }
  }
  await reviewButtons(page,name)
  await checkFields(page,name)
}

async function keyboardFormReview(page, phone, field, saveName, name) {
  await field.focus()
  await page.setViewportSize({width:390,height:465})
  await page.waitForFunction(()=>visualViewport?.height<=470&&document.documentElement.hasAttribute('data-keyboard'))
  assert.equal(await phone.locator('.tabbar').isVisible(),false,name+' 键盘态底栏未收起')
  const sheet=phone.locator('.sheet')
  const save=phone.getByRole('button',{name:saveName,exact:true})
  await shot(page,'keyboard-'+name)
  await save.scrollIntoViewIfNeeded()
  const bounds=await save.boundingBox()
  assert(bounds&&bounds.y>=0&&bounds.y+bounds.height<=465,name+' 键盘态无法滚动到保存操作')
  assert(await save.evaluate(button=>button.contains(document.elementFromPoint(button.getBoundingClientRect().x+button.offsetWidth/2,button.getBoundingClientRect().y+button.offsetHeight/2))),name+' 保存操作未落在可点区域')
  assert.equal(await sheet.count(),1,name+' 输入时记录表单意外关闭')
  const fields=phone.locator('.entry-fields')
  if(await fields.count()) {
    const before=await fields.evaluate(element=>({top:element.scrollTop,max:element.scrollHeight-element.clientHeight}))
    if(before.max>1) {
      await fields.evaluate(element=>{element.scrollTop=element.scrollHeight})
      const scrolled=await fields.evaluate(element=>({top:element.scrollTop,max:element.scrollHeight-element.clientHeight,
        area:element.getBoundingClientRect().toJSON(),last:element.lastElementChild?.getBoundingClientRect().toJSON()}))
      assert(scrolled.top>=scrolled.max-1,name+' 键盘态字段无法滚动到底部')
      assert(scrolled.last&&scrolled.last.bottom<=scrolled.area.bottom+1,name+' 键盘态最后字段仍被浮层操作区遮挡')
      const bottomSave=await save.boundingBox()
      assert(bottomSave&&bottomSave.y+bottomSave.height<=465,name+' 键盘态滚动字段时保存操作离开可视区')
      await shot(page,'keyboard-'+name+'-scrolled')
      await fields.evaluate(element=>{element.scrollTop=0})
    }
  }
  await save.click()
  assert.equal(await sheet.count(),0,name+' 键盘态点保存后表单没有关闭')
  // In a phone the OS hides its keyboard when the focused editor is removed.
  // Restore the emulated available height here to reproduce that viewport change.
  await page.setViewportSize({width:390,height:844})
  await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-keyboard'))
  await page.waitForFunction(()=>visualViewport?.height>=840&&!document.documentElement.hasAttribute('data-keyboard'))
  assert.equal(await phone.locator('.tabbar').isVisible(),true,name+' 键盘收起后底栏未恢复')
}
async function setVisualViewportGeometry(page, height, offsetTop=0) {
  await page.evaluate(({height,offsetTop})=>{
    const view=window.visualViewport
    if(!view) throw new Error('当前浏览器没有 VisualViewport')
    Object.defineProperty(view,'height',{configurable:true,get:()=>window.__studyViewport.height})
    Object.defineProperty(view,'offsetTop',{configurable:true,get:()=>window.__studyViewport.offsetTop})
    window.__studyViewport={height,offsetTop}
    view.dispatchEvent(new Event('resize'))
    view.dispatchEvent(new Event('scroll'))
  },{height,offsetTop})
}
async function summaryContains(phone, expected, name) {
  await tap(phone,'查看每日总结')
  assert.match(await phone.locator('.poster').innerText(),expected,name+' 保存结果没有进入每日总结')
  await tap(phone,'返回今日')
}
async function revisedNavigationReview() {
  const wide=await open('all',1366,960)
  assert.equal(await wide.locator('.tools a').filter({hasText:'原三稿'}).count(),0,'最新样稿工具栏仍能跳回已废弃的三条旧路线')
  await wide.close()
  const page=await open('quick')
  const phone=page.locator('.phone')
  const nav=phone.locator('.tabbar')
  assert.deepEqual(await nav.locator('button').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),
    ['今日','专注','AI 助手','浏览','我的'],'底栏顺序')
  const center=await nav.getByRole('button',{name:'AI 助手'}).boundingBox()
  const frame=await phone.boundingBox()
  assert(Math.abs(center.x+center.width/2-(frame.x+frame.width/2))<2,'AI 助手没有落在底栏正中')
  const symbols=['home','focus','ai','browse','mine']
  const outlines=()=>nav.locator('button svg').evaluateAll(icons=>icons.map(icon=>icon.innerHTML))
  const first=await outlines()
  for(const [selected,label] of ['今日','专注','AI 助手','浏览','我的'].entries()) {
    if(selected) await tap(nav,label)
    assert.equal(await nav.locator('img,image').count(),0,label+' 底栏含位图')
    assert.deepEqual(await outlines(),first,label+' 切换时更换了图形')
    const geometry=await nav.evaluate(el=>{
      const path=el.querySelector('.rail path')
      const curve=Array.from({length:361},(_,i)=>path.getPointAtLength(path.getTotalLength()*i/360))
      const top=curve.reduce((a,b)=>a.y<b.y?a:b)
      const crest=new DOMPoint(top.x,top.y).matrixTransform(path.getScreenCTM())
      const items=[...el.querySelectorAll('button')].map(button=>{
        const box=button.getBoundingClientRect()
        const icon=button.querySelector('svg')
        const fills=[...icon.children].map(n=>getComputedStyle(n).fill).filter(fill=>fill!=='none')
        return {symbol:icon.dataset.glyph,center:box.x+box.width/2,top:icon.getBoundingClientRect().top,
          label:button.lastElementChild.getBoundingClientRect().bottom,hit:Math.min(box.width,box.height),
          solid:fills.length>0,flat:getComputedStyle(icon).filter==='none'&&fills.every(fill=>!fill.includes('url('))}
      })
      return {x:crest.x,items}
    })
    assert.deepEqual(geometry.items.map(b=>b.symbol),symbols,label+' 图形与入口不对应')
    const active=geometry.items[selected]
    assert(Math.abs(geometry.x-active.center)<3,label+' 底栏顶部凸起没有跟随选中项')
    for(const b of geometry.items) {
      assert(b.hit>=48 && Math.abs(b.label-active.label)<1,label+' 标签或触控位置异常')
      assert(b.flat && b.solid===(b===active),label+' 只有当前项应有平面填色')
      if(b!==active) assert(b.top-active.top>=9,label+' 未凸起或其他项同时凸起')
    }
    await shot(page,'nav-'+symbols[selected])
  }
  for(const label of ['个人资料','外观']) assert.equal(await phone.getByRole('button',{name:label,exact:true}).count(),1,label+' 入口重复')
  const rows=await phone.locator('.pref-group button').evaluateAll(nodes=>nodes.map(b=>{
    const icon=b.querySelector('svg')
    return [b.offsetHeight,icon.getBoundingClientRect().width,getComputedStyle(icon).backgroundColor]
  }))
  assert.equal(rows.length,7)
  assert(rows.every(([row,icon,bg])=>row>=56 && icon>=26 && bg==='rgba(0, 0, 0, 0)'),'设置图标或行距过小，或图标仍有底色')
  await tap(phone,'搜索设置')
  const search=phone.getByLabel('搜索设置项')
  await search.fill('无匹配测试')
  await phone.getByText('没有匹配的设置',{exact:true}).waitFor()
  await search.fill('专注 久坐')
  assert.equal(await phone.locator('.pref-group button').count(),1)
  await tap(phone,'关闭搜索')
  await tap(nav,'AI 助手')
  await page.emulateMedia({reducedMotion:'no-preference'})
  assert.match(await phone.locator('.study-friend .sample-object').evaluate(node=>getComputedStyle(node).animationName),/companion-float/,'立体气泡缺少轻柔浮动')
  await page.emulateMedia({reducedMotion:'reduce'})
  assert.equal(await phone.locator('.study-friend .sample-object').evaluate(node=>getComputedStyle(node).animationName),'none','减少动态设置仍运行气泡动画')
  await page.emulateMedia({reducedMotion:'no-preference'})
  await tap(phone,'输入消息')
  assert.equal(await phone.getByLabel('消息输入框').evaluate(node=>document.activeElement===node),true,'点按气泡没有聚焦消息输入')
  await tap(phone,'对话列表')
  const drawer=phone.locator('.sheet')
  assert.equal(await drawer.count(),1,'对话列表未打开')
  assert(await drawer.evaluate(node=>node.classList.contains('session-drawer')),'会话列表仍使用通用底部浮层')
  const position=await drawer.boundingBox()
  assert(position.x<=frame.x+2 && position.width<frame.width*.92 && position.height>=frame.height-4,'会话列表没有从左侧展开')
  await tap(drawer,'关闭')
  assert.equal(await drawer.count(),0,'关闭按钮未关闭会话列表')
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'对话列表','关闭按钮后焦点未回到入口')
  await tap(phone,'对话列表')
  await page.mouse.click(frame.x+frame.width-3,frame.y+frame.height/2)
  assert.equal(await drawer.count(),0,'点按抽屉外侧未关闭会话列表')
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'对话列表','点按抽屉外侧后焦点未回到入口')
  await tap(phone,'对话列表')
  await page.keyboard.press('Escape')
  assert.equal(await drawer.count(),0,'Escape 未关闭会话列表')
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'对话列表','关闭后焦点未回到入口')
  await tap(nav,'浏览')
  assert.equal(await phone.getAttribute('data-page'),'hub','浏览没有打开记录入口')
  assert.equal(await phone.locator('.folio-day,.almanac').count(),0,'浏览仍默认显示日期墙')
  for(const label of ['日记库','任务管理','饮食与饮水','睡眠记录','专注记录','习惯打卡','搜索记录']) assert(await phone.getByRole('button',{name:label,exact:true}).count(),'缺少'+label)
  await tap(nav,'专注')
  await tap(phone,'选择专注内容')
  assert(await phone.locator('.subject-group h3').filter({hasText:'任务'}).count(), '专注内容没有按任务分组')
  assert(await phone.locator('.subject-group h3').filter({hasText:'习惯'}).count(), '专注内容没有按习惯分组')
  assert.deepEqual(await phone.locator('.subject-group:last-child .subject-choice').evaluateAll(rows=>
    rows.map(row=>row.firstElementChild.dataset.glyph)),['drink','run','read'],'专注内容与习惯图标不一致')
  await drawer.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  await shot(page,'focus-subjects')
  await page.close()
}

async function touchReview(width,height) {
  const page=await open('browse',width,height)
  const phone=page.locator('.phone')
  const button=(name)=>phone.getByRole('button',{name,exact:true})
  await tap(phone.locator('.ribbon'),'今日')
  const today=phone.locator('.today-tasks')
  assert(await today.locator('.task-detail').first().evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft)>=9),
    '按下任务时标题贴近圆角边缘')
  const title=await today.locator('.task-title b').first().innerText()
  const inset=await today.locator('.toggle-check .check').first().evaluate(el=>
    el.getBoundingClientRect().left-el.closest('.phone').getBoundingClientRect().left)
  assert(inset>=26 && inset<44,'今日复选框距屏幕边缘 '+inset)
  const hit=async (name,marker)=>{
    const target=button(name)
    const box=await target.boundingBox()
    assert(box&&Math.min(box.width,box.height)>=48,name+' 触控区不足')
    await target.locator(marker).tap()
  }
  await hit('完成 '+title,'.check')
  assert.match(await today.locator('.overview-title').innerText(),/2 *[/] *4/)
  await tap(phone,'撤销')
  assert.equal(await button('完成 '+title).getAttribute('aria-pressed'),'false')
  await tap(phone,'查看当日任务')
  await shot(page,'tasks-'+width)
  assert(await phone.locator('.plan-scope button').evaluateAll(items=>items.every(el=>{
    const text=document.createRange()
    text.selectNodeContents(el)
    return (el.querySelector('svg')||text.getClientRects().length===1) && el.scrollWidth<=el.clientWidth+1
  })),'任务范围换行或挤占旁边按钮')
  await hit('完成 '+title,'i')
  await hit('取消完成 '+title,'i')
  assert.equal(await button('完成 '+title).getAttribute('aria-pressed'),'false')
  await tap(phone,'返回')
  const habits=phone.locator('.today-habits')
  await habits.evaluate(el=>el.scrollIntoView({block:'center'}))
  await page.screenshot({path:resolve(out,'habits-'+width+'.png')})
  assert.deepEqual(await habits.locator('.habit-icon svg').evaluateAll(nodes=>nodes.map(n=>n.dataset.glyph)),['drink','run','read'])
  assert(await habits.locator('.habit-toggle>span:nth-child(2)').evaluateAll(items=>items.every(item=>{
    const title=document.createRange()
    title.selectNodeContents(item.firstChild)
    return title.getClientRects().length===1
  })),'习惯标题出现不必要的换行')
  assert(await habits.locator('.habit-row>.tool').evaluateAll(items=>items.length===3&&items.every(item=>
    item.offsetWidth>=48 && item.offsetHeight>=48)),'习惯专注操作太小')
  const running='傍晚户外慢跑'
  await hit('打卡 '+running,'.check')
  assert.match(await button('取消打卡 '+running).innerText(),/30 *[/] *30/)
  await tap(phone,'撤销')
  assert.match(await button('打卡 '+running).innerText(),/0 *[/] *30/)
  await hit('打卡 '+running,'.check')
  await hit('取消打卡 '+running,'.check')
  assert.equal(await button('打卡 '+running).getAttribute('aria-pressed'),'false')
  await page.close()
}

async function navigationMotionReview() {
  const page=await open('browse')
  const nav=page.locator('.ribbon')
  await tap(nav,'今日')
  assert.equal(await nav.evaluate(el=>el.getAnimations({subtree:true}).length),0,'减少动态时底栏仍在播放动画')
  await page.emulateMedia({reducedMotion:'no-preference'})
  const movement=await nav.evaluate(async el=>{
    const buttons=el.querySelectorAll('button')
    const rail=el.querySelector('.rail path')
    const start=getComputedStyle(rail).d
    buttons[4].click()
    await Promise.resolve()
    const moving=rail.getAnimations().find(a=>a.transitionProperty==='d')
    if(!moving) return false
    moving.pause()
    moving.currentTime=moving.effect.getTiming().duration/3
    const middle=getComputedStyle(rail).d
    moving.play()
    for(const i of [1,3,0,2]) {
      buttons[i].click()
      await new Promise(resolve=>requestAnimationFrame(resolve))
    }
    await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished))
    const center=buttons[2].getBoundingClientRect()
    const point=new DOMPoint(center.x+center.width/2,el.getBoundingClientRect().y+4)
    return start!==middle && middle!==getComputedStyle(rail).d && rail.isPointInFill(point.matrixTransform(rail.getScreenCTM().inverse()))
  })
  assert(movement,'连续点按后底栏没有随最后选中的助手移动')
  assert.equal(await nav.locator('[aria-current]').getAttribute('aria-label'),'AI 助手')
  assert.equal(await nav.locator('[aria-current] svg').getAttribute('data-glyph'),'ai')
  assert.equal(await nav.locator('img').count(),0)
  await page.emulateMedia({reducedMotion:'reduce'})
  await tap(nav,'我的')
  await page.setViewportSize({width:568,height:320})
  await shot(page,'mine-landscape')
  const group=page.locator('.pref-groups')
  assert(await group.locator('button').first().evaluate(el=>el.getBoundingClientRect().bottom<document.querySelector('.ribbon').getBoundingClientRect().top),'横屏首屏看不到设置项')
  await tap(group,'关于青竹')
  await page.locator('.pref-detail').waitFor()
  await page.close()
}

// Check the brightest background pixel beneath each white label. Keep scene shading in place.
async function contrastReview() {
  const page=await open('focus')
  const selectors=['.study-history','.face-mode','.face-time','.face-task','.ambient-tool:first-child','.ambient-tool:last-child']
  for(const name of ['海岸','雾林']) {
    await tap(page,'表盘与背景')
    await tap(page,name)
    for(const [width,height] of [[390,844],[320,568],[568,320],[844,390]]) {
      await page.setViewportSize({width,height})
      const regions=await page.evaluate(async selectors=>{
        await document.fonts.ready
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
        return selectors.map(selector=>{
          const range=document.createRange()
          range.selectNodeContents(document.querySelector(selector))
          return range.getBoundingClientRect().toJSON()
        })
      },selectors)
      const background=await page.screenshot({style:'.ambient > header,.ambient-face > *,.clock-controls {visibility:hidden!important}'})
      const ratios=await page.evaluate(async ({regions,png})=>{
        const img=new Image()
        img.src='data:image/png;base64,'+png
        await img.decode()
        const canvas=document.createElement('canvas')
        canvas.width=img.width
        canvas.height=img.height
        const ctx=canvas.getContext('2d')
        ctx.drawImage(img,0,0)
        const linear=v=>v<=10 ? v/3294.6 : ((v/255+.055)/1.055)**2.4
        return regions.map(({x,y,width,height})=>{
          const data=ctx.getImageData(x,y,width,height).data
          let peak=0
          for(let i=0;i<data.length;i+=4) peak=Math.max(peak,.2126*linear(data[i])+.7152*linear(data[i+1])+.0722*linear(data[i+2]))
          return 1.05/(peak+.05)
        })
      },{regions,png:background.toString('base64')})
      console.log(name,width+'×'+height,ratios.map(r=>+r.toFixed(2)))
      ratios.forEach((value,i)=>assert(value>=(selectors[i]==='.face-time'?3:4.5),name+' '+width+' '+selectors[i]+' 对比度不足'))
    }
  }
  await page.close()
}

async function compactReview() {
  const page=await open('focus',320,568)
  await tap(page,'选择计时方式')
  await page.getByRole('button',{name:/自定义倒计时/}).click()
  await page.getByLabel('自定义专注时长，分钟').fill('180')
  await tap(page,'确定')
  await tap(page,'选择专注内容')
  await page.getByLabel('自定义专注内容').fill('图书馆自习室 · 复习分布式系统第五章，重做两道错题')
  await tap(page,'选用')
  assert.equal(await page.getByRole('timer').getAttribute('aria-label'),'180:00')
  await shot(page,'long-coast')
  await tap(page,'表盘与背景')
  await tap(page,'翻页钟')
  await shot(page,'long-flip')
  await tap(page,'开始专注')
  await tap(page,'退出沉浸')
  for(const [width,height] of [[568,320],[680,320],[740,360],[844,390]]) {
    await page.setViewportSize({width,height})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    const blocked=await page.locator('.ambient button').evaluateAll(buttons=>buttons.filter(button=>{
      const rect=button.getBoundingClientRect()
      if(rect.height<44 || rect.width<44 || !button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))) return true
      return buttons.some(other=>{
        const b=other.getBoundingClientRect()
        return other!==button && Math.min(b.right,rect.right)>Math.max(b.left,rect.left)+1 && Math.min(b.bottom,rect.bottom)>Math.max(b.top,rect.top)+1
      })
    }).map(button=>button.getAttribute('aria-label')))
    await shot(page,'compact-'+width)
    assert.deepEqual(blocked,[],width+' 像素横屏的时钟操作区互相遮挡')
    await tap(page,'进入沉浸')
    await tap(page,'暂停')
    await tap(page,'继续专注')
    await tap(page,'退出沉浸')
  }
  await page.close()
}

// Observe the same final gain signal sent to the sound device. Do not use the microphone.
async function soundReview() {
  const page=await open('focus')
  await page.evaluate(()=>{
    const connect=AudioNode.prototype.connect
    const meters=[]
    AudioNode.prototype.connect=function (target,...args) {
      if(target===this.context.destination) {
        const probe=this.context.createAnalyser()
        connect.call(this,probe)
        meters.push(probe)
      }
      return connect.call(this,target,...args)
    }
    window.readStudySound=()=>meters.filter(n=>n.context.state!=='closed').map(n=>{
      const data=new Float32Array(n.fftSize)
      n.getFloatTimeDomainData(data)
      return Math.max(...data.map(Math.abs))
    })
  })
  const heard=()=>page.waitForFunction(()=>{
    const peaks=window.readStudySound()
    return peaks.length===1 && peaks[0]>.001
  })
  const off=()=>page.waitForFunction(()=>window.readStudySound().length===0)
  const phone=page.locator('.phone')
  const press=name=>tap(phone,name)
  await press('背景音')
  await off()
  await press('海浪')
  await heard()
  await phone.getByLabel('音量',{exact:true}).press('Home')
  await page.waitForFunction(()=>window.readStudySound()[0]<.0001)
  await phone.getByLabel('音量',{exact:true}).press('End')
  await heard()
  await press('细雨')
  await heard()
  await press('完成')
  await off()
  await press('选择专注内容')
  await phone.locator('.subjects .subject-choice').first().click()
  await press('开始专注')
  await heard()
  await press('暂停')
  await off()
  await press('继续专注')
  await heard()
  await press('退出沉浸')
  await tap(phone.locator('.tabbar'),'今日')
  await off()
  await tap(phone.locator('.tabbar'),'专注')
  await heard()
  await press('结束本次')
  await off()
  await press('确认结束')
  await off()
  console.log('背景音试听、音量、暂停、切页与结束时的音频输出检查通过')
  await page.close()
}

async function motionReview() {
  const page=await open('focus&desk=1',1440,900)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.clock.install({time:new Date(anchorTime)})
  await page.clock.pauseAt(new Date(Date.parse(anchorTime)+10000))
  const timer=page.getByRole('timer')
  await tap(page,'选择专注内容')
  await page.locator('.subjects .subject-choice').first().click()
  await tap(page,'开始专注')
  await page.clock.runFor(1020)
  assert.equal(await timer.getAttribute('aria-label'),'24:59')
  const keyframes=await timer.evaluate(el=>{
    const animations=el.getAnimations({subtree:true})
    for(const animation of animations) { animation.pause(); animation.currentTime=126 }
    return [...new Set(animations.map(a=>a.animationName))]
  })
  assert.deepEqual(keyframes.sort(),['fall','land','retire'])
  await page.screenshot({path:resolve(out,'flip-falling.png')})
  await timer.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>{a.currentTime=307}))
  await page.screenshot({path:resolve(out,'flip-arriving.png')})
  await page.clock.runFor(480)
  assert.equal(await timer.locator('.flip-sheets').count(),0)
  await tap(page,'竖屏')
  await tap(page,'表盘与背景')
  await tap(page,'雾林')
  await page.clock.runFor(2100)
  assert.equal(await timer.getAttribute('aria-label'),'24:57')
  await tap(page,'横屏')
  await tap(page,'表盘与背景')
  await tap(page,'翻页钟')
  await tap(page,'暂停')
  await page.clock.fastForward(8000)
  assert.equal(await timer.getAttribute('aria-label'),'24:57')
  await shot(page,'flip-paused')
  await page.close()
}
try {
  await touchReview(320,568)
  await touchReview(390,844)
  await navigationMotionReview()
  await revisedNavigationReview()
  await compactReview()
  await contrastReview()
  const wide=await open('all',1500,1024)
  assert.deepEqual(await wide.locator('.phone').evaluateAll(phones=>phones.map(p=>p.dataset.page)),['home','focus','ai'])
  await shot(wide,'wide')
  await tap(wide,'切换深色')
  await shot(wide,'wide-dark')
  const quick=wide.locator('.phone').first()
  const helper=wide.locator('.phone').last()
  await tap(wide,'切换浅色')
  await tap(quick,'快记')
  await tap(quick.locator('.study-grid'),'喝水')
  await tap(quick,'+200 mL')
  await helper.getByLabel('消息输入框').fill('今天喝了多少水？')
  await tap(helper,'发送')
  await helper.getByRole('button',{name:'复制回复',exact:true}).waitFor()
  assert.match(await helper.locator('.incoming').innerText(),/1400/)
  await shot(wide,'wide-updated')
  await tap(quick,'选择日期');await tap(quick.locator('dialog'),'昨日')
  await tap(wide.locator('.ambient'),'今日专注记录')
  assert.match(await wide.locator('.study-week').innerText(),/今日/)
  await tap(wide,'返回')
  assert.equal(await wide.locator('.ambient').count(),1,'从并排专注历史返回应是今日表盘')
  await tap(wide,'并排')
  await wide.setViewportSize({width:1100,height:745})
  await shot(wide,'wide-compact')
  assert((await wide.locator('.clock-toggle').boundingBox()).height>=44)
  await tap(wide.locator('.ambient'),'表盘与背景')
  await tap(wide,'关闭')
  await tap(wide.locator('.phone').nth(1).locator('.tabbar'),'浏览')
  const title=await wide.locator('.phone h1').first().innerText()
  await tap(wide,'并排')
  assert.equal(await helper.locator('.chat-info button').count(),1)
  await tap(wide,'重置演示')
  assert.equal(await wide.locator('.phone dialog').count(),0)
  await tap(wide,'取消')
  assert.match(await helper.locator('.incoming').innerText(),/1400/)
  await tap(helper.locator('.tabbar'),'浏览')
  assert.equal(await wide.locator('.phone h1').first().innerText(),title,'同一辅助页面随展示位置变化')
  await wide.close()
  const page=await open('focus')
  await page.clock.install({time:new Date(anchorTime)})
  // Advance only at known points so a slow device cannot tick between two assertions.
  await page.clock.pauseAt(new Date(Date.parse(anchorTime)+10000))
  const phone=page.locator('.phone')
  const press=name=>tap(phone,name)
  const clock=phone.getByRole('timer')
  const val=()=>clock.getAttribute('aria-label')
  await shot(page,'coast')
  await press('开始专注')
  assert(await phone.getByRole('dialog',{name:'选择专注内容'}).isVisible())
  assert.equal(await phone.getByLabel('自定义专注内容').inputValue(),'')
  assert.equal(await phone.getByRole('button',{name:'选用'}).isDisabled(),true)
  const customSubject=phone.getByLabel('自定义专注内容')
  await customSubject.fill('键盘测试主题')
  await keyboardFormReview(page,phone,customSubject,'选用','focus-subject')
  assert.match(await phone.locator('.face-task').innerText(),/键盘测试主题/,'键盘态选用后专注内容没有更新')
  await page.clock.fastForward(3000)
  assert.equal(await val(),'25:00','尚未开始的计时不应提前变化')
  assert.equal(await phone.locator('.clock-stop').count(),0)
  await press('表盘与背景')
  await shot(page,'themes')
  await press('雾林')
  await shot(page,'forest')
  await press('背景音')
  await press('海浪')
  await shot(page,'sound')
  await press('细雨')
  await press('完成')
  await press('选择专注内容')
  await shot(page,'subjects')
  assert.match(await phone.locator('.subjects label').innerText(),/主题|专注内容/)
  await phone.getByLabel('自定义专注内容').fill('精听')
  assert.equal(await phone.locator('.subjects .subject-choice').count(),1)
  await phone.getByLabel('自定义专注内容').fill('')
  for(const name of ['每日英语精听 15 分钟','早起喝温水']) {
    await phone.locator('.subjects .subject-choice').filter({hasText:name}).click()
    assert.equal(await phone.locator('.face-task b').innerText(),name)
    await press('选择专注内容')
  }
  await phone.getByLabel('自定义专注内容').fill('图书馆 · 复习第五章')
  await press('选用')
  await press('选择计时方式')
  await phone.getByRole('button',{name:/自定义倒计时/}).click()
  const minutes=phone.getByLabel('自定义专注时长，分钟')
  await minutes.fill('2')
  assert(await phone.getByRole('button',{name:'确定',exact:true}).isDisabled())
  await minutes.fill('35')
  await shot(page,'duration')
  await press('确定')
  assert.equal(await val(),'35:00')
  await press('开始专注')
  await page.clock.fastForward(73500)
  await shot(page,'running')
  await press('暂停')
  const time=await val()
  assert.equal(time,'33:47')
  await press('表盘与背景')
  await press('翻页钟')
  assert.equal(time,await val())
  await shot(page,'flip')
  await page.setViewportSize({width:844,height:390})
  await shot(page,'landscape')
  await page.setViewportSize({width:390,height:844})
  await press('继续专注')
  await press('退出沉浸')
  await press('今日')
  await shot(page,'while-timing')
  await page.clock.fastForward(7000)
  const live=await phone.locator('.timer-indicator').innerText()
  assert.equal(live,'33:40')
  await tap(phone.locator('.tabbar'),'专注')
  assert.equal(await val(),live)
  await press('结束本次')
  const review=await phone.getByRole('dialog').innerText()
  await page.clock.fastForward(65000)
  assert.equal(review,await phone.getByRole('dialog').innerText())
  assert.match(review,/1 分钟/)
  await shot(page,'finish')
  await press('结束并记录')
  await press('今日专注记录')
  assert.match(await phone.innerText(),/图书馆 · 复习第五章/)
  await shot(page,'logs')
  await phone.locator('.study-chart button').nth(3).click()
  assert.match(await phone.locator('.study-week strong').innerText(),/1小时10分钟/)
  await press('下周')
  assert.match(await phone.locator('.study-intervals').innerText(),/没有专注记录/)
  await press('返回')
  await press('选择计时方式')
  await phone.getByRole('button',{name:/正计时/}).click()
  await press('确定')
  await press('开始专注')
  await press('结束本次')
  assert.match(await phone.getByRole('dialog').innerText(),/还未满 1 分钟/)
  await press('返回时钟')
  await press('继续专注')
  await press('结束本次')
  await press('确认结束')
  await press('选择计时方式')
  await phone.getByRole('button',{name:/番茄钟/}).click()
  await press('确定')
  await press('开始专注')
  await page.clock.fastForward(1501000)
  await shot(page,'complete')
  await press('结束并核对')
  await press('结束并记录')
  assert.match(await phone.locator('.study-history').innerText(),/2小时1分钟/)
  await page.close()
  const desk=await open('focus&desk=1',1440,900)
  assert.equal(await desk.locator('.flip-cell').count(),2)
  await shot(desk,'desktop-flip')
  await tap(desk,'竖屏')
  assert.equal(await desk.locator('[data-sideways]').count(),0)
  await tap(desk,'横屏')
  await tap(desk,'表盘与背景')
  await tap(desk,'海岸')
  await shot(desk,'desktop-sea')
  await desk.close()
  const ai=await open('ai')
  const a=ai.locator('.phone')
  const input=a.getByLabel('消息输入框')
  await shot(ai,'assistant')
  assert.equal(await a.locator('.study-grid button').count(),4)
  for(const label of ['快速记录','本地回看','本周复盘','晨起·睡前日结']) {
    await tap(a,label)
    assert(await input.evaluate(n=>n===document.activeElement))
    await tap(a,'取消'+label)
  }
  for(const [i,prompt] of ['今天专注了多久？','那昨天呢？','我喝了350 mL水'].entries()) {
    await input.fill(prompt)
    await tap(a,'发送')
    await a.getByRole('button',{name:'复制回复',exact:true}).nth(i).waitFor()
    assert.equal(await a.locator('.study-welcome').count(),0)
    assert.equal(await a.locator('.outgoing').count(),i+1)
    if(i===0) await shot(ai,'reply')
  }
  await shot(ai,'confirm')
  await tap(a,'确认写入')
  assert.match(await a.locator('.action-card').innerText(),/已保存/)
  await shot(ai,'saved')
  await tap(a,'撤销')
  assert.match(await a.locator('.action-card').innerText(),/已撤销/)
  await tap(a,'新对话')
  await tap(a,'本周复盘')
  await tap(a,'发送')
  await a.getByRole('button',{name:'复制回复',exact:true}).waitFor()
  await shot(ai,'week')
  await tap(a,'对话列表')
  await shot(ai,'threads')
  await tap(a,'关闭')
  await tap(a,'新对话')
  await tap(a.locator('.tabbar'),'我的')
  await shot(ai,'mine')
  await tap(a,'外观')
  await tap(a,'深色')
  await tap(a.locator('.tabbar'),'AI 助手')
  assert.equal(await ai.locator('.studio').getAttribute('data-dark'),'true')
  await shot(ai,'assistant-dark')
  await input.fill('测试手机键盘下的多行文字。'.repeat(6))
  await ai.setViewportSize({width:390,height:465})
  await ai.waitForFunction(()=>visualViewport?.height<=470&&document.documentElement.hasAttribute('data-keyboard'))
  assert(await ai.evaluate(()=>document.documentElement.hasAttribute('data-keyboard')),'输入框聚焦且可视高度明显缩小时未进入键盘态')
  assert.equal(await a.locator('.tabbar').isVisible(),false,'键盘出现后底栏仍占用屏幕高度')
  const composerBounds=await a.locator('.compose').boundingBox()
  assert(composerBounds && composerBounds.y+composerBounds.height<=465,'键盘态输入栏被屏幕底边遮住')
  await shot(ai,'keyboard')
  assert(await input.evaluate(el=>el.scrollTop+el.clientHeight>=el.scrollHeight-1),'键盘态没有显示草稿末尾')
  const send=a.getByRole('button',{name:'发送',exact:true})
  const sendPoint=await send.boundingBox()
  assert(sendPoint&&sendPoint.y+sendPoint.height<=465,'键盘态发送操作落到键盘后方')
  assert(await send.evaluate(button=>button.contains(document.elementFromPoint(button.getBoundingClientRect().x+button.offsetWidth/2,button.getBoundingClientRect().y+button.offsetHeight/2))),'键盘态发送操作实际点不到')
  await send.click()
  await a.locator('.outgoing').waitFor()
  await a.locator('.incoming').waitFor()
  assert.match(await a.locator('.outgoing').last().innerText(),/测试手机键盘下的多行文字/,'键盘态发送后用户消息没有进入对话')
  assert(await a.locator('.chat-log').evaluate(el=>el.scrollTop+el.clientHeight>=el.scrollHeight-1),'键盘态回复后对话没有停在新消息')
  assert(await a.locator('.compose').isVisible(),'键盘态发送后输入栏没有保留')
  await ai.setViewportSize({width:390,height:390})
  await ai.waitForFunction(()=>visualViewport?.height<=400&&document.documentElement.hasAttribute('data-keyboard'))
  const shortComposer=await a.locator('.compose').boundingBox()
  assert(shortComposer && shortComposer.y+shortComposer.height<=390,'更矮的键盘态输入栏被遮住')
  assert.equal(await a.locator('.tabbar').isVisible(),false,'短屏键盘态底栏仍占用输入空间')
  await input.evaluate(el=>el.blur())
  await ai.setViewportSize({width:390,height:844})
  await ai.waitForFunction(()=>visualViewport?.height>=840&&!document.documentElement.hasAttribute('data-keyboard'))
  assert.equal(await a.locator('.tabbar').isVisible(),true,'键盘收起后底栏没有恢复')
  await input.fill('模拟只缩小可视区域的手机键盘')
  await setVisualViewportGeometry(ai,465,18)
  await ai.waitForFunction(()=>document.documentElement.hasAttribute('data-keyboard'))
  const overlayFrame=await ai.locator('.studio').boundingBox()
  assert(overlayFrame&&Math.abs(overlayFrame.y-18)<1&&Math.abs(overlayFrame.y+overlayFrame.height-483)<1,'可视区域缩短并平移时页面没有贴到键盘上沿')
  assert.equal(await a.locator('.tabbar').isVisible(),false,'可视区覆盖键盘态底栏没有收起')
  const overlayComposer=await a.locator('.compose').boundingBox()
  assert(overlayComposer&&overlayComposer.y>=18&&overlayComposer.y+overlayComposer.height<=483,'可视区覆盖键盘态输入栏被遮住')
  const overlayShot=resolve(out,'keyboard-ai-overlay.png')
  await ai.screenshot({path:overlayShot,clip:{x:0,y:18,width:390,height:465},animations:'disabled'})
  await tap(a,'发送')
  await a.locator('.outgoing').last().waitFor()
  assert.match(await a.locator('.outgoing').last().innerText(),/只缩小可视区域/,'可视区域缩小状态下消息不能发送')
  await input.evaluate(el=>el.blur())
  await setVisualViewportGeometry(ai,844,0)
  await ai.waitForFunction(()=>!document.documentElement.hasAttribute('data-keyboard'))
  assert.equal(await a.locator('.tabbar').isVisible(),true,'只缩小可视区域的键盘收起后底栏没有恢复')
  await ai.close()
  const q=await open('quick')
  const root=q.locator('.phone')
  await shot(q,'quick')
  await tap(root,'查看每日总结')
  assert.equal(await root.getAttribute('data-page'),'poster','每日总结入口没有打开长图')
  assert.match(await root.locator('.poster').innerText(),/2027 年 1月1日 星期五/,'长图日期没有跟随当天')
  assert.match(await root.locator('.poster').innerText(),/任务清单|习惯打卡|饮水|专注记录|日记/,'长图没有复用当天总结内容')
  assert.equal(await root.locator('.poster').evaluate(el=>getComputedStyle(el).width),'1080px','总结长图不是 1080px 宽')
  await shot(q,'daily-summary')
  await tap(root,'返回今日')
  assert.equal(await root.getAttribute('data-page'),'home','总结长图没有返回今日')
  assert.equal(await root.locator('.study-grid').count(),0)
  for(const [kind,slug] of [['饮食','meal'],['喝水','water'],['睡眠','sleep'],['日记','journal'],['任务','task']]){
    await tap(root,'快记')
    await tap(root.locator('.study-grid'),kind)
    if(kind==='饮食'){
      const foodName=root.getByLabel('食物名称')
      await foodName.fill('键盘测试晚餐')
      const images=await root.locator('.meal-types img').evaluateAll(nodes=>nodes.map(n=>n.src))
      assert.equal(new Set(images).size,4,'四个餐次应有不同的立体图标')
      const feelings=root.getByRole('group',{name:'餐后感受'})
      assert.deepEqual(await feelings.locator('button').allTextContents(),['没饱','正好','饱了','吃撑','难吃','好吃'])
      await tap(feelings,'正好')
      await tap(feelings,'正好')
      assert.equal(await feelings.locator('[aria-pressed=true]').count(),0)
      await tap(feelings,'正好')
      await keyboardFormReview(q,root,foodName,'记录一餐','meal')
      await summaryContains(root,/键盘测试晚餐/,'饮食')
    }
    if(kind==='喝水'){
      const amount=root.getByLabel('饮水量')
      await amount.fill('250')
      await keyboardFormReview(q,root,amount,'记一笔','water')
      await summaryContains(root,/1450\s*\/\s*2000\s*mL/,'饮水')
    }
    if(kind==='睡眠'){
      await root.locator('.sheet details').filter({hasText:'入睡耗时与夜醒'}).locator('summary').click()
      await keyboardFormReview(q,root,root.getByLabel('入睡耗时'),'保存睡眠','sleep')
      await summaryContains(root,/睡眠/,'睡眠')
    }
    if(kind==='日记') {
      await root.getByLabel('日记正文',{exact:true}).fill('键盘弹起时仍能继续写下今天的日记。')
      await keyboardFormReview(q,root,root.getByLabel('日记正文',{exact:true}),'保存日记','journal')
      assert.match(await root.locator('.sample-excerpt').inputValue(),/键盘弹起时仍能继续写下今天的日记/,'键盘态保存后日记没有显示')
    }
    if(kind==='任务'){
      const title=root.getByLabel('任务名称')
      await title.fill('键盘测试待办')
      await keyboardFormReview(q,root,title,'保存任务','task')
      await summaryContains(root,/键盘测试待办/,'任务')
    }
    await shot(q,slug)
  }
  await tap(root,'选择日期');await tap(root.locator('dialog'),'昨日')
  assert.match(await root.locator('.study-date').innerText(),/31/)
  // The archive only covers the logical present and past. Write on a blank past day.
  await tap(root,'选择日期');await tap(root.locator('dialog'),'2026-12-30')
  assert.match(await root.locator('.study-date').innerText(),/30/)
  await shot(q,'empty-day')
  assert.equal(await root.locator('.sample-excerpt').inputValue(),'')
  await tap(root,'写日记')
  assert(await root.locator('.sample-excerpt').evaluate(el=>document.activeElement===el))
  await shot(q,'empty-editor')
  await root.locator('.sample-excerpt').fill('傍晚沿着河边走到桥头。')
  assert.equal(await root.locator('.sample-excerpt').inputValue(),'傍晚沿着河边走到桥头。')
  await tap(root,'回到今天')
  await tap(root.locator('.tabbar'),'浏览')
  await shot(q,'records')
  await tap(root,'搜索记录')
  await root.getByLabel('搜索历史记录').fill('桥头')
  assert.equal(await root.locator('.found').count(),1)
  await tap(root.locator('.tabbar'),'今日')
  await tap(root,'快记')
  await tap(root.locator('.study-grid'),'专注')
  await root.locator('.ambient').waitFor()
  for(const n of ['浏览','我的','今日','AI 助手','专注']) await tap(root.locator('.tabbar'),n)
  await q.close()
  const compactHome=await open('quick',320,568)
  const compactPhone=compactHome.locator('.phone')
  await shot(compactHome,'quick-320')
  await tap(compactPhone,'查看每日总结')
  assert.equal(await compactPhone.getAttribute('data-page'),'poster','窄屏日记行入口没有打开每日总结')
  await shot(compactHome,'daily-summary-320')
  await tap(compactPhone,'返回今日')
  await compactHome.close()
  for(const [width,height] of [[320,640],[360,780],[430,932],[844,390],[1366,768]]){
    const test=await open(width>1000?'all':'focus',width,height)
    await shot(test,'width-'+width)
    if(width<500){
      await tap(test.locator('.phone .tabbar'),'AI 助手'); await shot(test,'ai-'+width)
      if(width===320) {
        await test.setViewportSize({width:320,height:568})
        await shot(test,'ai-short')
        await tap(test,'晨起·睡前日结')
        await shot(test,'ai-selected-small')
        await test.setViewportSize({width:568,height:320})
        await shot(test,'ai-selected-landscape')
        await tap(test,'对话列表')
        await tap(test,'关闭')
        await test.getByRole('button',{name:'新对话'}).click({trial:true})
        assert.equal(await test.getByRole('button',{name:'晨起·睡前日结',exact:true}).getAttribute('aria-pressed'),'true')
        await test.setViewportSize({width:320,height:640})
        await tap(test,'取消晨起·睡前日结')
        await test.getByLabel('消息输入框').fill('记录饮水 250 mL')
        await tap(test,'发送')
        await test.getByRole('button',{name:'确认写入'}).waitFor()
        await shot(test,'confirm-small')
        await tap(test,'确认写入')
        await tap(test,'撤销')
      }
      await tap(test.locator('.phone .tabbar'),'今日'); await shot(test,'quick-'+width)
      if(width===320) {
        await tap(test,'快记')
        await tap(test.locator('.study-grid'),'喝水')
        assert.match(await test.locator('form.custom-amount label').innerText(),/饮水量.*mL/)
        await shot(test,'water-small')
        await tap(test,'关闭')
        await tap(test,'快记')
        await tap(test.locator('.study-grid'),'饮食')
        await tap(test,'正好')
        await shot(test,'meal-small')
        await tap(test,'关闭')
        for(const height of [640,568]) {
          await test.setViewportSize({width,height})
          for(const [kind,image] of [['睡眠','sleep'],['任务','task']]) {
            await tap(test,'快记')
            await tap(test.locator('.study-grid'),kind)
            await shot(test,image+'-'+height)
            if(kind==='睡眠') {
              assert.equal((await test.locator('.sheet').innerText()).split('1月1日').length,2,'醒来日期重复')
              await tap(test,'充沛')
              await test.locator('summary').filter({hasText:'备注'}).click()
              await test.getByLabel('备注',{exact:true}).fill('窗外的雨下了一整夜。')
              assert.equal(await test.locator('.sleep-form details[open] summary small').isVisible(),false,'展开后重复展示了备注内容')
              await test.setViewportSize({width,height:366})
              await test.getByLabel('备注',{exact:true}).scrollIntoViewIfNeeded()
              await shot(test,'sleep-typing-'+height)
              await test.setViewportSize({width,height})
              await test.locator('.entry-fields').evaluate(e=>{e.scrollTop=e.scrollHeight})
              await shot(test,'sleep-scroll-'+height)
              await tap(test,'保存睡眠')
              await tap(test,'快记')
              await tap(test.locator('.study-grid'),'睡眠')
              assert.equal(await test.locator('.sleep-form summary').filter({hasText:'备注'}).locator('small').innerText(),'窗外的雨下了一整夜。')
              assert.equal(await test.getByLabel('备注',{exact:true}).inputValue(),'窗外的雨下了一整夜。')
            } else {
              await tap(test,'待定/搁置')
              assert.equal(await test.getByRole('button',{name:'待定/搁置'}).getAttribute('aria-pressed'),'true')
            }
            await tap(test,'关闭')
          }
        }
      }
    }
    await test.close()
  }
  await soundReview()
  await motionReview()
  assert.deepEqual(errors,[])
  console.log('样稿检查通过，共 '+readdirSync(out).length+' 张截图')
} finally {await browser.close()}
