import assert from 'node:assert/strict'
import { access, mkdir, writeFile } from 'node:fs/promises'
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
  await expect(locator).toHaveAttribute('src', 'assets/' + images[index] + '.webp')
  await locator.evaluate(img => img.decode())
  const size = await locator.evaluate(img => [img.naturalWidth, img.naturalHeight, img.clientWidth, img.clientHeight])
  assert.deepEqual(size.slice(0, 2), [1600, 1000])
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
  await expect(at('#export + #mobile + #faq')).toHaveCount(1)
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
  assert.ok(Math.abs((await at('.board').boundingBox()).height - heightBefore) < 0.5, '第三项换列时看板高度应保持稳定')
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
  await press('#try')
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

async function checkMobile(page, mobile, capture) {
  const at = selector => page.locator(selector)
  await expect(at('#export + #mobile + #faq')).toHaveCount(1)
  await expect(at('#links a[href="#mobile"]')).toHaveText('多端下载')
  if (!mobile) {
    const navWrapDelta = await page.evaluate(() => {
      const tops = [...document.querySelectorAll('#links a')].map(el => el.getBoundingClientRect().top)
      return Math.max(...tops) - Math.min(...tops)
    })
    assert.ok(navWrapDelta <= 2, '桌面端导航应保持单行，不得折行')
  }

  const section = at('#mobile')
  await section.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(at('#mobile-title')).toBeVisible()

  const config = await page.evaluate(() => window.QINGZHU_MOBILE_RELEASE)
  assert.equal(config.windows.status, 'available')
  assert.equal(config.macos.status, 'available')
  assert.equal(config.android.apkUrl, null)
  assert.equal(config.android.status, 'coming_soon')
  assert.equal(config.demoVideo.src, null)

  for (const platform of ['windows', 'macos']) {
    const row = at('#mobile-platforms [data-platform="' + platform + '"]')
    await expect(row).toBeVisible()
    const link = row.locator('a.mobile-action')
    await expect(link).toHaveAttribute('href', 'https://github.com/Fu-Jumping/LifeManager/releases')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).not.toHaveAttribute('download')
  }

  const androidRow = at('#mobile-platforms [data-platform="android"]')
  await expect(androidRow).toBeVisible()
  await expect(androidRow).toContainText('即将开放（开发中）')
  await expect(androidRow.locator('a, area[href], [href*=".apk"], [href^="http"]')).toHaveCount(0)
  const androidBtn = androidRow.locator('button.mobile-action')
  await expect(androidBtn).toBeDisabled()
  await expect(androidBtn).toHaveText('即将开放（开发中）')

  const note = at('#mobile .mobile-install-note')
  await expect(note).toBeVisible()
  await expect(note).toContainText(/微信.*小红书/)
  await expect(note).toContainText('右上角')
  await expect(note).toContainText('在浏览器打开')
  await expect(note).toContainText('华为纯血鸿蒙（HarmonyOS NEXT）')
  await expect(note).toContainText('.apk')

  const slot = at('#mobile-sync-demo')
  await expect(slot).toBeVisible()
  await expect(slot).toHaveAttribute('data-mobile-media-slot', 'sync-demo')
  await expect(slot.locator('.sync-schematic')).toBeVisible()
  await expect(at('#mobile .mobile-demo-caption')).toContainText('双端同 Wi-Fi 无线同步演示')
  const slotBox = await slot.boundingBox()
  assert.ok(slotBox.width > 240 && Math.abs(slotBox.width / slotBox.height - 1.6) < 0.05, '双端同步演示槽位应保持 16:10 比例')
  const slotOverflow = await slot.evaluate(el => el.scrollWidth - el.clientWidth)
  assert.ok(slotOverflow <= 1, '双端同步演示槽位不得横向溢出')

  await expect(at('#mobile .mobile-highlights li')).toHaveCount(3)

  // De-AI-Slop 与样式守门：无玻璃模糊、无扁平阴影、无胶囊大圆角、单主按钮、字号 >= 12px
  const craftAudit = await page.evaluate(() => {
    const root = document.querySelector('#mobile')
    const nodes = [root, ...root.querySelectorAll('*')]
    const violations = []
    let primaryButtons = 0
    for (const el of nodes) {
      if (el instanceof SVGElement) continue
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (style.backdropFilter && style.backdropFilter !== 'none') violations.push('backdropFilter:' + el.className)
      if (style.boxShadow && style.boxShadow !== 'none') violations.push('boxShadow:' + el.className)
      if (el.classList.contains('is-primary')) primaryButtons++
      const rect = el.getBoundingClientRect()
      if (rect.width > rect.height * 1.4 && rect.height > 0) {
        const radius = parseFloat(style.borderTopLeftRadius) || 0
        if (radius >= 18) violations.push('radius:' + el.className + ':' + radius)
      }
      if (el.childElementCount === 0 && el.textContent.trim()) {
        const fontSize = parseFloat(style.fontSize) || 0
        if (fontSize < 12) violations.push('fontSize:' + el.className + ':' + fontSize)
      }
    }
    if (primaryButtons > 1) violations.push('multiPrimary:' + primaryButtons)
    return violations
  })
  assert.deepEqual(craftAudit, [], '多端下载区存在视觉规范违规')

  await capture('mobile')
  if (mobile) {
    await slot.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await capture('mobile-demo')
  }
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
  await expect(page.locator('#try')).toBeInViewport()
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
  await expect(page.locator('[download], #save-summary, #export a, .paper-controls, .topics button')).toHaveCount(0)
  await checkLoops(page, capture, reducedMotion === 'reduce')
  await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}))
  await checkPreview(page, mobile, reducedMotion === 'reduce')
  await checkAssistant(page, mobile, capture)
  await checkFeatures(page, mobile, capture)
  await checkSummary(page, mobile, capture)
  await checkMobile(page, mobile, capture)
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

const browser = await chromium.launch({ channel: 'chrome' })
const checks = []
try {
  for (const viewport of [[1440, 900], [1280, 800], [390, 844], [320, 720]]) {
    const [width, height] = viewport
    const motion = width === 1280 || width === 320 ? 'reduce' : 'no-preference'
    checks.push(await checkPage(browser, width, height, motion))
    console.log('通过', width, height, motion)
  }
} finally {
  await browser.close()
  const report = { anchorDate: ANCHOR_DATE, url: entry.href, summaryRange: ['2026-12-28','2027-01-03'],
    rangeReason: '12 月 30 日所在的自然周，周日从客户端导出本周总结', passed: checks.length === 4, checks }
  await writeFile(new URL('verify-report.json', output), JSON.stringify(report, null, 2))
}
