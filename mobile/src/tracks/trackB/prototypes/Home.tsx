/** @jsxImportSource react */
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { anchor, day, demoTime, duration, eventsFor, formatDate, offset, qualityText, week, weekday, weekOf } from './model'
import { DateRow, ExportButton, Icon, Tool, usePreview, useSwipe, WeekStrip, type Page, type Panel } from './ui'
import { HabitRows, TaskRows } from './Tasks'
import { FocusHistory } from './Focus'
import { Still } from './Stills'

function Journal() {
  const { d, open, route } = usePreview()
  const text = stripMarkdownToPlainText(d.journal, { preserveLineBreaks: true })
  return <section className="daily-note">
    <header><h2>日记</h2>
      <Tool icon="edit" label={text ? '编辑日记' : '写日记'} onClick={() => open('journal')}>{text ? '编辑' : '写日记'}</Tool></header>
    {text && <button className="daily-note-body" aria-label="打开日记" onClick={() => open('journal')}>
      <span>{text}</span>
    </button>}
    {(text || d.mood || route === '竹笺') && <footer>{d.mood && <span><Icon name="smile" size={17}/>{d.mood}</span>}
      {text && <span>{d.stats.words} 字</span>}{route === '竹笺' && <button className="book-quick" onClick={() => open('quick')}><Icon name="plus" size={17}/>快记</button>}</footer>}
  </section>
}
function SectionTitle({ title, jump, hint }: { title: string; jump: Page; hint: string }) {
  const { navigate } = usePreview()
  return <header className="section-head"><h2>{title}</h2><button onClick={() => navigate(jump)}>{hint}<Icon name="chevron-right" size={16}/></button></header>
}
function TodayTasks() {
  const { d, navigate, open } = usePreview()
  return <section className="today-tasks">
    <SectionTitle title={d.date === anchor ? '今日任务' : '当日任务'} jump="tasks" hint={d.tasks.length ? '任务管理 · ' + d.stats.completion : '任务管理'}/>
    <TaskRows tasks={d.pending} compact empty={d.done ? '计划已全部完成' : '这一天还没有任务'}/>
    <div className="task-actions"><Tool icon="plus" label="添加今日计划" onClick={() => open('task')}>添加计划</Tool>
      <button onClick={() => navigate('tasks', offset(d.date, 1))}><Icon name="calendar" size={17}/>明日计划 {d.stats.tomorrow}</button></div>
  </section>
}
function Habits() {
  const { d } = usePreview()
  return <section><SectionTitle title="习惯打卡" jump="habits" hint={d.habits.length ? d.doneHabits + ' / ' + d.habits.length : '查看详情'}/><HabitRows/></section>
}
function HealthSummary() {
  const { d, open } = usePreview()
  return <section><SectionTitle title="健康记录" jump="health" hint="查看详情"/>
    <div className="health-ledger">
      <button onClick={() => open('meal')}><Still kind="meal"/>饮食<b>{d.dietRecords.length} 餐</b><Icon name="plus" size={17}/></button>
      <button onClick={() => open('water')}><Still kind="water"/>饮水<b>{d.water} / {d.goal} mL</b><Icon name="plus" size={17}/></button>
      <button onClick={() => open('sleep')}><Still kind="sleep"/>睡眠<b>{d.sleep && d.sleepMinutes !== undefined ? duration(d.sleepMinutes) + ' · ' + qualityText(d.sleep.quality) : d.napMinutes ? '午睡 ' + duration(d.napMinutes) : '未记录'}</b><Icon name="edit" size={17}/></button>
    </div>
  </section>
}
function Metrics() {
  const { d, navigate } = usePreview()
  return <div className="day-readings" aria-label="当日进度">
    <button onClick={() => navigate('tasks')}><span>完成计划</span><strong>{d.done}<small>{d.tasks.length ? ' / ' + d.tasks.length : ' 项'}</small></strong></button>
    <button onClick={() => navigate('habits')}><span>习惯打卡</span><strong>{d.doneHabits}<small>{d.habits.length ? ' / ' + d.habits.length : ' 项'}</small></strong></button>
    <button onClick={() => navigate(d.date === anchor ? 'focus' : 'logs')}><span>专注时长</span><strong>{d.minutes}<small> 分钟</small></strong></button>
  </div>
}
function NextAction() {
  const { d, clock, navigate, focus, route, open } = usePreview()
  const meter = route === '刻度'
  const available = d.pending.filter(t => t.status === 'todo')
  const scheduled = available.filter(t => t.startTime && t.startTime >= demoTime).sort((a,b) => a.startTime!.localeCompare(b.startTime!))
  const next = scheduled[0] ?? available[0]
  if (d.date !== anchor && !clock.active) return null
  if (!next && !clock.active) return <button className="all-clear" onClick={() => navigate('tasks')}>
    <Icon name="check-circle"/>{d.pending.length ? '查看待处理任务' : d.tasks.length ? '计划已完成 · 查看任务' : '安排今天的任务'}<Icon name="chevron-right"/>
  </button>
  const time = clock.active ? clock.complete ? '本轮结束' : clock.running ? '正在专注' : '已暂停' :
    next.startTime ? next.startTime + (next.endTime ? ' – ' + next.endTime : '') : '待安排时间'
  const title = clock.active ? clock.subject.title : next.title
  const label = clock.active ? clock.complete ? '核对时间' : clock.running ? '查看计时' : '继续专注' : meter ? '开始专注' : '进入专注'
  function enter() {
    if (!clock.active && !meter) { focus({ title, taskId:next.id }); return }
    if (!clock.running && !clock.complete) clock.toggle(clock.active ? undefined : { title, taskId:next.id })
    navigate('focus')
  }
  return <section className="next-work">
    <div><span className="next-time"><Icon name="clock" size={16}/>{clock.active ? d.date !== anchor && '今天 · ' : '下一项 · '}{time}</span>
      <button className="next-title" onClick={() => clock.active ? navigate('focus') : open('task', next.id)}>{title}<Icon name="chevron-right" size={16}/></button>
      <button className="next-start" onClick={enter} disabled={meter && !clock.valid}><Icon name={clock.running ? 'timer' : 'play'} size={17}/>{label}</button></div>
    {meter && <button className="mini-dial" data-long={clock.display.length > 5} aria-label="设置专注时钟" onClick={() => focus(clock.active ? undefined : { title, taskId:next.id })}>
      <strong>{clock.valid ? clock.display : '设置'}</strong><span>{clock.mode === 'pomodoro' ? '番茄钟' : clock.mode === 'custom' ? '倒计时' : '正计时'}</span></button>}
    {!meter && clock.active && <strong>{clock.display}</strong>}
  </section>
}
function BookHome() {
  const { d, open } = usePreview()
  return <div className="book-home">
    <header className="book-head">
      <div className="home-heading"><h1>每日总结</h1><ExportButton/></div>
      <button className="book-date" onClick={() => open('date')} aria-label="选择日期">
        <strong>{d.date.slice(-2)}</strong><span>{d.date.slice(0,4)} 年 {Number(d.date.slice(5,7))} 月<b>{weekday(d.date)} <Icon name="chevron-down" size={15}/></b></span>
      </button>
    </header>
    <div className="daily-body"><Journal/><Metrics/><NextAction/><TodayTasks/><Habits/><HealthSummary/>
      <section><SectionTitle title="专注记录" jump={d.date === anchor ? 'focus' : 'logs'} hint={duration(d.minutes)}/><FocusHistory/></section>
    </div>
  </div>
}
function MeterHome() {
  const { db, d, navigate, open, setDate } = usePreview()
  const dates = weekOf(d.date)
  const minutes = dates.map(date => date <= anchor ? day(db, date).minutes : 0)
  const peak = Math.max(1,...minutes)
  return <div className="meter-home">
    <header className="meter-head">
      <div className="home-heading"><h1>每日总结</h1><button onClick={() => open('date')} aria-label="选择日期">{formatDate(d.date)}<Icon name="chevron-down" size={14}/></button><ExportButton/></div>
      <WeekStrip/><NextAction/>
    </header>
    <div className="daily-body">
      <TodayTasks/>
      <section className="meter-week" aria-label="本周专注时长">
        <div><h2>专注时长</h2><button onClick={() => navigate(d.date === anchor ? 'focus' : 'logs')}><b>{d.minutes}</b> 分钟<Icon name="chevron-right" size={16}/></button>
          <button onClick={() => navigate('statistics')}>本周统计<Icon name="bar-chart" size={15}/></button></div>
        <div className="meter-chart">{minutes.map((value,index) => <button key={dates[index]} onClick={() => setDate(dates[index])} disabled={dates[index] > anchor}
          aria-label={dates[index] + '专注 ' + value + ' 分钟'} aria-pressed={dates[index] === d.date}>
          <span>{value || '–'}</span><i style={{ height: value ? Math.max(5,value / peak * 42) : 3 }}/>{week[index]}</button>)}</div>
      </section>
      <Habits/><HealthSummary/><Journal/>
    </div>
  </div>
}
function Timeline() {
  const { d, open } = usePreview()
  const events = eventsFor(d)
  return <div className="day-stream" aria-label="当天时间线">
    {events.map(item => <button key={item.id} onClick={() => open(item.kind === 'focus' ? 'log' : item.kind, item.id)}>
      <time>{item.time}</time><span className="stream-mark" data-kind={item.kind}>{item.kind === 'water' ? <i/> : <Still kind={item.kind} meal={d.dietRecords.find(m => m.id === item.id)?.type}/>}</span>
      <span className="stream-copy"><b>{item.title}</b><span>{item.detail}</span></span><Icon name="chevron-right" size={16}/>
    </button>)}
    {!events.length && <button className="empty" onClick={() => open('quick')}><Icon name="plus"/>添加这一天的第一条记录</button>}
  </div>
}
function ChronicleHome() {
  const { d, open, navigate, storySection: section, selectStorySection: select } = usePreview()
  const items: [Panel, string][] = [['meal','饮食'],['water','喝水'],['sleep','睡眠'],['quick','更多']]
  const sections = ['时间线', '任务', '习惯', '日记']
  return <div className="story-home">
    <header className="story-head">
      <div className="home-heading"><h1>每日总结</h1><ExportButton/></div><DateRow/>
      <div className="story-highlights"><button onClick={() => navigate(d.date === anchor ? 'focus' : 'logs')}><strong>{d.minutes}</strong>分钟专注<Icon name="chevron-right" size={15}/></button>
        <button onClick={() => open('water')}><strong>{d.water}</strong>mL 饮水<Icon name="chevron-right" size={15}/></button></div>
    </header>
    <div className="story-body">
      <div className="story-actions" aria-label="快记">{items.map(([panel,label]) => <button key={panel} onClick={() => open(panel)}>
        {panel === 'quick' ? <span><Icon name="plus"/></span> : <Still kind={panel as 'meal'|'sleep'|'water'}/>}{label}</button>)}</div>
      <div className="story-tabs" role="group" aria-label="每日总结内容">{sections.map((label,index) => <button key={label} aria-pressed={section === index} onClick={() => select(index)}>
        {label}{index === 1 && <small>{d.pending.length}</small>}{index === 2 && d.habits.length > 0 && <small>{d.doneHabits}/{d.habits.length}</small>}
      </button>)}</div>
      {section === 0 && <><Timeline/><button className="story-health" onClick={() => navigate('health')}><Icon name="heart"/>健康记录<Icon name="chevron-right" size={16}/></button></>}
      {section === 1 && <TodayTasks/>}{section === 2 && <Habits/>}{section === 3 && <Journal/>}
    </div>
  </div>
}
export function Home() {
  const { d, route, setDate } = usePreview()
  const swipe = useSwipe(delta => setDate(offset(d.date, delta)))
  return <div className="home-surface" {...swipe}>
    {route === '竹笺' ? <BookHome/> : route === '刻度' ? <MeterHome/> : <ChronicleHome/>}
  </div>
}
export function QuickDock() {
  const { route, open, edit, d } = usePreview()
  if (route === '刻度') return <div className="meter-tools" aria-label="首页快捷操作">
    <button onClick={() => open('meal')}><Icon name="utensils" size={18}/>饮食</button>
    <button onClick={() => open('sleep')}><Icon name="moon" size={17}/>睡眠</button>
    <button onClick={() => open('water')}><Icon name="drop" size={17}/>喝水</button>
    <button onClick={() => edit({type:'water',amount:200})} aria-label="快速喝水 200 mL" title={'已喝 ' + d.water + ' mL'}><Icon name="plus" size={17}/>200 mL</button>
  </div>
  return null
}
