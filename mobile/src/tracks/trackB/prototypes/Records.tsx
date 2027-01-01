/** @jsxImportSource react */
import { useEffect, useState } from 'react'
import { getQuadrantLabel, getSceneLabel, getStatusLabel, type Task } from '@/shared/desktopCore'
import { duration, meals } from './model'
import { DateRow, Heading, Icon, SubHeader, Tool, usePreview, type IconName, type Page } from './ui'
import { EntrySwitcher } from './Sheets'

export function TaskRows({ tasks, compact = false }: { tasks: Task[]; compact?: boolean }) {
  const { edit, route } = usePreview()
  if (!tasks.length) return <p className="empty">暂无任务</p>
  return <div className={'task-list' + (compact ? ' compact' : '')}>{tasks.map(task => {
    const done = task.status === 'completed'
    const blocked = task.status === 'blocked'
    const detail = task.startTime || (blocked ? getStatusLabel(task.status) : task.occurrenceMeta ? '每天' : getSceneLabel(task.scene))
    return <button className="check-row" key={task.id} aria-pressed={done} onClick={() => edit({ type: 'task', task })}>
      <span className="check">{done && <Icon name="check" size={16}/>}</span>
      <span className="task-title">{task.title}{!compact && <small>{getSceneLabel(task.scene)} · {getQuadrantLabel(task.quadrant)}</small>}</span>
      {(!compact || route === '刻度') && <time className={blocked ? 'blocked' : ''}>{detail}</time>}
    </button>
  })}</div>
}
export function HabitRows() {
  const { d, edit } = usePreview()
  return <div className="habit-list">{d.habits.map(h => <button key={h.id} aria-pressed={d.checked(h)}
    className="check-row" onClick={() => edit({ type: 'habit', habit: h })}>
    <Icon name={h.type === 'boolean' ? 'drop' : h.timeOfDay === 'evening' && h.goal === 30 ? 'bolt' : 'book'} size={20}/>
    <span>{h.title}<small>{h.goal}{h.unit}</small></span>
    <span className="check"><Icon name={d.checked(h) ? 'check' : 'plus'} size={17}/></span>
  </button>)}</div>
}
function TasksPage() {
  const { matrix, switchMatrix, d } = usePreview()
  const quadrants = ['q1','q2','q3','q4'] as const
  return <><SubHeader title="任务管理"/><div className="content tasks">
    <div className="segment"><button aria-pressed={!matrix} onClick={() => switchMatrix(false)}><Icon name="checklist"/>清单</button>
      <button aria-pressed={matrix} onClick={() => switchMatrix(true)}><Icon name="grid" size={18}/>四象限</button></div>
    {!matrix ? <><Heading>任务清单 <small>{d.stats.completion}</small></Heading><TaskRows tasks={d.tasks}/></> :
      <div className="matrix">{quadrants.map(q => <section key={q} className={q}>
        <h3>{getQuadrantLabel(q)}</h3><TaskRows compact tasks={d.tasks.filter(task => task.quadrant === q)}/>
      </section>)}</div>}
    {!!d.projects.length && <section className="projects"><h2>进度项目</h2>{d.projects.map(item =>
      <div key={item.id}><p>{item.title}</p><progress max={item.progressConfig.total} value={item.progressConfig.currentCount ?? 0}/>
        <small>{item.progressConfig.currentCount} / {item.progressConfig.total} {item.progressConfig.unit}</small></div>)}</section>}
  </div></>
}
function RecordHub() {
  const { d, route, open, navigate } = usePreview()
  const links: [Page | 'journal', IconName, string, string][] = [
    ['health', 'heart', '健康记录', d.dietRecords.length + ' 餐 · ' + d.water + ' mL'],
    ['tasks', 'checklist', '任务管理', d.pending.length + ' 项待办'],
    ['habits', 'leaf', '习惯打卡', d.doneHabits + ' / ' + d.habits.length],
    ['journal', 'book', '日记库', d.stats.words + ' 字'],
    ['focus', 'focus', '专注时钟', d.minutes + ' 分钟'],
  ]
  return <div className="content hub">
    <header className="simple-title"><h1>记录</h1><DateRow short/></header>
    {route === '竹笺' && <div className="hub-art"><Tool icon="edit" label="快记" className="primary" onClick={() => open('quick')}>快记</Tool></div>}
    {route === '刻度' && <EntrySwitcher initial="water"/>}
    <div className="hub-list">{links.map(([key, icon, label, note]) =>
      <button key={key} onClick={() => key === 'journal' ? open(key) : navigate(key)}>
        <span><Icon name={icon} size={23}/></span>{label}<small>{note}</small><Icon name="chevron-right" size={17}/>
      </button>)}</div>
    {route === '拾光' && <EntrySwitcher initial="meal"/>}
  </div>
}
function HealthPage() {
  const { d, route, edit, open } = usePreview()
  const sleep = d.sleep
  const intakes = d.waterRecord?.intakes.filter(i => !i.deletedAt) ?? []
  return <><SubHeader title="健康记录"/><div className="content health flow">
    <section className="water-block"><Heading action={() => open('water')} hint={d.water + ' / ' + d.goal + ' mL'}>饮水</Heading>
      <div className="cups" aria-label="饮水目标进度">{Array.from({length: 10}, (_, i) =>
        <IconCup key={i} level={Math.min(1, Math.max(0, d.water / d.goal * 10 - i))}/>)}</div>
      <button className="primary" onClick={() => edit({ type:'water', amount: 200 })}><Icon name="plus"/>喝水 200 mL</button>
      {!!intakes.length && <div className="intakes">{intakes.map(i => <span key={i.intakeId}>{i.time} · {i.amount} mL</span>)}</div>}
    </section>
    <section><Heading action={() => open('meal')} hint="饮食快记">饮食</Heading>
      {d.dietRecords.length ? d.dietRecords.map(m => <div className="log" key={m.id}><span>{m.time} {meals[m.type]}</span>{m.name}</div>) : <p className="empty">还没有饮食记录</p>}
    </section>
    <section><Heading action={() => open('sleep')} hint="睡眠记录">昨夜睡眠</Heading>
      <button className="sleep-brief" onClick={() => open('sleep')}><Icon name="moon"/>
        {sleep ? <>{sleep.bedTime} – {sleep.wakeTime}<b>{duration(sleep.duration)}</b></> : '记录睡眠'}</button>
      {sleep && <p className="quality">睡眠质量 {sleep.quality} / 5</p>}
    </section>
    {route === '竹笺' && <Tool icon="edit" label="快记" className="outlined" onClick={() => open('quick')}>快记</Tool>}
  </div></>
}
export function IconCup({ level }: { level: number }) {
  return <svg className={level > 0 ? 'cup filled' : 'cup'} viewBox="0 0 22 28" aria-hidden="true"><path d="M2 3h18l-2 21q0 1-1 1H5q-1 0-1-1z" stroke="currentColor" strokeWidth="1.6" fill="none"/>
    {level > 0 && <path d={'M5.8 23L' + (5.8-level*1.7) + ' ' + (23-level*18) + 'q4-2 7 0t' + (3.4+level*3.4) + ' 0L16.2 23Z'} fill="currentColor"/>}</svg>
}
function FocusPage() {
  const { d } = usePreview()
  const [remaining, setRemaining] = useState(1500)
  const [running, run] = useState(false)
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setRemaining(n => Math.max(0, n - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  const digits = (n: number) => String(n).padStart(2, '0')
  function reset() { run(false); setRemaining(1500) }
  return <div className="content focus-page"><h1>专注时钟</h1>
    <div className="timer">{digits(Math.floor(remaining / 60))}:{digits(remaining % 60)}</div>
    <div className="timer-buttons"><button className="primary" onClick={() => remaining ? run(!running) : reset()}>
      <Icon name={running && remaining ? 'pause' : 'play'}/>{!remaining ? '完成' : running ? '暂停' : remaining < 1500 ? '继续' : '开始专注'}</button>
      <Tool icon="refresh" label="重置时钟" onClick={reset}/></div>
    <Heading>专注记录 <small>{d.minutes} 分钟</small></Heading>
    {d.focusLogs.map(log => <div className="log" key={log.id}><span>{log.startTime} – {log.endTime}</span>{log.tag}</div>)}
  </div>
}
function Assistant() {
  const { d } = usePreview()
  const [topic, setTopic] = useState(0)
  const answers = [
    '这一天有 ' + d.focusLogs.length + ' 段专注，共 ' + d.minutes + ' 分钟。已完成 ' + d.doneHabits + ' 项习惯。',
    d.pending.length ? d.pending.map(t => t.title).join('、') + '。' : '当天没有未完成的任务。',
    '已喝水 ' + d.water + ' mL。' + (d.water >= d.goal ? '已达到饮水目标。' : '离目标还差 ' + (d.goal - d.water) + ' mL。'),
  ]
  return <div className="content assistant"><h1>AI 助手</h1><DateRow/><div className="reply"><Icon name="sparkle" size={32}/><small>演示回答</small>
    <p aria-live="polite">{answers[topic]}</p></div>
    {['总结这一天','还有哪些任务？','喝了多少水？'].map((label, i) => <button className="outlined" key={i} aria-pressed={i === topic} onClick={() => setTopic(i)}>
      {label}<Icon name="arrow-up" size={17}/></button>)}</div>
}
function Mine() {
  const { d, db, dark, open, theme } = usePreview()
  return <div className="content mine"><h1>我的</h1><div className="profile"><span>{d.username[0]}</span>
    <h2>{d.username}</h2><p>{db.settings?.general.signature}</p></div>
    <Tool icon={dark ? 'sun' : 'moon'} label="切换外观" className="outlined" onClick={theme}>{dark ? '浅色' : '深色'}模式</Tool>
    <Tool icon="refresh" label="重置演示记录" className="outlined" onClick={() => open('reset')}>重置演示记录</Tool></div>
}
export function Records() {
  const { page } = usePreview()
  switch (page) {
    case 'tasks': return <TasksPage/>
    case 'health': return <HealthPage/>
    case 'habits': return <><SubHeader title="习惯打卡"/><div className="content"><DateRow/><HabitRows/></div></>
    case 'hub': return <RecordHub/>
    case 'focus': return <FocusPage/>
    case 'ai': return <Assistant/>
    case 'mine': return <Mine/>
  }
  return null
}
