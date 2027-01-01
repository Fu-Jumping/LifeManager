/** @jsxImportSource react */
import { useState } from 'react'
import { Landscape, StillLife } from './art'
import { anchor, dates, duration, eventsFor, week, weekday } from './model'
import { DateRow, ExportButton, Heading, Icon, Tool, usePreview, useSwipe, type IconName } from './ui'
import { HabitRows, TaskRows } from './Records'

function Title() {
  return <div className="hero-title"><h1>每日总结</h1><ExportButton/></div>
}
function Journal() {
  const { d, open } = usePreview()
  return <section className="journal">
    <div className="journal-title"><h2>{d.date === anchor ? '今日记录' : '日记'}</h2>
      {d.mood && <span><Icon name="smile" size={17}/>{d.mood}</span>}
      <Tool icon="edit" label="编辑日记" onClick={() => open('journal')}/>
    </div>
    <button className="prose" aria-label="打开日记" onClick={() => open('journal')}>{d.journal || '写下这一天…'}</button>
  </section>
}
function Tasks() {
  const { d, navigate } = usePreview()
  return <section className="today-tasks"><Heading action={() => navigate('tasks')} hint="任务管理">
    {d.date === anchor ? '今日任务' : '任务清单'}</Heading>
    <TaskRows tasks={[...d.pending, ...d.tasks.filter(t => t.status === 'completed')]} compact/>
  </section>
}
function Habits() {
  const { d, navigate } = usePreview()
  return <section><Heading action={() => navigate('habits')} hint={d.doneHabits + ' / ' + d.habits.length}>习惯打卡</Heading>
    <HabitRows/></section>
}
function Focus() {
  const { d, navigate } = usePreview()
  return <section><Heading action={() => navigate('focus')} hint={duration(d.minutes)}>专注时钟</Heading>
    {d.focusLogs.map(log => <div className="log" key={log.id}><span>{log.startTime} – {log.endTime}</span>{log.tag}</div>)}
  </section>
}
function Health() {
  const { d, navigate, open } = usePreview()
  return <section><Heading action={() => navigate('health')}>健康记录</Heading>
    <div className="wellness">
      <button onClick={() => open('meal')}><Icon name="utensils"/>饮食 {d.dietRecords.length} 餐</button>
      <button onClick={() => open('water')}><Icon name="drop"/>{d.water} mL</button>
      <button onClick={() => open('sleep')}><Icon name="moon"/>{d.sleep ? duration(d.sleep.duration) : '睡眠'}</button>
    </div></section>
}
function PaperHome() {
  const { d, navigate } = usePreview()
  return <>
    <header className="cover"><Landscape/><Title/><DateRow/></header>
    <div className="paper-metrics">
      <button onClick={() => navigate('focus')}><span><Icon name="focus" size={17}/>专注</span><strong>{d.minutes}<small> 分钟</small></strong></button>
      <button onClick={() => navigate('tasks')}><span><Icon name="check-circle" size={17}/>任务</span><strong>{d.stats.completion}</strong></button>
      <button onClick={() => navigate('habits')}><span><Icon name="leaf" size={17}/>习惯</span><strong>{d.doneHabits}/{d.habits.length}</strong></button>
    </div>
    <div className="flow"><Journal/><Tasks/><Habits/><Health/><Focus/></div>
  </>
}
function Measure({label,value,current,total}: {label:string;value:string;current:number;total:number}) {
  return <button className="measure-line">
    <span>{label}</span><progress aria-label={label+'进度'} max={total || 1} value={Math.min(current,total || 1)}/><b>{value}</b>
  </button>
}
function MeterHome() {
  const { d, setDate, navigate } = usePreview()
  const [done, total] = d.stats.completion.split('/').map(Number)
  return <>
    <header className="cover">
      <Title/>
      <div className="week">{dates.map((date,i) => <button key={date} aria-label={date} aria-pressed={d.date === date}
        onClick={() => setDate(date)}><span>{week[i]}</span>{Number(date.slice(-2))}</button>)}</div>
      <div className="progress">
        <div className="lead-measure"><small>今日专注</small><b>{d.minutes}<span> 分钟</span></b>
          <button onClick={() => navigate('focus')}><Icon name="clock" size={16}/>{d.focusLogs.length} 段记录<Icon name="arrow-right" size={14}/></button></div>
        <div className="readings">
          <Measure label="任务" value={d.stats.completion} current={done} total={total}/>
          <Measure label="习惯" value={d.doneHabits+'/'+d.habits.length} current={d.doneHabits} total={d.habits.length}/>
          <Measure label="饮水" value={d.water+' mL'} current={d.water} total={d.goal}/>
        </div>
      </div>
    </header>
    <div className="flow"><Tasks/>
      <button className="focus-bar" onClick={() => navigate('focus')}><Icon name="focus"/>专注时钟
        <b>{d.minutes} 分钟</b><Icon name="play" size={19}/></button>
      <Habits/><Journal/><Health/><Focus/>
    </div>
  </>
}
const symbols: Record<string,IconName> = { water: 'drop', meal: 'utensils', sleep: 'moon', focus: 'focus' }
export function Timeline() {
  const { d, navigate, open } = usePreview()
  const events = eventsFor(d)
  return <div className="timeline">
    {events.slice().reverse().map((item, i) => <button className={'event ' + item.kind} key={i}
      onClick={() => item.kind === 'focus' ? navigate('focus') : open(item.kind)}>
      <time>{item.time}</time><span><Icon name={symbols[item.kind]} size={19}/></span>
      <div><b>{item.title}</b><p>{item.detail}</p></div><Icon name="chevron-right" size={15}/>
    </button>)}
    {!events.length && <button className="outlined" onClick={() => navigate('hub')}><Icon name="plus"/>添加记录</button>}
  </div>
}
function StoryHome() {
  const { d, open, setDate, navigate } = usePreview()
  const index = dates.indexOf(d.date)
  const [section, select] = useState(0)
  const sections = [d.date === anchor ? '今日记录' : '当日记录', '任务', '习惯', '日记']
  return <>
    <header className="cover"><Title/><StillLife/>
      <button className="story-date" onClick={() => open('date')} aria-label="选择日期">
        <strong>{d.date.slice(-2)}</strong><span>{Number(d.date.slice(5,7))}月 <Icon name="chevron-down" size={15}/><br/>{weekday(d.date)}</span>
      </button>
      <div className="pager"><Tool icon="chevron-left" label="前一天" disabled={!index} onClick={() => setDate(dates[index-1])}/>
        <Tool icon="chevron-right" label="后一天" disabled={index === dates.length - 1} onClick={() => setDate(dates[index+1])}/></div>
    </header>
    <section className="story-body">
      <div className="story-tabs">{sections.map((tab, i) => <button key={i} aria-pressed={section === i}
        onClick={() => select(i)}>{tab}</button>)}</div>
      {section === 0 && <><div className="story-totals">
        <button onClick={() => navigate('focus')}><Icon name="focus" size={18}/>专注 {d.minutes} 分钟</button>
        <button onClick={() => open('water')}><Icon name="drop" size={18}/>饮水 {d.water} mL</button>
      </div><Timeline/></>}
      {section === 1 && <Tasks/>}{section === 2 && <Habits/>}{section === 3 && <Journal/>}
    </section>
  </>
}
export function Home() {
  const { d, route, setDate } = usePreview()
  const swipe = useSwipe(delta => {
    const date = dates[dates.indexOf(d.date) + delta]
    if (date) setDate(date)
  })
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
