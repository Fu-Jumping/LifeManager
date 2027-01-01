/** @jsxImportSource react */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { DBData } from '@/shared/desktopCore'
import { anchor, createPreviewData, day, demoTime, mutate, type Edit } from './model'
import { useConversation } from './useConversation'
import { useClock } from './useClock'
import { AssistantView } from './AssistantView'
import { Icon, Preview, routes, Tool, usePreview, type IconName, type Page, type Panel, type Route } from './ui'
import { Home, QuickDock } from './Home'
import { Records } from './Records'
import { Sheet } from './Sheets'
import { Poster } from './Poster'

const tabs: [Page, string, IconName][] = [
  ['home', '首页', 'home'], ['ai', 'AI 助手', 'sparkle'], ['hub', '记录', 'appstore'], ['focus', '专注', 'focus'], ['mine', '我的', 'user'],
]
const notices: Record<Edit['type'], string> = {
  meal: '饮食已保存', task: '任务已更新', saveTask: '任务已保存', habit: '习惯已更新', journal: '日记已保存',
  sleep: '睡眠已保存', water: '饮水已更新', setWater: '饮水已更新', undoWater: '已撤回饮水', goal: '饮水目标已更新', focus: '已记入今日专注',
}
const wide = window.matchMedia('(min-width: 1100px)')
function watch(update: () => void) {
  wide.addEventListener('change', update)
  return () => wide.removeEventListener('change', update)
}
function StatusBar() {
  return <div className="status" aria-hidden="true"><b>{demoTime}</b>
    <svg width="67" height="14" viewBox="0 0 67 14" fill="currentColor">
      <path d="M0 9h3v4H0zm4.5-2H8v6H4.5zM9 4h3.5v9H9zm5-3h3.5v12H14z"/>
      <path d="M22 4q8-7 16 0l-1.8 2q-6-5-12.4 0zm3 3q5-5 10 0l-1.8 1.8q-3.2-3-6.4 0zm3 3q2-2 4 0l-2 2.6z"/>
      <rect x="43" y="1.5" width="21" height="11" rx="3" stroke="currentColor" fill="none" opacity=".65"/>
      <rect x="45" y="3.4" width="17" height="7.2" rx="1.6"/><path d="M65 5v4q3-2 0-4"/>
    </svg></div>
}
function TabBar() {
  const { route, page, navigate, clock } = usePreview()
  const active = tabs.some(([id]) => page === id) ? page : 'hub'
  return <nav className="tabbar" aria-label="主导航">{tabs.map(([id, label, icon]) =>
    <button key={id} aria-label={label} onClick={() => navigate(id)} aria-current={active === id ? 'page' : undefined}>
      <span><Icon name={id === 'hub' && route === '拾光' ? 'plus' : icon} size={24}/></span>
      {id === 'focus' && clock.active ? clock.display : label}
    </button>)}</nav>
}

type Notice = { message: string; previous?: DBData; owner: Route }
function Phone({ notice, undo }: { notice?: Notice; undo: () => void }) {
  const { page, route, d, panel } = usePreview()
  const scroll = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const node = scroll.current
    const key = route + page + d.date
    if (!node) return
    node.scrollTop = positions.current.get(key) ?? 0
    const saved = positions.current
    return () => { saved.set(key, node.scrollTop) }
  }, [page, route, d.date])
  return <section aria-label={route} className="phone" data-route={route} data-page={page}>
    <div className="screen" inert={!!panel}>
      <StatusBar/>
      {page === 'poster' ? <Poster/> : <>
        {page === 'ai' ? <AssistantView/> : <div className="scroller" key={page} ref={scroll}>
          {page === 'home' ? <Home/> : <Records/>}
        </div>}
        {page === 'home' && <QuickDock/>}
        <TabBar/>
      </>}
    </div>
    {panel && <Sheet panel={panel}/>}
    <div role="status" className="feedback">{notice && <div className="toast"><Icon name="info" size={16}/>{notice.message}
      {notice.previous && <button onClick={undo}><Icon name="undo" size={17}/>撤销</button>}</div>}</div>
  </section>
}

const initialRoute = routes[Number(new URLSearchParams(location.search).get('route')) - 1]
function useVisibleHeight() {
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const resize = () => {
      if (view.scale !== 1) return
      document.documentElement.style.setProperty('--visible-height', view.height + 'px')
      document.documentElement.toggleAttribute('data-keyboard', innerHeight - view.height > 110)
    }
    resize()
    view.addEventListener('resize', resize)
    return () => view.removeEventListener('resize', resize)
  }, [])
}

export function App() {
  useVisibleHeight()
  const canCompare = useSyncExternalStore(watch, () => wide.matches)
  const [compare, setCompare] = useState(!initialRoute)
  const [choice, choose] = useState<Route>(initialRoute || routes[0])
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [db, setDb] = useState(createPreviewData)
  const [date, changeDate] = useState<string>(anchor)
  const [page, go] = useState<Page>('home')
  const [revision, setRevision] = useState(0)
  const history = useRef<{page: Page; date?: string}[]>([])
  const [matrix, switchMatrix] = useState(false)
  const [popup, setPopup] = useState<{ owner: Route; panel: Panel; target?: string } | null>(null)
  const [notice, notify] = useState<Notice>()
  const together = canCompare && compare
  const d = useMemo(() => day(db, date), [db, date])
  const clock = useClock()
  const chat = useConversation(db, date, next => { notify(undefined); setDb(next) })
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => notify(undefined), 4000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])
  const theme = () => setDark(!dark)
  function navigate(next: Page, destination?: string) {
    setPopup(null)
    notify(undefined)
    if (tabs.some(([id]) => id === next)) history.current = []
    else if (next !== page) history.current.push({ page, date: destination ? date : undefined })
    if (destination) changeDate(destination)
    go(next)
  }
  function back() {
    const previous = history.current.pop()
    setPopup(null)
    notify(undefined)
    go(previous?.page ?? 'home')
    if (previous?.date) changeDate(previous.date)
  }
  function setDate(next: string) {
    changeDate(next)
    setPopup(null)
    notify(undefined)
  }
  function reset() {
    setDb(createPreviewData())
    setDate(anchor)
    switchMatrix(false)
    chat.reset()
    clock.reset(true)
    navigate('home')
    setRevision(n => n + 1)
  }
  function switchTo(route?: Route) {
    if (route) choose(route)
    setCompare(!route)
    if (popup && route) setPopup({ ...popup, owner: route })
    const url = new URL(location.href)
    if (route) url.searchParams.set('route', String(routes.indexOf(route) + 1))
    else url.searchParams.delete('route')
    window.history.replaceState(null, '', url)
  }
  function edit(route: Route, action: Edit, targetDate = date) {
    const next = mutate(db, targetDate, action)
    if (next === db) {
      notify({ owner: route, message: action.type === 'water' ? '单日饮水不能超过 20,000 mL' : '记录未变更，请检查填写内容' })
      return
    }
    const message = action.type === 'water' ? '已喝水 ' + action.amount + ' mL' :
      action.type === 'setWater' ? '饮水已调至 ' + action.amount + ' mL' : notices[action.type]
    notify({ owner: route, message, previous: db })
    setDb(next)
    setPopup(null)
  }
  function undo() {
    if (notice?.previous) setDb(notice.previous)
    notify(undefined)
  }
  return <div className="studio" data-dark={dark} style={{ colorScheme: dark ? 'dark' : 'light' }}>
    <header className="toolbar">
      <div className="brand"><span className="brand-logo"/>青竹<span>移动端原型</span></div>
      <nav className="switcher" aria-label="方案切换">
        {routes.map((r, index) => <button key={r} aria-pressed={!together && choice === r} onClick={() => switchTo(r)}>
          <b>{index + 1}</b>{r}</button>)}
        {canCompare && <button aria-pressed={together} onClick={() => switchTo()}><Icon name="compare" size={18}/>并排</button>}
      </nav>
      <div className="tools">
        <Tool className="restore" icon="refresh" label="重置演示" onClick={() => setPopup({ owner: choice, panel: 'reset' })}><span>重置演示</span></Tool>
        <Tool icon={dark ? 'sun' : 'moon'} label={dark ? '切换浅色' : '切换深色'} onClick={theme}>
          <span>{dark ? '浅色' : '深色'}</span></Tool>
      </div>
    </header>
    <main className={'stage' + (together ? ' together' : '')} key={revision}>
      {(together ? routes : [choice]).map((route, i) => {
        const panel = popup && (!together || popup.owner === route) ? popup.panel : null
        function open(next: Panel | null, target?: string) {
          choose(route)
          notify(undefined)
          setPopup(next ? { owner: route, panel: next, target } : null)
        }
        return <div className="device" key={together ? route : 'single'}>
          <Preview.Provider value={{ route, page, d, db, dark, panel, navigate, back, setDate, theme, reset, clock, chat,
            target: popup?.target, open, edit: (action, date) => edit(route, action, date), matrix, switchMatrix,
            tell: message => notify({ owner: route, message }),
            focus: subject => {
              if (subject && !clock.active) clock.setSubject(subject)
              navigate('focus')
              if (subject && clock.active && subject.title !== clock.subject.title) notify({ owner: route, message: '请先结束当前专注' })
            },
          }}>
            <Phone notice={together && route !== notice?.owner ? undefined : notice} undo={undo}/>
          </Preview.Provider>
          {together && <button className="caption" onClick={() => switchTo(route)}>
            <span>{i + 1}</span>{route}<Icon name="expand" size={16}/></button>}
        </div>
      })}
    </main>
  </div>
}
