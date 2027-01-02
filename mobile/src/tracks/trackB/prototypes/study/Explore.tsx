/** @jsxImportSource react */
import { useMemo, type ReactNode } from 'react'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { anchor, day, duration, formatDate, offset, weekday } from '../model'
import { buildArchive, filterArchive, labels } from '../archive'
import { Icon, SubHeader, Tool, usePreview, type Page } from '../ui'
import { ObjectIcon } from './Samples'
import { MoreLinks } from './Overview'
import { managedTasks } from './Planner'
import type { ObjectName } from './study'

function Destination({page,icon,title,detail,children}:{page:Page;icon:ObjectName;title:string;detail:string;children?:ReactNode}){
  const {navigate}=usePreview()
  return <button className="destination" aria-label={title} onClick={()=>navigate(page)}>
    <ObjectIcon kind={icon}/><span><b>{title}</b><small>{detail}</small></span>{children}<Icon name="chevron-right" size={17}/>
  </button>
}
function Bars({values}:{values:number[]}){
  const high=Math.max(1,...values)
  return <div aria-hidden="true" className="tiny-bars">{values.map((v,i)=><i key={i} style={{height:v?Math.max(8,v/high*35):4,opacity:v?1:.27}}/>)}</div>
}
export function Explore(){
  const { db, navigate }=usePreview()
  const days=useMemo(()=>Array.from({length:7},(_,i)=>day(db,offset(anchor,i-6))),[db])
  const d=days[6]
  const all=managedTasks(db,d)
  const done=all.filter(t=>t.status==='completed').length
  const latest=Object.keys(db.journals).filter(k=>db.journals[k].lifeLog?.trim()).sort().at(-1)
  const latestMeal=d.dietRecords.slice().sort((a,b)=>b.time.localeCompare(a.time))[0]
  return <div className="explore">
    <section className="plan-section">
      <header><h1>计划与行动</h1><Tool icon="search" label="搜索记录" onClick={()=>navigate('search')}>搜索</Tool></header>
      <Destination page="tasks" icon="task" title="任务管理" detail={all.length-done+' 项未完成'}>
        <div className="fraction" style={{background:'conic-gradient(var(--accent) '+(100*done/(all.length||1))+'%, var(--chip) 0)'}}><i>{done}/{all.length}</i></div>
      </Destination>
      <Destination page="habits" icon="morning" title="习惯打卡" detail={'今日完成 '+d.doneHabits+' / '+d.habits.length}>
        <div className="dots" aria-hidden="true">{days.slice(-7).map(v=><div key={v.date}>{d.habits.slice(0,3).map(h=><i key={h.id} data-done={v.habits.some(x=>x.id===h.id&&v.checked(x))}/>)}</div>)}</div>
      </Destination>
      <Destination page="logs" icon="focus" title="专注记录" detail={'今日 '+duration(d.minutes)}><Bars values={days.map(v=>v.minutes)}/></Destination>
    </section>
    <section className="life-section"><header><h2>生活记录</h2></header>
      <Destination page="library" icon="journal" title="日记库" detail={latest?stripMarkdownToPlainText(db.journals[latest].lifeLog??''):'暂无日记'}/>
      <Destination page="meals" icon="meal" title="饮食与饮水" detail={latestMeal?.name??'暂无饮食记录'}>
        <div className="water-reading"><strong>{d.water} mL</strong><i><b style={{width:Math.min(100,100*d.water/d.goal)+'%'}}/></i></div>
      </Destination>
      <Destination page="sleep" icon="sleep" title="睡眠记录" detail={d.sleepMinutes?'昨夜 '+duration(d.sleepMinutes):'昨夜未记录'}><Bars values={days.map(v=>v.sleepMinutes??0)}/></Destination>
    </section>
    <MoreLinks/>
  </div>
}
export function JournalLibrary(){
  const {db,d,open,navigate}=usePreview()
  const entries=Object.keys(db.journals).filter(k=>db.journals[k].lifeLog?.trim()).sort().reverse()
  const first=[d.date,...entries.filter(k=>k!==d.date)]
  return <><SubHeader title="日记库"/><div className="reader">
    <div className="reader-meta"><b>{entries.length} 篇日记</b><Tool label="搜索日记" icon="search" onClick={()=>navigate('search')}/></div>
    {first.map(date=>{const entry=db.journals[date]
      return <button key={date} onClick={()=>open('journal',date,date)}>
        <span>{date.slice(0,4)} 年 {formatDate(date)} · {weekday(date)} <Icon name="edit" size={19}/></span>
        {entry?.lifeLog?<p>{stripMarkdownToPlainText(entry.lifeLog,{preserveLineBreaks:true})}</p>:<b>写日记</b>}
      </button>})}
  </div></>
}
export function SearchRecords(){
  const { db, archive,updateArchive,open,navigate,back }=usePreview()
  const index=useMemo(()=>buildArchive(db),[db])
  const results=filterArchive(index,archive.query,archive.kind,'all')
  const shown=archive.query.trim()?results:results.slice(0,6)
  return <div className="find-records"><header><Tool icon="arrow-left" label="返回" onClick={back}/>
    <div className="lookup"><Icon name="search" size={21}/><input type="search" autoFocus aria-label="搜索历史记录" value={archive.query} onChange={e=>updateArchive({query:e.target.value})}/>
    {archive.query&&<Tool icon="close" label="清除搜索" onClick={()=>updateArchive({query:''})}/>}</div></header>
    <h2>{archive.query.trim()?results.length+' 条结果':archive.kind==='diary'?'最近日记':'最近记录'}</h2>
    {shown.map(row=><button className="found" key={row.key} onClick={()=>row.kind==='habit'?navigate('habits',row.date):open(row.kind==='diary'?'journal':row.kind==='focus'?'log':row.kind,row.target,row.date)}>
      <span><small>{formatDate(row.date)} {row.time} · {labels[row.kind]}</small><b>{row.kind==='diary'?row.detail:row.title}</b>{row.kind!=='diary'&&<span>{row.detail}</span>}</span><Icon name="chevron-right" size={18}/>
    </button>)}
  </div>
}
