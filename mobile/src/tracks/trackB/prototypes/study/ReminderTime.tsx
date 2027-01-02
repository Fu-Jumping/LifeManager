/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../ui'
import { pad } from '../model'

function Wheel({label,count,value,change}:{label:string;count:number;value:number;change:(v:number)=>void}) {
  const list=useRef<HTMLDivElement>(null)
  const first=useRef(value)
  useLayoutEffect(()=>{
    const el=list.current!
    el.scrollTop=first.current*el.firstElementChild!.clientHeight
  },[])
  function select(index:number) {
    const el=list.current!
    const next=Math.max(0,Math.min(count-1,index))
    el.scrollTop=next*el.firstElementChild!.clientHeight
    change(next)
  }
  return <div className="time-wheel" ref={list} role="spinbutton" tabIndex={0} aria-label={label}
    aria-valuemin={0} aria-valuemax={count-1} aria-valuenow={value}
    onKeyDown={event=>{
      const keys:Record<string,number>={ArrowDown:value+1,ArrowUp:value-1,Home:0,End:count-1,PageUp:value-5,PageDown:value+5}
      if(Object.hasOwn(keys,event.key)) {event.preventDefault();select(keys[event.key])}
    }}
    onScroll={({currentTarget:el})=>{
      const index=Math.round(el.scrollTop/el.firstElementChild!.clientHeight)
      if(index>=0&&index<count)change(index)
    }}>
    {Array.from({length:count},(_,i)=><span aria-hidden="true" key={i} data-selected={value===i} onClick={()=>select(i)}>{pad(i)}</span>)}
  </div>
}

export function ReminderTime({value,save}:{value:string;save:(time:string)=>void}) {
  const [editing,edit]=useState(false)
  const [hour,setHour]=useState(0)
  const [minute,setMinute]=useState(0)
  const root=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    if(editing)root.current?.scrollIntoView({block:'center'})
  },[editing])
  return <div className="reminder-time" ref={root} onKeyDown={e=>{if(e.key==='Escape')edit(false)}}>
    <button aria-label="提醒时间" aria-expanded={editing} onClick={()=>{
      const [h,m]=value.split(':').map(Number)
      setHour(h);setMinute(m);edit(!editing)
    }}>提醒时间<span><Icon name="clock" size={19}/>{value}<Icon name={editing?'chevron-up':'chevron-down'} size={16}/></span></button>
    {editing&&<>
      <div className="time-rollers">
        <Wheel label="小时" count={24} value={hour} change={setHour}/><b aria-hidden="true">:</b>
        <Wheel label="分钟" count={60} value={minute} change={setMinute}/>
      </div>
      <div className="time-actions"><button onClick={()=>edit(false)}>取消</button>
        <button className="primary" onClick={()=>{save(pad(hour)+':'+pad(minute));edit(false)}}>确定</button></div>
    </>}
  </div>
}
