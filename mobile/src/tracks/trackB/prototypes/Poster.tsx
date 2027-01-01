/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Landscape, StillLife } from './art'
import { duration, eventsFor, formatDate, meals, weekday } from './model'
import { Icon, Tool, usePreview } from './ui'

function bar(value: number): CSSProperties {
  return { '--progress': Math.min(100, Math.max(0, value)) + '%' } as CSSProperties
}
function PosterBody() {
  const { d, route } = usePreview()
  const note = <section className="p-note"><h3>日记</h3><p>{d.journal || '这一天还没写日记。'}</p></section>
  const stats = <div className="p-stats">
    <div>专注<em>{d.minutes} 分钟</em></div><div>任务<em>{d.stats.completion}</em></div>
    <div>习惯<em>{d.doneHabits}/{d.habits.length}</em></div>
  </div>
  const tasks = <section><h3>任务清单</h3>{d.tasks.map(t => <div className="p-row" key={t.id}>
    <Icon name={t.status === 'completed' ? 'check-circle-filled' : 'clock'} size={46}/>{t.title}</div>)}
    {!d.tasks.length && <p>暂无任务</p>}</section>
  const habits = <section><h3>习惯打卡</h3>{d.habits.map(h => <div className="p-row" key={h.id}>
    <Icon name={d.checked(h) ? 'check-circle-filled' : 'leaf'} size={46}/>{h.title}<small>{d.checked(h) ? '已打卡' : '未打卡'}</small></div>)}</section>
  const health = <section><h3>健康记录</h3>
    <div className="p-row">昨夜睡眠<small>{d.sleep ? duration(d.sleep.duration) : '未记录'}</small></div>
    <div className="p-row">饮水<small>{d.water} / {d.goal} mL</small></div>
    {d.dietRecords.map(m => <div className="p-row" key={m.id}><time>{meals[m.type]}</time>{m.name}</div>)}
  </section>
  const focus = <section><h3>专注时钟</h3>{d.focusLogs.map(log => <div className="p-row" key={log.id}>
    <time>{log.startTime}</time>{log.tag}<small>{log.duration} 分钟</small></div>)}{!d.focusLogs.length && <p>暂无专注记录</p>}</section>
  return <>
    <header className="p-cover">
      {route === '竹笺' && <Landscape/>}{route === '拾光' && <StillLife/>}
      <h2>每日总结</h2><p>{d.date.slice(0,4)}年{formatDate(d.date)} {weekday(d.date)}</p>
      {route === '刻度' && <div className="p-dashboard"><div><b>{d.minutes}</b><span>今日专注 · 分钟</span></div><div className="p-ledger">
        <div><span>任务</span><b>{d.stats.completion}</b><i style={bar(100 * Number(d.stats.completion.split('/')[0] || 0) / Math.max(1, Number(d.stats.completion.split('/')[1] || 0)))}/></div>
        <div><span>习惯</span><b>{d.doneHabits}/{d.habits.length}</b><i style={bar(100*d.doneHabits/Math.max(1,d.habits.length))}/></div>
        <div><span>饮水</span><b>{d.water} mL</b><i style={bar(100*d.water/d.goal)}/></div>
      </div></div>}
    </header>
    <div className="p-body">
      {route === '竹笺' && <>{stats}{note}{tasks}{habits}{focus}{health}</>}
      {route === '刻度' && <><div className="p-summary">专注 {d.minutes} 分钟 · 日记 {d.stats.words} 字</div>{tasks}{focus}{habits}{health}{note}</>}
      {route === '拾光' && <>{stats}<section className="p-trail"><h3>当日记录</h3>
        {eventsFor(d).reverse().map((e,i) => <div className="p-row" key={i}><time>{e.time}</time><span>{e.title} · {e.detail}</span></div>)}
        <p>饮水合计 {d.water} mL</p></section>{note}{habits}{tasks}</>}
      <footer><span className="brand-logo"/>青竹<span>{d.username} · {d.date}</span></footer>
    </div>
  </>
}
export function Poster() {
  const { navigate } = usePreview()
  const viewport = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLElement>(null)
  const [zoom, setZoom] = useState(false)
  const [size, measure] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const host = viewport.current!
    const content = article.current!
    const read = () => measure({ width: host.clientWidth - 28, height: content.offsetHeight })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(host)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  const scale = zoom ? 1 : Math.max(0, size.width / 1080)
  return <div className="poster-view">
    <header className="subhead"><Tool icon="arrow-left" label="返回首页" onClick={() => navigate('home')}/>
      <h1>长图预览</h1><small>1080 px</small>
      <Tool icon={zoom ? 'minimize' : 'expand'} label={zoom ? '适应屏幕' : '查看原尺寸'} onClick={() => setZoom(!zoom)}/></header>
    <div className="poster-scroll" ref={viewport}>
      <div className="poster-frame" style={{ width: 1080 * scale, height: Math.ceil(size.height * scale) }}>
        <article className="poster" ref={article} style={{ transform: 'scale(' + scale + ')' }}><PosterBody/></article>
      </div>
    </div>
  </div>
}
