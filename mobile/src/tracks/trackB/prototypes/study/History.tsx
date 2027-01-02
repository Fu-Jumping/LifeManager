/** @jsxImportSource react */
import { useMemo } from 'react'
import { anchor, day, duration, formatDate, offset, week, weekOf } from '../model'
import { SubHeader, usePreview, Icon } from '../ui'
import { ObjectIcon } from './Samples'

export function History() {
  const { db, d, setDate, open } = usePreview()
  const weekDays = useMemo(()=>weekOf(d.date).map(date=>({date, minutes:day(db,date).minutes})),[db,d.date])
  const peak = Math.max(1,...weekDays.map(row=>row.minutes))
  const items = d.focusLogs.slice().sort((a,b)=>b.startTime.localeCompare(a.startTime))
  return <><SubHeader title="专注记录"/>
    <div className="study-log">
      <section className="study-week">
        <header><div><span>{d.date === anchor ? '今日' : formatDate(d.date)} · {items.length} 段</span>
          <strong>{duration(d.minutes)}</strong></div><ObjectIcon kind="focus"/></header>
        <div className="study-chart" aria-label="本周每日专注时长">{weekDays.map(({date,minutes},i)=>
          <button key={date} aria-label={formatDate(date)+'专注 '+minutes+' 分钟'} aria-pressed={date===d.date} onClick={()=>setDate(date)}>
            <small>{minutes || '—'}</small><i style={{height:minutes ? Math.max(6,minutes/peak*72) : 3}}/><span>{week[i]}</span>
          </button>)}</div>
        <footer>
          <button aria-label="上周" onClick={()=>setDate(offset(d.date,-7))}><Icon name="chevron-left"/></button>
          <span>{formatDate(weekDays[0].date)} – {formatDate(weekDays[6].date)} · 分钟</span>
          <button aria-label="下周" onClick={()=>setDate(offset(d.date,7))}><Icon name="chevron-right"/></button>
        </footer>
      </section>
      <section className="study-intervals"><h2>专注时段</h2>
        {!items.length && <p>这一天还没有专注记录</p>}
        {items.map(log=><button key={log.id} onClick={()=>open('log',log.id)}>
          <span><time>{log.startTime}</time><time>{log.endTime}</time></span>
          <i aria-hidden="true"/><b>{log.tag || '专注'}</b><span>{log.duration} 分钟</span><Icon name="chevron-right" size={15}/>
        </button>)}
      </section>
    </div></>
}
