/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState } from 'react'
import { getStatusLabel } from '@/shared/desktopCore'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { duration, eventsFor, formatDate, meals, qualityText, weekday } from './model'
import { Tool, usePreview } from './ui'
import { useStudy } from './study/study'
import { Still } from './Stills'

function Reading({label,value,max,suffix}: {label:string;value:number;max:number;suffix?:string}) {
  return <div><span>{label}</span><strong>{value}{suffix || '/' + max}</strong>
    <i><b style={{width:Math.min(100,100*value/Math.max(1,max))+'%'}}/></i></div>
}
function PosterBody() {
  const { d:source, route } = usePreview()
  const sections=useStudy()?.prefs.dailySummary.sections
  const d=sections?{...source,
    tasks:sections.tasks?source.tasks:[], habits:sections.habits?source.habits:[],
    projects:sections.projectProgress?source.projects:[], tomorrowTasks:sections.tomorrowTasks?source.tomorrowTasks:[],
    journal:sections.journal?source.journal:'', focusLogs:sections.focus?source.focusLogs:[],
    waterRecord:sections.diet?source.waterRecord:undefined,dietRecords:sections.diet?source.dietRecords:[],
    sleepMinutes:sections.sleep?source.sleepMinutes:undefined,napMinutes:sections.sleep?source.napMinutes:0,
  }:source
  const framed = route === '刻度'
  const events = eventsFor(d).reverse()
  const date = d.date.slice(0,4) + ' 年 ' + formatDate(d.date) + ' ' + weekday(d.date)
  const journal = stripMarkdownToPlainText(d.journal,{preserveLineBreaks:true})
  const note = journal && <section className="p-note"><h3>日记<small>{d.stats.words} 字</small></h3>
    <p>{journal}</p></section>
  const tasks = d.tasks.length > 0 && <section className="p-tasks"><h3>任务清单{!framed && <small>完成 {d.stats.completion}</small>}</h3>
    {d.tasks.map(t => <div className="p-row p-task" key={t.id} data-done={t.status === 'completed'}>
      <i>{t.status === 'completed' && '✓'}</i><span>{t.title}</span><small>{t.startTime || getStatusLabel(t.status)}</small></div>)}
  </section>
  const habits = d.habits.length > 0 && <section className="p-habits"><h3>习惯打卡{!framed && <small>{d.doneHabits}/{d.habits.length}</small>}</h3>
    {d.habits.map(h => <div className="p-row" key={h.id}><span>{h.title}</span>
      <small>{d.checked(h) ? (h.type === 'boolean' ? '已打卡' : d.record(h)?.value + ' ' + h.unit) : '未打卡'}</small></div>)}
  </section>
  const hasSleep = d.sleepMinutes !== undefined || d.napMinutes > 0
  const hasWater = !!d.waterRecord
  const health = (hasSleep || hasWater || d.dietRecords.length > 0) && <section className="p-health"><h3>健康记录</h3>
    {(hasSleep || hasWater) && <div className="p-health-grid">
      {hasSleep && <div><span>{d.sleepMinutes === undefined ? '午睡' : '昨夜睡眠'}</span><b>{duration(d.sleepMinutes ?? d.napMinutes)}</b>
        {d.sleep && d.sleepMinutes !== undefined && <small>{d.sleep.bedTime} – {d.sleep.wakeTime} · {qualityText(d.sleep.quality)}</small>}
        {d.sleepMinutes !== undefined && d.napMinutes > 0 && <small>午睡 {duration(d.napMinutes)}</small>}</div>}
      {hasWater && <div><span>饮水</span><b>{d.water}<small> / {d.goal} mL</small></b>
        <div className="p-cups">{Array.from({length:10},(_,i) => <i key={i}><b style={{height:Math.min(100,Math.max(0,100*(10*d.water/d.goal-i)))+'%'}}/></i>)}</div></div>}
    </div>}
    {d.dietRecords.slice().sort((a,b) => a.time.localeCompare(b.time)).map(m => <div className="p-row p-meal" key={m.id}>
      <Still kind={m.type}/><span>{meals[m.type]} · {m.name}</span><time>{m.time}</time></div>)}
  </section>
  const focus = d.focusLogs.length > 0 && <section className="p-focus"><h3>专注记录{!framed && <small>{duration(d.minutes)}</small>}</h3>
    {!!d.minutes && <div className="distribution">{d.focusLogs.map(l => <i key={l.id} style={{flex:l.duration}}/>)}</div>}
    {d.focusLogs.map(log => <div className="p-row" key={log.id}>
      <time>{log.startTime} – {log.endTime}</time><span>{log.tag}</span><small>{log.duration} 分钟</small></div>)}
  </section>
  const plans = d.tomorrowTasks.length > 0 && <section className="p-plans"><h3>明日计划<small>{d.stats.tomorrow} 项</small></h3>
    {d.tomorrowTasks.map((task,index) => <div key={task.id} className="p-row"><time>{String(index + 1).padStart(2,'0')}</time><span>{task.title}</span></div>)}</section>
  const projects = d.projects.length > 0 && <section><h3>项目进度</h3>{d.projects.map(t => <div className="p-row" key={t.id}>
    <span>{t.title}</span><small>{t.progressConfig.currentCount ?? 0}/{t.progressConfig.total} {t.progressConfig.unit}</small></div>)}</section>
  const hasProgress = d.tasks.length > 0 || d.habits.length > 0 || hasWater
  return <>
    <header className={'p-cover p-cover-' + route}>
      <h2>每日总结</h2><p>{date}</p>
      {route === '竹笺' && <strong>{d.date.slice(-2)}</strong>}
      {framed && (hasProgress || d.minutes > 0) && <div className="p-dashboard">
        {d.minutes > 0 && <div className="p-total"><strong>{d.minutes}</strong><span>分钟专注</span></div>}
        {hasProgress && <div className="p-ledger">
          {d.tasks.length > 0 && <Reading label="计划" value={d.done} max={d.tasks.length}/>}
          {d.habits.length > 0 && <Reading label="习惯" value={d.doneHabits} max={d.habits.length}/>}
          {hasWater && <Reading label="饮水" value={d.water} max={d.goal} suffix=" mL"/>}
        </div>}
      </div>}
      {route === '拾光' && (d.minutes > 0 || hasWater) && <div className="p-summary">
        {d.minutes > 0 && <span><b>{d.minutes}</b> 分钟专注</span>}
        {hasWater && <span><b>{d.water}</b> / {d.goal} mL 饮水</span>}
      </div>}
    </header>
    <div className="p-body">
      {route === '竹笺' && <>{note}{tasks}{habits}{projects}{focus}{health}{plans}</>}
      {framed && <>{tasks}{focus}{habits}{projects}{health}{note}{plans}</>}
      {route === '拾光' && <>{events.length > 0 && <section className="p-trail"><h3>时间线<small>{events.length} 条记录</small></h3>
        {events.map(e => <div key={e.id} className={'p-row ' + e.kind}>
          <time>{e.time}</time><i/><span>{e.title}<small>{e.detail}</small></span></div>)}
      </section>}{note}{habits}{tasks}{projects}{plans}</>}
      <footer><span className="brand-logo"/>青竹<span>{d.username} · {d.date}</span></footer>
    </div>
  </>
}
export function Poster() {
  const { back } = usePreview()
  const viewport = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLElement>(null)
  const [zoom, setZoom] = useState(false)
  const [size, measure] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const host = viewport.current!
    const content = article.current!
    const read = () => measure({ width: host.clientWidth - 24, height: content.offsetHeight })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(host)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  const scale = zoom ? 1 : Math.max(0, size.width / 1080)
  return <div className="poster-view">
    <header className="subhead"><Tool icon="arrow-left" label="返回今日" onClick={back}/>
      <h1>长图预览</h1>
      <Tool icon={zoom ? 'minimize' : 'expand'} label={zoom ? '适应屏幕' : '查看原尺寸'} onClick={() => { setZoom(!zoom); viewport.current?.scrollTo(0,0) }}/></header>
    <div className="poster-scroll" ref={viewport}>
      <div className="poster-frame" style={{ width: 1080 * scale, height: Math.ceil(size.height * scale) }}>
        <article className="poster" ref={article} style={{ transform: 'scale(' + scale + ')' }}><PosterBody/></article>
      </div>
    </div>
  </div>
}
