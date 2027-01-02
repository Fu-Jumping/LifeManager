import assert from 'node:assert/strict'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const ANCHOR_DATE = '2026-12-30'
const entry = new URL('../../website/index.html', import.meta.url)
const output = new URL('../../artifacts/visual-qa/website/', import.meta.url)
console.log('青竹介绍页回归', ANCHOR_DATE, entry.href)
await access(entry)
await mkdir(output, { recursive: true })

const images = ['daily','calendar','tasks','focus']

async function expectScreenshot(locator, index) {
  // 产品画面直接使用实机原图，不能另加一套仿制控件或把截图挤压成长条。
  const hero = await locator.getAttribute('id') === 'hero-shot'
  await expect(locator).toHaveAttribute('src', 'assets/' + (hero ? 'hero' : images[index]) + '.webp')
  await locator.evaluate(img => img.decode())
  const size = await locator.evaluate(img => [img.naturalWidth, img.naturalHeight, img.clientWidth, img.clientHeight])
  assert.deepEqual(size.slice(0, 2), hero ? [2880, 1800] : [1600, 1000])
  if (hero) assert.ok(size[0] >= 2 * size[2], '首屏需覆盖双倍设备像素')
  assert.ok(size[2] > 0 && Math.abs(size[2] / size[3] - 1.6) < .012, '整窗截图应保持 16:10')
}

async function swipeLeft(page, image) {
  const input = await page.context().newCDPSession(page)
  const bounds = await image.boundingBox()
  const x = Math.max(bounds.x, 0)
  const y = Math.max(bounds.y, 0)
  const width = Math.min(bounds.width, page.viewportSize().width - x)
  try {
    for (let step = 0; step <= 8; step++) {
      await input.send('Input.dispatchTouchEvent', {
        type: step === 0 ? 'touchStart' : step === 8 ? 'touchEnd' : 'touchMove',
        touchPoints: step === 8 ? [] : [{ x: x + width * (.8 - step * .09), y: y + 125 }],
      })
    }
  } finally {
    await input.detach()
  }
}

async function checkPreview(page, mobile, reduced) {
  const at = selector => page.locator(selector)
  const full = at('#full-shot')
  await expect(at('.window, #tasks, .scene, .desk, #enlarged, #demo input, #demo textarea')).toHaveCount(0)
  await expect(at('#hero-shot')).toBeInViewport()
  await expectScreenshot(at('#hero-shot'), 0)
  await expect(at('#hero-shot')).toHaveAttribute('fetchpriority', 'high')
  await expect(at('#hero-shot')).not.toHaveAttribute('loading', 'lazy')
  await expect(at('#demo button, #try-large, [data-screen], .screen-link')).toHaveCount(0)
  await expect(at('body')).not.toContainText(/查看.{0,6}截图/)
  await expect(at('.hero + #assistant + #features + #export')).toHaveCount(1)
  await at('#hero-shot').click()
  await expect(at('#viewer')).toBeHidden()
  await at('#watch').click()
  if (!reduced) await at('#playback').click()
  await expect(at('#viewer')).toBeVisible()
  await expectScreenshot(full, 0)
  await at('#actual').click()
  await expect(at('#actual')).toHaveAttribute('aria-pressed','true')
  await expectScreenshot(full, 0)
  await at('#actual').click()
  if (mobile) await full.tap()
  else await full.click()
  await expect(at('#actual')).toHaveAccessibleName('适应窗口')
  assert.ok(await at('.photo').evaluate(el => el.scrollLeft > 0 && el.scrollTop > 0), '点击截图中央应就地放大')
  await at('#actual').click()
  await expect(at('#actual')).toHaveAccessibleName('查看原图')
  if (mobile) {
    await swipeLeft(page, full)
    await expectScreenshot(full, 1)
    await full.tap()
    await expect(at('#actual')).toHaveAccessibleName('适应窗口')
    const before = await at('.photo').evaluate(el => el.scrollLeft)
    await swipeLeft(page, full)
    await expect.poll(() => at('.photo').evaluate(el => el.scrollLeft)).toBeGreaterThan(before)
    await expectScreenshot(full, 1)
    // 原图由浏览器原生平移。惯性滚动时第一次触摸用于停下，等图片停稳再关闭。
    await full.waitFor({ state: 'visible' })
    await full.evaluate(el => new Promise(resolve => {
      let x = el.parentElement.scrollLeft
      let settled = 0
      function check() {
        const current = el.parentElement.scrollLeft
        settled = current === x ? settled + 1 : 0
        x = current
        if (settled >= 5) resolve()
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    }))
    await at('#viewer form button').tap()
    await expect(at('#viewer')).toBeHidden()
  }
  else {
    await page.keyboard.press('ArrowRight')
    await expectScreenshot(full, 1)
    await page.keyboard.press('ArrowLeft')
    await expectScreenshot(full, 0)
    await page.keyboard.press('Escape')
    await expect(at('#watch')).toBeFocused()
  }

  await at('#watch').click()
  await expectScreenshot(full, 0)
  const play = at('#playback')
  if (!reduced) await play.click()
  await expect(play).toHaveAccessibleName('播放导览')
  await at('#viewer [data-dir="1"]').click()
  await page.clock.fastForward(6200)
  await expectScreenshot(full, 1)
  await play.click()
  await page.clock.fastForward(6200)
  await expectScreenshot(full, 2)
  await page.clock.fastForward(6200)
  await expectScreenshot(full, 3)
  await page.clock.fastForward(6200)
  await expect(play).toHaveAccessibleName('重新播放')
  await play.click()
  await expectScreenshot(full, 0)
  await page.keyboard.press('Escape')
  await expect(at('#watch')).toBeFocused()
  await expectScreenshot(at('#hero-shot'), 0)

  if (!mobile && !reduced) {
    await at('#hero-shot').hover({position:{x:255, y:206}})
    await expect(at('#hero-zoom .lens')).toBeVisible()
    await expect(at('#hero-zoom .lens')).toHaveCSS('background-image', /assets\/hero\.webp/)
  }
}

async function checkLoops(page, capture, reduced) {
  const at = s => page.locator(s)
  const step = async (selector, name) => {
    const root = at(selector)
    await root.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}))
    await expect(root.locator('.demo-cursor')).toHaveAttribute('aria-hidden','true')
    if (reduced) {
      await expect(root.locator('.demo-toggle')).toBeHidden()
      await expect(root).not.toHaveAttribute('data-playing','')
      return
    }
    await expect(root).toHaveAttribute('data-playing','')
    await expect(at('[data-playing]')).toHaveCount(1)
    const cursor = root.locator('.demo-cursor')
    await expect(cursor).toHaveCSS('opacity','1')
    const pointerEvents = await cursor.evaluate(el => getComputedStyle(el).pointerEvents)
    assert.equal(pointerEvents, 'none', name + ' 模拟鼠标不能阻挡操作')
    const onTarget = await page.waitForFunction(selector => {
      const el = document.querySelector(selector)
      const target = el.querySelector('.aimed')?.getBoundingClientRect()
      if (!target) return false
      const {x,y} = el.querySelector('.demo-cursor').getBoundingClientRect()
      return x >= target.left && x <= target.right && y >= target.top && y <= target.bottom ? 'hit' : 'miss'
    }, selector)
    assert.equal(await onTarget.jsonValue(), 'hit', name + ' 指针按压前应到达控件')
  }
  await step('#week','周历')
  if (reduced) {
    for (const sel of ['.board','.pomodoro','.summary-switch']) await step(sel, sel)
    return
  }
  const title = at('#move-event')
  await expect(title).toHaveAccessibleName(/周四.*13:00.*14:30/)
  await capture('auto-week')
  await expect(title).toHaveAccessibleName(/周三.*13:30.*15:00/)
  await step('.board','看板')
  await expect(at('#done-tasks #notes-task')).toHaveCount(1)
  await expect(at('#done-count')).toHaveText('2')
  await expect(title).toHaveClass(/finished/)
  await expect(at('#board-feedback')).toBeEmpty()
  await expect(at('.board :focus')).toHaveCount(0)
  await capture('auto-board')
  await expect(at('#pending-tasks #notes-task')).toHaveCount(1)
  await step('.pomodoro','番茄钟')
  await expect(at('#toggle-focus')).toHaveAccessibleName('暂停')
  await expect(at('#focus-time')).toHaveText(/^24:5/)
  await capture('auto-timer')
  await expect(at('#toggle-focus')).toHaveAccessibleName('继续')
  await expect(at('#toggle-focus')).toHaveAccessibleName('暂停')
  await expect(at('#focus-time')).toHaveText('25:00')
  await step('.summary-switch','总结长图')
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await expect(at('#summary-weekly')).toBeVisible()
  await expect(at('#export-title')).toContainText('一周的收获')
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight),height,'循环切图不能让下方页面跳动')
  await capture('auto-summary')
  await expect(at('#summary-daily')).toBeVisible()
  await expect(at('#week[data-playing], .board[data-playing], .pomodoro[data-playing]')).toHaveCount(0)
  const stop = at('.summary-switch .demo-toggle')
  await stop.click()
  await expect(at('[data-playing]')).toHaveCount(0)
  await page.clock.fastForward(12000)
  await expect(at('#summary-daily')).toBeVisible()
  await stop.click()
  await expect(at('#summary-weekly')).toBeVisible()
  await at('[data-summary=daily]').click()
  await page.clock.fastForward(12000)
  await expect(at('[data-playing]')).toHaveCount(0)
  await expect(at('#summary-daily')).toBeVisible()
}

async function checkFeatures(page, mobile, capture) {
  const at = selector => page.locator(selector)
  const tap = locator => mobile ? locator.tap() : locator.click()
  if (mobile) await at('#menu-toggle').tap()
  await tap(at('#links a[href="#features"]'))
  await expect(at('#features')).toBeInViewport()
  await expect(at('#features img, #features .gallery-frame, #shot, #gallery-next')).toHaveCount(0)
  await expect(at('#features article')).toHaveCount(3)
  const event = at('#move-event')
  const slot = event.locator('time')
  await expect(slot).toHaveText('13:30 – 15:00')
  await tap(event)
  await expect(event).toHaveAccessibleName(/周四.*13:00.*14:30/)
  await event.press('ArrowLeft')
  await event.press('ArrowDown')
  await expect(event).toHaveAccessibleName(/周三.*13:15.*14:45/)
  await at('#week-grid').evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}))
  const box = await event.boundingBox()
  const {height} = await at('#week-grid').boundingBox()
  const start = {x:box.x + box.width/2, y:box.y + box.height/2}
  if (mobile) {
    const input = await page.context().newCDPSession(page)
    for (const [i,type] of ['touchStart','touchMove','touchEnd'].entries()) {
      await input.send('Input.dispatchTouchEvent',{type,touchPoints:i===2?[]:[{x:start.x,y:start.y+i*height*3/16}]})
    }
    await input.detach()
  } else {
    await page.mouse.move(start.x,start.y)
    await page.mouse.down()
    await page.mouse.move(start.x,start.y+height*3/16,{steps:8})
    await page.mouse.up()
  }
  await expect(slot).toHaveText('14:00 – 15:30')
  await tap(event)
  await tap(event)
  await expect(event).toHaveAccessibleName(/周二.*13:00.*14:30/)
  await tap(event)
  await expect(slot).toHaveText('13:30 – 15:00')

  const card = at('#notes-task')
  const toggle = card.locator('button')
  await expect(at('#pending-count')).toHaveText('2')
  await tap(toggle)
  await expect(at('#done-tasks #notes-task')).toHaveCount(1)
  await expect(toggle).toHaveAccessibleName('标记为未完成')
  await expect(at('#done-count')).toHaveText('2')
  await expect(event).toHaveClass(/finished/)
  const heightBefore = (await at('.board').boundingBox()).height
  await tap(at('#run-task button'))
  await expect(at('#done-count')).toHaveText('3')
  assert.equal((await at('.board').boundingBox()).height, heightBefore, '第三项换列时看板高度应保持稳定')
  await tap(at('#run-task button'))
  await tap(at('a[href="#week"]'))
  await expect(event).toBeInViewport()
  assert.notEqual(await event.evaluate(el => getComputedStyle(el.querySelector('b'),'::before').display), 'none')
  await event.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}))
  await capture('synced')
  await tap(toggle)
  await expect(at('#pending-tasks #notes-task')).toHaveCount(1)
  await expect(at('#pending-count')).toHaveText('2')
  await expect(event).not.toHaveClass(/finished/)

  const startFocus = at('#toggle-focus')
  const time = at('#focus-time')
  await expect(time).toHaveText('25:00')
  await tap(startFocus)
  await page.clock.fastForward(3500)
  await expect(time).toHaveText(/^24:5[56]$/)
  await tap(startFocus)
  const paused = await time.innerText()
  await page.clock.fastForward(10000)
  await expect(time).toHaveText(paused)
  await expect(startFocus).toHaveAccessibleName('继续')
  await tap(startFocus)
  await page.clock.fastForward(1500000)
  await expect(time).toHaveText('00:00')
  await expect(at('#focus-status')).toHaveText('本轮已完成')
  await tap(at('#reset-focus'))
  await expect(time).toHaveText('25:00')
  await expect(at('#done-count')).toHaveText('1')

  for (const [selector, name] of [['.week','calendar'],['.board','tasks'],['.pomodoro','focus']]) {
    await at(selector).evaluate(el => el.closest('article').scrollIntoView({block:'center',behavior:'instant'}))
    await capture(name)
  }
  await expectScreenshot(at('#hero-shot'), 0)
}

async function checkAssistant(page, mobile, capture) {
  const at = selector => page.locator(selector)
  const press = selector => mobile ? at(selector).tap() : at(selector).click()
  const current = at('#assistant .dialogue:not([inert])')
  if (mobile) await press('#menu-toggle')
  await press('#links a[href="#assistant"]')
  await expect(at('#assistant')).toBeInViewport()
  await expect(at('#assistant')).toContainText('模拟对话')
  await expect(at('#assistant .split, .topics button')).toHaveCount(0)
  const show = async (progress, id) => {
    await at('#assistant').evaluate((section, progress) => {
      const frame = section.querySelector('.ai-frame')
      const start = scrollY + section.getBoundingClientRect().top - parseFloat(getComputedStyle(frame).top)
      const length = section.offsetHeight - frame.offsetHeight
      window.scrollTo({top:start + length * progress,behavior:'instant'})
    }, progress)
    await expect(current).toHaveAttribute('id', 'ai-' + id)
    await expect(at('.topics [aria-current="step"]')).toHaveAttribute('data-topic', id)
    await expect(current.locator('.reply')).toBeInViewport({ratio:.95})
    await expect(at('.dialogue[inert]')).toHaveCount(2)
  }
  await show(0,'plan')
  await capture('ai')
  const status = at('#ai-status')
  await press('#approve')
  await expect(status).toContainText('已批量改期')
  await show(.5,'focus')
  await expect(current).toContainText('1 小时 35 分钟')
  await press('#ai-focus summary')
  await expect(at('#ai-focus details')).toHaveJSProperty('open',true)
  await expect(current).toContainText('摄影社选片')
  await capture('ai-focus')
  await show(.95,'journal')
  await press('#ai-journal summary')
  await expect(at('#ai-journal blockquote')).toBeVisible()
  await expect(at('#ai-journal blockquote')).toContainText('标出大家操作时停顿的地方')
  const visible = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    return rect('#ai-title').top >= rect('.mast').bottom && rect('#ai-journal .reply').bottom <= innerHeight + 1
  })
  assert.ok(visible, '日记展开后，顶栏不能挡住标题，回复也要读得完整')
  await capture('ai-journal')
  await show(.48,'focus')
  await expect(at('#ai-focus details')).toHaveJSProperty('open',true)
  await show(.1,'plan')
  await expect(status).toContainText('已批量改期')
  await press('#undo')
  await expect(status).toContainText('已撤销')
  await expect(at('#retry')).toBeFocused()
  await press('#retry')
  await press('#reject')
  await expect(status).toContainText('已保留')
  await press('#retry')
  await expect(at('#approve')).toBeVisible()
  await show(1,'journal')
  await page.evaluate(() => window.scrollBy({top:innerHeight,behavior:'instant'}))
  await expect(at('#week-title')).toBeInViewport()
}

async function checkSummary(page, mobile, capture) {
  const panel = page.locator('#paper')
  await page.locator('#export').evaluate(el => el.scrollIntoView({block:'start',behavior:'instant'}))
  for (const kind of ['daily', 'weekly']) {
    const pick = page.locator('[data-summary="' + kind + '"]')
    if (mobile) await pick.tap()
    else await pick.click()
    await expect(pick).toHaveAttribute('aria-pressed','true')
    await expect(page.locator('#export-title')).toContainText(kind === 'weekly' ? '一周的收获' : '一天的收获')
    const poster = panel.locator('img:not([hidden])')
    await expect(poster).toHaveAttribute('src','assets/summary-' + kind + '.png')
    await poster.evaluate(el => el.decode())
    const [w,h,width,height] = await poster.evaluate(img => [img.naturalWidth,img.naturalHeight,img.clientWidth,img.clientHeight])
    assert.ok(w >= 1080 && h > w && Math.abs(width*h/w-height) < 2)
    await poster.evaluate(img => Promise.all(img.getAnimations().map(animation => animation.finished)))
    const bounds = await panel.evaluate(el => ({
      image: el.querySelector('img:not([hidden])').getBoundingClientRect().height,
      paper: el.getBoundingClientRect().height, overflow: el.scrollHeight - el.clientHeight,
    }))
    assert.ok(Math.abs(bounds.paper - bounds.image) < 1 && bounds.overflow <= 1, '长图完整展开，不需要内部翻页')
    await capture('export-' + kind)
  }
}

// 用拦截的站点和纯文本附件验证分平台下载，不访问发布服务或执行文件。
async function checkDownloads(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  await page.clock.install({ time: ANCHOR_DATE + 'T12:00:00+08:00' })
  const at = selector => page.locator(selector)
  const home = 'https://site.test/'
  const files = 'https://packages.test/'
  const win = 'Qingzhu-Setup-0.0.0.exe'
  const arm = 'Qingzhu-0.0.0-arm64.dmg'
  const intel = 'Qingzhu-0.0.0-x64.dmg'
  const apk = 'Qingzhu-0.0.0.apk'
  const html = await readFile(entry, 'utf8')
  const requested = []
  let body
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === home) return route.fulfill({ contentType: 'text/html', body })
    if (url.startsWith(home)) return route.fulfill({ path: fileURLToPath(new URL(url.slice(home.length), entry)) })
    if (url.startsWith(files)) {
      requested.push(url)
      return route.fulfill({ contentType: 'application/octet-stream', body: 'download test',
        headers: { 'Content-Disposition': 'attachment' } })
    }
    return route.abort()
  })
  async function open(windows = '', arm64 = '', x64 = '', androidUrl = '') {
    body = html.replace(/data-windows="[^"]*"/, 'data-windows="' + windows + '"')
      .replace(/data-mac-arm64="[^"]*"/, 'data-mac-arm64="' + arm64 + '"')
      .replace(/data-mac-x64="[^"]*"/, 'data-mac-x64="' + x64 + '"')
      .replace(/data-android="[^"]*"/, 'data-android="' + androidUrl + '"')
    await page.goto(home)
  }
  const android = at('#download-android')
  const windows = at('#download-windows')
  const mac = at('#download-mac')
  const status = at('#download-status')
  await open()
  await expect(android).toBeDisabled()
  await expect(windows).toBeDisabled()
  await expect(mac).toBeDisabled()
  await expect(at('[download]')).toHaveCount(0)
  await expect(status).toHaveText('暂未开放下载')
  await open(files + win, files + win, 'http://packages.test/' + intel, files + win)
  await expect(android).toBeDisabled()
  await expect(windows).toHaveAttribute('href', files + win)
  await expect(mac).toBeDisabled()
  await expect(status).toHaveText('macOS、Android 版暂未开放下载')
  await open('', '', files + intel, 'http://packages.test/' + apk)
  await expect(android).toBeDisabled()
  await expect(windows).toBeDisabled()
  await expect(status).toHaveText('Windows、Android 版暂未开放下载')
  await expect(mac).toHaveClass(/green/)
  await mac.press('Enter')
  await expect(at('#mac-arm64')).toBeDisabled()
  await expect(at('#mac-x64')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(mac).toBeFocused()
  await open(files + win, files + arm, files + intel)
  await expect(android).toBeDisabled()
  await expect(status).toHaveText('Android 版暂未开放下载')
  await open('', '', '', files + apk)
  await expect(android).toHaveClass(/green/)
  await expect(android).toHaveAttribute('href', files + apk)
  await expect(status).toHaveText('Windows、macOS 版暂未开放下载')
  await open(files + win, files + arm, files + intel, files + apk)
  await expect(status).toBeHidden()
  await page.screenshot({ path: fileURLToPath(new URL('downloads-ready.png', output)), animations: 'disabled' })
  assert.deepEqual(requested, [])
  const download = async (link, filename) => {
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()])
    assert.equal(file.url(), files + filename)
    assert.equal(file.suggestedFilename(), filename)
    assert.equal(await file.failure(), null)
    await file.delete()
  }
  await download(windows, win)
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(android).toBeInViewport({ratio: 1})
  await download(android, apk)
  await mac.click()
  await expect(at('#mac-arm64')).toBeFocused()
  await expect(at('#mac-downloads')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: fileURLToPath(new URL('downloads-mac.png', output)) })
  await download(at('#mac-arm64'), arm)
  await download(at('#mac-x64'), intel)
  await at('#mac-downloads form button').click()
  await expect(mac).toBeFocused()
  assert.deepEqual(requested, [files + win, files + apk, files + arm, files + intel])
  await page.close()
  return { simulated: true, files: [win, arm, intel, apk] }
}

async function checkPage(browser, width, height, reducedMotion) {
  const mobile = width < 600
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  })
  page.setDefaultTimeout(5000)
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') issues.push(msg.text()) })
  page.on('requestfailed', req => issues.push(req.url()))
  await page.route(/^https?:/, route => route.abort())
  await page.routeWebSocket(/^wss?:/, socket => { issues.push(socket.url()); return socket.close() })
  await page.clock.install({ time: ANCHOR_DATE + 'T12:00:00+08:00' })
  await page.goto(entry.href)
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('body')).toContainText('青竹')
  await expect(page.locator('main h1')).toBeVisible()
  const missing = await page.evaluate(() => [...document.querySelectorAll('use')].map(use => use.getAttribute('href')).filter(id => !document.querySelector(id)))
  assert.deepEqual(missing, [])
  const actions = page.locator('.intro .actions')
  await expect(actions.locator('.btn')).toHaveText(['下载 Windows 版', '下载 macOS 版', '下载 Android 版'])
  await expect(actions.locator('#download-android')).toBeInViewport({ratio: 1})
  await expect(actions.locator('#download-windows')).toBeInViewport({ratio: 1})
  await expect(actions.locator('#download-mac')).toBeInViewport({ratio: 1})
  await expect(page.locator('.intro #watch, #try')).toHaveCount(0)
  await expect(page.locator('.stage + #watch')).toHaveCount(1)
  const checkLayout = async () => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, width + 'px 窗口横向超出 ' + overflow + 'px')
    assert.doesNotMatch(await page.locator('body').textContent(), /\uFFFD|锟斤拷/)
  }
  await checkLayout()
  const capture = (name, fullPage = false) => page.screenshot({
    path: fileURLToPath(new URL(width + '-' + name + '.png', output)), fullPage, animations: 'disabled',
  })
  await capture('hero')
  if (mobile) {
    await page.locator('#menu-toggle').tap()
    await expect(page.locator('#links')).toBeVisible()
    await checkLayout()
    await page.locator('#menu-toggle').tap()
    await expect(page.locator('#links')).toBeHidden()
  }
  await expect(page.locator('#week-title')).not.toContainText('课表')
  await expect(page.locator('#week-grid')).toContainText('摄影社选片')
  await expect(page.locator('#export [download], #save-summary, #export a, .paper-controls, .topics button')).toHaveCount(0)
  // 确认首屏点云画布存在、不阻挡操作且已实际绘出点阵。
  const heroDots = page.locator('#hero-dots')
  await expect(heroDots).toHaveAttribute('aria-hidden', 'true')
  const dotsInfo = await page.evaluate(() => {
    const canvas = document.getElementById('hero-dots')
    if (!canvas) return { ok: false, reason: 'missing' }
    const ctx = canvas.getContext('2d')
    const data = ctx.getImageData(0, 0, canvas.width, Math.min(canvas.height, 420)).data
    let painted = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] > 10) painted++
    return {
      ok: painted > 200 && getComputedStyle(canvas).pointerEvents === 'none',
      painted,
      w: canvas.width,
      h: canvas.height,
    }
  })
  assert.ok(dotsInfo.ok, width + 'px 首屏点云未正确绘制: ' + JSON.stringify(dotsInfo))
  // 确认偶数功能区与总结区使用柔和渐变过渡而非生硬纯色切换。
  const bgImages = await page.evaluate(() => ({
    even: getComputedStyle(document.querySelector('#features article:nth-child(even)')).backgroundImage,
    exp: getComputedStyle(document.querySelector('#export')).backgroundImage,
  }))
  assert.match(bgImages.even, /linear-gradient/, width + 'px 看板板块缺少柔和渐变过渡')
  assert.match(bgImages.exp, /linear-gradient/, width + 'px 打印板块缺少柔和渐变过渡')
  await checkLoops(page, capture, reducedMotion === 'reduce')
  await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}))
  await checkPreview(page, mobile, reducedMotion === 'reduce')
  await checkAssistant(page, mobile, capture)
  await checkFeatures(page, mobile, capture)
  await checkSummary(page, mobile, capture)
  const details = page.locator('#faq details').first()
  const summary = details.locator('summary')
  if (await details.evaluate(el => el.open)) await summary.click()
  await summary.click()
  await expect(details).toHaveJSProperty('open', true)
  await checkLayout()
  await page.evaluate(() => Promise.all(Array.from(document.images, image => image.src ? image.decode() : null)))
  await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}))
  if (!mobile) await expect(page.locator('#links a[aria-current]')).toHaveAttribute('href','#top')
  await capture('full', true)
  await page.close()
  assert.deepEqual(issues, [], width + 'px 下存在页面异常、外网请求或资源丢失')
  return { width, height, reducedMotion, issues }
}

async function checkBilingual(browser) {
  const results = []
  const home = 'https://site.test/'
  const html = await readFile(entry, 'utf8')
  for (const [width, height] of [[1440, 900], [390, 844], [320, 720]]) {
    const mobile = width < 600
    const page = await browser.newPage({
      viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    const issues = []
    page.on('pageerror', error => issues.push(error.message))
    page.on('console', msg => { if (msg.type() === 'error') issues.push(msg.text()) })
    page.on('requestfailed', req => issues.push(req.url()))
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url === home || url.startsWith(home + '?')) return route.fulfill({ contentType: 'text/html', body: html })
      if (url.startsWith(home)) return route.fulfill({ path: fileURLToPath(new URL(url.slice(home.length), entry)) })
      return route.abort()
    })
    await page.clock.install({ time: ANCHOR_DATE + 'T12:00:00+08:00' })
    const at = selector => page.locator(selector)
    const tap = locator => mobile ? locator.tap() : locator.click()
    const checkNoOverflow = async (label) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 1, width + 'px 英文 ' + label + ' 横向超出 ' + overflow + 'px')
    }
    const checkButtonClipping = async () => {
      const clipped = await page.evaluate(() => {
        const selectors = ['.lang-switch', '.github', '.actions .btn', '#watch', '.choices .btn', '.summary-switch [data-summary]', '#toggle-focus']
        const bad = []
        for (const selector of selectors) {
          for (const el of document.querySelectorAll(selector)) {
            const style = getComputedStyle(el)
            if (el.hidden || style.display === 'none' || style.visibility === 'hidden') continue
            const rect = el.getBoundingClientRect()
            if (rect.width === 0 || rect.height === 0) continue
            if (el.scrollWidth > el.clientWidth + 2) bad.push(selector + ' (' + el.textContent.trim() + ')')
          }
        }
        return bad
      })
      assert.deepEqual(clipped, [], width + 'px 英文存在按钮文字裁切')
    }

    await page.goto(home)
    await page.evaluate(() => document.fonts.ready)
    await expect(at('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(at('#lang-toggle')).toHaveText('EN')
    const toggleBefore = await at('#lang-toggle').boundingBox()
    await tap(at('#lang-toggle'))
    await expect(at('html')).toHaveAttribute('lang', 'en')
    const toggleEn = await at('#lang-toggle').boundingBox()
    await tap(at('#lang-toggle'))
    await expect(at('html')).toHaveAttribute('lang', 'zh-CN')
    const toggleBack = await at('#lang-toggle').boundingBox()
    for (const key of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(toggleEn[key] - toggleBefore[key]) <= 0.5, width + 'px 语言按钮切换英文时 ' + key + ' 抖动: ' + toggleBefore[key] + ' -> ' + toggleEn[key])
      assert.ok(Math.abs(toggleBack[key] - toggleBefore[key]) <= 0.5, width + 'px 语言按钮切回中文时 ' + key + ' 抖动: ' + toggleBefore[key] + ' -> ' + toggleBack[key])
    }
    await tap(at('#lang-toggle'))
    await expect(at('html')).toHaveAttribute('lang', 'en')
    await expect(page).toHaveTitle(/Qingzhu/)
    await expect(at('#lang-toggle')).toHaveText('中文')
    await expect(at('#slogan')).toContainText('clear and calm')
    await expect(at('.intro .actions .btn')).toHaveText(['Download for Windows', 'Download for macOS', 'Download for Android'])
    await expect(at('#download-windows')).toBeInViewport({ ratio: 1 })
    await expect(at('#download-mac')).toBeInViewport({ ratio: 1 })
    await expect(at('#download-android')).toBeInViewport({ ratio: 1 })
    await expect(at('#download-status')).toContainText('macOS and Android coming soon')
    await checkNoOverflow('hero')
    await checkButtonClipping()
    const capture = (name, fullPage = false) => page.screenshot({
      path: fileURLToPath(new URL(width + '-' + name + '.png', output)), fullPage, animations: 'disabled',
    })
    await capture('hero-en')

    // 确认英文菜单与顶栏按钮不重叠且无溢出
    const headerOverlap = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.nav-wrap .brand, .nav-wrap .lang-switch, .nav-wrap .github, .nav-wrap #menu-toggle')]
        .filter(el => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
        .map(el => ({ name: el.className || el.id, r: el.getBoundingClientRect() }))
      const hits = []
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i].r, b = items[j].r
          if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
            hits.push(items[i].name + ' x ' + items[j].name)
          }
        }
      }
      return hits
    })
    assert.deepEqual(headerOverlap, [], width + 'px 英文顶栏元素重叠')
    if (mobile) {
      await tap(at('#menu-toggle'))
      await expect(at('#links')).toBeVisible()
      await expect(at('#links a[href="#assistant"]')).toHaveText('AI Assistant')
      await checkNoOverflow('menu')
      await tap(at('#menu-toggle'))
    }

    // 验证 AI 状态跨语言保留
    await at('#ai-plan').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await expect(at('#ai-status')).toContainText('annual review ends at 16:30')
    await capture('ai-en')
    await checkNoOverflow('ai')
    await tap(at('#approve'))
    await expect(at('#ai-status')).toContainText('Rescheduled.')
    await tap(at('#lang-toggle'))
    await expect(at('#ai-status')).toContainText('已批量改期')
    await tap(at('#lang-toggle'))
    await expect(at('#ai-status')).toContainText('Rescheduled.')

    // 验证周历、看板（含跨语言同步与高度稳定）、番茄钟与导出长图
    await at('#week').evaluate(el => el.closest('article').scrollIntoView({ block: 'center', behavior: 'instant' }))
    await expect(at('#week-grid')).toContainText('Photo picks')
    await checkNoOverflow('week')
    await capture('calendar-en')

    await at('.board').evaluate(el => el.closest('article').scrollIntoView({ block: 'center', behavior: 'instant' }))
    const boardHeightBefore = (await at('.board').boundingBox()).height
    await tap(at('#notes-task button'))
    await expect(at('#notes-task button')).toHaveAccessibleName('Mark as to-do')
    await expect(at('#notes-task small')).toHaveText('Done')
    await tap(at('#run-task button'))
    await expect(at('#done-count')).toHaveText('3')
    assert.equal((await at('.board').boundingBox()).height, boardHeightBefore, width + 'px 英文看板换列高度应保持稳定')
    await tap(at('#run-task button'))
    await tap(at('#lang-toggle'))
    await expect(at('#notes-task small')).toHaveText('已完成')
    await tap(at('#lang-toggle'))
    await expect(at('#notes-task small')).toHaveText('Done')
    await at('.board').evaluate(el => el.closest('article').scrollIntoView({ block: 'center', behavior: 'instant' }))
    await checkNoOverflow('board')
    await capture('tasks-en')

    await at('.pomodoro').evaluate(el => el.closest('article').scrollIntoView({ block: 'center', behavior: 'instant' }))
    await expect(at('#toggle-focus')).toHaveAccessibleName('Start focus')
    await tap(at('#toggle-focus'))
    await expect(at('#toggle-focus')).toHaveAccessibleName('Pause')
    await expect(at('#focus-status')).toContainText('Focusing')
    await capture('focus-en')
    await checkNoOverflow('focus')
    await tap(at('#reset-focus'))

    await at('#export').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await expect(at('#export-title')).toContainText('One day')
    await expect(at('.printer-head')).toBeVisible()
    await expect(at('.printer-slot')).toBeVisible()
    await expect(at('#reprint-summary')).toBeVisible()
    await tap(at('[data-summary="weekly"]'))
    await expect(at('#export-title')).toContainText('One week')
    await at('#paper img:not([hidden])').evaluate(img => img.decode())
    await tap(at('#reprint-summary'))
    await at('#paper img:not([hidden])').evaluate(img => Promise.all(img.getAnimations().map(a => a.finished)))
    await expect(at('#printer-status')).toHaveText('Printed')
    await capture('export-en')
    await checkNoOverflow('export')
    await checkButtonClipping()

    // 验证导览弹窗英文文案
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await tap(at('#watch'))
    await expect(at('#viewer-title')).toHaveText('Daily Summary')
    await expect(at('#actual')).toHaveAccessibleName('Full size')
    await at('#full-shot').evaluate(img => img.decode().catch(() => {}))
    await page.keyboard.press('Escape')

    // 验证刷新记忆与 ?lang=zh 覆盖
    if (width === 1440) {
      await page.reload()
      await expect(at('html')).toHaveAttribute('lang', 'en')
      await page.goto(home + '?lang=zh')
      await expect(at('html')).toHaveAttribute('lang', 'zh-CN')
      await page.goto(home + '?lang=en')
      await expect(at('html')).toHaveAttribute('lang', 'en')
    }
    if (width === 390) await capture('full-en', true)
    assert.deepEqual(issues, [], width + 'px 英文模式存在异常')
    await page.close()
    results.push({ width, height, lang: 'en', issues })
  }
  return results
}

const browser = await chromium.launch({ channel: 'chrome' })
const checks = []
let downloads
let bilingual
try {
  downloads = await checkDownloads(browser)
  console.log('通过', '下载入口及四种模拟附件')
  for (const viewport of [[1440, 900], [1280, 800], [390, 844], [320, 720]]) {
    const [width, height] = viewport
    const motion = width === 1280 || width === 320 ? 'reduce' : 'no-preference'
    checks.push(await checkPage(browser, width, height, motion))
    console.log('通过', width, height, motion)
  }
  bilingual = await checkBilingual(browser)
  console.log('通过', '双语切换及英文版 1440/390/320 回归')
} finally {
  await browser.close()
  const report = { anchorDate: ANCHOR_DATE, url: entry.href, summaryRange: ['2026-12-28','2027-01-03'],
    rangeReason: '12 月 30 日所在的自然周，周日从客户端导出本周总结',
    passed: !!downloads && checks.length === 4 && !!bilingual && bilingual.length === 3,
    downloads, checks, bilingual }
  await writeFile(new URL('verify-report.json', output), JSON.stringify(report, null, 2))
}
