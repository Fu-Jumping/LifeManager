import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const ANCHOR_DATE = '2026-12-30'
const entry = new URL('../../website/index.html', import.meta.url)
const websiteDir = fileURLToPath(new URL('../../website', import.meta.url))
const output = new URL('../../artifacts/visual-qa/website/', import.meta.url)
console.log('青竹介绍页回归', ANCHOR_DATE, entry.href)
await access(entry)
await mkdir(output, { recursive: true })

const images = ['daily','calendar','tasks','focus']
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.json': 'application/json; charset=utf-8',
}

async function startLocalWebsiteServer() {
  const root = path.resolve(websiteDir)
  const server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      const rawPath = decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname)
      const resolved = path.resolve(root, '.' + rawPath)
      if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }
      const data = await readFile(resolved)
      const ext = path.extname(resolved).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end('Not Found')
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const origin = 'http://127.0.0.1:' + address.port
  return {
    origin,
    url: origin + '/index.html',
    close: () => new Promise(resolve => {
      server.closeAllConnections?.()
      server.close(resolve)
    }),
  }
}

async function assertDesktopNavGeometry(page, label) {
  const geom = await page.evaluate(() => {
    const brand = document.querySelector('.brand')?.getBoundingClientRect()
    const linksWrap = document.querySelector('#links')?.getBoundingClientRect()
    const utilities = document.querySelector('.utilities')?.getBoundingClientRect()
    const links = [...document.querySelectorAll('#links a')].map(el => el.getBoundingClientRect())
    return { brand, linksWrap, utilities, links }
  })
  assert.ok(geom.brand && geom.linksWrap && geom.utilities && geom.links.length > 0, label + ' 桌面端顶栏元素应可见')
  const tops = geom.links.map(r => r.top)
  assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, label + ' 桌面端导航应保持单行，不得折行')
  assert.ok(geom.brand.right <= geom.linksWrap.left - 4, label + ' 品牌区不得与导航链接重叠')
  assert.ok(geom.linksWrap.right <= geom.utilities.left - 4, label + ' 导航链接不得与右侧工具区重叠')
  for (let i = 1; i < geom.links.length; i++) {
    assert.ok(geom.links[i - 1].right <= geom.links[i].left + 0.5, label + ' 相邻导航链接不得重叠')
  }
}

async function runMobileCraftAudit(page) {
  const violations = await page.evaluate(() => {
    const root = document.querySelector('#mobile')
    if (!root) return ['missing:#mobile']
    const nodes = [root, ...root.querySelectorAll('*')]
    const issues = []
    let primaryButtons = 0
    for (const el of nodes) {
      if (el instanceof SVGElement) continue
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (style.backdropFilter && style.backdropFilter !== 'none') issues.push('backdropFilter:' + el.className)
      if (style.boxShadow && style.boxShadow !== 'none') issues.push('boxShadow:' + el.className)
      if (el.classList.contains('is-primary')) primaryButtons++
      const rect = el.getBoundingClientRect()
      if (rect.width > rect.height * 1.4 && rect.height > 0) {
        const radius = parseFloat(style.borderTopLeftRadius) || 0
        if (radius >= 18) issues.push('radius:' + el.className + ':' + radius)
      }
      const hasDirectText = Array.from(el.childNodes).some(
        node => node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0
      )
      if (hasDirectText) {
        const fontSize = parseFloat(style.fontSize) || 0
        if (fontSize < 12) issues.push('fontSize:' + el.tagName + '.' + el.className + ':' + fontSize)
      }
    }
    if (primaryButtons !== 1) issues.push('primaryCount:' + primaryButtons)
    return issues
  })
  assert.deepEqual(violations, [], '多端下载区存在视觉规范违规')
}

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
    await assertDesktopNavGeometry(page, 'checkMobile')
  }

  const section = at('#mobile')
  await section.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(at('#mobile-title')).toBeVisible()
  await expect(at('#links a[href="#mobile"]')).toHaveAttribute('aria-current', 'location')

  const config = await page.evaluate(() => window.QINGZHU_MOBILE_RELEASE)
  assert.equal(config.windows.status, 'available')
  assert.equal(config.macos.status, 'available')
  assert.equal(config.android.apkUrl, null)
  assert.equal(config.android.status, 'coming_soon')
  assert.equal(config.demoVideo.src, null)

  for (const [platform, label] of [['windows', 'Windows'], ['macos', 'macOS']]) {
    const row = at('#mobile-platforms [data-platform="' + platform + '"]')
    await expect(row).toBeVisible()
    const link = row.locator('a.mobile-action')
    await expect(link).toHaveAttribute('href', 'https://github.com/Fu-Jumping/LifeManager/releases')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(link).toHaveAttribute('aria-label', '获取 ' + label + ' 安装包')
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
  await runMobileCraftAudit(page)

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

async function checkNarrowDesktopAndScrollspy(browser) {
  // 1) 窄桌面端（801px / 820px）顶栏无重叠、单行、无横向溢出
  for (const width of [801, 820]) {
    const page = await browser.newPage({
      viewport: { width, height: 720 },
      reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    const issues = []
    page.on('pageerror', error => issues.push(error.message))
    page.on('console', msg => { if (msg.type() === 'error') issues.push(msg.text()) })
    await page.route(/^https?:/, route => route.abort())
    await page.goto(entry.href)
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, width + 'px 窄桌面端横向超出 ' + overflow + 'px')
    await assertDesktopNavGeometry(page, width + 'px')
    await page.close()
    assert.deepEqual(issues, [], width + 'px 窄桌面端存在页面异常')
  }

  // 2) 高视口（1440x1600）点击 #mobile 时 scrollspy 必须高亮 #mobile 而非误抢 #faq
  const tallPage = await browser.newPage({
    viewport: { width: 1440, height: 1600 },
    reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  })
  tallPage.setDefaultTimeout(5000)
  const tallIssues = []
  tallPage.on('pageerror', error => tallIssues.push(error.message))
  await tallPage.route(/^https?:/, route => route.abort())
  await tallPage.goto(entry.href)
  await tallPage.evaluate(() => document.fonts.ready)
  await tallPage.locator('#links a[href="#mobile"]').click()
  await expect(tallPage.locator('#links a[href="#mobile"]')).toHaveAttribute('aria-current', 'location')
  await expect(tallPage.locator('#links a[href="#faq"]')).not.toHaveAttribute('aria-current')
  await tallPage.locator('#links a[href="#faq"]').click()
  await expect(tallPage.locator('#links a[href="#faq"]')).toHaveAttribute('aria-current', 'location')
  await tallPage.close()
  assert.deepEqual(tallIssues, [], '1440x1600 滚动定位检查存在页面异常')

  // 2b) 超高视口（1440x1900）展开全部 FAQ 后点击 #mobile，scrollspy 必须保持高亮 #mobile
  const tallFaqPage = await browser.newPage({
    viewport: { width: 1440, height: 1900 },
    reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  })
  tallFaqPage.setDefaultTimeout(5000)
  const tallFaqIssues = []
  tallFaqPage.on('pageerror', error => tallFaqIssues.push(error.message))
  await tallFaqPage.route(/^https?:/, route => route.abort())
  await tallFaqPage.goto(entry.href)
  await tallFaqPage.evaluate(() => {
    for (const details of document.querySelectorAll('#faq details')) details.open = true
  })
  await tallFaqPage.evaluate(() => document.fonts.ready)
  await tallFaqPage.locator('#links a[href="#mobile"]').click()
  await expect(tallFaqPage.locator('#links a[href="#mobile"]')).toHaveAttribute('aria-current', 'location')
  await expect(tallFaqPage.locator('#links a[href="#faq"]')).not.toHaveAttribute('aria-current')
  await tallFaqPage.locator('#links a[href="#faq"]').click()
  await expect(tallFaqPage.locator('#links a[href="#faq"]')).toHaveAttribute('aria-current', 'location')
  await tallFaqPage.close()
  assert.deepEqual(tallFaqIssues, [], '1440x1900 展开 FAQ 滚动定位检查存在页面异常')

  // 3) forced-colors: active 高对比度模式检查
  const hcPage = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    forcedColors: 'active',
    reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  })
  hcPage.setDefaultTimeout(5000)
  const hcIssues = []
  hcPage.on('pageerror', error => hcIssues.push(error.message))
  await hcPage.route(/^https?:/, route => route.abort())
  await hcPage.goto(entry.href)
  await hcPage.evaluate(() => document.fonts.ready)
  const hcStyles = await hcPage.evaluate(() => {
    const primary = document.querySelector('.mobile-action.is-primary')
    const ps = primary ? getComputedStyle(primary) : null
    return {
      borderWidth: ps?.borderTopWidth,
      fontWeight: ps?.fontWeight,
      diagramCount: document.querySelectorAll('.sync-diagram .sd-device').length,
    }
  })
  assert.equal(hcStyles.borderWidth, '2px', '高对比度模式下主按钮应具 2px 边框区分')
  assert.equal(Number(hcStyles.fontWeight), 700, '高对比度模式下主按钮应加粗为 700')
  assert.equal(hcStyles.diagramCount, 2, '同步示意图设备壳体应接入语义样式类')
  await hcPage.close()
  assert.deepEqual(hcIssues, [], '高对比度模式存在页面异常')

  return {
    narrowWidths: [801, 820],
    tallScrollspy: '1440x1600',
    tallExpandedFaqScrollspy: '1440x1900',
    forcedColors: 'ok',
  }
}

async function checkM8HydrationAndSecurity(browser, localUrl, localOrigin) {
  const allowOnlyLocal = async (page, issues, ignoredUrls = new Set()) => {
    await page.route(/^https?:/, route => {
      const reqUrl = route.request().url()
      if (reqUrl.startsWith(localOrigin + '/')) return route.continue()
      issues.push('blocked-external:' + reqUrl)
      return route.abort()
    })
    page.on('pageerror', error => issues.push('pageerror:' + error.message))
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const text = msg.text()
        const locUrl = msg.location?.()?.url || ''
        if (!ignoredUrls.has(locUrl) && ![...ignoredUrls].some(u => text.includes(u))) issues.push('console:' + text)
      }
    })
    page.on('requestfailed', req => {
      if (!ignoredUrls.has(req.url())) issues.push('requestfailed:' + req.url())
    })
  }

  const badUrls = [
    'javascript:alert(1)',
    'JavaScript://comment/%0aalert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'http://evil.example/qingzhu.apk',
    'file:///C:/Windows/win.ini',
    '//evil.example/qingzhu.apk',
    'assets\\evil.mp4',
    'java\tscript:alert(1)',
    'https://user:pass@evil.com/x.apk',
    'https://releases.qingzhuapp.cn@evil.com/x.apk',
    'https://@evil.com/a.apk',
    'https://..',
    'https://.../a.apk',
    'https://.evil.com/a.apk',
    'https://a..b.com/a.apk',
    '../../etc/passwd',
    'assets/../../secret.txt',
    '%2e%2e/package.json',
    'assets/%00evil.mp4',
    'assets/%5cevil.mp4',
    '/C:/Windows/win.ini',
    'C|/Windows/win.ini',
    '/C|/Windows/win.ini',
    'C|',
    '/etc/passwd',
    '/',
    '.',
    './',
    './.',
    '/?x=1',
    '.?x=1',
    '.#x',
    '?foo=bar',
  ]

  const assertBadUrlsRejected = async (page, modeLabel) => {
    for (const bad of badUrls) {
      await page.evaluate((url) => {
        window.renderMobileReleaseSection({
          android: { apkUrl: url },
          demoVideo: { src: url, poster: url },
        })
      }, bad)
      const androidRow = page.locator('#mobile-platforms [data-platform="android"]')
      await expect(androidRow.locator('a')).toHaveCount(0)
      await expect(androidRow.locator('button.mobile-action')).toBeDisabled()
      assert.equal(await page.evaluate(() => window.QINGZHU_MOBILE_RELEASE.android.status), 'coming_soon', modeLabel + ' 恶意地址应保持 coming_soon: ' + bad)
      await expect(page.locator('#mobile-sync-demo')).toHaveAttribute('data-media-mode', 'schematic')
      await expect(page.locator('#mobile-sync-demo video')).toHaveCount(0)
      await expect(page.locator('#mobile-sync-demo .sync-schematic')).toBeVisible()
    }
  }

  // 1) 恶意 URL 拦截 + 有效 https apkUrl 升级 + 视频加载/焦点/error 回退 + 畸形字段防御
  {
    const issues = []
    const brokenVideoUrl = localOrigin + '/__missing-sync-demo.mp4'
    const pendingVideoUrl = localOrigin + '/__pending-sync-demo.mp4'
    const relQueryVideoUrl = localOrigin + '/demo.mp4?t=0:10'
    const relAssetVideoUrl = localOrigin + '/assets/sync-demo.mp4'
    const ignoredUrls = new Set([brokenVideoUrl, pendingVideoUrl, relQueryVideoUrl, relAssetVideoUrl])
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    let releasePendingVideo = null
    const pendingGate = new Promise(resolve => { releasePendingVideo = resolve })
    try {
      await allowOnlyLocal(page, issues, ignoredUrls)
      for (const gatedUrl of [pendingVideoUrl, relQueryVideoUrl, relAssetVideoUrl]) {
        await page.route(gatedUrl, async route => {
          await pendingGate
          await route.abort().catch(() => {})
        })
      }
      await page.goto(localUrl)
      await page.evaluate(() => document.fonts.ready)

      // 恶意 scheme / userinfo / 路径穿越 / 根路径 / 盘符 / 空段全部应被拒绝（HTTP）
      await assertBadUrlsRejected(page, 'http')

      // 有效 https:// apkUrl 升级 Android 为外链 <a> 且无 [download]
      const validApk = 'https://releases.qingzhuapp.cn/qingzhu-v1.0.0.apk'
      await page.evaluate((apkUrl) => {
        window.renderMobileReleaseSection({ android: { apkUrl } })
      }, validApk)
      const androidLink = page.locator('#mobile-platforms [data-platform="android"] a.mobile-action')
      await expect(androidLink).toBeVisible()
      await expect(androidLink).toHaveAttribute('href', validApk)
      await expect(androidLink).toHaveAttribute('target', '_blank')
      await expect(androidLink).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(androidLink).toHaveAttribute('aria-label', '获取 Android 安装包')
      await expect(androidLink).not.toHaveAttribute('download')
      await expect(page.locator('[download]')).toHaveCount(0)
      assert.equal(await page.evaluate(() => window.QINGZHU_MOBILE_RELEASE.android.status), 'available')
      await runMobileCraftAudit(page)

      // 冻结配置对象（Object.freeze）传入 renderMobileReleaseSection 不得抛出异常且不得被就地修改
      const freezeCheck = await page.evaluate(() => {
        const frozenAndroid = Object.freeze({
          apkUrl: 'https://releases.qingzhuapp.cn/qingzhu-frozen.apk',
          status: 'coming_soon',
        })
        const frozenConfig = Object.freeze({ android: frozenAndroid })
        window.renderMobileReleaseSection(frozenConfig)
        return {
          originalStatus: frozenConfig.android.status,
          activeStatus: window.QINGZHU_MOBILE_RELEASE.android.status,
          renderedHref: document.querySelector('#mobile-platforms [data-platform="android"] a.mobile-action')?.getAttribute('href'),
        }
      })
      assert.equal(freezeCheck.originalStatus, 'coming_soon', '传入的冻结配置对象不得被原地修改')
      assert.equal(freezeCheck.activeStatus, 'available', '冻结配置水合后的生效状态应为 available')
      assert.equal(freezeCheck.renderedHref, 'https://releases.qingzhuapp.cn/qingzhu-frozen.apk')

      // 合法相对路径（含查询串冒号与普通素材路径）必须放行
      for (const safeRel of ['./demo.mp4?t=0:10', 'assets/sync-demo.mp4']) {
        await page.evaluate((videoSrc) => {
          window.renderMobileReleaseSection({ demoVideo: { src: videoSrc } })
        }, safeRel)
        await expect(page.locator('#mobile-sync-demo')).toHaveAttribute('data-media-mode', 'video')
        await expect(page.locator('#mobile-sync-demo video.mobile-demo-video')).toHaveAttribute('src', safeRel)
      }

      // 有效 demoVideo.src 升级为 <video controls playsinline> 并具备 object-fit: contain、aria-label 与内缩焦点环
      await page.evaluate((videoSrc) => {
        window.renderMobileReleaseSection({ demoVideo: { src: videoSrc } })
      }, './__pending-sync-demo.mp4')
      const slot = page.locator('#mobile-sync-demo')
      await expect(slot).toHaveAttribute('data-media-mode', 'video')
      const video = slot.locator('video.mobile-demo-video')
      await expect(video).toBeVisible()
      await expect(video).toHaveAttribute('controls', '')
      await expect(video).toHaveAttribute('playsinline', '')
      await expect(video).toHaveAttribute('aria-label', '青竹电脑与手机同 Wi-Fi 无线同步实机演示视频')
      await expect(video).not.toHaveAttribute('autoplay')
      const videoProps = await video.evaluate(el => ({
        preload: el.preload,
        autoplay: el.autoplay,
        objectFit: getComputedStyle(el).objectFit,
        fallbackText: el.querySelector('p')?.textContent,
      }))
      assert.equal(videoProps.preload, 'metadata')
      assert.equal(videoProps.autoplay, false)
      assert.equal(videoProps.objectFit, 'contain', '实机录屏必须使用 object-fit: contain 防止裁切')
      assert.equal(videoProps.fallbackText, '当前浏览器暂不支持播放演示视频。')
      await expect(page.locator('.mobile-demo-caption')).toHaveText('双端同 Wi-Fi 无线同步实机演示')

      // 键盘聚焦 <video> 时焦点环必须内缩为 -3px，不被 .mobile-demo-stage overflow: hidden 裁切
      await page.locator('#mobile-platforms a.mobile-action').last().focus()
      await page.keyboard.press('Tab')
      const videoFocus = await video.evaluate(el => {
        const s = getComputedStyle(el)
        return {
          matchesFocusVisible: el.matches(':focus-visible'),
          outlineOffset: s.outlineOffset,
          outlineWidth: s.outlineWidth,
          outlineStyle: s.outlineStyle,
        }
      })
      assert.equal(videoFocus.matchesFocusVisible, true, '键盘 Tab 聚焦视频时应命中 :focus-visible')
      assert.equal(videoFocus.outlineOffset, '-3px', '.mobile-demo-video:focus-visible 必须使用 outline-offset: -3px 避免被容器裁切')
      assert.equal(videoFocus.outlineWidth, '3px', '.mobile-demo-video:focus-visible 焦点环宽度应为 3px')
      assert.notEqual(videoFocus.outlineStyle, 'none', '.mobile-demo-video:focus-visible 必须有可见轮廓')

      // 损坏的视频链接触发 error 回退，自动恢复 .sync-schematic 与默认说明文案
      releasePendingVideo()
      await page.evaluate(() => {
        window.renderMobileReleaseSection({ demoVideo: { src: './__missing-sync-demo.mp4' } })
      })
      await expect(slot).toHaveAttribute('data-media-mode', 'schematic')
      await expect(slot.locator('.sync-schematic')).toBeVisible()
      await expect(slot.locator('video')).toHaveCount(0)
      await expect(page.locator('.mobile-demo-caption')).toHaveText('双端同 Wi-Fi 无线同步演示 · 实机录制完成后上线')

      // 畸形字段防御：null/空白文案回退默认、无效 windows.url 同步 status='coming_soon'、数组覆盖不污染配置
      await page.evaluate(() => {
        window.renderMobileReleaseSection({
          windows: { label: null, format: '   ', statusText: '   ', url: 'javascript:alert(1)' },
          macos: { label: undefined, format: '   ' },
          android: { label: '   ', format: null, statusText: '   ', apkUrl: null },
        })
      })
      const malformedState = await page.evaluate(() => ({
        winStatus: window.QINGZHU_MOBILE_RELEASE.windows.status,
        winLabel: window.QINGZHU_MOBILE_RELEASE.windows.label,
        winFormat: window.QINGZHU_MOBILE_RELEASE.windows.format,
        winStatusText: window.QINGZHU_MOBILE_RELEASE.windows.statusText,
        macStatus: window.QINGZHU_MOBILE_RELEASE.macos.status,
        androidStatus: window.QINGZHU_MOBILE_RELEASE.android.status,
      }))
      assert.equal(malformedState.winStatus, 'coming_soon', '无效 windows.url 必须同步更新 windows.status 为 coming_soon')
      assert.equal(malformedState.winLabel, 'Windows')
      assert.equal(malformedState.winFormat, '安装包（.exe）')
      assert.equal(malformedState.winStatusText, '即将开放（开发中）')
      assert.equal(malformedState.macStatus, 'available')
      assert.equal(malformedState.androidStatus, 'coming_soon')
      await expect(page.locator('#mobile-platforms [data-platform="windows"] a')).toHaveCount(0)
      await expect(page.locator('#mobile-platforms [data-platform="windows"] .platform-name')).toHaveText('Windows')
      await expect(page.locator('#mobile-platforms [data-platform="windows"] .platform-format')).toHaveText('安装包（.exe）')
      await expect(page.locator('#mobile-platforms [data-platform="windows"] button.mobile-action')).toBeDisabled()
      await expect(page.locator('#mobile-platforms [data-platform="windows"] button.mobile-action')).toHaveText('即将开放（开发中）')
      await expect(page.locator('#mobile-platforms [data-platform="macos"] a.mobile-action.is-primary')).toHaveAttribute('aria-label', '获取 macOS 安装包')
      await expect(page.locator('#mobile-platforms [data-platform="macos"] .platform-format')).toHaveText('Apple Silicon / Intel（.dmg）')
      await expect(page.locator('#mobile-platforms [data-platform="android"] .platform-name')).toHaveText('Android')
      await expect(page.locator('#mobile-platforms [data-platform="android"] .platform-format')).toHaveText('安装包（.apk）')
      await expect(page.locator('#mobile-platforms [data-platform="android"] button.mobile-action')).toHaveText('即将开放（开发中）')

      // 有效链接但 label: null / format 空白时不得出现 "获取 null 安装包"
      await page.evaluate(() => {
        window.renderMobileReleaseSection({
          windows: { label: null, format: '   ' },
        })
      })
      await expect(page.locator('#mobile-platforms [data-platform="windows"] a.mobile-action')).toHaveAttribute('aria-label', '获取 Windows 安装包')
      await expect(page.locator('#mobile-platforms [data-platform="windows"] .platform-name')).toHaveText('Windows')
      await expect(page.locator('#mobile-platforms [data-platform="windows"] .platform-format')).toHaveText('安装包（.exe）')

      // 数组覆盖（顶层与嵌套）必须被忽略且不污染配置对象键
      const arrayOverrideCheck = await page.evaluate(() => {
        window.renderMobileReleaseSection({
          windows: ['bad'],
          macos: ['bad'],
          android: ['bad'],
          demoVideo: ['bad'],
        })
        const nestedKeysOk = ['windows', 'macos', 'android', 'demoVideo'].every(
          k => !('0' in window.QINGZHU_MOBILE_RELEASE[k])
        )
        const nestedWinStatus = window.QINGZHU_MOBILE_RELEASE.windows.status
        window.QINGZHU_MOBILE_RELEASE = ['bad']
        window.renderMobileReleaseSection(['bad'])
        return {
          nestedKeysOk,
          nestedWinStatus,
          topIsArray: Array.isArray(window.QINGZHU_MOBILE_RELEASE),
          topWinStatus: window.QINGZHU_MOBILE_RELEASE.windows?.status,
          topAndroidStatus: window.QINGZHU_MOBILE_RELEASE.android?.status,
        }
      })
      assert.equal(arrayOverrideCheck.nestedKeysOk, true, '嵌套数组覆盖不得向配置注入数字索引键')
      assert.equal(arrayOverrideCheck.nestedWinStatus, 'available')
      assert.equal(arrayOverrideCheck.topIsArray, false, '顶层数组覆盖不得污染 window.QINGZHU_MOBILE_RELEASE')
      assert.equal(arrayOverrideCheck.topWinStatus, 'available')
      assert.equal(arrayOverrideCheck.topAndroidStatus, 'coming_soon')

      // 当默认命中平台不可用时，仍自动回退到第一个可用平台确保始终恰好 1 个主按钮
      await page.evaluate(() => {
        window.renderMobileReleaseSection({
          windows: { url: null, status: 'coming_soon' },
        })
      })
      await expect(page.locator('#mobile-platforms [data-platform="macos"] a.mobile-action.is-primary')).toHaveCount(1)
      await runMobileCraftAudit(page)
    } finally {
      releasePendingVideo?.()
      await page.close().catch(() => {})
    }
    assert.deepEqual(issues, [], 'M8 注入与安全回归存在异常')
  }

  // 1b) file:// 协议下同样拦截全部恶意/越界 URL，同时放行同目录相对路径与 https://
  {
    const issues = []
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    try {
      await page.route(/^https?:/, route => {
        issues.push('blocked-external:' + route.request().url())
        return route.abort()
      })
      page.on('pageerror', error => issues.push('pageerror:' + error.message))
      page.on('console', msg => { if (msg.type() === 'error') issues.push('console:' + msg.text()) })
      page.on('requestfailed', req => issues.push('requestfailed:' + req.url()))
      await page.goto(entry.href)
      await page.evaluate(() => document.fonts.ready)

      await assertBadUrlsRejected(page, 'file://')

      for (const safeRel of ['./demo.apk?t=0:10', 'assets/sync-demo.apk']) {
        await page.evaluate((apkUrl) => {
          window.renderMobileReleaseSection({ android: { apkUrl } })
        }, safeRel)
        await expect(page.locator('#mobile-platforms [data-platform="android"] a.mobile-action')).toHaveAttribute('href', safeRel)
        assert.equal(await page.evaluate(() => window.QINGZHU_MOBILE_RELEASE.android.status), 'available', 'file:// 下合法同目录相对路径应放行: ' + safeRel)
      }
    } finally {
      await page.close().catch(() => {})
    }
    assert.deepEqual(issues, [], 'file:// 协议下 M8 安全过滤检查存在异常')
  }

  // 2) 预注入 window.QINGZHU_MOBILE_RELEASE 合并 + Android UA 优先高亮 Android
  {
    const issues = []
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    await allowOnlyLocal(page, issues)
    await page.addInitScript(() => {
      window.QINGZHU_MOBILE_RELEASE = {
        android: { apkUrl: 'https://releases.qingzhuapp.cn/qingzhu-android.apk' },
      }
    })
    await page.goto(localUrl)
    await page.evaluate(() => document.fonts.ready)
    await expect(page.locator('#mobile-platforms [data-platform="windows"] a.mobile-action')).toHaveCount(1)
    await expect(page.locator('#mobile-platforms [data-platform="macos"] a.mobile-action')).toHaveCount(1)
    await expect(page.locator('#mobile-platforms [data-platform="android"] a.mobile-action.is-primary')).toHaveCount(1)
    assert.equal(await page.evaluate(() => window.QINGZHU_MOBILE_RELEASE.android.status), 'available')
    await runMobileCraftAudit(page)
    await page.close()
    assert.deepEqual(issues, [], 'Android UA 预注入合并检查存在异常')
  }

  // 3) iPhone UA 不得误命中 macOS 桌面端
  {
    const issues = []
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    await allowOnlyLocal(page, issues)
    await page.goto(localUrl)
    await page.evaluate(() => document.fonts.ready)
    await expect(page.locator('#mobile-platforms [data-platform="macos"] a.mobile-action.is-primary')).toHaveCount(0)
    await expect(page.locator('#mobile-platforms [data-platform="windows"] a.mobile-action.is-primary')).toHaveCount(1)
    await runMobileCraftAudit(page)
    await page.close()
    assert.deepEqual(issues, [], 'iPhone UA 检测检查存在异常')
  }

  // 4) 缺失可选 DOM 节点时 site.js 不抛出 TypeError 且仍能完成 #mobile 水合
  {
    const issues = []
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    await allowOnlyLocal(page, issues)
    await page.route(localOrigin + '/__minimal-dom.html', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><script defer src="/site.js"></script></head>' +
          '<body><section id="mobile"><ul id="mobile-platforms"></ul>' +
          '<div id="mobile-sync-demo" data-media-mode="schematic"><div class="sync-schematic">ok</div></div>' +
          '<p class="mobile-demo-caption">默认说明</p></section></body></html>',
      })
    })
    await page.goto(localOrigin + '/__minimal-dom.html')
    await expect(page.locator('#mobile-platforms [data-platform="windows"] a.mobile-action.is-primary')).toHaveCount(1)
    await expect(page.locator('#mobile-platforms [data-platform="android"] button.mobile-action')).toBeDisabled()
    await page.close()
    assert.deepEqual(issues, [], '缺失可选 DOM 时的空值保护检查存在异常')
  }

  return { passed: true }
}

async function checkLocalHttpSmoke(browser, localUrl, localOrigin) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'no-preference', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  })
  page.setDefaultTimeout(5000)
  const issues = []
  page.on('pageerror', error => issues.push('pageerror:' + error.message))
  page.on('console', msg => { if (msg.type() === 'error') issues.push('console:' + msg.text()) })
  page.on('requestfailed', req => issues.push('requestfailed:' + req.url()))
  await page.route(/^https?:/, route => {
    const reqUrl = route.request().url()
    if (reqUrl.startsWith(localOrigin + '/')) return route.continue()
    issues.push('external:' + reqUrl)
    return route.abort()
  })
  await page.routeWebSocket(/^wss?:/, socket => { issues.push('ws:' + socket.url()); return socket.close() })
  await page.clock.install({ time: ANCHOR_DATE + 'T12:00:00+08:00' })
  await page.goto(localUrl)
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('.hero + #assistant + #features + #export')).toHaveCount(1)
  await expect(page.locator('#export + #mobile + #faq')).toHaveCount(1)
  await expect(page.locator('[download], #export a')).toHaveCount(0)
  await expectScreenshot(page.locator('#hero-shot'), 0)
  await assertDesktopNavGeometry(page, 'http-1440')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 1, 'HTTP 冒烟横向超出 ' + overflow + 'px')
  await page.locator('#mobile').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(page.locator('#links a[href="#mobile"]')).toHaveAttribute('aria-current', 'location')
  await runMobileCraftAudit(page)
  await page.close()
  assert.deepEqual(issues, [], '本地 HTTP 冒烟测试存在异常或外网请求')
  return { url: localUrl, issues }
}

let browser = null
let localServer = null
const checks = []
let narrowDesktopAndScrollspy = null
let m8HydrationAndSecurity = null
let httpSmoke = null
try {
  browser = await chromium.launch({ channel: 'chrome' })
  localServer = await startLocalWebsiteServer()
  for (const viewport of [[1440, 900], [1280, 800], [390, 844], [320, 720]]) {
    const [width, height] = viewport
    const motion = width === 1280 || width === 320 ? 'reduce' : 'no-preference'
    checks.push(await checkPage(browser, width, height, motion))
    console.log('通过', width, height, motion)
  }
  narrowDesktopAndScrollspy = await checkNarrowDesktopAndScrollspy(browser)
  console.log('通过 窄桌面端导航 / 1440x1600 scrollspy / 高对比度')
  m8HydrationAndSecurity = await checkM8HydrationAndSecurity(browser, localServer.url, localServer.origin)
  console.log('通过 M8 安全过滤 / 水合 / 视频回退 / 空值保护')
  httpSmoke = await checkLocalHttpSmoke(browser, localServer.url, localServer.origin)
  console.log('通过 本地 HTTP 冒烟', localServer.origin)
} finally {
  await Promise.allSettled([browser?.close(), localServer?.close()])
  const passed = checks.length === 4 && Boolean(narrowDesktopAndScrollspy) && Boolean(m8HydrationAndSecurity?.passed) && Boolean(httpSmoke)
  const report = {
    anchorDate: ANCHOR_DATE,
    url: entry.href,
    httpSmokeUrl: localServer?.url || null,
    summaryRange: ['2026-12-28','2027-01-03'],
    rangeReason: '12 月 30 日所在的自然周，周日从客户端导出本周总结',
    passed,
    checks,
    narrowDesktopAndScrollspy,
    m8HydrationAndSecurity,
    httpSmoke,
  }
  await writeFile(new URL('verify-report.json', output), JSON.stringify(report, null, 2))
}
