/** @jsxImportSource react */
import { getQuadrantLabel, getSceneLabel, getStatusLabel, isProjectTask, type DBData,type Task, type TaskQuadrant } from '@/shared/desktopCore'
import { anchor, day, formatDate, type Day } from '../model'
import { Icon, Tool, usePreview } from '../ui'
import { ObjectIcon } from './Samples'
import { useStudy } from './study'

// A repeating task has one representative occurrence, never an unbounded series of copies.
export function managedTasks(db:DBData, today:Day) {
  return db.tasks.filter(t=>!t.deletedAt&&!isProjectTask(t)).map(t=>{
    if(t.dateMode!=='recurring') return t
    const occurrence=(d:Day)=>d.tasks.find(r=>r.occurrenceMeta?.taskId===t.id || r.id===t.id)
    return occurrence(today)??occurrence(day(db,t.planDate??t.startDate??anchor))??t
  })
}
const groups:TaskQuadrant[]=['q1','q2','q3','q4']
function TaskLine({task,all}:{task:Task;all:boolean}) {
  const { d,edit,open }=usePreview()
  const completed=task.status==='completed'
  const date=all?(task.occurrenceMeta?.occurrenceDate??task.planDate??task.startDate??anchor):d.date
  const when=(date===anchor?'今天':formatDate(date))+(task.startTime?' '+task.startTime:'')
  return <div className="plan-row" data-complete={completed} data-q={task.quadrant}>
    <button className="plan-toggle" aria-pressed={completed} aria-label={(completed?'取消完成 ':'完成 ')+task.title} onClick={()=>edit({type:'task',task},date)}>
      <i>{completed&&<Icon name="check" size={17}/>}</i></button>
    <button className="plan-detail" aria-label={'编辑任务 '+task.title} onClick={()=>open('task',task.id,date)}>
      <b>{task.title}</b><small>{task.occurrenceMeta&&<Icon name="repeat" size={16}/>}{when} · {getSceneLabel(task.scene)}{task.status!=='todo'&&!completed&&<em>{getStatusLabel(task.status)}</em>}</small>
    </button>
  </div>
}
export function Planner(){
  const { page,d,db,open,back,setDate,matrix,switchMatrix }=usePreview()
  const { planner,plan }=useStudy()!
  const {all,pending,quadrant}=planner
  const tasks=all?managedTasks(db,day(db,anchor)):d.tasks
  const todo=tasks.filter(t=>t.status!=='completed')
  const sorted=[...todo,...(pending?[]:tasks.filter(t=>t.status==='completed'))]
  const shown=matrix?sorted.filter(t=>(t.quadrant??'someday')===quadrant):sorted
  const dated=!all && d.date!==anchor
  return <div className="planner">
    <header>{page!=='hub'&&<Tool label="返回" icon="arrow-left" onClick={back}/>}
      <div className="plan-scope" role="group" aria-label="任务范围">
        <button aria-label="全部任务" aria-pressed={all} onClick={()=>plan({...planner,all:true})}>全部任务</button>
        <button aria-label="今日任务" aria-pressed={!all&&!dated} onClick={()=>setDate(anchor)}>今天</button>
        <button aria-label="选择日期" aria-pressed={dated} onClick={()=>open('date')}>
          {dated ? <time dateTime={d.date}>{Number(d.date.slice(5,7))}/{Number(d.date.slice(-2))}</time> : <Icon name="calendar"/>}
        </button>
      </div>
      <Tool className="plan-add" label="新建任务" icon="plus" onClick={()=>open('task',matrix?quadrant:undefined,all?anchor:d.date)}><span>新建</span></Tool>
    </header>
    <section className="plan-hero"><div><strong>{todo.length}</strong>项待完成<p>{dated&&formatDate(d.date)+' · '}已完成 {tasks.length-todo.length} / {tasks.length}</p></div>
      <ObjectIcon kind="task"/>
    </section>
    <div className="plan-options"><div>{[false,true].map(value=><button key={String(value)} aria-pressed={matrix===value} onClick={()=>switchMatrix(value)}><Icon name={value?'grid':'checklist'} size={19}/>{value?'四象限':'清单'}</button>)}</div>
      <button aria-pressed={pending} onClick={()=>plan({...planner,pending:!pending})}><Icon name="filter" size={17}/>{pending?'未完成':'全部'}</button>
    </div>
    {matrix&&<><div className="plan-quads">{groups.map(q=>{
      const matches=sorted.filter(t=>t.quadrant===q)
      return <button key={q} aria-pressed={quadrant===q} data-q={q} onClick={()=>plan({...planner,quadrant:q})}>
        <span>{getQuadrantLabel(q)}</span><strong>{matches.length}</strong>{!!matches.length&&<small>{matches[0].title}</small>}
      </button>})}</div>
      <button className="later" aria-pressed={quadrant==='someday'} onClick={()=>plan({...planner,quadrant:'someday'})}>{getQuadrantLabel('someday')} · {sorted.filter(t=>!t.quadrant||t.quadrant==='someday').length}<Icon name="chevron-down" size={17}/></button>
      <h2>{getQuadrantLabel(quadrant)}</h2></>}
    {shown.map(task=><TaskLine key={task.id} task={task} all={all}/>)}
    {!shown.length&&<p className="empty">{matrix?'这个象限暂无任务':pending?'没有未完成的任务':'暂无任务'}</p>}
  </div>
}
