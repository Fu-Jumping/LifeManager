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
    const circles='.study-expand,.study-friend,.clock-stop,.clock-toggle:has(+.clock-stop),.sample-days button,.chat-header button,.compose-line button,.sheet-title .tool,.study-length .tool,.study-week footer button'
    const pills='.study-action,.study-write,.sample-diary article header button,.study-welcome button,.feelings button,.mode-chip,.primary,.outlined,.solid-small,.water-actions button,.study-picker > button,.clock-toggle:not(:has(+.clock-stop)),.archive-kinds button,.archive-date'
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

async function revisedNavigationReview() {
  const page=await open('quick')
  const phone=page.locator('.phone')
  const nav=phone.locator('.tabbar')
  assert.deepEqual(await nav.locator('button').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),
    ['今日','专注','AI 助手','回看','我的'],'底栏顺序')
  const center=await nav.getByRole('button',{name:'AI 助手'}).boundingBox()
  const frame=await phone.boundingBox()
  assert(Math.abs(center.x+center.width/2-(frame.x+frame.width/2))<2,'AI 助手没有落在底栏正中')
  assert(await nav.getByRole('button',{name:'AI 助手'}).evaluate(node=>node.classList.contains('tab-ai')),'AI 助手缺少独立底栏形态')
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
  await tap(nav,'回看')
  assert.equal(await phone.getAttribute('data-page'),'hub','回看没有打开记录入口')
  assert.equal(await phone.locator('.folio-day,.almanac').count(),0,'回看仍默认显示日期墙')
  for(const label of ['全部','日记','任务','饮食','饮水','睡眠','专注','习惯']) assert(await phone.getByRole('button',{name:label,exact:true}).count(),'缺少'+label+'回看入口')
  assert.equal(await phone.getByLabel('搜索历史记录').count(),1,'跨日期搜索入口缺失')
  await tap(nav,'专注')
  await tap(phone,'选择专注内容')
  assert(await phone.locator('.subject-group h3').filter({hasText:'任务'}).count(), '专注内容没有按任务分组')
  assert(await phone.locator('.subject-group h3').filter({hasText:'习惯'}).count(), '专注内容没有按习惯分组')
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
  await tap(quick.locator('.study-grid'),'喝水')
  await tap(quick,'+200 mL')
  await helper.getByLabel('消息输入框').fill('今天喝了多少水？')
  await tap(helper,'发送')
  await helper.getByRole('button',{name:'复制回复',exact:true}).waitFor()
  assert.match(await helper.locator('.incoming').innerText(),/1400/)
  await shot(wide,'wide-updated')
  await tap(quick,'前一天')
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
  await tap(wide.locator('.phone').nth(1).locator('.tabbar'),'回看')
  const title=await wide.locator('.phone h1').first().innerText()
  await tap(wide,'并排')
  assert.equal(await helper.locator('.chat-info button').count(),1)
  await tap(wide,'重置演示')
  assert.equal(await wide.locator('.phone dialog').count(),0)
  await tap(wide,'取消')
  assert.match(await helper.locator('.incoming').innerText(),/1400/)
  await tap(helper.locator('.tabbar'),'回看')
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
  await press('关闭')
  await page.clock.fastForward(3000)
  assert.equal(await val(),'25:00','未选内容不应计时')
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
  await a.locator('.mine .menu-list button').filter({hasText:'外观'}).click()
  await tap(a.locator('.tabbar'),'AI 助手')
  assert.equal(await ai.locator('.studio').getAttribute('data-dark'),'true')
  await shot(ai,'assistant-dark')
  await input.fill('测试手机键盘下的多行文字。'.repeat(6))
  await ai.setViewportSize({width:390,height:465})
  await shot(ai,'keyboard')
  assert(await input.evaluate(el=>el.scrollTop+el.clientHeight>=el.scrollHeight-1),'屏幕收起后未显示草稿末尾')
  await ai.close()
  const q=await open('quick')
  const root=q.locator('.phone')
  await shot(q,'quick')
  await tap(root,'快记')
  assert.equal(await root.locator('.study-grid').count(),0)
  await tap(root,'快记')
  for(const [kind,slug] of [['饮食','meal'],['喝水','water'],['睡眠','sleep'],['日记','journal'],['任务','task']]){
    await tap(root.locator('.study-grid'),kind)
    if(kind==='饮食'){
      const images=await root.locator('.meal-types img').evaluateAll(nodes=>nodes.map(n=>n.src))
      assert.equal(new Set(images).size,4,'四个餐次应有不同的立体图标')
      const feelings=root.getByRole('group',{name:'餐后感受'})
      assert.deepEqual(await feelings.locator('button').allTextContents(),['没饱','正好','饱了','吃撑','难吃','好吃'])
      await tap(feelings,'正好')
      await tap(feelings,'正好')
      assert.equal(await feelings.locator('[aria-pressed=true]').count(),0)
    }
    await shot(q,slug)
    await tap(root,'关闭')
  }
  await tap(root,'前一天')
  assert.match(await root.locator('.study-date').innerText(),/31/)
  // The archive only covers the logical present and past. Write on a blank past day.
  await tap(root,'前一天')
  assert.match(await root.locator('.study-date').innerText(),/30/)
  await shot(q,'empty-day')
  assert.equal(await root.locator('.sample-excerpt').count(),0)
  await tap(root,'写日记')
  assert.equal(await root.getByLabel('日记正文').inputValue(),'')
  await shot(q,'empty-editor')
  await root.getByLabel('日记正文').fill('傍晚沿着河边走到桥头。')
  await tap(root,'保存日记')
  assert.equal(await root.locator('.sample-excerpt').innerText(),'傍晚沿着河边走到桥头。')
  await tap(root,'后一天')
  await tap(root,'后一天')
  await tap(root.locator('.tabbar'),'回看')
  await shot(q,'records')
  await root.getByLabel('搜索历史记录').fill('桥头')
  assert.equal(await root.locator('.found').count(),1)
  await tap(root.locator('.tabbar'),'今日')
  await tap(root.locator('.study-grid'),'专注')
  await root.locator('.ambient').waitFor()
  for(const n of ['回看','我的','今日','AI 助手','专注']) await tap(root.locator('.tabbar'),n)
  await q.close()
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
        await tap(test.locator('.study-grid'),'喝水')
        assert.match(await test.locator('form.custom-amount label').innerText(),/饮水量.*mL/)
        await shot(test,'water-small')
        await tap(test,'关闭')
        await tap(test.locator('.study-grid'),'饮食')
        await tap(test,'正好')
        await shot(test,'meal-small')
        await tap(test,'关闭')
        for(const height of [640,568]) {
          await test.setViewportSize({width,height})
          for(const [kind,image] of [['睡眠','sleep'],['任务','task']]) {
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
