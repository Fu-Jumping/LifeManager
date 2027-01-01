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
