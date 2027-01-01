/** @jsxImportSource react */
import { useEffect, useState } from 'react'
import type { MobileNoteDocument, MobileNoteNode } from '@/contracts/MobilePlatformAdapter'
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter'
import { diffCalendarDaysUtc } from '@desktop-core/utils/logicalDate'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { anchor, day, duration, formatDate, week, weekday, weekOf } from './model'
import { DateRow, Heading, Icon, SubHeader, Tool, usePreview, WeekStrip, type IconName, type Page } from './ui'
import { TasksPage, TaskRows, HabitRows } from './Tasks'
import { HealthPage, Water } from './Health'
import { FocusPage } from './Focus'

function RecordHub() {
  const { d, route, open, navigate } = usePreview()
  const links: [Page, IconName, string, string][] = [
    ['health', 'heart', '健康记录', d.dietRecords.length + ' 餐 · ' + d.water + ' mL'],
    ['projects', 'flag', '项目陪跑', d.doneHabits + ' / ' + d.habits.length + ' 项习惯'],
    ['tasks', 'checklist', '任务管理', d.pending.length + ' 项未完成'],
    ['calendar', 'calendar', '周历与课表', d.courses.length + ' 节课'],
    ['notes', 'book', '笔记与日记库', '日记 ' + d.stats.words + ' 字'],
    ['statistics', 'bar-chart', '数据统计', '专注 ' + d.minutes + ' 分钟'],
  ]
  return <div className="content hub">
    <div className="simple-title"><h1>记录中心</h1><DateRow short/></div>
    {route === '竹笺' && <button className="hub-note" onClick={() => open('journal')}>
      <span><Icon name="edit" size={18}/>{d.journal ? '继续写日记' : '写日记'}</span>
      <p>{stripMarkdownToPlainText(d.journal) || formatDate(d.date) + ' ' + weekday(d.date)}</p></button>}
    {route === '刻度' && <Water inline/>}
    <div className="hub-quick">
      <button onClick={() => open('meal')}><Icon name="utensils"/>饮食快记</button>
      <button onClick={() => open('water')}><Icon name="drop"/>喝水</button>
      <button onClick={() => open('sleep')}><Icon name="moon"/>睡眠</button>
      <button onClick={() => open('journal')}><Icon name="edit"/>日记</button>
    </div>
    <div className="hub-list">{links.map(([key, icon, label, note]) =>
      <button key={key} aria-label={label} onClick={() => navigate(key)}>
        <span><Icon name={icon} size={23}/></span><b>{label}</b><small>{note}</small><Icon name="chevron-right" size={17}/>
      </button>)}</div>
  </div>
}
function Projects() {
  const { d, db } = usePreview()
  const [section, choose] = useState(1)
  return <><SubHeader title="项目陪跑"/><div className="content projects">
    <div className="segment view-switch">{['进度项目','习惯打卡','重要日子'].map((label,i) =>
      <button key={i} onClick={() => choose(i)} aria-pressed={section === i}>{label}</button>)}</div>
    {section === 0 && <><h2>进度项目</h2>{d.projects.map(item => <div key={item.id} className="project-bar">
      <b>{item.title}</b><progress max={item.progressConfig.total} value={item.progressConfig.currentCount ?? 0}/>
      <small>{item.progressConfig.currentCount} / {item.progressConfig.total} {item.progressConfig.unit} · 截至{formatDate(anchor)}</small>
    </div>)}{!d.projects.length && <p className="empty">当天没有进度项目</p>}</>}
    {section === 1 && <><WeekStrip/><Heading>习惯打卡 <small>{d.doneHabits} / {d.habits.length}</small></Heading><HabitRows/></>}
    {section === 2 && <><h2>重要日子</h2>{db.countdowns.filter(c => !c.deletedAt).map(item => {
      const delta = diffCalendarDaysUtc(d.date, item.targetDate) ?? 0
      return <div className="log" key={item.id}><span><strong>{item.title}</strong><small>{item.targetDate}</small></span>
        <b>{delta === 0 ? '当天' : (delta > 0 ? '还有 ' : '已过 ') + Math.abs(delta) + ' 天'}</b></div>
    })}</>}
  </div></>
}
function Calendar() {
  const { d } = usePreview()
  return <><SubHeader title="周历与课表"/><div className="content flow calendar"><WeekStrip/>
    <section><h2>{formatDate(d.date)} · {weekday(d.date)}</h2>
      {d.courses.map(c => <div key={c.schedule.id} className="log"><span><strong>{c.course.name}</strong>
        <small>{c.startTime} – {c.endTime} · {c.location}</small></span></div>)}
      {!d.courses.length && <p className="empty">当天没有课程</p>}</section>
    <section><h2>任务清单</h2><TaskRows tasks={d.tasks} compact/></section>
  </div></>
}

const files = (nodes: MobileNoteNode[]): string[] => nodes.flatMap(n => n.type === 'file' ? [n.path] : files(n.children ?? []))
async function loadSampleNotes() {
  const { notes } = createMockPlatformAdapter(anchor)
  const docs = await Promise.all(files(await notes.listTree()).map(path => notes.readNote(path)))
  return docs.filter((doc): doc is MobileNoteDocument => !!doc)
}
function Notes() {
  const { db, d, open } = usePreview()
  const [notes, setNotes] = useState<MobileNoteDocument[]>([])
  const [tab, select] = useState(0)
  useEffect(() => { void loadSampleNotes().then(setNotes) }, [])
  return <><SubHeader title="笔记与日记库"/><div className="content notes">
    <div className="segment view-switch"><button onClick={() => select(0)} aria-pressed={!tab}>日记库</button>
      <button onClick={() => select(1)} aria-pressed={!!tab}>笔记库</button></div>
    {tab === 0 ? <><Tool icon="edit" label="写日记" className="outlined" onClick={() => open('journal')}>{formatDate(d.date)} · 写日记</Tool>
      {Object.entries(db.journals).filter(([,j]) => j.lifeLog || j.showInLibrary).sort(([a],[b]) => b.localeCompare(a)).map(([date,j]) =>
        <button key={date} className="note" onClick={() => open('journal', date)}>
          <b>{date} {weekday(date)}<Icon name="edit" size={17}/></b><p>{stripMarkdownToPlainText(j.lifeLog) || '空白日记'}</p>
        </button>)}</> : <>{notes.map(n => <details key={n.path}><summary>{n.title}</summary>
        <p>{stripMarkdownToPlainText(n.content.replace(/^#.*\n/,'') , {preserveLineBreaks:true})}</p></details>)}
      <p className="field-note">演示笔记仅供阅读</p></>}
  </div></>
}
function Statistics() {
  const { db, d, setDate } = usePreview()
  const [key, select] = useState<'minutes'|'water'|'done'|'doneHabits'>('minutes')
  const days = weekOf(d.date).map(date => day(db, date))
  const max = Math.max(1,...days.filter(x => x.date <= anchor).map(x => x[key]))
  const label = { minutes:'专注', done:'完成计划', doneHabits:'习惯打卡', water:'饮水' }
  const unit = { minutes:'分钟', done:'项', doneHabits:'项', water:'mL' }
  return <><SubHeader title="数据统计"/><div className="content statistics">
    <div className="segment view-switch">{(Object.keys(label) as (keyof typeof label)[]).map(k =>
      <button key={k} aria-pressed={key === k} onClick={() => select(k)}>{label[k]}</button>)}</div>
    <h2>{formatDate(days[0].date)} – {formatDate(days[6].date)}</h2>
    <div className="stat-chart">{days.map((x,i) => <button key={x.date} onClick={() => setDate(x.date)}
      aria-pressed={d.date === x.date} disabled={x.date > anchor}>
      <small>{x.date > anchor ? '—' : x[key]}</small><i style={{height:x.date > anchor ? '2px' : Math.max(2,x[key]/max*132)}}/>{week[i]}</button>)}</div>
    <p>{formatDate(d.date)} {d.date > anchor ? '尚未纳入统计' : label[key] + ' ' + d[key] + ' ' + unit[key]}</p>
  </div></>
}
function Mine() {
  const { d, dark, open, theme, navigate } = usePreview()
  return <div className="content mine"><h1>我的</h1>
    <div className="profile"><span>{d.username[0]}</span><div><h2>{d.username}</h2><p>本地演示数据</p></div></div>
    <div className="profile-summary">
      <button onClick={() => navigate('notes')}><strong>{d.stats.words} 字</strong>当日日记<Icon name="chevron-right" size={14}/></button>
      <button onClick={() => navigate('statistics')}><strong>{duration(d.minutes)}</strong>当日专注<Icon name="chevron-right" size={14}/></button>
    </div>
    <div className="menu-list"><button onClick={theme}><Icon name={dark ? 'moon' : 'sun'}/>外观<small>{dark ? '深色' : '浅色'}</small><Icon name="swap-right"/></button>
      <button onClick={() => open('info')}><Icon name="info"/>演示范围<Icon name="chevron-right"/></button>
      <button onClick={() => open('reset')}><Icon name="refresh"/>重置演示记录<Icon name="chevron-right"/></button>
    </div>
  </div>
}
export function Records() {
  const { page } = usePreview()
  switch (page) {
    case 'tasks': return <TasksPage/>
    case 'health': return <HealthPage/>
    case 'habits': case 'projects': return <Projects/>
    case 'calendar': return <Calendar/>
    case 'notes': return <Notes/>
    case 'statistics': return <Statistics/>
    case 'hub': return <RecordHub/>
    case 'focus': return <FocusPage/>
    case 'mine': return <Mine/>
  }
  return null
}
