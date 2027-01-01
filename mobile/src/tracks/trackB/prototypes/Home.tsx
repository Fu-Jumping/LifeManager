/** @jsxImportSource react */
import { useState } from 'react'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { Glass, Landscape } from './art'
import { anchor, day, duration, eventsFor, formatDate, offset, qualityText, weekday, weekOf } from './model'
import { DateRow, ExportButton, Heading, Icon, Tool, usePreview, useSwipe, WeekStrip, type IconName } from './ui'
import { HabitRows, TaskRows } from './Tasks'
import { FocusHistory } from './Focus'

function Journal() {
  const { d, open } = usePreview()
  return <section className="journal">
    <div className="journal-title"><h2>{d.date === anchor ? '今日记录' : '当日记录'}</h2>
      {d.mood && <span><Icon name="smile" size={17}/>{d.mood}</span>}
      <Tool icon="edit" label="编辑日记" onClick={() => open('journal')}>{d.journal ? '编辑' : '写日记'}</Tool>
    </div>
    <button className="prose" aria-label="打开日记" onClick={() => open('journal')}>
      {stripMarkdownToPlainText(d.journal, { preserveLineBreaks: true }) || '写下这一天…'}
    </button>
  </section>
}
function TodayTasks() {
  const { d, navigate, open } = usePreview()
  return <section className="today-tasks"><Heading action={() => navigate('tasks')} hint="任务管理">
    {d.date === anchor ? '今日任务' : '当日任务'}</Heading>
    <TaskRows tasks={d.pending} compact empty={d.done ? '当天的任务都完成了' : '这一天没有任务'}/>
    <div className="task-tools">
      <Tool icon="plus" label="添加计划" onClick={() => open('task')}>添加计划</Tool>
      <button onClick={() => navigate('tasks', offset(d.date, 1))}><Icon name="calendar" size={16}/>明日计划 {d.stats.tomorrow}</button>
    </div>
  </section>
}
function Habits() {
  const { d, navigate } = usePreview()
  return <section><Heading action={() => navigate('habits')} hint={d.doneHabits + ' / ' + d.habits.length}>习惯打卡</Heading>
    <HabitRows/></section>
}
function Health() {
  const { d, navigate, open } = usePreview()
  return <section><Heading action={() => navigate('health')} hint="查看全部">健康记录</Heading>
    <div className="health-short">
      <button onClick={() => open('meal')}><Icon name="utensils"/>饮食快记<b>{d.dietRecords.length} 餐</b><Icon name="plus" size={17}/></button>
      <button onClick={() => open('water')}><Icon name="drop"/>喝水<b>{d.water} / {d.goal} mL</b><Icon name="plus" size={17}/></button>
      <button onClick={() => open('sleep')}><Icon name="moon"/>昨夜睡眠<b>{d.sleep ? duration(d.sleepMinutes ?? 0) + ' · ' + qualityText(d.sleep.quality) : '未记录'}</b><Icon name="edit" size={17}/></button>
    </div></section>
}
function Focus() {
  const { d, navigate } = usePreview()
  return <section><Heading action={() => navigate('focus')} hint={duration(d.minutes)}>{d.date === anchor ? '今日专注' : '当日专注'}</Heading>
    <FocusHistory/></section>
}
function PaperHome() {
  const { d, navigate, open } = usePreview()
  return <>
    <header className="paper-cover">
      <Landscape/>
      <div className="hero-title"><h1>每日总结</h1><ExportButton/></div>
      <button className="almanac" aria-label="选择日期" onClick={() => open('date')}>
        <span className="day-number">{d.date.slice(-2)}</span>
        <span className="month">{d.date.slice(0, 4)} 年 {Number(d.date.slice(5, 7))} 月<br/><b>{weekday(d.date)}</b><Icon name="chevron-down" size={14}/></span>
        {d.date.endsWith('01-01') && <span className="seal">元旦</span>}
      </button>
    </header>
    <div className="paper-metrics">
      <button onClick={() => navigate('focus')}><span><Icon name="focus" size={16}/>专注时长</span><strong>{d.minutes}<small> 分钟</small></strong></button>
      <button onClick={() => navigate('tasks')}><span><Icon name="check-circle" size={16}/>完成计划</span><strong>{d.done}<em> / {d.tasks.length}</em></strong></button>
      <button onClick={() => navigate('habits')}><span><Icon name="leaf" size={17}/>习惯打卡</span><strong>{d.doneHabits}<em> / {d.habits.length}</em></strong></button>
    </div>
    <div className="flow paper-flow"><Journal/><TodayTasks/><Habits/><Health/><Focus/></div>
  </>
}
function MeterHome() {
  const { db, d, open, navigate, focus, clock } = usePreview()
  const next = d.pending.find(t => t.startTime && t.status === 'todo') ?? d.pending.find(t => t.status === 'todo')
  const dates = weekOf(d.date)
  const minutes = dates.map(date => day(db, date).minutes)
  const peak = Math.max(1, ...minutes)
  return <>
    <header className="meter-cover">
      <div className="hero-title"><h1>每日总结</h1>
        <button className="month-jump" aria-label="选择日期" onClick={() => open('date')}>{Number(d.date.slice(5,7))}月<Icon name="chevron-down" size={15}/></button>
        <ExportButton/></div>
      <WeekStrip/>
      <div className="instrument">
        <button className="total-focus" onClick={() => navigate('focus')}>
          <span>{d.date === anchor ? '今日专注' : '当日专注'}<Icon name="chevron-right" size={14}/></span>
          <strong>{d.minutes}<small> 分钟</small></strong>
        </button>
        <button className="trend" aria-label="本周专注详情" onClick={() => navigate('statistics')}>
          {minutes.map((n, i) => <i key={i} data-active={dates[i] === d.date}
            title={formatDate(dates[i]) + ' · ' + n + ' 分钟'} style={{ height: n ? (n / peak * 100) + '%' : '3px' }}/>)}</button>
      </div>
      <div className="meter-summary">
        <button onClick={() => navigate('tasks')}>计划 <b>{d.stats.completion}</b><Icon name="chevron-right" size={14}/></button>
        <button onClick={() => navigate('habits')}>习惯 <b>{d.doneHabits}/{d.habits.length}</b><Icon name="chevron-right" size={14}/></button>
        <button onClick={() => open('water')}>饮水 <b>{d.water} <small>mL</small></b><Icon name="chevron-right" size={14}/></button>
      </div>
    </header>
    <div className="flow meter-flow">
      {(clock.active || (next && d.date === anchor)) && <button className="next-up" onClick={() => focus(next ? { title: next.title, taskId: next.id } : undefined)}>
        <span><small>{clock.active ? (clock.running ? '专注中 ' : '返回计时 ') + clock.display : '下一项' + (next?.startTime ? '　' + next.startTime + (next.endTime ? ' – ' + next.endTime : '') : '')}</small>
          <strong>{clock.active ? clock.subject.title : next?.title}</strong></span>
        <i><Icon name={clock.active ? 'timer' : 'play'} size={20}/></i></button>}
      <TodayTasks/><Habits/><Journal/><Health/><Focus/>
    </div>
  </>
}
const symbols: Record<string,IconName> = { water: 'drop', meal: 'utensils', sleep: 'moon', focus: 'focus' }
export function Timeline() {
  const { d, navigate, open } = usePreview()
  const events = eventsFor(d)
  return <div className="timeline">
    {events.map(item => <button className={'event ' + item.kind} key={item.id}
      onClick={() => item.kind === 'focus' ? navigate('focus') : open(item.kind, item.id)}>
      <time>{item.time}</time><span><Icon name={symbols[item.kind]} size={19}/></span>
      <div><b>{item.title}</b><p>{item.detail}</p></div><Icon name="chevron-right" size={16}/>
    </button>)}
    {!events.length && <button className="outlined" onClick={() => open('quick')}><Icon name="plus"/>添加记录</button>}
  </div>
}
function StoryHome() {
  const { d, open, edit, navigate } = usePreview()
  const [section, select] = useState(0)
  const sections = ['时间线', '任务', '习惯', '日记']
  return <>
    <header className="story-cover"><div className="hero-title"><h1>每日总结</h1><ExportButton/></div>
      <DateRow/>
      <button aria-label="查看饮水记录" className="glass-scene" onClick={() => open('water')}><Glass ratio={d.water/d.goal}/></button>
      <button className="story-water" onClick={() => open('water')}>
        <span>饮水<Icon name="chevron-right" size={14}/></span><strong>{d.water}<small> / {d.goal} mL</small></strong>
      </button>
      <button className="add-drink" onClick={() => edit({ type:'water', amount:200 })}><Icon name="plus" size={17}/>200 mL</button>
    </header>
    <div className="story-quick">
      <button onClick={() => open('meal')}><Icon name="utensils"/>饮食快记</button>
      <button onClick={() => open('sleep')}><Icon name="moon"/>睡眠</button>
      <button onClick={() => navigate('focus')}><Icon name="focus"/>专注 {d.minutes}′</button>
    </div>
    <section className="story-body">
      <div className="story-tabs">{sections.map((tab, i) => <button key={i} aria-pressed={section === i}
        onClick={() => select(i)}>{tab}{(i === 1 || i === 2) && <small>{i === 1 ? d.pending.length : d.doneHabits+'/'+d.habits.length}</small>}</button>)}</div>
      {section === 0 && <Timeline/>}
      {section === 1 && <TodayTasks/>}{section === 2 && <Habits/>}{section === 3 && <Journal/>}
    </section>
  </>
}
export function Home() {
  const { d, route, setDate } = usePreview()
  const swipe = useSwipe(delta => setDate(offset(d.date, delta)))
  return <div className="home" {...swipe}>
    {route === '竹笺' ? <PaperHome/> : route === '刻度' ? <MeterHome/> : <StoryHome/>}
  </div>
}
export function QuickDock() {
  const { route, open, edit } = usePreview()
  if (route === '竹笺') return <Tool icon="edit" label="快记" className="floating" onClick={() => open('quick')}>快记</Tool>
  if (route === '刻度') return <div className="dock">
    <button onClick={() => open('meal')}><Icon name="utensils"/>饮食</button>
    <button onClick={() => edit({ type:'water', amount:200 })}><Icon name="drop"/>+200 mL</button>
    <button onClick={() => open('sleep')}><Icon name="moon"/>睡眠</button>
  </div>
  return null
}
