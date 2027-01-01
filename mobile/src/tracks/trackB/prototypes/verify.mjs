import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const cache = process.env.npm_config_cache || process.env.NPM_CONFIG_CACHE || resolve(process.env.LOCALAPPDATA || '.', 'npm-cache')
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
const response = await fetch(base)
if (!response.ok || !(await response.text()).includes('青竹')) throw Error('专用原型预览没有正常返回青竹页面。')
const artifacts = resolve(import.meta.dirname, '.checks', 'm1-b-proto-r1-' + new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'))
mkdirSync(artifacts, { recursive: true })
const browser = await chromium.launch({ headless: true, ...(browserPath ? { executablePath: browserPath } : {}) })
const errors = []
const externalRequests = []
const localOrigin = new URL(base).origin
const ratio = (a, b) => {
  const l = hex => {
    const parts = hex.replace('#', '').match(/.{2}/g).map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    return .2126 * parts[0] + .7152 * parts[1] + .0722 * parts[2]
  }
  const values = [l(a), l(b)].sort((x, y) => y - x)
  return +((values[0] + .05) / (values[1] + .05)).toFixed(2)
}
const check = (condition, message) => { if (!condition) throw Error(message) }
const contrast = async page => page.locator('.studio').evaluate(el => {
  const css = getComputedStyle(el)
  return ['--ink', '--muted', '--paper'].map(key => css.getPropertyValue(key).trim())
})
try {
  const wide = await browser.newPage({ viewport: { width: 1600, height: 1080 }, deviceScaleFactor: 1 })
  wide.setDefaultTimeout(7000)
  wide.on('pageerror', e => errors.push('wide: ' + e.message))
  wide.on('request', request => { if (new URL(request.url()).origin !== localOrigin) externalRequests.push(request.url()) })
  await wide.goto(base, { waitUntil: 'networkidle' })
  check(await wide.locator('.stage.together').count() === 1, '宽屏没有显示三套并排原型。')
  check(await wide.locator('.phone').count() === 3, '并排模式必须显示三部预览手机。')
  check(await wide.locator('.tabbar button').count() === 15, '三套预览必须各有五个底部入口。')
  const tabLabels = await wide.locator('.phone').evaluateAll(els => els.map(el => [...el.querySelectorAll('.tabbar button')].map(button => button.getAttribute('aria-label'))))
  check(tabLabels.every(items => items.join('|') === '首页|AI 助手|记录|专注|我的'), '三套方案底部导航名称或顺序有差异。')
  const routes = await wide.locator('.phone').evaluateAll(els => els.map(el => ({
    name: el.dataset.route, hero: [...el.querySelector('.home').children].slice(0, 2).map(n => n.className).join('|'),
    bounds: (() => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.width), Math.round(r.height)] })(),
    sections: el.dataset.route === '拾光' ? [...el.querySelectorAll('.story-tabs button')].map(button => button.innerText) : ['日记','任务','习惯','健康','专注'],
  })))
  check(new Set(routes.map(x => x.hero)).size === 3, '三套首页首屏结构仍然相同。')
  await wide.screenshot({ path: resolve(artifacts, 'wide-home.png') })

  const first = wide.locator('.phone').nth(0)
  await first.locator('.home').getByRole('button', { name: '选择日期' }).click()
  await first.locator('.sheet').getByRole('button', { name: '2026-12-31' }).click()
  check((await wide.locator('[data-route="拾光"] .date-text').innerText()).includes('12月31日'), '日期变更未同步至另一套首页。')
  await first.locator('.home').getByRole('button', { name: '选择日期' }).click()
  await first.locator('.sheet').getByRole('button', { name: '今日', exact: true }).click()
  await first.locator('.hero-title').getByRole('button', { name: /导出长图/ }).click()
  const posters = wide.locator('.poster')
  const posterSizes = await posters.evaluateAll(els => els.map(el => ({ width: el.offsetWidth, height: el.offsetHeight, scrollHeight: el.scrollHeight })))
  check(posterSizes.length === 3 && posterSizes.every(p => p.width === 1080 && p.height > 300 && p.scrollHeight <= p.height + 2), '三套总结长图需要保持 1080px 实宽且内容完整。 ' + JSON.stringify(posterSizes))
  check(new Set(posterSizes.map(p => p.height)).size >= 2, '三套长图没有表现出结构差异。')
  await wide.screenshot({ path: resolve(artifacts, 'wide-posters.png') })
  await wide.getByRole('button', { name: '重置演示' }).click()
  await wide.getByRole('button', { name: '恢复演示数据' }).click()
  check(await wide.locator('.curtain').count() === 0, '恢复演示数据后仍有遮罩覆盖画面。')

  const light = await contrast(wide)
  const lightContrast = { main: ratio(light[0], light[2]), secondary: ratio(light[1], light[2]) }
  check(lightContrast.main >= 4.5 && lightContrast.secondary >= 4.5, '浅色文字对比度不足。')
  await wide.getByRole('button', { name: '切换深色' }).click()
  const dark = await contrast(wide)
  const darkContrast = { main: ratio(dark[0], dark[2]), secondary: ratio(dark[1], dark[2]) }
  check(darkContrast.main >= 4.5 && darkContrast.secondary >= 4.5, '深色文字对比度不足。')
  await wide.waitForTimeout(250)
  await wide.screenshot({ path: resolve(artifacts, 'wide-dark.png') })
  for (const [index, phone] of (await wide.locator('.phone').all()).entries()) {
    await phone.screenshot({ path: resolve(artifacts, 'dark-route-' + (index + 1) + '.png') })
  }
  const darkSamples = await wide.locator('.phone').evaluateAll(els => els.map(el => ({
    route: el.dataset.route,
    title: getComputedStyle(el.querySelector('.home h1')).color,
    sectionTitle: getComputedStyle(el.querySelector('.section-link, .story-tabs button')).color,
    bodyText: getComputedStyle(el.querySelector('.prose, .next-up strong, .story-water strong')).color,
    foreground: getComputedStyle(el).color,
    background: getComputedStyle(el.querySelector('.home header')).backgroundColor,
    curtain: !!el.querySelector('.curtain'),
  })))

  const mobileReports = []
  for (const [index, route] of ['竹笺', '刻度', '拾光'].entries()) {
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
    mobile.setDefaultTimeout(7000)
    mobile.on('pageerror', e => errors.push(route + ': ' + e.message))
    mobile.on('request', request => { if (new URL(request.url()).origin !== localOrigin) externalRequests.push(request.url()) })
    await mobile.goto(base + '?route=' + (index + 1), { waitUntil: 'networkidle' })
    await mobile.evaluate(() => document.fonts.ready)
    const phone = mobile.locator('.phone')
    check(await phone.getAttribute('data-route') === route, route + '路线没有正确打开。')
    check(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), route + '路线在 390px 视口横向溢出。')
    check(await phone.locator('.tabbar button').count() === 5, route + '路线缺少底部五标签。')
    check(await phone.locator('.health-short, .story-quick').count() > 0, route + '首页没有健康快记入口。')
    if (route === '拾光') {
      await phone.locator('.story-tabs').getByRole('button', { name: '日记' }).click()
      check(await phone.locator('.journal').count() === 1, route + '首页的日记入口没有打开当天日记。')
      await phone.locator('.story-tabs').getByRole('button', { name: /时间线/ }).click()
    } else check(await phone.locator('.journal').count() === 1, route + '首页没有当天日记。')
    await mobile.screenshot({ path: resolve(artifacts, 'mobile-' + (index + 1) + '-home.png') })

    await phone.locator('.home').getByRole('button', { name: '选择日期' }).click()
    await phone.locator('.sheet').getByRole('button', { name: '2026-12-31' }).click()
    check(await phone.locator('.home').innerText().then(text => text.includes('31')), route + '日期选择没有反映到页面。')
    await phone.locator('.home').getByRole('button', { name: '选择日期' }).click()
    await phone.locator('.sheet').getByRole('button', { name: '今日', exact: true }).click()

    await phone.getByRole('button', { name: 'AI 助手' }).click()
    const composer = phone.getByRole('textbox', { name: '消息输入框' })
    await composer.fill('今天专注了多久？')
    await composer.press('Enter')
    await phone.locator('.incoming').getByText(/95 分钟/).waitFor()
    await phone.getByRole('button', { name: '发送' }).waitFor()
    await composer.fill('那昨天呢？')
    await composer.press('Enter')
    await phone.locator('.incoming').getByText(/70 分钟/).waitFor()
    await phone.getByRole('button', { name: '发送' }).waitFor()
    await composer.fill('新建任务：买收纳袋')
    await composer.press('Enter')
    const proposal = phone.locator('.action-card')
    await proposal.getByRole('button', { name: '确认写入' }).click()
    await proposal.getByText('已记入演示数据').waitFor()
    await proposal.getByRole('button', { name: '撤销' }).click()
    await proposal.getByText('已撤销').waitFor()
    await phone.getByRole('button', { name: '对话列表' }).click()
    await phone.locator('.sheet[aria-label="对话列表"] .sessions input[type="search"]').fill('今天专注了多久')
    await phone.locator('.session-row').getByRole('button', { name: /今天专注了多久/ }).click()
    await phone.getByRole('button', { name: '新对话' }).click()
    await phone.getByRole('button', { name: '快捷模式' }).click()
    await phone.locator('.sheet').getByRole('button', { name: '本周复盘' }).click()
    await phone.locator('.mode-chip').waitFor()
    await phone.getByRole('button', { name: '发送' }).click()
    await phone.locator('.incoming').getByText(/分钟专注/).waitFor()
    await phone.getByRole('button', { name: '发送' }).waitFor()
    await composer.fill('请再说一点')
    await composer.press('Enter')
    await phone.getByRole('button', { name: '停止生成' }).click()
    await phone.locator('.incoming').getByText('已停止生成').waitFor()
    await mobile.screenshot({ path: resolve(artifacts, 'mobile-' + (index + 1) + '-assistant.png') })

    await phone.getByRole('button', { name: '记录', exact: true }).click()
    const entries = await phone.locator('.hub-list button b').allTextContents()
    check(entries.join('|') === '健康记录|项目陪跑|任务管理|周历与课表|笔记与日记库|数据统计', route + '路线记录中心六个入口的名称或顺序不符。')
    await mobile.screenshot({ path: resolve(artifacts, 'mobile-' + (index + 1) + '-records.png') })
    await phone.getByRole('button', { name: '健康记录' }).click()
    check(await phone.locator('.health').count() === 1, route + '健康记录页没有打开。')
    await mobile.screenshot({ path: resolve(artifacts, 'mobile-' + (index + 1) + '-health.png') })
    await phone.getByRole('button', { name: '记录', exact: true }).click()
    await phone.getByRole('button', { name: '饮食快记' }).click()
    const favorite = phone.locator('.sheet .favorites button').first()
    if (await favorite.count()) {
      await favorite.click()
      check(await phone.locator('.sheet .meal-form').count() === 1, route + '常吃项目点按后应填入表单，保存由用户确认。')
    }
    await phone.getByRole('textbox', { name: '食物名称' }).fill('香蕉')
    await phone.getByRole('button', { name: '记录一餐' }).click()
    await phone.getByRole('button', { name: '撤销' }).click()
    await phone.getByRole('button', { name: '日记', exact: true }).click()
    await phone.getByRole('textbox', { name: '日记正文' }).fill('这一行是三套原型共用的本地演示编辑。')
    await phone.getByRole('button', { name: '保存日记' }).click()
    await phone.getByRole('button', { name: '撤销' }).click()
    await phone.getByRole('button', { name: '喝水', exact: true }).click()
    await phone.locator('.sheet .water-actions').getByRole('button', { name: '+200 mL' }).click()
    await phone.getByRole('button', { name: '喝水', exact: true }).click()
    check(await phone.locator('.sheet .drink b').innerText() === '1400', route + '饮水快捷记录没有更新当天总量。')
    await phone.locator('.sheet .water-actions').getByRole('button', { name: '撤回' }).click()
    await phone.getByRole('button', { name: '喝水', exact: true }).click()
    check(await phone.locator('.sheet .drink b').innerText() === '1200', route + '饮水撤回没有恢复原有总量。')
    for (const amount of [350, 500]) {
      await phone.locator('.sheet .water-actions').getByRole('button', { name: '+' + amount + ' mL' }).click()
      await phone.getByRole('button', { name: '撤销' }).click()
      await phone.getByRole('button', { name: '喝水', exact: true }).click()
      check(await phone.locator('.sheet .drink b').innerText() === '1200', route + '饮水 ' + amount + ' mL 快捷操作或撤销失败。')
    }
    await phone.locator('.sheet .cups').getByRole('button', { name: '第 7 杯，设为 1400 mL' }).click()
    await phone.getByRole('button', { name: '撤销' }).click()
    await phone.getByRole('button', { name: '喝水', exact: true }).click()
    check(await phone.locator('.sheet .drink b').innerText() === '1200', route + '点按水杯调整后不能恢复原记录。')
    await phone.getByRole('button', { name: '关闭' }).click()
    await phone.getByRole('button', { name: '睡眠', exact: true }).click()
    await phone.getByRole('button', { name: '保存睡眠' }).click()
    await phone.getByRole('button', { name: '撤销' }).click()

    await phone.getByRole('button', { name: '首页' }).click()
    if (route === '拾光') await phone.locator('.story-tabs').getByRole('button', { name: /习惯/ }).click()
    const habit = phone.locator('.habit-toggle').first()
    const priorHabit = await habit.getAttribute('aria-pressed')
    await habit.click()
    check(await habit.getAttribute('aria-pressed') !== priorHabit, route + '习惯打卡没有即时反馈。')
    if (route === '拾光') {
      await phone.locator('.story-tabs').getByRole('button', { name: /任务/ }).click()
      await phone.locator('.today-tasks').getByRole('button', { name: /任务管理/ }).click()
    } else await phone.getByRole('button', { name: '任务管理' }).click()
    await phone.getByRole('button', { name: /四象限/ }).click()
    check(await phone.locator('.matrix > section').count() === 5, route + '缺少含待定项的四象限视图。')
    await mobile.screenshot({ path: resolve(artifacts, 'mobile-' + (index + 1) + '-quadrants.png') })
    await phone.getByRole('button', { name: /清单/ }).click()
    const taskToggle = phone.locator('.task-row').filter({ hasText: '整理分布式系统期末重点笔记' }).first().locator('.toggle-check')
    if (await taskToggle.count()) {
      const before = await taskToggle.getAttribute('aria-pressed')
      await taskToggle.click()
      const after = await taskToggle.getAttribute('aria-pressed')
      check(after !== before, route + '任务勾选没有改变状态，页面=' + await phone.getAttribute('data-page') + '，按钮=' + before + '→' + after + '，反馈=' + await phone.locator('.feedback').innerText())
    }
    await phone.getByRole('button', { name: '首页' }).click()
    await phone.getByRole('button', { name: '专注', exact: true }).click()
    await phone.getByRole('button', { name: /开始专注/ }).click()
    const finishButton = phone.locator('.focus-page .timer-buttons .finish-focus')
    const finishLayout = await finishButton.evaluate(el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, whiteSpace: getComputedStyle(el).whiteSpace,
      labelWidth: el.querySelector('span')?.getBoundingClientRect().width, labelWhiteSpace: getComputedStyle(el.querySelector('span')).whiteSpace }))
    check(finishLayout.width >= 78 && finishLayout.height >= 44 && finishLayout.whiteSpace === 'nowrap' && finishLayout.labelWidth >= 30 && finishLayout.labelWhiteSpace === 'nowrap', route + '专注结束按钮在手机宽度下会折行或不易点按。 ' + JSON.stringify(finishLayout))
    if (index === 0) await finishButton.screenshot({ path: resolve(artifacts, 'focus-finish-button.png') })
    await mobile.waitForTimeout(200)
    await mobile.screenshot({ path: resolve(artifacts, 'mobile-' + (index + 1) + '-focus.png') })
    await phone.getByRole('button', { name: /暂停/ }).click()
    await phone.getByRole('button', { name: '结束专注' }).click()
    await phone.getByRole('button', { name: /确认结束/ }).click()
    await phone.getByRole('button', { name: '我的', exact: true }).click()
    check(await phone.getAttribute('data-page') === 'mine', route + '“我的”标签没有打开对应页面。')
    await phone.getByRole('button', { name: 'AI 助手' }).click()
    const composeBounds = await phone.locator('.compose').boundingBox()
    check(!!composeBounds && composeBounds.y >= 0 && composeBounds.y + composeBounds.height <= 844, route + '消息输入框在手机视口里不可见。')

    const metrics = await phone.evaluate(el => ({
      horizontalOverflow: el.scrollWidth > el.clientWidth + 1,
      navVisible: (() => { const r = el.querySelector('.tabbar').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 })(),
      composerVisible: (() => { const compose = el.querySelector('.compose'); if (!compose) return null; const r = compose.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 })(),
      homeScrollHeight: el.querySelector('.scroller')?.scrollHeight,
    }))
    check(!metrics.horizontalOverflow && metrics.navVisible, route + '窄屏布局溢出或底部导航被遮挡。')
    mobileReports.push({ route, viewport: '390×844', finishButton: finishLayout, ...metrics })
    await mobile.close()
  }

  check(errors.length === 0, '浏览器出现脚本错误：' + JSON.stringify(errors))
  check(externalRequests.length === 0, '原型发生了外部网络请求：' + JSON.stringify(externalRequests))
  console.log(JSON.stringify({ preview: base, wideRoutes: routes, tabs: tabLabels, posters: posterSizes, lightContrast, darkContrast, darkSamples, mobile: mobileReports, pageErrors: errors, externalRequests, screenshots: artifacts }, null, 2))
} finally {
  await browser.close()
}
