/** @jsxImportSource react */
import { useMemo } from 'react'
import { buildArchive, filterArchive, initialArchive, labels, type ArchiveState, type Item, type Kind } from './archive'
import { anchor, formatDate, offset, week, weekday, weekOf } from './model'
import { Icon, Tool, usePreview, type IconName, type Page } from './ui'
import { Still } from './Stills'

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
  return <button className="found" onClick={visit} data-kind={item.kind}>
    {route === '拾光' ? <Still kind={item.kind === 'diary' ? 'journal' : item.kind === 'habit' ? 'task' : item.kind}/> :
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
const monthName = (iso:string) => iso.slice(0,4) + ' 年 ' + Number(iso.slice(5,7)) + ' 月'
function Folio({ items }: { items: Item[] }) {
  const { archive, updateArchive } = usePreview()
  return <div className="volumes">{groupBy(items,7).map(([month, entries]) => <section key={month}>
    <h2>{monthName(month)}</h2>
    {groupBy(entries,10).map(([date,rows]) => {
      const active = archive.expanded === date
      const journal = rows.find(r => r.kind === 'diary')
      const excerpt = journal?.detail ?? rows.map(r => r.title).slice(0,3).join(' · ')
      return <div className="folio-day" key={date} data-open={active}>
        <button className="folio-index" aria-expanded={active} onClick={() => updateArchive({ expanded:active ? undefined : date })}>
          <strong>{date.slice(-2)}</strong><span><b>{weekday(date)} <small>{rows.length} 条</small></b>
            <span><Excerpt value={excerpt} term={archive.query.trim()}/></span></span><Icon name={active ? 'chevron-down' : 'chevron-right'} size={17}/>
        </button>{active && rows.map(r => <Result item={r} key={r.key}/>)}</div>
    })}</section>)}</div>
}
function Results({ groups }: { groups:Group[] }) {
  return <>{groups.map(([date,rows]) => <section className="result-group" key={date}>
    <header><h2>{formatDate(date)} · {weekday(date)}</h2><small>{rows.length} 条</small></header>
    {rows.map(item => <Result item={item} key={item.key}/>)}</section>)}</>
}
function Almanac({ groups }: { groups:Group[] }) {
  const { archive, updateArchive, d } = usePreview()
  const amounts = new Map(groups.map(([date,rows]) => [date,rows.length]))
  const selected = archive.date ?? (amounts.has(d.date) ? d.date : groups[0][0])
  const month = archive.month ?? selected.slice(0,7)
  const first = month + '-01'
  const start = weekOf(first)[0]
  const next = offset(first,32).slice(0,7)+'-01'
  const previous = offset(first,-1).slice(0,7)
  const dates = Array.from({length:42},(_,i) => offset(start,i)).filter((_,i) => offset(start,Math.floor(i/7)*7) < next)
  function move(m:string) {
    updateArchive({ month:m, date:groups.find(([date]) => date.startsWith(m))?.[0] ?? m+'-01' })
  }
  return <><div className="almanac"><header className="month-title">
    <Tool icon="chevron-left" label="上个月" disabled={month <= groups.at(-1)![0].slice(0,7)} onClick={() => move(previous)}/>
    <h2>{monthName(month)}</h2><Tool icon="chevron-right" label="下个月" disabled={month >= groups[0][0].slice(0,7)} onClick={() => move(next.slice(0,7))}/>
  </header>
    <div className="calendar-grid" aria-label="按日期翻找记录">{Array.from(week).map(w => <span key={w}>{w}</span>)}
      {dates.map(date => <button key={date} aria-label={date+'，'+(amounts.get(date) ?? 0)+' 条记录'} disabled={!amounts.has(date)}
        aria-pressed={date === selected} data-in-month={date.startsWith(month)} data-today={date === anchor}
        onClick={() => updateArchive({ date, month:date.slice(0,7) })}>{Number(date.slice(-2))}
        {amounts.has(date) && <i style={{width:Math.min(22,3+amounts.get(date)!)}}/>}</button>)}
    </div></div>
    {amounts.has(selected) ? <Results groups={groups.filter(([date]) => selected === date)}/> : <p className="empty">这个月没有符合条件的记录</p>}
  </>
}
export function RecordHub() {
  const { db, route, archive, updateArchive, open } = usePreview()
  const { query, kind, period } = archive
  const index = useMemo(() => buildArchive(db), [db])
  const shown = filterArchive(index,query,kind,period)
  function change(patch:Partial<ArchiveState>) {
    updateArchive({ ...patch, date:undefined, month:undefined, expanded:undefined })
  }
  const searching = query.trim() !== ''
  return <div className="archive">
    <header className="archive-top">
      <div><h1>{{竹笺:'记录簿',刻度:'查找记录',拾光:'记录日历'}[route]}</h1>
        <Tool icon="appstore" className="directory" label="全部功能" onClick={() => open('catalog')}>全部功能</Tool></div>
      <div className="lookup"><Icon name="search" size={20}/><input type="search" aria-label="搜索历史记录" value={query}
        placeholder="搜日记、任务、餐名…" onChange={e => change({query:e.target.value})}/>
        {query && <Tool icon="close" label="清空搜索" onClick={() => change({query:''})}/>}</div>
      <div className="narrow"><label><Icon name="filter" size={16}/><select aria-label="记录类型" value={kind} onChange={e => change({kind:e.target.value as Kind|'all'})}>
        <option value="all">全部类型</option>{Object.entries(labels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <select aria-label="日期范围" value={period} onChange={e => change({period:e.target.value as ArchiveState['period']})}>
          <option value="all">全部历史</option><option value="week">近 7 天</option></select>
        <span role="status">{shown.length} 条</span>
      </div>
    </header>
    <div className="archive-body">{!shown.length ? <div className="no-match"><p>没找到符合条件的记录</p>
      <Tool className="outlined" icon="refresh" label="清除筛选" onClick={() => change(initialArchive)}>清除筛选</Tool></div>
      : searching || route === '刻度' ? <Results groups={groupBy(shown,10)}/>
      : route === '竹笺' ? <Folio items={shown}/> : <Almanac groups={groupBy(shown,10)}/>}</div>
  </div>
}
