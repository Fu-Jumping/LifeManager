/** @jsxImportSource react */
import { useState } from 'react'
import type { DietFeeling, MealType, SleepQuality } from '@/shared/desktopCore'
import { FEELING_LABELS } from '@desktop-core/constants/diet'
import { QUALITY_OPTIONS, SLEEP_TAGS } from '@desktop-core/components/Sleep/constants'
import { MAX_WATER_AMOUNT_ML } from '@desktop-core/commands/waterModel'
import { calculateDuration } from '@desktop-core/utils/timeUtils'
import { parseHourMinute } from '@desktop-core/utils/logicalDate'
import { clockAt, demoTime, duration, formatDate, meals, qualityText } from './model'
import { Heading, Icon, SubHeader, Tool, usePreview } from './ui'

export function Meal() {
  const { db, edit, d, target } = usePreview()
  const existing = d.dietRecords.find(item => item.id === target)
  const [name, setName] = useState(existing?.name ?? '')
  const [meal, setMeal] = useState<MealType>(existing?.type ?? 'snack')
  const [time, setTime] = useState(existing?.time ?? demoTime)
  const [cost, setCost] = useState(existing?.cost?.toString() ?? '')
  const [feeling, feel] = useState<DietFeeling | undefined>(existing?.feeling)
  return <form className="entry meal-form" onSubmit={event => {
    event.preventDefault()
    if (name.trim() && time) edit({ type: 'meal', name, meal, time, id: existing?.id, feeling, cost: cost ? Number(cost) : null })
  }}>
    <div className="segment">{(Object.keys(meals) as MealType[]).map(key =>
      <button type="button" key={key} aria-pressed={meal === key} onClick={() => setMeal(key)}>{meals[key]}</button>)}</div>
    <label>名称<input placeholder="吃了什么？" aria-label="食物名称" required maxLength={100}
      value={name} onChange={e => setName(e.target.value)}/></label>
    <fieldset><legend>常吃列表</legend><div className="pills favorites">{db.dietFavorites?.filter(f => !f.deletedAt).map(f =>
      <button type="button" key={f.id} aria-pressed={name === f.name} aria-label={'填入 ' + f.name}
        onClick={() => { setName(f.name); feel(f.feeling) }}><Icon name="star" size={15}/>{f.name}</button>)}</div></fieldset>
    <div className="field-pair"><label>用餐时间<input type="time" required value={time} onChange={e => setTime(e.target.value)}/></label>
      <label>花费（元）<input type="number" min="0" step="0.01" inputMode="decimal" value={cost} placeholder="选填" onChange={e => setCost(e.target.value)}/></label></div>
    <fieldset><legend>吃完感觉</legend><div className="pills">{(['hungry','perfect','full','stuffed','greasy','light'] as const).map(key =>
      <button type="button" key={key} aria-pressed={feeling === key} onClick={() => feel(feeling === key ? undefined : key)}>{FEELING_LABELS[key]}</button>)}</div></fieldset>
    <button type="submit" className="primary" disabled={!name.trim() || !time}><Icon name="check"/>{existing ? '保存修改' : '记录一餐'}</button>
  </form>
}

export function Cups({ interactive = false }: { interactive?: boolean }) {
  const { d, edit } = usePreview()
  const count = Math.ceil(d.goal / 200)
  const filled = d.water >= d.goal ? count : Math.round(d.water / 200)
  return <div className="cups" role="group" aria-label={'饮水目标 ' + d.goal + ' mL'}>{Array.from({length: count}, (_, i) => {
    const limit = Math.min(d.goal, (i + 1) * 200)
    const level = Math.min(1, Math.max(0, (d.water - i * 200) / (limit - i * 200)))
    const target = (filled === i + 1 && level > 0 && d.water <= limit) ? i * 200 : limit
    const cup = <svg className={level > 0 ? 'cup filled' : 'cup'} viewBox="0 0 28 32" aria-hidden="true">
      <path d="M3 3h22l-2.7 23q-.2 2-2 2H7.7q-1.8 0-2-2z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" fill="none"/>
      {level > 0 && <path d={'M8 25L' + (8-level*2) + ' ' + (25-level*19) + 'q4-1.9 8 0T' + (20+level*2) + ' ' + (25-level*19) + 'L20 25Z'} fill="currentColor"/>}
    </svg>
    return interactive ? <button key={i} aria-label={'第 ' + (i+1) + ' 杯，设为 ' + target + ' mL'} aria-pressed={level === 1}
      onClick={() => edit({ type: 'setWater', amount: target })}>{cup}</button> : <span key={i}>{cup}</span>
  })}</div>
}
export function Water({ inline = false }: { inline?: boolean }) {
  const { d, edit, target } = usePreview()
  const [amount, change] = useState('')
  const goals = [1500, 2000, 2500, 3000]
  return <div className="water-form">
    <div className="drink"><Icon name="drop" size={23}/><b>{d.water}</b>
      <button aria-label="切换饮水目标" onClick={() => edit({type:'goal', amount: goals[(goals.indexOf(d.goal) + 1) % goals.length]})}>
        / {d.goal} mL <Icon name="repeat" size={16}/></button>
      <small>{d.water >= d.goal ? '已达标' : '还差 ' + (d.goal - d.water) + ' mL'}</small></div>
    <Cups interactive/>
    <div className="water-actions">{[200,350,500].map(n => <button key={n} onClick={() => edit({ type: 'water', amount:n })}>+{n} mL</button>)}
      <button disabled={!d.intakes.length} onClick={() => edit({ type: 'undoWater' })}><Icon name="undo" size={15}/>撤回</button></div>
    {!inline && <form className="custom-amount" onSubmit={event => { event.preventDefault(); if (+amount) edit({type:'water', amount: +amount}) }}>
      <input type="number" required placeholder="自填饮水量（mL）" inputMode="numeric" min="1" max={MAX_WATER_AMOUNT_ML-d.water}
        aria-label="饮水量" value={amount} onChange={e => change(e.target.value)}/>
      <button className="solid-small" type="submit" disabled={!amount || +amount <= 0}><Icon name="plus"/>记一笔</button>
    </form>}
    <div className="intakes">{d.intakes.slice().reverse().map(i => <span key={i.intakeId} data-current={target === i.intakeId}>{i.time} · {i.amount} mL</span>)}</div>
  </div>
}
function TimePicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const minutes = parseHourMinute(value)?.totalMinutes ?? 0
  const start = label === '入睡' ? 18 * 60 : 0
  return <div className="time-picker"><div className="adjust"><span>{label}</span>
    <Tool icon="minus" label={label + '提前15分钟'} onClick={() => onChange(clockAt(minutes - 15))} disabled={!value}/>
    <input type="time" required value={value} aria-label={label + '时间'} onChange={e => onChange(e.target.value)}/>
    <Tool icon="plus" label={label + '推迟15分钟'} onClick={() => onChange(clockAt(minutes + 15))} disabled={!value}/>
  </div><input type="range" aria-label={'滑动调节' + label + '时间'} aria-valuetext={value} min={0} max={1435} step={5}
    value={(minutes + 1440 - start) % 1440} onChange={e => onChange(clockAt(start + Number(e.target.value)))}/></div>
}
export function Sleep() {
  const { d, edit } = usePreview()
  const [bed, setBed] = useState(d.sleep?.bedTime ?? '23:00')
  const [wake, setWake] = useState(d.sleep?.wakeTime ?? '07:00')
  const [quality, rate] = useState<SleepQuality>(d.sleep?.quality ?? 4)
  const [memo, write] = useState(d.sleep?.memo ?? '')
  const [tags, tag] = useState(d.sleep?.tags ?? [])
  const [all, expand] = useState(false)
  const minutes = calculateDuration(bed, wake)
  const common = ['exercise','reading','caffeine','late_screen','late_snack','stress']
  const choices = SLEEP_TAGS.filter(t => all || common.includes(t.value) || tags.includes(t.value))
  return <div className="entry sleep-form">
    <div className="sleep-stats"><span>醒来日期 {formatDate(d.date)}</span><b>{minutes ? duration(minutes) : '请检查时间'}</b></div>
    <TimePicker label="入睡" value={bed} onChange={setBed}/><TimePicker label="醒来" value={wake} onChange={setWake}/>
    <fieldset><legend>睡眠质量</legend><div className="segment quality-row">{QUALITY_OPTIONS.map(option =>
      <button key={option.value} aria-pressed={quality === option.value} onClick={() => rate(option.value)}>{option.label}</button>)}</div></fieldset>
    <fieldset><legend>影响因素</legend><div className="pills">
      {[...choices, ...tags.filter(v => !SLEEP_TAGS.some(t => t.value === v)).map(v => ({ label:v, value:v }))].map(({value,label}) =>
        <button key={value} aria-pressed={tags.includes(value)} onClick={() => tag(tags.includes(value) ? tags.filter(t => t !== value) : [...tags, value])}>{label}</button>)}
      <button onClick={() => expand(!all)}>{all ? '收起' : '更多'}<Icon name={all ? 'chevron-up' : 'chevron-down'} size={14}/></button>
    </div></fieldset>
    <label>备注<input maxLength={200} value={memo} placeholder="选填" onChange={e => write(e.target.value)}/></label>
    <button disabled={!minutes} className="primary" onClick={() => edit({ type:'sleep',bed,wake,quality,tags,memo })}><Icon name="check"/>保存睡眠</button>
  </div>
}

export function HealthPage() {
  const { d, open } = usePreview()
  const [sleeping, setSleeping] = useState(false)
  const sleep = d.sleep
  return <><SubHeader title="健康记录"/><div className="content health">
    <div className="segment view-switch"><button onClick={() => setSleeping(false)} aria-pressed={!sleeping}><Icon name="utensils"/>饮食与饮水</button>
      <button onClick={() => setSleeping(true)} aria-pressed={sleeping}><Icon name="moon"/>睡眠记录</button></div>
    {sleeping ? <section className="sleep-brief">
      <Heading>昨夜睡眠</Heading>
      {sleep && <><strong>{duration(d.sleepMinutes ?? 0)}</strong><div className="sleep-track"><Icon name="moon"/><b>{sleep.bedTime}</b>
        <i/><b>{sleep.wakeTime}</b><Icon name="sun"/></div><p>睡眠质量 {qualityText(sleep.quality)}</p>
        <p>{sleep.tags.map(v => SLEEP_TAGS.find(t => t.value === v)?.label ?? v).join(' · ')}</p><p>{sleep.memo}</p></>}
      <button className="primary" onClick={() => open('sleep')}><Icon name="edit"/>{sleep ? '编辑睡眠' : '记录睡眠'}</button>
    </section> : <div className="flow">
      <section><Heading action={() => open('water')} hint="记一笔">饮水</Heading><Water inline/></section>
      <section><Heading action={() => open('meal')} hint="饮食快记">饮食记录</Heading>
        {d.dietRecords.slice().sort((a,b) => a.time.localeCompare(b.time)).map(item =>
          <button key={item.id} className="log" onClick={() => open('meal', item.id)}>
            <span><small>{item.time} · {meals[item.type]}{item.feeling ? ' · ' + FEELING_LABELS[item.feeling] : ''}</small>
              <strong>{item.name}</strong></span><Icon name="edit" size={17}/></button>)}
        <button className="outlined" onClick={() => open('meal')}><Icon name="plus"/>记录一餐</button>
      </section></div>}
  </div></>
}
