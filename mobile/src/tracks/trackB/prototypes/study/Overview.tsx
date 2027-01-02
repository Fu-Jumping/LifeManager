/** @jsxImportSource react */
import { Icon, Tool, usePreview, type Page, type IconName } from '../ui'
import { anchor, duration, eventsFor, meals } from '../model'
import { TaskRows, HabitRows } from '../Tasks'
import { ObjectIcon } from './Samples'
import { useStudy } from './study'

const more:[string, Page,IconName][]=[['周历与课表','calendar','calendar'],['项目陪跑','projects','leaf'],['笔记库','notebook','book'],['数据统计','statistics','bar-chart']]
export function MoreLinks(){
  const { navigate }=usePreview()
  return <div className="more-links">{more.map(([label,page,icon])=><button key={page} onClick={()=>navigate(page)}><Icon name={icon}/>{label}</button>)}</div>
}
export function Overview(){
  const { d,navigate,open }=usePreview()
  const tasksFirst=useStudy()?.variant==='tasks'
  const latest=d.dietRecords.slice().sort((a,b)=>b.time.localeCompare(a.time))[0]
  const events=eventsFor(d)
  return <div className="overview">
    <section className="today-tasks"><div className="overview-title">
      <button onClick={()=>navigate('tasks')} aria-label="查看当日任务">{d.date===anchor?'今日任务':'当日任务'} <span>{d.done} / {d.tasks.length}</span><Icon name="chevron-right" size={17}/></button>
      {tasksFirst && <Tool icon="search" label="搜索记录" onClick={()=>navigate('search')}>搜索</Tool>}
    </div>
    <TaskRows compact tasks={[...d.pending,...d.tasks.filter(t=>t.status==='completed')].slice(0,3)} empty="暂无任务"/>
    {d.tasks.length>3 && <button className="see-tasks" onClick={()=>navigate('tasks')}>查看全部 {d.tasks.length} 项<Icon name="chevron-right" size={16}/></button>}
    </section>
    <section className="today-habits"><div className="overview-title"><button aria-label="习惯打卡" onClick={()=>navigate('habits')}>习惯打卡 <span>{d.doneHabits} / {d.habits.length}</span><Icon name="chevron-right" size={17}/></button></div><HabitRows/></section>
    <section className="today-health"><button aria-label="饮食与饮水" onClick={()=>navigate('meals')}><ObjectIcon kind="meal"/>
      <span><b>饮食与饮水</b><small>{latest?meals[latest.type]+' · '+latest.name:'暂无饮食记录'}</small></span><Icon name="chevron-right" size={19}/></button>
      <button aria-label="饮水明细" onClick={()=>open('water')}><ObjectIcon kind="water"/><span><b>{d.water} <small>/ {d.goal} mL</small></b><progress value={d.water} max={d.goal}/></span><Icon name="plus"/></button>
    </section>
    <div className="today-pair"><button aria-label="睡眠记录" onClick={()=>navigate('sleep')}><ObjectIcon kind="sleep"/>睡眠记录<b>{d.sleepMinutes||d.napMinutes? duration((d.sleepMinutes??0)+d.napMinutes):'未记录'}</b></button>
      <button aria-label="专注记录" onClick={()=>navigate('logs')}><ObjectIcon kind="focus"/>专注记录<b>{duration(d.minutes)}</b></button></div>
    {tasksFirst && <MoreLinks/>}
    {!!events.length && <section className="day-events"><h2>时间线</h2>{events.map(e=><button key={e.kind+e.id} data-kind={e.kind}
      onClick={()=>open(e.kind==='focus'?'log':e.kind,e.id)}><time>{e.time}</time><i/><span><b>{e.title}</b><small>{e.detail}</small></span><Icon name="chevron-right" size={16}/></button>)}</section>}
  </div>
}
