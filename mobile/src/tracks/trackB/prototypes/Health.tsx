/** @jsxImportSource react */
import { useEffect, useState } from 'react'
import type { DietFeeling, FoodSource, MealType, SleepNapSession, SleepQuality } from '@/shared/desktopCore'
import { FEELING_LABELS, TAG_LABELS } from '@desktop-core/constants/diet'
import { QUALITY_OPTIONS, SLEEP_TAGS, WAKE_ENERGY_OPTIONS } from '@desktop-core/components/Sleep/constants'
import { MAX_WATER_AMOUNT_ML, MAX_WATER_GOAL_ML, MIN_WATER_GOAL_ML } from '@desktop-core/commands/waterModel'
import { calculateDuration } from '@desktop-core/utils/timeUtils'
import { parseHourMinute } from '@desktop-core/utils/logicalDate'
import { calculateSleepTrendMetrics, hasMainNightSleepRecord, resolveNetSleepDurationMinutes } from '@desktop-core/services/wellnessTrends'
import { anchor, offset, pad, clockAt, eventsFor, demoTime, duration, formatDate, meals, qualityText, sleepError } from './model'
import { Heading, Icon, SubHeader, Tool, usePreview } from './ui'
import { Still } from './Stills'

export function Meal() {
  const { db, edit, d, target } = usePreview()
  const existing = d.dietRecords.find(item => item.id === target)
  const [name, setName] = useState(existing?.name ?? '')
  const [meal, setMeal] = useState<MealType>(existing?.type ?? 'snack')
  const [time, setTime] = useState(existing?.time ?? demoTime)
  const [cost, setCost] = useState(existing?.cost?.toString() ?? '')
  const [feeling, feel] = useState<DietFeeling | undefined>(existing?.feeling)
  const [tags, setTags] = useState<FoodSource[]>(existing?.tags ?? [])
  return <form className="entry meal-form" onSubmit={event => {
    event.preventDefault()
    if (name.trim() && time) edit({ type:'meal', name, meal, time, id:existing?.id, tags, feeling:feeling ?? null, cost:cost ? Number(cost) : null })
  }}>
    <div className="entry-fields">
      <div className="meal-types" role="group" aria-label="餐次">{(Object.keys(meals) as MealType[]).map(key =>
        <button type="button" key={key} aria-pressed={meal === key} onClick={() => setMeal(key)}><Still kind={key}/>{meals[key]}</button>)}</div>
      <label>食物名称<input aria-label="食物名称" required maxLength={100}
        value={name} onChange={e => setName(e.target.value)}/></label>
      <fieldset><legend>常吃列表</legend><div className="pills favorites">{db.dietFavorites?.filter(f => !f.deletedAt).map(f =>
        <button type="button" key={f.id} aria-pressed={name === f.name} aria-label={'填入 ' + f.name}
          onClick={() => { setName(f.name); feel(f.feeling); setTags(f.tags) }}><Icon name="star" size={15}/>{f.name}</button>)}</div></fieldset>
      <div className="field-pair"><label>用餐时间<input type="time" required value={time} onChange={e => setTime(e.target.value)}/></label>
        <label>花费（元）<input type="number" min="0" step="0.01" inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)}/></label></div>
      <fieldset><legend>餐后感受</legend><div className="pills feelings">
        {(['hungry','perfect','full','stuffed','greasy','light'] as const).map(key =>
          <button type="button" key={key} aria-pressed={feeling === key} onClick={() => feel(feeling === key ? undefined : key)}>{FEELING_LABELS[key]}</button>)}
      </div></fieldset>
      <details><summary>饮食标签 {tags.length > 0 && <small>{tags.map(key => TAG_LABELS[key]).join('、')}</small>}</summary>
        <div className="pills">{(Object.keys(TAG_LABELS) as FoodSource[]).map(key => <button type="button" key={key} aria-pressed={tags.includes(key)}
          onClick={() => setTags(tags.includes(key) ? tags.filter(t => t !== key) : [...tags,key])}>{TAG_LABELS[key]}</button>)}</div></details>
    </div>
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
    return interactive ? <button key={i} aria-label={'第 ' + (i+1) + ' 杯，设为 ' + target + ' mL'} aria-pressed={i < filled}
      onClick={() => edit({ type: 'setWater', amount: target })}>{cup}</button> : <span key={i}>{cup}</span>
  })}</div>
}
export function Water({ inline = false }: { inline?:boolean }) {
  const { d, edit, target, open } = usePreview()
  const [amount, change] = useState('')
  const [goal, setGoal] = useState(String(d.goal))
  useEffect(() => setGoal(String(d.goal)), [d.goal])
  const validGoal = Number.isSafeInteger(+goal) && +goal >= MIN_WATER_GOAL_ML && +goal <= MAX_WATER_GOAL_ML
  const valid = Number.isSafeInteger(+amount) && +amount > 0 && +amount + d.water <= MAX_WATER_AMOUNT_ML
  const intakes = d.intakes.slice().reverse().sort((a,b) => Number(b.intakeId === target)-Number(a.intakeId === target))
  return <div className={'water-form' + (inline ? ' inline-water' : '')}>
    <div className="drink"><div><strong>{d.water}</strong> / {d.goal} mL
      <span>{d.water >= d.goal ? '已达标' : '还差 ' + (d.goal - d.water) + ' mL'}</span>
      <progress value={Math.min(d.goal,d.water)} max={d.goal} aria-label="饮水进度"/></div><Still kind="water"/></div>
    <div className="water-actions">{[200,350,500].map(n => <button key={n} onClick={() => edit({ type:'water', amount:n })}>+{n} mL</button>)}
      <button disabled={!d.intakes.length} aria-label="撤回上一笔饮水" onClick={() => edit({type:'undoWater'})}><Icon name="undo" size={16}/>撤回</button></div>
    {inline ? <button className="intake-link" onClick={() => open('water')}>{d.intakes.length} 笔饮水 · 明细与目标<Icon name="chevron-right" size={15}/></button> : <>
      <form className="custom-amount" onSubmit={event => { event.preventDefault(); if (valid) edit({type:'water', amount:+amount}) }}>
        <label>饮水量（mL）<input type="number" required inputMode="numeric" min="1" max={MAX_WATER_AMOUNT_ML-d.water}
          aria-label="饮水量" value={amount} onChange={e => change(e.target.value)}/></label>
        <button className="solid-small" type="submit" disabled={!valid}><Icon name="plus"/>记一笔</button>
      </form>
      {amount && !valid && <p role="alert">请填正整数，单日累计最多 20,000 mL</p>}
      <details><summary>饮水目标 <small>{d.goal} mL</small></summary>
        <form className="water-goal-form" onSubmit={e => { e.preventDefault(); if (validGoal) edit({type:'goal', amount:+goal}) }}>
          <div className="segment">{[1500,2000,2500,3000].map(n => <button type="button" key={n} aria-pressed={+goal === n} onClick={() => setGoal(String(n))}>{n}</button>)}</div>
          <div className="custom-amount"><input type="number" min={MIN_WATER_GOAL_ML} max={MAX_WATER_GOAL_ML} step="1" inputMode="numeric"
            aria-label="每日饮水目标（毫升）" value={goal} onChange={e => setGoal(e.target.value)}/>
            <button className="outlined" type="submit" disabled={!validGoal || +goal === d.goal}>更新目标</button></div>
          {!validGoal && <p role="alert">请填 500 到 5,000 之间的整数</p>}
        </form>
      </details>
      <details><summary>按杯调整总量 <small>每杯 200 mL</small></summary><Cups interactive/></details>
      <section className="intakes"><h3>饮水明细 <small>{intakes.length} 笔</small></h3>
        {intakes.map(i => <div key={i.intakeId} data-current={target === i.intakeId}><time>{i.time}</time><b>{i.amount} mL</b>
          <Tool icon="undo" label={'撤回 ' + i.time + ' 的 ' + i.amount + ' mL'} onClick={() => edit({type:'undoWater', intakeId:i.intakeId})}>撤回</Tool></div>)}
        {!intakes.length && <p className="empty">这一天还没记过水</p>}
      </section></>}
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
  const [napOnly, onlyNap] = useState(!!d.napMinutes && !d.sleepMinutes)
  const [bed, setBed] = useState(d.sleep?.bedTime || '23:00')
  const [wake, setWake] = useState(d.sleep?.wakeTime || '07:00')
  const [quality, rate] = useState<SleepQuality>(d.sleep?.quality ?? 4)
  const [wakeEnergy, setWakeEnergy] = useState<SleepQuality | undefined>(d.sleep?.wakeEnergy)
  const [latency, setLatency] = useState(d.sleep?.sleepLatencyMinutes?.toString() ?? '')
  const [awakenings, setAwakenings] = useState(d.sleep?.nightAwakenings?.toString() ?? '')
  const [naps, setNaps] = useState<SleepNapSession[]>(d.sleep?.naps ?? [])
  const [memo, write] = useState(d.sleep?.memo ?? '')
  const [tags, tag] = useState(d.sleep?.tags ?? [])
  const [all, expand] = useState(false)
  const minutes = calculateDuration(bed, wake)
  const lag = !napOnly && latency ? +latency : undefined
  const wakes = !napOnly && awakenings ? +awakenings : undefined
  const error = napOnly && !naps.length ? '请添加一段午睡' : sleepError(napOnly ? '' : bed,napOnly ? '' : wake,lag,wakes,naps)
  const net = Math.max(0,minutes - (lag ?? 0))
  const common = ['exercise','reading','caffeine','late_screen','late_snack','stress']
  const choices = SLEEP_TAGS.filter(t => all || common.includes(t.value) || tags.includes(t.value))
  return <div className="entry sleep-form">
    <div className="entry-fields">
      <div className="sleep-stats"><div><span>{napOnly ? '午睡' : '净睡眠'}</span>
        <b>{napOnly ? duration(naps.reduce((sum,n) => sum+n.duration,0)) : net ? duration(net) : '请检查时间'}</b>
        {!napOnly && net !== minutes && <small>在床 {duration(minutes)}</small>}</div><Still kind="sleep"/></div>
      {(!d.sleep || !d.sleepMinutes) && <div className="segment"><button aria-pressed={!napOnly} onClick={() => onlyNap(false)}>夜间睡眠</button>
        <button aria-pressed={napOnly} onClick={() => onlyNap(true)}>只记午睡</button></div>}
      {!napOnly && <>
      <TimePicker label="入睡" value={bed} onChange={setBed}/><TimePicker label="醒来" value={wake} onChange={setWake}/></>}
      <fieldset><legend>睡眠质量</legend><div className="segment quality-row">{QUALITY_OPTIONS.map(option =>
        <button key={option.value} aria-pressed={quality === option.value} onClick={() => rate(option.value)}>{option.label}</button>)}</div></fieldset>
      <fieldset><legend>起床精力</legend><div className="segment quality-row">{WAKE_ENERGY_OPTIONS.map(option =>
        <button key={option.value} type="button" aria-pressed={wakeEnergy === option.value} onClick={() => setWakeEnergy(wakeEnergy === option.value ? undefined : option.value)}>{option.label}</button>)}</div></fieldset>
      {!napOnly && <details><summary>入睡耗时与夜醒 <small>{latency && latency+' 分钟'} {awakenings && awakenings+' 次'}</small></summary>
      <div className="field-pair">
        <label>入睡耗时（分钟）<input type="number" aria-label="入睡耗时" min="0" max="360" step="1" inputMode="numeric" value={latency}
          onChange={event => setLatency(event.target.value)}/></label>
        <label>夜醒次数<input type="number" aria-label="夜醒次数" min="0" max="20" step="1" inputMode="numeric" value={awakenings}
          onChange={event => setAwakenings(event.target.value)}/></label>
      </div></details>}
      <details><summary>影响因素 {tags.length > 0 && <small>{tags.map(v => SLEEP_TAGS.find(t => t.value === v)?.label ?? v).join('、')}</small>}</summary><div className="pills">
        {[...choices, ...tags.filter(v => !SLEEP_TAGS.some(t => t.value === v)).map(v => ({ label:v, value:v }))].map(({value,label}) =>
          <button key={value} aria-pressed={tags.includes(value)} onClick={() => tag(tags.includes(value) ? tags.filter(t => t !== value) : [...tags, value])}>{label}</button>)}
        <button onClick={() => expand(!all)}>{all ? '收起' : '更多'}<Icon name={all ? 'chevron-up' : 'chevron-down'} size={14}/></button>
      </div></details>
      <details className="nap-list" key={String(napOnly)} open={napOnly}><summary>午睡 {naps.length > 0 && <small>{naps.length} 段</small>}</summary>
        {naps.map((nap,index) => <div className="nap-item" key={nap.id}><div className="nap-row">
          <label>开始<input type="time" aria-label={'午睡' + (index+1) + '开始时间'} value={nap.startTime}
            onChange={event => setNaps(items => items.map(item => item.id === nap.id ? { ...item, startTime:event.target.value, duration:calculateDuration(event.target.value,item.endTime) } : item))}/></label>
          <label>结束<input type="time" aria-label={'午睡' + (index+1) + '结束时间'} value={nap.endTime}
            onChange={event => setNaps(items => items.map(item => item.id === nap.id ? { ...item, endTime:event.target.value, duration:calculateDuration(item.startTime,event.target.value) } : item))}/></label>
          <Tool icon="close" label={'删除第' + (index+1) + '段午睡'} onClick={() => setNaps(items => items.filter(item => item.id !== nap.id))}/>
        </div><label>午睡备注<input value={nap.note ?? ''} onChange={e => setNaps(items => items.map(item => item.id === nap.id ? {...item,note:e.target.value} : item))}/></label></div>)}
        <Tool className="outlined" icon="plus" label="添加午睡" onClick={() => setNaps(items => [...items, {
          id:'nap-' + crypto.randomUUID(), startTime:'13:00', endTime:'13:30', duration:30, source:'manual',
        }])}>添加午睡</Tool>
      </details>
      <details><summary>备注 {memo && <small>{memo}</small>}</summary><label><textarea aria-label="备注" maxLength={400} rows={3} value={memo} onChange={event => write(event.target.value)}/></label></details>
    </div>
    <div className="sleep-save">{error && <p role="alert">{error}</p>}
    <button disabled={!!error} className="primary" onClick={() => edit({
      type:'sleep',bed:napOnly ? '' : bed,wake:napOnly ? '' : wake,quality,wakeEnergy,sleepLatencyMinutes:lag,
      nightAwakenings:wakes,naps,tags,memo,
    })}><Icon name="check"/>保存睡眠</button></div>
  </div>
}

function MealDiary() {
  const { d, open, route } = usePreview()
  const cost = d.dietRecords.reduce((sum,item) => sum + (item.cost ?? 0),0)
  return <section className="meal-diary"><Heading action={() => open('meal')} hint="饮食快记">饮食记录</Heading>
    {route === '竹笺' && <div className="meal-sum">{formatDate(d.date)} · 已记 {d.dietRecords.length} 餐{cost > 0 && <b>合计 ¥{+cost.toFixed(2)}</b>}</div>}
    {d.dietRecords.slice().sort((a,b) => a.time.localeCompare(b.time)).map(item =>
      <button key={item.id} className="log" onClick={() => open('meal',item.id)}>
        <Still kind={item.type}/><span><small>{item.time} · {meals[item.type]}{item.feeling ? ' · ' + FEELING_LABELS[item.feeling] : ''}</small>
          <strong>{item.name}</strong></span>{item.cost !== undefined && <b>¥{item.cost}</b>}<Icon name="edit" size={17}/></button>)}
    {!d.dietRecords.length && <p className="empty">这一天还没记过餐食</p>}
    <button className="outlined" onClick={() => open('meal')}><Icon name="plus"/>记录一餐</button>
  </section>
}
function DietTimeline() {
  const { d, open } = usePreview()
  const items = eventsFor(d).filter(event => event.kind === 'meal' || event.kind === 'water')
  return <div className="diet-timeline">
    <div className="diet-totals"><button onClick={() => open('meal')}><Still kind="meal"/><span>已记 {d.dietRecords.length} 餐<b>记录一餐</b></span><Icon name="plus" size={17}/></button>
      <button onClick={() => open('water')}><Still kind="water"/><span>{d.water} mL<b>喝水</b></span><Icon name="plus" size={17}/></button></div>
    <Heading>{formatDate(d.date)} · 饮食与饮水</Heading>
    {items.map(event => <button key={event.id} className="log" onClick={() => open(event.kind === 'water' ? 'water' : 'meal',event.id)}>
      <time>{event.time}</time><i data-kind={event.kind}/><span><small>{event.title}</small><strong>{event.detail}</strong></span><Icon name="chevron-right" size={16}/></button>)}
    {!items.length && <p className="empty">当天还没有饮食与饮水记录</p>}
  </div>
}
function SleepTrend() {
  const { d, db, setDate } = usePreview()
  const trend = calculateSleepTrendMetrics(db.sleepRecords, d.date, anchor)
  const points = Array.from({length:7}, (_, i) => {
    const date = offset(trend.window.startDate, i)
    const record = trend.records.find(item => item.date === date)
    return { date, minutes:record && hasMainNightSleepRecord(record) ? resolveNetSleepDurationMinutes(record) : 0 }
  })
  const peak = Math.max(1,...points.map(item => item.minutes))
  const mean = trend.averageDurationMinutes
  return <section className="sleep-week" aria-label="近七天睡眠趋势">
    <header><h3>近七天睡眠</h3><small>{formatDate(trend.window.startDate)} – {formatDate(trend.window.endDate)}</small></header>
    <p>{mean === null ? '没有夜间睡眠记录' : trend.recordedNights+' 晚有记录，平均睡了'+duration(Math.round(mean))}</p>
    <div>{points.map(({date,minutes}) => <button key={date} aria-pressed={date===d.date} disabled={!minutes}
      aria-label={date+' '+(minutes ? duration(minutes) : '未记录')} onClick={() => setDate(date)}>
      <span>{minutes ? Math.floor(minutes/60)+':'+pad(minutes%60) : '—'}</span>
      <i style={{height:minutes ? 55*minutes/peak : 3}}/>{Number(date.slice(-2))}日
    </button>)}</div>
  </section>
}
export function HealthPage() {
  const { d, open, route, page } = usePreview()
  const category=page==='sleep'||page==='meals'
  const [sleeping, setSleeping] = useState(page==='sleep')
  const sleep = d.sleep
  const energy = WAKE_ENERGY_OPTIONS.find(option => option.value === sleep?.wakeEnergy)?.label
  const details = [
    sleep?.sleepLatencyMinutes !== undefined && '入睡耗时 ' + sleep.sleepLatencyMinutes + ' 分钟',
    sleep?.nightAwakenings !== undefined && '夜醒 ' + sleep.nightAwakenings + ' 次',
  ].filter(Boolean).join(' · ')
  return <><SubHeader title={category ? sleeping?'睡眠记录':'饮食与饮水' : '健康记录'}/><div className={'content health health-' + route}>
    {!category && <div className="segment view-switch"><button onClick={() => setSleeping(false)} aria-pressed={!sleeping}><Icon name="utensils"/>饮食与饮水</button>
      <button onClick={() => setSleeping(true)} aria-pressed={sleeping}><Icon name="moon"/>睡眠记录</button></div>}
    {sleeping ? <section className="sleep-brief">
      <Heading>{sleep && !d.sleepMinutes ? '午睡' : '昨夜睡眠'}</Heading>
      {sleep && <><strong>{duration(d.sleepMinutes ?? d.napMinutes)}</strong>{d.sleepMinutes !== undefined && <div className="sleep-track"><Icon name="moon"/><b>{sleep.bedTime}</b>
        <i/><b>{sleep.wakeTime}</b><Icon name="sun"/></div>}
        <p>睡眠质量 {qualityText(sleep.quality)}{energy && ' · 起床精力 ' + energy}</p>
        {details && <p>{details}</p>}
        {!!sleep.naps?.length && <p>午睡 {sleep.naps.map(nap => nap.startTime + '–' + nap.endTime).join('、')}</p>}
        {!!sleep.tags.length && <p>影响因素：{sleep.tags.map(v => SLEEP_TAGS.find(t => t.value === v)?.label ?? v).join('、')}</p>}
        {!!sleep.memo && <p>备注：{sleep.memo}</p>}</>}
      <button className="primary" onClick={() => open('sleep')}><Icon name="edit"/>{sleep ? '编辑睡眠' : '记录睡眠'}</button>
      <SleepTrend/>
    </section> : route === '拾光' ? <DietTimeline/> : <div className="flow">
      {route === '竹笺' && <MealDiary/>}
      <section><Heading action={() => open('water')} hint="记一笔">饮水</Heading><Water inline/></section>
      {route === '刻度' && <MealDiary/>}
    </div>}
  </div></>
}
