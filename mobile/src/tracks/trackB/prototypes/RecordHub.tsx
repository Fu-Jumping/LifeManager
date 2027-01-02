/** @jsxImportSource react */
import { useMemo } from 'react'
import { buildArchive, filterArchive, initialArchive, labels, type ArchiveState, type Item, type Kind } from './archive'
import { formatDate, offset, weekday } from './model'
import { Icon, Tool, usePreview, type IconName, type Page } from './ui'
import { ObjectIcon } from './study/Samples'
import type { ObjectName } from './study/study'

const modules: [Page,IconName,string][] = [['health','heart','健康记录'],['projects','leaf','项目陪跑'],['tasks','checklist','任务管理'],
  ['calendar','calendar','周历与课表'],['notes','book','笔记与日记库'],['statistics','bar-chart','数据统计']]
export function Catalog() {
  const { navigate } = usePreview()
  return <div className="menu-list catalog">{modules.map(([key,icon,label]) =>
    <button key={key} onClick={() => navigate(key)}><Icon name={icon}/>{label}<Icon name="chevron-right" size={16}/></button>)}</div>
}
function Excerpt({ value, term }: { value:string; term:string }) {
  const i = term ? value.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()) : -1
  if (i < 0) return <>{value}</>
  const start = Math.max(0,i-7)
  return <>{start > 0 && '…'}{value.slice(start,i)}<mark>{value.slice(i,i+term.length)}</mark>{value.slice(i+term.length)}</>
}
function Result({ item }: { item:Item }) {
  const { open, navigate, archive, route } = usePreview()
  const term = archive.query.trim()
  function visit() {
    if (item.kind === 'habit') navigate('habits',item.date)
    else open(item.kind === 'diary' ? 'journal' : item.kind === 'focus' ? 'log' : item.kind, item.target, item.date)
  }
  const object:Record<Kind,ObjectName> = {diary:'journal',meal:'meal',water:'water',sleep:'sleep',focus:'focus',task:'task',habit:'task'}
  return <button className="found" onClick={visit} data-kind={item.kind}>
    {route === '拾光' ? <ObjectIcon kind={object[item.kind]}/> :
      <span className="kind-label">{labels[item.kind]}</span>}
    <span className="excerpt">{item.kind !== 'diary' && <b><Excerpt value={item.title} term={term}/></b>}
      <span><Excerpt value={item.detail} term={term}/></span></span>
    {item.time && <time>{item.time}</time>}<Icon name="chevron-right" size={15}/>
  </button>
}
type Group = [string, Item[]]
function groupBy(items: Item[], length: number): Group[] {
  const groups = new Map<string,Item[]>()
  for (const item of items) {
    const key = item.date.slice(0,length)
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(item)
  }
  return [...groups]
}
function Results({ groups }: { groups:Group[] }) {
  return <>{groups.map(([date,rows]) => <section className="result-group" key={date}>
    <header><h2>{formatDate(date)} · {weekday(date)}</h2><small>{rows.length} 条</small></header>
    {rows.map(item => <Result item={item} key={item.key}/>)}</section>)}</>
}
export function RecordHub() {
  const { db, d, route, archive, updateArchive, open } = usePreview()
  const { query, kind, period } = archive
  const index = useMemo(() => buildArchive(db), [db])
  const shown = filterArchive(index,query,kind,period)
  function change(patch:Partial<ArchiveState>) {
    updateArchive({ ...patch, month:undefined, expanded:undefined })
  }
  const searching = query.trim() !== ''
  const selectedDate = archive.date ?? d.date
  const dayRows = shown.filter(item => item.date === selectedDate)
  const kinds: (Kind|'all')[] = ['all','diary','task','meal','water','sleep','focus','habit']
  const kindIcons:Record<Kind|'all',IconName> = {all:'grid',diary:'book',task:'checklist',meal:'utensils',water:'drop',sleep:'moon',focus:'focus-indicator',habit:'leaf'}
  return <div className="archive">
    <header className="archive-top">
      <div><h1>{{竹笺:'回看',刻度:'回看',拾光:'回看'}[route]}</h1>
        <Tool icon="appstore" className="directory" label="全部功能" onClick={() => open('catalog')}>全部功能</Tool></div>
      {!searching && <div className="archive-day-nav">
        <Tool icon="chevron-left" label="前一天" onClick={() => updateArchive({date:offset(selectedDate,-1),month:undefined})}/>
        <button className="archive-date" aria-label="选择日期" onClick={() => open('date')}>{formatDate(selectedDate)} · {weekday(selectedDate)} <Icon name="chevron-down" size={15}/></button>
        <Tool icon="chevron-right" label="后一天" onClick={() => updateArchive({date:offset(selectedDate,1),month:undefined})}/>
      </div>}
      <div className="lookup"><Icon name="search" size={20}/><input type="search" aria-label="搜索历史记录" value={query}
        onChange={e => change({query:e.target.value})}/>
        {query && <Tool icon="close" label="清空搜索" onClick={() => change({query:''})}/>}</div>
      <div className="archive-kinds" role="group" aria-label="回看类型">{kinds.map(value=><button key={value} aria-pressed={kind===value}
        className={value==='all'?'archive-kind-all':undefined} onClick={()=>change({kind:value})}><Icon name={kindIcons[value]} size={19}/>{value==='all'?'全部':labels[value]}</button>)}</div>
      <div className="narrow">
        <select aria-label="日期范围" value={period} onChange={e => change({period:e.target.value as ArchiveState['period']})}>
          <option value="all">全部历史</option><option value="week">近 7 天</option></select>
        <span role="status">{shown.length} 条</span>
      </div>
    </header>
    <div className="archive-body">{!shown.length ? <div className="no-match"><p>{searching?'没找到符合条件的记录':'这天还没有记录'}</p>
      <Tool className="outlined" icon="refresh" label="清除筛选" onClick={() => change(initialArchive)}>清除筛选</Tool></div>
      : searching ? <Results groups={groupBy(shown,10)}/>
      : <section className="result-group archive-day-results"><header><h2>{formatDate(selectedDate)} · {weekday(selectedDate)}</h2><small>{dayRows.length} 条</small></header>
        {dayRows.length?dayRows.map(item=><Result item={item} key={item.key}/>):<p className="empty">这天还没有{kind==='all'?'匹配的':labels[kind]}记录</p>}</section>}</div>
  </div>
}
