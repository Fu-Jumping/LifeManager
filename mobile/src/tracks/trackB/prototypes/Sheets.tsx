/** @jsxImportSource react */
import { useEffect, useRef, useState } from 'react'
import { countMarkdownVisibleChars } from '@desktop-core/utils/markdownPlainText'
import { anchor, formatDate, offset, pad, week, weekday, weekOf } from './model'
import { Icon, Tool, usePreview, type Panel } from './ui'
import { Still } from './Stills'
import { Meal, Sleep, Water } from './Health'
import { TaskForm } from './Tasks'
import { FinishFocus, SubjectList } from './Focus'
import { Catalog } from './RecordHub'
import { ModeList, Sessions } from './AssistantView'

const names: Record<Panel,string> = { meal: '饮食快记', water: '喝水', sleep: '睡眠记录', quick: '快记',
  date: '选择日期', journal: '日记', reset: '重置演示记录', task: '新建任务', sessions: '对话列表', modes: '快捷模式',
  subject: '选择专注内容', finish: '结束专注', info: '本地演示', catalog:'全部功能', log:'专注详情' }
const shortcuts = [['meal','饮食'],['water','喝水'],['sleep','睡眠'],['journal','日记'],['task','任务']] as const

function JournalEditor() {
  const { d, db, target, edit } = usePreview()
  const date = target ?? d.date
  const [text, write] = useState(db.journals[date]?.lifeLog ?? '')
  return <div className="entry journal-entry"><div className="journal-meta"><span>{weekday(date)}</span><span>{countMarkdownVisibleChars(text)} 字</span></div>
    <textarea aria-label="日记正文" rows={9} value={text} placeholder="写下这一天…" onChange={e => write(e.target.value)}/>
    <button className="primary" onClick={() => edit({ type:'journal', text }, date)}><Icon name="check"/>保存日记</button></div>
}
function DatePicker() {
  const { d, setDate } = usePreview()
  const [month, changeMonth] = useState(d.date.slice(0, 7))
  const first = month + '-01'
  const start = weekOf(first)[0]
  const dates = Array.from({length: 42}, (_,i) => offset(start,i))
  function shift(delta: number) {
    const [y,m] = month.split('-').map(Number)
    const i = m - 1 + delta
    changeMonth(String(y + Math.floor(i/12)) + '-' + pad((i+12)%12+1))
  }
  return <div className="choose-date">
    <div className="segment">
      <button aria-pressed={d.date === anchor} onClick={() => setDate(anchor)}>今日</button>
      <button aria-pressed={d.date === offset(anchor,-1)} onClick={() => setDate(offset(anchor,-1))}>昨日</button>
      <label className="manual-date"><Icon name="calendar" size={16}/>自选<input type="date" aria-label="自选日期" value={d.date}
        onChange={e => { if (e.target.value) setDate(e.target.value) }}/></label>
    </div>
    <div className="month-title"><Tool icon="chevron-left" label="上个月" onClick={() => shift(-1)}/>
      <b>{month.slice(0,4)} 年 {Number(month.slice(-2))} 月</b><Tool icon="chevron-right" label="下个月" onClick={() => shift(1)}/></div>
    <div className="calendar-grid">{Array.from(week).map(w => <span key={w}>{w}</span>)}
      {dates.map(date => <button key={date} aria-label={date} data-in-month={date.startsWith(month)} data-today={date === anchor}
        aria-pressed={date === d.date} onClick={() => setDate(date)}>{Number(date.slice(-2))}</button>)}
    </div>
  </div>
}
function PanelContent({ panel }: { panel: Panel }) {
  const { open, reset, d, target } = usePreview()
  const log = d.focusLogs.find(item => item.id === target)
  switch (panel) {
    case 'catalog': return <Catalog/>
    case 'log': return log && <div className="entry"><h2>{log.tag || '专注'}</h2>
      <p>{formatDate(d.date)} · {log.startTime} – {log.endTime} · {log.duration} 分钟</p>{log.content && <p>{log.content}</p>}
      <Tool className="primary" icon="check" label="完成" onClick={() => open(null)}>完成</Tool></div>
    case 'date': return <DatePicker/>
    case 'quick': return <div className="quick-menu">{shortcuts.map(([key, label]) =>
      <button key={key} onClick={() => open(key)}><Still kind={key}/>{label}</button>)}</div>
    case 'reset': return <div className="entry"><p>清除三套方案里的临时记录、对话和计时，恢复最初的演示数据？</p>
      <div className="form-actions"><button className="outlined" onClick={() => open(null)}>取消</button>
        <button className="primary" onClick={reset}><Icon name="refresh"/>恢复演示数据</button></div></div>
    case 'info': return <div className="entry"><p>今天固定为 2027 年 1 月 1 日。三套方案共用本页的演示记录，刷新后恢复原样。</p>
      <p>助手用本地规则查记录、做简要回顾，也能在确认后添加任务或饮水。没有连接模型，消息不会发到外部。</p>
      <p>长图只供预览。这里不会读写你的真实资料、相册或同步设置。</p></div>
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
  const dialog = useRef<HTMLDialogElement>(null)
  const name = panel === 'meal' && target ? '编辑饮食' : panel === 'task' && d.tasks.some(t => t.id === target) ? '编辑任务' : names[panel]
  const showDate = ['meal','water','sleep','quick','journal','task'].includes(panel)
  const date = panel === 'journal' && target ? target : d.date
  useEffect(() => {
    const origin = document.activeElement
    dialog.current?.focus({ preventScroll: true })
    return () => { if (origin instanceof HTMLElement) origin.focus({ preventScroll: true }) }
  }, [panel])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') open(null) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])
  // Keep the studio theme switch reachable even with a sheet open inside one phone.
  return <div className="curtain" onClick={e => { if (e.target === e.currentTarget) open(null) }}>
    <dialog key={panel} ref={dialog} open aria-label={name} className="sheet" tabIndex={-1}>
      <div className="sheet-title"><h2>{name}</h2>
        {showDate && <small>{formatDate(date)}</small>}
        <Tool icon="close" label="关闭" onClick={() => open(null)}/></div>
      <PanelContent key={panel + date} panel={panel}/>
    </dialog>
  </div>
}
