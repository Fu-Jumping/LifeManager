/** @jsxImportSource react */
import { anchor, day, demoTime, duration, formatDate } from './model'
import { DateRow, Heading, Icon, Tool, usePreview } from './ui'
import type { Subject } from './useClock'

export function FocusHistory() {
  const { d } = usePreview()
  return <div className="logs">{d.focusLogs.map(log => <div className="log" key={log.id}>
    <span><strong>{log.tag}</strong><small>{log.startTime} – {log.endTime}</small></span><b>{log.duration} 分钟</b></div>)}
    {!d.focusLogs.length && <p className="empty">还没有专注记录</p>}</div>
}
export function FocusPage() {
  const { d, clock, open } = usePreview()
  const { length, elapsed, running, complete, display, subject, toggle, active } = clock
  const fraction = length ? 1 - Math.min(1, elapsed / (60 * length)) : (elapsed % 60) / 60
  return <div className="content focus-page">
    <div className="simple-title"><h1>专注时钟</h1><Tool icon="history" label="选择记录日期" onClick={() => open('date')}/></div>
    <div className="segment">{[25,45,0].map(n => <button key={n} disabled={active && length !== n}
      aria-pressed={length === n} onClick={() => clock.setLength(n)}>{n ? n + ' 分钟' : '正计时'}</button>)}</div>
    <div className="timer">
      <svg viewBox="0 0 240 240" aria-hidden="true">
        <circle cx="120" cy="120" r="111" stroke="var(--wash)"/>
        <circle cx="120" cy="120" r="111" stroke="var(--accent)" pathLength="100" strokeDasharray={fraction*100+' 100'}/>
        <circle cx="120" cy="120" r="99" stroke="var(--muted)" strokeWidth="3" opacity=".65" strokeDasharray=".9 9.467"/>
      </svg>
      <span>{complete ? '已结束' : running ? '专注中' : active ? '已暂停' : length ? '倒计时' : '正计时'}</span>
      <strong>{display}</strong><small>{formatDate(anchor)} · {demoTime}</small>
    </div>
    <button className="subject" disabled={active} onClick={() => open('subject')}><Icon name="focus-indicator"/>{subject.title}{!active && <Icon name="chevron-down" size={16}/>}</button>
    <div className="timer-buttons">
      {!complete && <button className="primary" onClick={toggle}><Icon name={running ? 'pause' : 'play'}/>{running ? '暂停' : active ? '继续' : '开始专注'}</button>}
      {active && <Tool icon="stop" className="outlined finish-focus" label="结束专注" onClick={() => open('finish')}><span>结束</span></Tool>}
    </div>
    <div className="history-heading"><Heading>专注记录 <small>{duration(d.minutes)}</small></Heading><DateRow short/></div>
    <FocusHistory/>
  </div>
}
export function SubjectList() {
  const { db, clock, open } = usePreview()
  const d = day(db, anchor)
  const items: Subject[] = [{title: '自由专注'}, ...d.pending.map(t => ({title: t.title, taskId: t.id})),
    ...d.habits.map(h => ({title: h.title, habitId: h.id}))]
  return <div className="menu-list">{items.map(item => <button key={item.habitId ?? item.taskId ?? 'free'}
    aria-pressed={item.taskId === clock.subject.taskId && item.habitId === clock.subject.habitId}
    onClick={() => { clock.setSubject(item); open(null) }}><Icon name={item.taskId ? 'checklist' : item.habitId ? 'leaf' : 'focus'}/>{item.title}<Icon name="check"/></button>)}</div>
}
export function FinishFocus() {
  const { clock, edit, open, setDate } = usePreview()
  const minutes = Math.floor(clock.elapsed / 60)
  return <div className="entry"><p>{minutes ? '将 ' + minutes + ' 分钟记入' + formatDate(anchor) + '的演示记录。' : '还未满 1 分钟，结束后不新增记录。'}</p>
    <div className="form-actions"><Tool icon="arrow-left" className="outlined" label="返回时钟" onClick={() => open(null)}>返回</Tool>
      <button className="primary" onClick={() => {
        const log = clock.finish()
        if (log) { setDate(anchor); edit({ type: 'focus', log }, anchor) } else open(null)
      }}><Icon name="check"/>{minutes ? '结束并记录' : '确认结束'}</button></div></div>
}
