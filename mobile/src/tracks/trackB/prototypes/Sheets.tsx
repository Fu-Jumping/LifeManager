/** @jsxImportSource react */
import { useEffect, useRef, useState } from 'react'
import type { MealType, SleepQuality } from '@/shared/desktopCore'
import { calculateDuration } from '@desktop-core/utils/timeUtils'
import { anchor, dates, demoTime, duration, formatDate, meals, weekday } from './model'
import { Icon, Tool, usePreview, useSwipe, type Entry, type IconName, type Panel } from './ui'

const names: Record<Panel,string> = { meal: '饮食快记', water: '喝水', sleep: '睡眠记录', quick: '快记',
  date: '选择日期', journal: '日记', reset: '重置演示记录' }
const types: [Entry, IconName, string][] = [['meal','utensils','饮食'],['water','drop','喝水'],['sleep','moon','睡眠']]

function Meal() {
  const { db, edit, route } = usePreview()
  const [name, setName] = useState('')
  const [meal, setMeal] = useState<MealType>('snack')
  const [time, setTime] = useState(demoTime)
  const save = (food: string) => edit({ type: 'meal', name: food, meal, time })
  const instant = route === '刻度'
  return <form className="entry meal-form" onSubmit={event => { event.preventDefault(); save(name); setName('') }}>
    <div className="segment">{(Object.keys(meals) as MealType[]).map(key =>
      <button type="button" key={key} aria-pressed={meal === key} onClick={() => setMeal(key)}>{meals[key]}</button>)}</div>
    <div className="input-row"><input placeholder="吃了什么？" aria-label="食物名称" required maxLength={80}
      value={name} onChange={e => setName(e.target.value)}/>
      <input type="time" aria-label="用餐时间" required value={time} onChange={e => setTime(e.target.value)}/></div>
    <div className="favorites">{db.dietFavorites?.map(f => <button type="button" key={f.id} aria-pressed={name === f.name}
      disabled={instant && !time} onClick={() => instant ? save(f.name) : setName(f.name)}>
      <Icon name={instant ? 'plus' : 'star'} size={16}/>{f.name}</button>)}</div>
    <button type="submit" className="primary" disabled={!name.trim() || !time}><Icon name="check"/>记下{meals[meal]}</button>
  </form>
}
function Water() {
  const { d, edit, route } = usePreview()
  const [amount, change] = useState(200)
  const percent = Math.min(100, d.water / d.goal * 100)
  return <div className="entry water-form">
    <div className="drink"><Icon name="drop" size={28}/><b>{d.water}</b> / {d.goal} mL</div>
    <div className="gauge"><span style={{ width: percent + '%' }}/></div>
    <div className="segment">{[100,200,300,500].map(n => <button key={n} aria-pressed={amount === n} onClick={() => change(n)}>{n}</button>)}</div>
    {route === '拾光' && <input aria-label="饮水量" type="range" min="50" max="600" step="50" value={amount} onChange={e => change(+e.target.value)}/>}
    <button className="primary" onClick={() => edit({ type:'water', amount })}><Icon name="plus"/>喝水 {amount} mL</button>
  </div>
}
function TimePicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  function shift(delta: number) {
    const [h, m] = value.split(':').map(Number)
    const minutes = (h * 60 + m + delta + 1440) % 1440
    onChange(String(Math.floor(minutes / 60)).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0'))
  }
  return <div className="adjust"><span>{label}</span>
    <Tool icon="minus" label={label + '提前15分钟'} onClick={() => shift(-15)} disabled={!value}/>
    <input type="time" value={value} aria-label={label + '时间'} onChange={e => onChange(e.target.value)}/>
    <Tool icon="plus" label={label + '推迟15分钟'} onClick={() => shift(15)} disabled={!value}/>
  </div>
}
function Sleep() {
  const { d, edit } = usePreview()
  const [bed, setBed] = useState(d.sleep?.bedTime ?? '23:00')
  const [wake, setWake] = useState(d.sleep?.wakeTime ?? '07:00')
  const [quality, rate] = useState<SleepQuality>(d.sleep?.quality ?? 4)
  const minutes = calculateDuration(bed, wake)
  return <div className="entry sleep-form">
    <div className="sleep-stats"><span>醒来日期 {formatDate(d.date)}</span><b>{minutes ? duration(minutes) : '请检查时间'}</b></div>
    <TimePicker label="入睡" value={bed} onChange={setBed}/><TimePicker label="醒来" value={wake} onChange={setWake}/>
    <div className="quality-row"><span>睡眠质量</span>{([1,2,3,4,5] as const).map(n =>
      <button key={n} aria-label={n + '分'} aria-pressed={n === quality} className={n <= quality ? 'rated' : ''}
        onClick={() => rate(n)}><Icon name="star" size={24}/></button>)}</div>
    <button disabled={!minutes} className="primary" onClick={() => edit({ type:'sleep',bed,wake,quality })}><Icon name="check"/>保存睡眠</button>
  </div>
}
function EntryForm({ entry }: { entry: Entry }) {
  if (entry === 'meal') return <Meal/>
  if (entry === 'water') return <Water/>
  return <Sleep/>
}
export function EntrySwitcher({ initial }: { initial: Entry }) {
  const { d } = usePreview()
  const [entry, select] = useState(initial)
  const swipe = useSwipe(delta => select(types[(types.findIndex(([key]) => entry === key) + delta + types.length) % types.length][0]))
  return <section className="switch-entry" {...swipe}>
    <div className="entry-tabs">{types.map(([key,icon,label]) =>
      <button key={key} aria-pressed={entry === key} onClick={() => select(key)}><Icon name={icon} size={18}/>{label}</button>)}</div>
    <EntryForm key={d.date} entry={entry}/>
  </section>
}
function JournalEditor() {
  const { d, edit } = usePreview()
  const [text, write] = useState(d.journal)
  return <div className="entry"><textarea aria-label="日记正文" rows={7} value={text} placeholder="写下这一天…" onChange={e => write(e.target.value)}/>
    <button className="primary" onClick={() => edit({ type:'journal', text })}><Icon name="check"/>保存日记</button></div>
}
function PanelContent({ panel }: { panel: Panel }) {
  const { d, open, setDate, reset } = usePreview()
  switch (panel) {
    case 'date': return <div className="choose-date">{dates.map(date => <button key={date} aria-pressed={date === d.date} onClick={() => setDate(date)}>
      {date.slice(0,4)}年{formatDate(date)}<span>{date === anchor ? '今天' : weekday(date)}</span></button>)}</div>
    case 'quick': return <div className="quick-menu">{types.map(([key, icon, label]) =>
      <button key={key} onClick={() => open(key)}><span><Icon name={icon} size={26}/></span>{label}</button>)}
      <button onClick={() => open('journal')}><span><Icon name="book" size={26}/></span>日记</button></div>
    case 'reset': return <div className="entry"><p>清除本次试用的更改，恢复三套方案的初始记录？</p>
      <button className="primary" onClick={reset}><Icon name="refresh"/>恢复演示数据</button></div>
    case 'journal': return <JournalEditor/>
    default: return <EntryForm entry={panel}/>
  }
}
export function Sheet({ panel }: { panel: Panel }) {
  const { open, d } = usePreview()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const origin = document.activeElement
    dialog.current?.focus({ preventScroll: true })
    return () => { if (origin instanceof HTMLElement) origin.focus({ preventScroll: true }) }
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') open(null) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])
  // Non-modal outside this phone: the comparison and appearance controls must stay available.
  return <div className="curtain" onClick={e => { if (e.target === e.currentTarget) open(null) }}>
    <dialog ref={dialog} open aria-label={names[panel]} className="sheet">
      <div className="sheet-title"><h2>{names[panel]}</h2>
        {panel !== 'date' && panel !== 'reset' && <small>{formatDate(d.date)}</small>}
        <Tool icon="close" label="关闭" onClick={() => open(null)}/></div>
      <PanelContent key={panel} panel={panel}/>
    </dialog>
  </div>
}
