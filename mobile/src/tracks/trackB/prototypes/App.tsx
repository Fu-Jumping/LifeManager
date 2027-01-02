/** @jsxImportSource react */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { normalizeSettings, type DBData } from '@/shared/desktopCore'
import { anchor, createPreviewData, day, demoTime, mutate, type Edit } from './model'
import { useConversation } from './useConversation'
import { useClock } from './useClock'
import { AssistantView } from './AssistantView'
import { Icon, Preview, routes, Tool, usePreview, type IconName, type Page, type Panel, type Route } from './ui'
import { Home, QuickDock } from './Home'
import { Records } from './Records'
import { Sheet } from './Sheets'
import { initialArchive } from './archive'
import { Poster } from './Poster'
import { samples, Study, useStudySettings, useStudy } from './study/study'
import { AmbientTimer } from './study/AmbientTimer'
import { Glyph } from './study/Glyph'
import { QuickSample } from './study/Samples'
import { History } from './study/History'
import { Comparison, Navigation } from './study/Compare'
import { Explore, JournalLibrary, SearchRecords } from './study/Explore'
import { Planner } from './study/Planner'
import { Preferences, Profile } from './study/Preferences'
import { phonePalette } from './study/appearance'
import type { Variant } from './study/study'

const tabs: ['home'|'ai'|'hub'|'focus'|'mine', string, IconName][] = [
  ['home', '今日', 'home'], ['focus', '专注', 'focus'], ['ai', 'AI 助手', 'sparkle'],
  ['hub', '回看', 'history'], ['mine', '我的', 'user'],
]
const notices: Record<Edit['type'], string> = {
  meal: '饮食已保存', task: '任务已更新', saveTask: '任务已保存', habit: '习惯已更新', journal: '日记已保存',
  sleep: '睡眠已保存', water: '饮水已更新', setWater: '饮水已更新', undoWater: '已撤回饮水', goal: '饮水目标已更新', focus: '专注记录已保存',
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
  const sample = useStudy()
  const { route, activeTab: active, navigate, clock } = usePreview()
  if (sample) return <Navigation/>
  return <nav className="tabbar" aria-label="主导航">{tabs.map(([id, label, icon]) =>
    <button key={id} className={id === 'ai' ? 'tab-ai' : undefined} aria-label={label} onClick={() => navigate(id)} aria-current={active === id ? 'page' : undefined}>
      <span>{<Icon name={id === 'hub' ? route === '竹笺' ? 'book' : route === '刻度' ? 'appstore' : 'history' : icon} size={id==='ai'?27:24}/>}</span>
      <div>{label}{id === 'focus' && clock.active && <b className="timer-indicator" aria-hidden="true">{clock.display}</b>}</div>
    </button>)}</nav>
}

function ScrollContent({ page, study }: { page: Page; study: boolean }) {
  const sample=useStudy()
  if (sample) {
    if (page==='hub') return sample.variant==='tasks'?<Planner/>:<Explore/>
    if (page==='tasks') return <Planner/>
    if (page==='search') return <SearchRecords/>
    if (page==='library') return <JournalLibrary/>
    if (page==='mine') return <Profile/>
    if (page==='preferences') return <Preferences/>
  }
  if (page === 'home') return study ? <QuickSample/> : <Home/>
  if (study && page === 'logs') return <History/>
  return <Records/>
}

type Notice = { message: string; previous?: DBData; owner: Route }
function Phone({ notice, undo, sheetDate }: { notice?: Notice; undo: () => void; sheetDate?: string }) {
  const view = usePreview()
  const { page, route, d, panel } = view
  const sample = useStudy()
  const focus = sample && page === 'focus'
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
  const tabName = tabs.find(([id]) => id === view.activeTab)?.[1]
  const showQuick = sample && page==='home'
  const feedback = <div role="status" className="feedback">{notice && <div className="toast"><Icon name="info" size={16}/>{notice.message}
    {notice.previous && <button onClick={undo}><Icon name="undo" size={17}/>撤销</button>}</div>}</div>
  return <section style={sample ? phonePalette(sample.accent,view.dark) : undefined} data-option={sample?.variant} aria-label={sample && tabName==='回看' ? (sample.variant==='tasks'?'任务':'浏览') : sample ? tabName : route} className="phone" data-route={sample ? '样稿' : route} data-page={page}
    data-scene={focus ? sample.theme : undefined} data-full={focus && sample.immersive || undefined}>
    <div className="screen" inert={!!panel}>
      <StatusBar/>
      {page === 'poster' ? <Poster/> : <>
        {page === 'ai' ? <AssistantView/> : focus ? <AmbientTimer/> : <div className="scroller" key={page} ref={scroll}>
          <ScrollContent page={page} study={!!sample}/>
        </div>}
        {page === 'home' && !sample && <QuickDock/>}
        {showQuick && <div className="quick-float">
          {!panel && feedback}
          <button className="study-action" onClick={()=>view.open('quick')}><Glyph name="add" size={26}/>快记</button>
        </div>}
        {!(focus && sample.immersive) && <TabBar/>}
      </>}
    </div>
    {panel && <Preview.Provider value={sheetDate ? { ...view, d: day(view.db, sheetDate), edit: (action, date) => view.edit(action, date ?? sheetDate) } : view}>
      <Sheet panel={panel}/>
    </Preview.Provider>}
    {(!showQuick || panel) && feedback}
  </section>
}

const params = new URLSearchParams(location.search)
const initialRoute = routes[Number(params.get('route')) - 1]
const studyId = params.get('study')
const initialSample = samples.find(s => s.id === studyId)
const inStudy = !params.has('route')
const direct = studyId==='tasks' || studyId==='browse'
const comparison = inStudy && !direct && !initialSample && studyId!=='all'
const startSideways = studyId === 'focus' && params.get('desk') === '1'
const nameOf = (route: Route) => inStudy ? samples[routes.indexOf(route)].name : route
// Comparison controls never share a modal or navigation state with the phone.
function ResetPreview({ reset }: { reset: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <Tool className="restore" icon="refresh" label="重置演示" onClick={() => dialog.current?.showModal()}/>
    <dialog className="studio-reset" ref={dialog} aria-labelledby="reset-title" onKeyDown={event => event.stopPropagation()}>
      <h2 id="reset-title">重置演示数据？</h2>
      <p>本页的临时记录、对话和计时将被清除。</p>
      <form method="dialog" className="form-actions">
        <button className="outlined">取消</button>
        <button className="primary" type="button" aria-label="恢复演示数据" onClick={() => { dialog.current?.close(); reset() }}><Icon name="refresh" size={18}/>重置</button>
      </form>
    </dialog>
  </>
}
function useVisibleHeight(study: boolean) {
  useLayoutEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const root = document.documentElement
    if (!study) {
      const resize = () => {
        if (view.scale !== 1) return
        const inset = window.innerHeight - view.height
        if (inset > 1) root.style.setProperty('--visible-height', view.height + 'px')
        else root.style.removeProperty('--visible-height')
        root.toggleAttribute('data-keyboard', inset > 110)
      }
      resize()
      view.addEventListener('resize', resize)
      window.addEventListener('resize', resize)
      return () => {
        view.removeEventListener('resize', resize)
        window.removeEventListener('resize', resize)
        root.style.removeProperty('--visible-height')
        root.removeAttribute('data-keyboard')
      }
    }
    const height = () => view?.height ?? window.innerHeight
    const top = () => view?.offsetTop ?? 0
    const editable = (node: EventTarget | null): node is HTMLElement => {
      if (!(node instanceof HTMLElement)) return false
      if (node instanceof HTMLTextAreaElement || node.isContentEditable) return true
      if (!(node instanceof HTMLInputElement)) return false
      return !['button','checkbox','color','date','datetime-local','file','hidden','image','month','radio','range','reset','submit','time','week'].includes(node.type)
    }
    let focused = false
    let heightBeforeFocus = height()
    let lastUnobstructedHeight = heightBeforeFocus
    let blurTimer = 0
    const resize = () => {
      if (view && view.scale !== 1) {
        root.style.removeProperty('--visible-height')
        root.style.removeProperty('--visible-offset-top')
        root.removeAttribute('data-keyboard')
        return
      }
      const visibleHeight = height()
      const visibleTop = top()
      const bottomInset = Math.max(0, window.innerHeight - visibleHeight - visibleTop)
      const inputFocused = editable(document.activeElement)
      if (inputFocused && !focused) heightBeforeFocus = lastUnobstructedHeight
      const shrinkFromFocus = Math.max(0, heightBeforeFocus - visibleHeight)
      const keyboard = inputFocused && Math.max(bottomInset, shrinkFromFocus) > 110
      if (keyboard || bottomInset > 1 || visibleTop > 1) {
        root.style.setProperty('--visible-height', visibleHeight + 'px')
        root.style.setProperty('--visible-offset-top', visibleTop + 'px')
      } else {
        root.style.removeProperty('--visible-height')
        root.style.removeProperty('--visible-offset-top')
        if (!focused) lastUnobstructedHeight = visibleHeight
      }
      root.toggleAttribute('data-keyboard', keyboard)
    }
    const focusIn = (event: FocusEvent) => {
      if (!editable(event.target)) return
      if (blurTimer) window.clearTimeout(blurTimer)
      blurTimer = 0
      if (!focused) heightBeforeFocus = lastUnobstructedHeight
      focused = true
      resize()
    }
    const focusOut = (event: FocusEvent) => {
      if (!editable(event.target)) return
      blurTimer = window.setTimeout(() => {
        if (editable(document.activeElement)) return
        focused = false
        heightBeforeFocus = height()
        resize()
      }, 0)
    }
    resize()
    document.addEventListener('focusin', focusIn, true)
    document.addEventListener('focusout', focusOut, true)
    view?.addEventListener('resize', resize)
    view?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('focusin', focusIn, true)
      document.removeEventListener('focusout', focusOut, true)
      view?.removeEventListener('resize', resize)
      view?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      if (blurTimer) window.clearTimeout(blurTimer)
      root.style.removeProperty('--visible-height')
      root.style.removeProperty('--visible-offset-top')
      root.removeAttribute('data-keyboard')
    }
  }, [study])
}

export function App() {
  useVisibleHeight(inStudy)
  if(comparison) return <Comparison>{(mode,dark)=><Studio variant={mode} paired={dark}/>}</Comparison>
  return <Studio variant={studyId==='tasks'?'tasks':'browse'}/>
}
function Studio({ variant, paired }:{ variant:Variant; paired?:boolean }) {
  const embedded=paired!==undefined
  const singleOption=embedded || direct
  const canCompare = useSyncExternalStore(watch, () => wide.matches)
  const [sideways, rotate] = useState(startSideways)
  const [compare, setCompare] = useState(!singleOption && (inStudy ? !initialSample : !initialRoute))
  const [choice, choose] = useState<Route>(initialRoute || routes[0])
  const [manualDark, setDark] = useState(() => paired ?? window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [db, setDb] = useState(createPreviewData)
  const prefs=useMemo(()=>normalizeSettings(db.settings).settings,[db.settings])
  const [notice, notify] = useState<Notice>()
  const settings=useStudySettings(startSideways,variant,prefs,manualDark,
    next=>{ notify(undefined); setDb(current=>({...current,settings:next})) },
    (key,text)=>{ notify(undefined); setDb(current=>mutate(current,key,{type:'journal',text})) })
  const {dark,setMode}=settings
  useEffect(()=>{ if(paired!==undefined) { setDark(paired);setMode(undefined) } },[paired,setMode])
  const homeDate=useRef<string>(anchor)
  const [date, changeDate] = useState<string>(anchor)
  const [page, go] = useState<Page>(singleOption?'hub':inStudy ? initialSample?.page ?? 'focus' : 'home')
  const [revision, setRevision] = useState(0)
  const [history, setHistory] = useState<{page: Page; date?: string}[]>([])
  const [storySection, selectStorySection] = useState(0)
  const [matrix, switchMatrix] = useState<boolean>()
  const [archive, changeArchive] = useState(initialArchive)
  const [popup, setPopup] = useState<{ owner: Route; panel: Panel; target?: string; date?: string } | null>(null)
  const together = canCompare && compare
  const activeTab = [page, ...history.map(entry => entry.page).reverse()].find(p => tabs.some(([id]) => p === id)) ?? 'home'
  const d = useMemo(() => day(db, date), [db, date])
  const clock = useClock(prefs.focus.defaultDuration)
  const { expand } = settings
  const wasActive = useRef(false)
  useEffect(() => {
    if (!clock.active && wasActive.current) expand(false)
    wasActive.current = clock.active
  }, [clock.active, expand])
  const chat = useConversation(db, date, next => { notify(undefined); setDb(next) })
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => notify(undefined), 4000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    if (!embedded) document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark,embedded])
  const theme = () => { setMode(undefined); setDark(!dark) }
  function navigate(next: Page, destination?: string, from: Page = page) {
    setPopup(null)
    notify(undefined)
    if (inStudy) {
      setCompare(false)
      if (from==='home') homeDate.current=date
      if(next==='search') changeArchive({...initialArchive,kind:from==='library'?'diary':'all'})
      if (next==='home') destination=homeDate.current
      else if (tabs.some(([id])=>id===next)) destination=anchor
      if (next==='tasks') settings.plan({...settings.planner,all:from!=='home',pending:false})
    }
    // The live session belongs to today even while the reader browses an older day.
    if (!inStudy && next === 'focus' && clock.active && date !== anchor) {
      if (page === 'focus') { changeDate(anchor); return }
      destination = anchor
    }
    if (inStudy && next==='hub' && from!=='hub') settings.plan({...settings.planner,all:true,pending:false})
    if (next === 'tasks' && from !== 'tasks') switchMatrix(from === 'ai' ? false : undefined)
    if (tabs.some(([id]) => id === next) && next !== 'focus') setHistory([])
    else if (next !== from) {
      const previousDate = inStudy && from === 'focus' ? anchor : date
      setHistory([...history, { page:from, date: inStudy || destination ? previousDate : undefined }])
    }
    if (destination) changeDate(destination)
    go(next)
  }
  function back() {
    const previous = history.at(-1)
    setHistory(history.slice(0,-1))
    setPopup(null)
    notify(undefined)
    go(previous?.page ?? 'home')
    if (previous?.date) changeDate(previous.date)
  }
  function setDate(next: string) {
    if(inStudy && (page==='tasks'||(page==='hub'&&variant==='tasks'))) settings.plan({...settings.planner,all:false})
    if(page==='home') homeDate.current=next
    changeDate(next)
    setPopup(null)
    notify(undefined)
  }
  function reset() {
    homeDate.current=anchor
    setDb(createPreviewData())
    setDate(anchor)
    switchMatrix(undefined)
    changeArchive(initialArchive)
    selectStorySection(0)
    chat.reset()
    clock.reset(true)
    settings.reset()
    rotate(false)
    setHistory([])
    go(singleOption?'hub':inStudy ? samples.find(s => s.page === activeTab)?.page ?? 'focus' : 'home')
    setRevision(n => n + 1)
  }
  function switchTo(route?: Route) {
    if (inStudy) {
      setPopup(null)
      setHistory([])
      notify(undefined)
      const next = route ? samples[routes.indexOf(route)].page : 'focus'
      if (next === 'focus') changeDate(anchor)
      go(next)
      setCompare(!route)
      return
    }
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
  useEffect(() => {
    if (!inStudy || singleOption) return
    const url = new URL(location.href)
    url.searchParams.set('study', together ? 'all' : samples.find(s => s.page === activeTab)?.id ?? 'quick')
    if (!together && activeTab === 'focus' && sideways) url.searchParams.set('desk','1')
    else url.searchParams.delete('desk')
    window.history.replaceState(null, '', url)
  }, [activeTab, together, sideways, singleOption])
  return <Study.Provider value={inStudy ? settings : null}><div className="studio" data-dark={dark} data-study={inStudy || undefined} data-direct={inStudy || !!initialRoute || undefined} style={{ colorScheme: dark ? 'dark' : 'light' }}>
    {!embedded && <header className="toolbar">
      <div className="brand"><span className="brand-logo"/>青竹</div>
      {singleOption ? <div className="option-title"><a href="?study=compare"><Icon name="compare" size={18}/>并排</a>{variant==='tasks'?'2 · 任务':'1 · 浏览'}</div> : <nav className="switcher" aria-label="方案切换">
        {routes.map((r, index) => <button key={r} aria-pressed={!together && (inStudy ? activeTab === samples[index].page : choice === r)} onClick={() => switchTo(r)}>
          {inStudy ? <Glyph name={samples[index].page} size={18}/> : <b>{index + 1}</b>}{nameOf(r)}</button>)}
        {canCompare && <button aria-pressed={together} onClick={() => switchTo()}><Icon name="compare" size={18}/>并排</button>}
      </nav>}
      <div className="tools">
        {inStudy && !singleOption && <a href="?study=compare"><Icon name="compare" size={17}/>两版对比</a>}
        {inStudy && !together && page==='focus' && <button className="tool rotate" onClick={()=>rotate(!sideways)}>
          <Glyph name="clock" size={21}/><span>{sideways ? '竖屏':'横屏'}</span></button>}
        <ResetPreview reset={reset}/>
        <Tool icon={dark ? 'sun' : 'moon'} label={dark ? '切换浅色' : '切换深色'} onClick={theme}>
          <span>{dark ? '浅色' : '深色'}</span></Tool>
      </div>
    </header>}
    <main className={'stage' + (together ? ' together' : '')} data-sideways={(sideways && !together && page==='focus') || undefined} key={revision}>
      {(together ? routes : [choice]).map((slot, i) => {
        // A study column owns its own dialogs, but all three use the same supporting pages.
        const route = inStudy ? routes[0] : slot
        const visiblePage = inStudy && together ? samples[i].page : page
        const tab = inStudy && together ? visiblePage : activeTab
        const viewDay = inStudy && visiblePage === 'focus' && d.date !== anchor ? day(db,anchor) : d
        const panel = popup && (!together || popup.owner === slot) ? popup.panel : null
        function open(next: Panel | null, target?: string, date?: string) {
          choose(slot)
          notify(undefined)
          setPopup(next ? { owner: slot, panel: next, target, date } : null)
        }
        return <div className="device" key={together ? slot : 'single'}>
          <Preview.Provider value={{ route, page: visiblePage, activeTab: tab, d:viewDay, db, dark, panel,
            navigate: (next, destination) => navigate(next, destination, visiblePage), back, setDate, theme, clock, chat, storySection, selectStorySection,
            archive, updateArchive: patch => changeArchive(prev => ({ ...prev, ...patch })),
            target: panel ? popup?.target : undefined, open, edit: (action, date) => edit(slot, action, date ?? viewDay.date), matrix: matrix ?? route === '刻度', switchMatrix,
            tell: message => notify({ owner: slot, message }),
            focus: subject => {
              if (subject && !clock.active) { clock.setSubject(subject); setDate(anchor) }
              navigate('focus', undefined, visiblePage)
              if (subject && clock.active && subject.title !== clock.subject.title) notify({ owner: slot, message: '请先结束当前专注' })
            },
          }}>
            <Phone sheetDate={popup?.date} notice={together && slot !== notice?.owner ? undefined : notice} undo={undo}/>
          </Preview.Provider>
          {together && <button className="caption" onClick={() => switchTo(slot)}>
            {!inStudy && <span>{i + 1}</span>}{nameOf(slot)}<Icon name="expand" size={16}/></button>}
        </div>
      })}
    </main>
  </div></Study.Provider>
}
