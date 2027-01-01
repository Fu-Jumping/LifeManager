/** @jsxImportSource react */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter'
import type { DBData } from '@/shared/desktopCore'
import { anchor, day, demoTime, mutate, type Edit } from './model'
import { Icon, Preview, routes, Tool, usePreview, type IconName, type Page, type Panel, type Route } from './ui'
import { Home, QuickDock } from './Home'
import { Records } from './Records'
import { Sheet } from './Sheets'
import { Poster } from './Poster'

const tabs: [Page, string, IconName][] = [
  ['home', '首页', 'home'], ['ai', 'AI 助手', 'sparkle'], ['hub', '记录', 'book'], ['focus', '专注', 'focus'], ['mine', '我的', 'user'],
]
const notices: Record<Edit['type'], string> = {
  meal: '已记下饮食', task: '任务已更新', habit: '习惯已更新', journal: '日记已保存', sleep: '睡眠已更新', water: '饮水已更新',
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
  const { route, page, navigate } = usePreview()
  const active = ['health','tasks','habits'].includes(page) ? 'hub' : page
  return <nav className="tabbar" aria-label="主导航">{tabs.map(([id, label, icon]) =>
    <button key={id} onClick={() => navigate(id)} aria-current={active === id ? 'page' : undefined}>
      <span><Icon name={id === 'hub' && route === '拾光' ? 'plus' : icon} size={24}/></span>{label}
    </button>)}</nav>
}

type Notice = { message: string; previous?: DBData; owner: Route }
function Phone({ notice, undo }: { notice?: Notice; undo: () => void }) {
  const { page, route, d, panel } = usePreview()
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => { scroll.current?.scrollTo(0,0) }, [page, route, d.date])
  return <section aria-label={route} className="phone" data-route={route} data-page={page}>
    <div className="screen" inert={!!panel}>
      <StatusBar/>
      {page === 'poster' ? <Poster/> : <>
        <div className="scroller" ref={scroll}>
          {page === 'home' ? <Home/> : <Records/>}
        </div>
        {page === 'home' && <QuickDock/>}
        <TabBar/>
      </>}
    </div>
    {panel && <Sheet panel={panel}/>}
    <div role="status" className="feedback">{notice && !panel && <div className="toast">{notice.message}
      {notice.previous && <button onClick={undo}><Icon name="undo" size={17}/>撤销</button>}</div>}</div>
  </section>
}

export function App() {
  const canCompare = useSyncExternalStore(watch, () => wide.matches)
  const [compare, setCompare] = useState(canCompare)
  const [choice, choose] = useState<Route>(routes[0])
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [db, setDb] = useState(() => createDemoSeedDBData(anchor))
  const [date, changeDate] = useState<string>(anchor)
  const [page, go] = useState<Page>('home')
  const [matrix, switchMatrix] = useState(false)
  const [popup, setPopup] = useState<{ owner: Route; panel: Panel } | null>(null)
  const [notice, notify] = useState<Notice>()
  const together = canCompare && compare
  const d = day(db, date)
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => notify(undefined), 4000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])
  const theme = () => setDark(!dark)
  function navigate(next: Page) {
    setPopup(null)
    go(next)
  }
  function setDate(next: string) {
    changeDate(next)
    setPopup(null)
    notify(undefined)
  }
  function reset() {
    setDb(createDemoSeedDBData(anchor))
    setDate(anchor)
    switchMatrix(false)
    navigate('home')
  }
  function switchTo(route: Route) {
    choose(route)
    setCompare(false)
    if (popup) setPopup({ ...popup, owner: route })
  }
  function edit(route: Route, action: Edit) {
    const next = mutate(db, date, action)
    if (next === db) {
      notify({ owner: route, message: '已达单日饮水上限' })
    } else {
      const message = action.type === 'water' ? '已喝水 ' + action.amount + ' mL' : notices[action.type]
      notify({ owner: route, message, previous: db })
      setDb(next)
    }
    setPopup(null)
  }
  function undo() {
    if (notice?.previous) setDb(notice.previous)
    notify(undefined)
  }
  return <div className="studio" data-dark={dark} style={{ colorScheme: dark ? 'dark' : 'light' } as CSSProperties}>
    <header className="toolbar">
      <div className="brand"><span className="brand-logo"/>青竹<span>移动端原型</span></div>
      <nav className="switcher" aria-label="方案切换">
        {routes.map((r, index) => <button key={r} aria-pressed={!together && choice === r} onClick={() => switchTo(r)}>
          <b>{index + 1}</b>{r}</button>)}
        {canCompare && <button aria-pressed={together} onClick={() => setCompare(true)}><Icon name="compare" size={18}/>并排</button>}
      </nav>
      <div className="tools">
        <Tool className="restore" icon="refresh" label="重置演示" onClick={() => setPopup({ owner: choice, panel: 'reset' })}/>
        <Tool icon={dark ? 'sun' : 'moon'} label={dark ? '切换浅色' : '切换深色'} onClick={theme}>
          <span>{dark ? '浅色' : '深色'}</span></Tool>
      </div>
    </header>
    <main className={'stage' + (together ? ' together' : '')}>
      {(together ? routes : [choice]).map((route, i) => {
        const visible = !together || popup?.owner === route
        const panel = visible && popup ? popup.panel : null
        function open(next: Panel | null) {
          choose(route)
          setPopup(next ? { owner: route, panel: next } : null)
        }
        return <div className="device" key={together ? route : 'single'}>
          <Preview.Provider value={{ route, page, d, db, dark, panel, navigate, setDate, theme, reset,
            open, edit: action => edit(route, action), matrix, switchMatrix }}>
            <Phone notice={together && route !== notice?.owner ? undefined : notice} undo={undo}/>
          </Preview.Provider>
          {together && <button className="caption" onClick={() => switchTo(route)}>
            <span>{i + 1}</span>{route}<Icon name="expand" size={16}/></button>}
        </div>
      })}
    </main>
  </div>
}
