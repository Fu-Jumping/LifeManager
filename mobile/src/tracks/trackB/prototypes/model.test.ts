import { describe, expect, it } from 'vitest'
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter'
import { day, mutate, anchor, dates, eventsFor } from './model'

const ANCHOR_DATE = '2027-01-01'
const seed = () => createDemoSeedDBData(ANCHOR_DATE)

describe('M1-B-Proto · 2027-01-01 周五', () => {
  it('读取同一份年末、元旦和明日数据', () => {
    const data = seed()
    expect(anchor).toBe(ANCHOR_DATE)
    expect(dates[4]).toBe(ANCHOR_DATE)
    expect(day(data, dates[3]).journal).toContain('年底最后一天')
    const today = day(data, anchor)
    expect(today.minutes).toBe(95)
    expect(today.water).toBe(1200)
    expect(today.doneHabits).toBe(1)
    expect(today.sleep?.duration).toBe(475)
    expect(today.dietRecords).toHaveLength(2)
    expect(eventsFor(today).map(item => item.time)).toContain('07:45')
    expect(day(data, dates[5]).tasks.some(task => task.title.includes('跑步装备'))).toBe(true)
  })
  it('加水、记饮食不改变原始快照或相邻日期', () => {
    const db = seed()
    const water = mutate(db, anchor, { type: 'water', amount: 200 })
    const meal = mutate(water, anchor, { type: 'meal', name: '苹果', meal: 'snack', time: '13:45' })
    expect(day(meal, anchor).water).toBe(1400)
    expect(day(meal, anchor).dietRecords.at(-1)?.name).toBe('苹果')
    expect(day(db, anchor).water).toBe(1200)
    expect(day(meal, dates[3]).water).toBe(0)
    expect(day(meal, dates[3]).dietRecords).toHaveLength(0)
  })
  it('按醒来日期替换昨夜睡眠，拒绝零时长', () => {
    const db = seed()
    const entry = { type: 'sleep', bed: '23:15', wake: '07:15', quality: 4 } as const
    const next = mutate(db, anchor, entry)
    expect(day(next, anchor).sleep).toMatchObject({ duration: 480, quality: 4 })
    expect(day(next, dates[3]).sleep?.duration).toBe(470)
    expect(mutate(db, anchor, { ...entry, wake: entry.bed })).toBe(db)
  })
  it('勾选单日重复事项只变更当天，习惯和日记同步到汇总', () => {
    const db = seed()
    const task = day(db, anchor).tasks.find(item => item.occurrenceMeta)!
    const next = mutate(db, anchor, { type: 'task', task })
    expect(day(next, anchor).tasks.find(t => t.id === task.id)?.status).toBe('completed')
    expect(day(next, dates[5]).tasks.find(t => t.occurrenceMeta)?.status).toBe('todo')
    const changed = mutate(next, anchor, { type: 'habit', habit: db.habits[1] })
    expect(day(changed, anchor).doneHabits).toBe(2)
    expect(day(mutate(changed, anchor, { type: 'journal', text: '元旦' }), anchor).stats.words).toBe(2)
  })
})


describe('原型返修 · 每次操作仅影响对应记录', () => {
  it('按杯置量、撤回最近一笔、重新加水与单日上限', () => {
    const db = mutate(seed(), anchor, { type: 'setWater', amount: 1600 })
    expect(day(db, anchor).water).toBe(1600)
    const less = mutate(db, anchor, { type: 'undoWater' })
    expect(day(less, anchor).water).toBe(1200)
    const more = mutate(less, anchor, { type: 'water', amount: 350 })
    expect(day(more, anchor).water).toBe(1550)
    expect(mutate(more, anchor, { type: 'water', amount: 20000 })).toBe(more)
    expect(day(mutate(more, anchor, { type: 'setWater', amount: 0 }), anchor).water).toBe(0)
  })
  it('改一次重复任务的象限，再勾完成，不影响明日也不丢改动', () => {
    const db = seed()
    const task = day(db, anchor).tasks.find(t => t.occurrenceMeta)!
    const next = mutate(db, anchor, { type: 'saveTask', task: { ...task, quadrant: 'q4', title: '听一段英语' } })
    const item = day(next, anchor).tasks.find(t => t.id === task.id)!
    expect(item).toMatchObject({ quadrant: 'q4', title: '听一段英语' })
    const finished = mutate(next, anchor, { type: 'task', task: item })
    expect(day(finished, anchor).tasks.find(t => t.id === task.id)).toMatchObject({ quadrant: 'q4', status: 'completed' })
    expect(day(finished, dates[5]).tasks.find(t => t.occurrenceMeta)).toMatchObject({ title: task.title, quadrant: 'q2' })
  })
  it('改午餐保留其余字段，不重复计算餐数', () => {
    const db = seed()
    const next = mutate(db, anchor, { type: 'meal', id: 'diet-2', name: '牛肉饭', meal: 'lunch', time: '12:30', feeling: 'full' })
    expect(day(next, anchor).dietRecords).toHaveLength(2)
    expect(day(next, anchor).dietRecords.at(-1)).toMatchObject({ name: '牛肉饭', cost: 19, feeling: 'full' })
  })
  it('日记按可见字数，睡眠保留备注，空日不借用今天的内容', () => {
    const db = mutate(seed(), anchor, { type: 'journal', text: '**元旦**' })
    expect(day(db, anchor).stats.words).toBe(2)
    const slept = mutate(db, anchor, { type: 'sleep', bed: '00:10', wake: '06:30', quality: 3, tags: ['reading'] })
    expect(day(slept, anchor).sleep).toMatchObject({ duration: 380, memo: db.sleepRecords.at(-1)?.memo, tags: ['reading'] })
    expect(day(db, '2026-11-11').habits).toEqual([])
    expect(day(db, '2026-11-11').journal).toBe('')
  })
})

describe('随记录回看补记内容', () => {
  it('同一天反复保存睡眠仍只有一笔，区分在床与净睡眠，不合并午睡', () => {
    const entry = { type: 'sleep', bed: '23:30', wake: '07:00', quality: 4, sleepLatencyMinutes: 15,
      wakeEnergy: 5, nightAwakenings: 2, naps: [{ id:'nap', startTime:'13:00', endTime:'13:20', duration:20 }] } as const
    const db = mutate(seed(), anchor, { ...entry, naps: [...entry.naps] })
    const next = mutate(db, anchor, { ...entry, quality: 5, naps: [...entry.naps] })
    expect(day(next, anchor).sleepMinutes).toBe(435)
    expect(day(next, anchor).sleep).toMatchObject({ quality: 5, wakeEnergy: 5, nightAwakenings: 2, naps: [{ duration: 20 }] })
    expect(next.sleepRecords.filter(row => row.date === anchor)).toHaveLength(1)
    expect(mutate(next, anchor, { ...entry, naps: [], sleepLatencyMinutes: 500 })).toBe(next)
    expect(mutate(next, anchor, { ...entry, naps: [...entry.naps, {...entry.naps[0], id:'two'}] })).toBe(next)
  })
  it('只记午睡不伪造夜间数据，时间线单列', () => {
    const db = mutate(seed(),anchor,{type:'sleep',bed:'',wake:'',quality:4,naps:[{id:'midday',startTime:'12:20',endTime:'12:35',duration:15}]})
    const data = day(db,anchor)
    expect(data.sleepMinutes).toBeUndefined()
    expect(data.napMinutes).toBe(15)
    expect(eventsFor(data).filter(row => row.kind === 'sleep')).toEqual([expect.objectContaining({time:'12:20',title:'午睡'})])
  })
  it('饮食可以更正标签、取消感受，饮水目标仅影响该日', () => {
    const db = mutate(seed(), anchor, {type:'meal', id:'diet-2', name:'拌饭', time:'12:15', meal:'lunch', tags:['light'], feeling:null})
    const lunch = day(db, anchor).dietRecords.find(m => m.id === 'diet-2')
    expect(lunch?.tags).toEqual(['light'])
    expect(lunch?.feeling).toBeUndefined()
    expect(mutate(db, anchor, { type:'goal', amount:499 })).toBe(db)
    const next = mutate(db, anchor, { type:'goal', amount:2250 })
    expect(day(next, anchor).goal).toBe(2250)
    expect(day(next, dates[3]).goal).toBe(day(db, dates[3]).goal)
  })
})
