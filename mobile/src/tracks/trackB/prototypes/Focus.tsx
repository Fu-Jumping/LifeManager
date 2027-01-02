/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState } from 'react'
import { anchor, day, duration, formatDate } from './model'
import { Icon, Tool, usePreview } from './ui'
import { useStudy } from './study/study'
import { ObjectIcon } from './study/Samples'
import { Glyph, HabitGlyph } from './study/Glyph'
import { modeNames, type FocusMode, type Subject } from './useClock'

export function FocusHistory() {
  const { d, open } = usePreview()
  return <div className="focus-history-list">{d.focusLogs.slice().sort((a,b) => b.startTime.localeCompare(a.startTime)).map(log =>
    <button className="focus-record" key={log.id} onClick={() => open('log',log.id)}>
      <span><b>{log.tag || '专注'}</b><small>{log.startTime} – {log.endTime}</small></span>
      <strong>{log.duration} <small>分钟</small></strong><Icon name="chevron-right" size={16}/>
    </button>)}{!d.focusLogs.length && <p className="empty">这天还没有专注记录</p>}
  </div>
}
function Modes() {
  const { clock } = usePreview()
  const { mode, setMode, active, customMinutes, setCustomMinutes, valid } = clock
  if (active) return null
  return <div className="modes">
    <div role="group" aria-label="计时方式" className="segment">{(Object.keys(modeNames) as FocusMode[]).map(id =>
      <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{modeNames[id]}</button>)}</div>
    {mode === 'custom' && <><div className="minute-picker">
      <Tool icon="minus" label="减少五分钟" onClick={() => setCustomMinutes(String(valid ? Math.max(5,+customMinutes-5) : 25))}/>
      <label><input type="number" min="5" max="180" inputMode="numeric" aria-label="自定义专注时长，分钟" value={customMinutes}
        onChange={e => setCustomMinutes(e.target.value)}/>分钟</label>
      <Tool icon="plus" label="增加五分钟" onClick={() => setCustomMinutes(String(valid ? Math.min(180,+customMinutes+5) : 25))}/>
    </div>{!valid && <p role="alert">请填 5 到 180 之间的整数</p>}</>}
  </div>
}
function Timer() {
  const { route, clock, open } = usePreview()
  const { active, running, mode, length, elapsed, display, complete, subject, valid } = clock
  const face = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (active) face.current?.scrollIntoView({ block:'nearest' })
  }, [active])
  const fraction = length ? Math.max(0,1 - elapsed / (60 * length)) : (elapsed % 3600) / 3600
  const state = complete ? '本轮结束' : running ? '正在专注' : active ? '已暂停' : '等待开始'
  const meter = route === '刻度'
  const caption = <div className="timer-state"><i/>{state}{!meter && ' · ' + (active ? clock.startTime + ' 开始' : modeNames[mode])}</div>
  return <section ref={face} className={'focus-clock focus-clock-' + route} aria-label="专注计时器" data-running={running} data-active={active}>
    <div className="time-face" data-long={display.length > 5}>
      {meter && <svg viewBox="0 0 240 240" aria-hidden="true">
        <circle className="dial-track" cx="120" cy="120" r="103"/>
        <circle className="dial-progress" cx="120" cy="120" r="103" pathLength="100" strokeDasharray={fraction * 100 + ' 100'}/>
        <circle className="dial-ticks" cx="120" cy="120" r="92" pathLength="120" strokeDasharray="0.4 1.6"/>
      </svg>}
      {caption}
      <strong role="timer">{display}</strong>
      {!meter && <div className="remaining"><i style={{width:fraction*100+'%'}}/></div>}
      {active && <b>{subject.title}</b>}
    </div>
    <div className="timer-actions">
      {!complete && <button className="primary" disabled={!valid} onClick={() => subject.title ? clock.toggle() : open('subject')}>
        <Icon name={running ? 'pause' : 'play'} size={19}/>{running ? '暂停' : active ? '继续专注' : '开始专注'}</button>}
      {active && <button className={complete ? 'primary' : 'finish'} onClick={() => { clock.pause(); open('finish') }}>
        <Icon name="stop" size={18}/>{complete ? '结束并核对' : '结束本次'}</button>}
    </div>
  </section>
}
function SubjectPicker() {
  const { clock, open } = usePreview()
  if (clock.active) return null
  const { subject } = clock
  return <button className="choose-subject" aria-label="选择专注内容" onClick={() => open('subject')}>
    <Icon name={subject.taskId ? 'checklist' : subject.habitId ? 'leaf' : 'focus-indicator'}/>
    <span>{subject.title && <small>专注内容</small>}<b>{subject.title || '选择专注内容'}</b></span><Icon name="chevron-down" size={17}/>
  </button>
}
export function FocusPage() {
  const { clock, route, navigate, setDate, open, d, back } = usePreview()
  const isToday = d.date === anchor
  const history = <div className="focus-day">
    <header><h2>{isToday ? (route === '拾光' ? '已完成的时段' : '今日专注') : formatDate(d.date)}</h2>
      <button onClick={() => navigate('logs')}>{route === '拾光' && isToday ? '历史记录' : duration(d.minutes) + ' · ' + d.focusLogs.length + ' 段'}<Icon name="chevron-right" size={15}/></button></header>
    <div className="day-breakdown">{d.focusLogs.map(log => <i key={log.id} style={{flex:log.duration}}/>)}</div>
    <FocusHistory/></div>
  return <div className={'focus-page focus-' + route}>
    <header className="subhead"><Tool icon="arrow-left" label="返回" onClick={back}/><h1>专注时钟</h1>
      <button className="date-tag" aria-label="选择日期" onClick={() => open('date')}><Icon name="calendar" size={17}/>{formatDate(d.date)}</button></header>
    {!isToday ? <><button className="go-today" onClick={() => setDate(anchor)}><Icon name="focus"/>{clock.active ? '返回正在计时的专注' : '回到今天开始专注'}<Icon name="arrow-right" size={16}/></button>{history}</> : <>
      {route === '竹笺' && <><Modes/><Timer/><SubjectPicker/></>}
      {route === '刻度' && <><SubjectPicker/><Timer/><Modes/></>}
      {route === '拾光' && <><div className="completed-spans"><span>今日已专注</span><strong>{duration(d.minutes)}</strong>
        <button onClick={() => navigate('logs')}>{d.focusLogs.length} 段记录<Icon name="chevron-right" size={15}/></button></div><SubjectPicker/><Modes/><Timer/></>}
      {clock.active && <div className="focus-note">{route === '刻度' && clock.startTime + ' 开始 · '}{modeNames[clock.mode]} · 已专注 {clock.minutes} 分 {clock.elapsed%60} 秒</div>}
      {history}
    </>}
  </div>
}
export function SubjectList() {
  const { db, clock, open } = usePreview()
  const study = useStudy()
  const d = day(db,anchor)
  const [title, setTitle] = useState('')
  const query = title.trim()
  function choose(item:Subject) { clock.setSubject(item); open(null) }
  const items:Subject[] = [...d.pending.map(task => ({title:task.title,taskId:task.id})),
    ...d.habits.map(habit => ({title:habit.title,habitId:habit.id}))]
  const matches = items.filter(item => item.title.toLowerCase().includes(query.toLowerCase()))
  const tasks = matches.filter(item=>!!item.taskId)
  const habits = matches.filter(item=>!!item.habitId)
  const selected = (item:Subject) => item.title === clock.subject.title && item.taskId === clock.subject.taskId && item.habitId === clock.subject.habitId
  const rows = (group:Subject[], kind:'任务'|'习惯') => <div className="subject-group">
    <h3>{!study&&<Icon name={kind==='任务'?'checklist':'leaf'}/>}{kind}<small>{group.length}</small></h3>
    <div className="subject-list">{group.map(item=><button key={item.habitId ?? item.taskId} className="subject-choice"
      aria-pressed={selected(item)} onClick={()=>choose(item)}>
      {study ? <>
        {item.habitId ? <HabitGlyph id={item.habitId}/> : <Glyph name="taskNote" size={29}/>}
        <span>{item.title}</span><Glyph name={selected(item)?'confirm':'next'} size={19}/>
      </> : <>
        <Icon name={kind==='任务'?'checklist':'leaf'}/><span>{item.title}</span><small>{kind}</small>
        {selected(item)?<Icon name="check"/>:<Icon name="chevron-right"/>}
      </>}
    </button>)}</div></div>
  return <div className="entry subjects"><form onSubmit={e => {
    e.preventDefault()
    if (query) choose(items.find(item => item.title === query) ?? {title:query})
  }}>
    <label>任务、习惯或自定义主题<input aria-label="自定义专注内容" value={title} maxLength={120} onChange={e => setTitle(e.target.value)}/></label>
    <button className="solid-small" disabled={!query}><Icon name="check"/>选用</button></form>
    {tasks.length>0&&rows(tasks,'任务')}{habits.length>0&&rows(habits,'习惯')}</div>
}
export function FinishFocus() {
  const { clock, edit, open } = usePreview()
  const study = useStudy()
  return <div className="entry finish-focus-sheet">
    {study && <div className="end-scene"><ObjectIcon kind="focus"/><strong>{clock.minutes ? clock.minutes+' 分钟' : clock.elapsed+' 秒'}</strong></div>}
    <h3>{clock.subject.title}</h3>
    <p>{clock.minutes ? formatDate(anchor) + ' · ' + clock.startTime + ' – ' + clock.endTime + (study ? '' : ' · ' + clock.minutes + ' 分钟') : '还未满 1 分钟，结束后不会新增专注记录。'}</p>
    <div className="form-actions">
      <Tool icon="arrow-left" className="outlined" label="返回时钟" onClick={() => open(null)}>返回时钟</Tool>
      <button className="primary" onClick={() => {
        const log = clock.finish()
        if (log) edit({type:'focus',log},log.date)
        else open(null)
      }}><Icon name="check"/>{clock.minutes ? '结束并记录' : '确认结束'}</button>
    </div>
  </div>
}
