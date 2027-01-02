/** @jsxImportSource react */
import { useEffect, useRef, useState } from 'react'
import { countMarkdownVisibleChars } from '@desktop-core/utils/markdownPlainText'
import { anchor, formatDate, offset, pad, week, weekday, weekOf } from './model'
import { Icon, Tool, usePreview, type Panel } from './ui'
import { Still } from './Stills'
import { Meal, Sleep, Water } from './Health'
import { TaskForm } from './Tasks'
import { FinishFocus, SubjectList } from './Focus'
import { useStudy } from './study/study'
import { QuickObjects } from './study/Samples'
import { Catalog } from './RecordHub'
import { ClockOptions } from './study/AmbientTimer'
import { ModeList, Sessions } from './AssistantView'

const names: Record<Panel,string> = { meal: '饮食快记', water: '喝水', sleep: '睡眠记录', quick: '快记',
  date: '选择日期', journal: '日记', task: '新建任务', sessions: '对话列表', modes: '快捷模式',
  subject: '选择专注内容', finish: '结束专注', catalog:'全部功能', log:'专注详情',
  scene:'表盘与背景', sound:'背景音', count:'计时方式' }
const shortcuts = [['meal','饮食'],['water','喝水'],['sleep','睡眠'],['journal','日记'],['task','任务']] as const

function JournalEditor() {
  const { d, db, target, edit } = usePreview()
  const date = target ?? d.date
  const [text, write] = useState(db.journals[date]?.lifeLog ?? '')
  return <div className="entry journal-entry"><div className="journal-meta"><span>{weekday(date)}</span><span>{countMarkdownVisibleChars(text)} 字</span></div>
    <textarea aria-label="日记正文" rows={9} value={text} onChange={e => write(e.target.value)}/>
    <button className="primary" onClick={() => edit({ type:'journal', text }, date)}><Icon name="check"/>保存日记</button></div>
}
function DatePicker() {
  const { d, setDate, page, updateArchive } = usePreview()
  const [month, changeMonth] = useState(d.date.slice(0, 7))
  const first = month + '-01'
  const start = weekOf(first)[0]
  const dates = Array.from({length: 42}, (_,i) => offset(start,i))
  function choose(date: string) {
    setDate(date)
    if (page==='hub') updateArchive({date,month:date.slice(0,7),expanded:undefined})
  }
  function shift(delta: number) {
    const [y,m] = month.split('-').map(Number)
    const i = m - 1 + delta
    changeMonth(String(y + Math.floor(i/12)) + '-' + pad((i+12)%12+1))
  }
  return <div className="choose-date">
    <div className="segment">
      <button aria-pressed={d.date === anchor} onClick={() => choose(anchor)}>今日</button>
      <button aria-pressed={d.date === offset(anchor,-1)} onClick={() => choose(offset(anchor,-1))}>昨日</button>
      <label className="manual-date"><Icon name="calendar" size={16}/>自选<input type="date" aria-label="自选日期" value={d.date}
        onChange={e => { if (e.target.value) choose(e.target.value) }}/></label>
    </div>
    <div className="month-title"><Tool icon="chevron-left" label="上个月" onClick={() => shift(-1)}/>
      <b>{month.slice(0,4)} 年 {Number(month.slice(-2))} 月</b><Tool icon="chevron-right" label="下个月" onClick={() => shift(1)}/></div>
    <div className="calendar-grid">{Array.from(week).map(w => <span key={w}>{w}</span>)}
      {dates.map(date => <button key={date} aria-label={date} data-in-month={date.startsWith(month)} data-today={date === anchor}
        aria-pressed={date === d.date} onClick={() => choose(date)}>{Number(date.slice(-2))}</button>)}
    </div>
  </div>
}
function PanelContent({ panel }: { panel: Panel }) {
  const sample = useStudy()
  const { open, d, target } = usePreview()
  const log = d.focusLogs.find(item => item.id === target)
  switch (panel) {
    case 'scene': case 'sound': case 'count': return <ClockOptions panel={panel}/>
    case 'catalog': return <Catalog/>
    case 'log': return log && <div className="entry"><h2>{log.tag || '专注'}</h2>
      <p>{formatDate(d.date)} · {log.startTime} – {log.endTime} · {log.duration} 分钟</p>{log.content && <p>{log.content}</p>}
      <Tool className="primary" icon="check" label="完成" onClick={() => open(null)}>完成</Tool></div>
    case 'date': return <DatePicker/>
    case 'quick': return sample ? <QuickObjects/> : <div className="quick-menu">{shortcuts.map(([key, label]) =>
      <button key={key} onClick={() => open(key)}><Still kind={key}/>{label}</button>)}</div>
    case 'journal': return <JournalEditor/>
    case 'meal': return <Meal/>
    case 'water': return <Water/>
    case 'sleep': return <Sleep/>
    case 'task': return <TaskForm/>
    case 'sessions': return <Sessions/>
    case 'modes': return <ModeList/>
    case 'subject': return <SubjectList/>
    case 'finish': return <FinishFocus/>
  }
}
export function Sheet({ panel }: { panel: Panel }) {
  const { open, d, target } = usePreview()
  const fullJournal = !!useStudy() && panel==='journal'
  const dialog = useRef<HTMLDialogElement>(null)
  const name = panel === 'meal' && target ? '编辑饮食' : panel === 'task' && d.tasks.some(t => t.id === target) ? '编辑任务' : names[panel]
  const showDate = ['meal','water','sleep','quick','journal','task'].includes(panel)
  const date = panel === 'journal' && target ? target : d.date
  useEffect(() => {
    const origin = document.activeElement
    const initial = fullJournal ? dialog.current?.querySelector('textarea') : dialog.current
    initial?.focus({ preventScroll: true })
    return () => { if (origin instanceof HTMLElement) origin.focus({ preventScroll: true }) }
  }, [panel,fullJournal])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && (dialog.current?.contains(document.activeElement) || document.activeElement===document.body)) open(null) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])
  // Keep the studio theme switch reachable even with a sheet open inside one phone.
  return <div className={'curtain' + (panel==='sessions'?' session-curtain':'')} onClick={e => { if (e.target === e.currentTarget) open(null) }}>
    <dialog key={panel} ref={dialog} open aria-label={name} className={'sheet' + (panel==='sessions'?' session-drawer':fullJournal?' journal-drawer':'')} tabIndex={-1}>
      <div className="sheet-title"><h2>{name}</h2>
        {showDate && <small>{formatDate(date)}{panel === 'sleep' && '醒来'}</small>}
        <Tool icon="close" label="关闭" onClick={() => open(null)}/></div>
      <PanelContent key={panel + date} panel={panel}/>
    </dialog>
  </div>
}
