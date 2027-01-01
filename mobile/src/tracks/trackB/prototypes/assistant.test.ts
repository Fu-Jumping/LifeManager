import { describe, expect, it } from 'vitest'
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter'
import { day, mutate } from './model'
import { answer, applyProposal, undoProposal } from './assistant'

const today = '2027-01-01'
const db = createDemoSeedDBData(today)

describe('仅本地的多轮对话 · 2027-01-01 周五', () => {
  it('读取当天记录，追问切到前一天，不能把其他日期的数据挪过来', () => {
    const first = answer(db, today, '今天专注了多久？')
    expect(first.text).toContain('95 分钟')
    const second = answer(db, today, '那昨天呢？', first.topic)
    expect(second.text).toContain('70 分钟')
    expect(second.date).toBe('2026-12-31')
    expect(answer(db, today, '明天的任务有哪些？').text).toContain('跑步装备')
    expect(answer(db, today, '今天喝了多少水？').text).toContain('1200')
    expect(answer(db, today, '昨晚睡了多久？').text).toContain('7小时55分钟')
  })
  it('只读、建议、缺量、闲聊和范围外的消息均不写数据', () => {
    for (const q of ['你好', '看看任务', '帮我分析今天的记录', '喝水了', '删除全部任务', '今天喝了 200 mL 水吗？', '替我写封信']) {
      expect(answer(db, today, q).proposal).toBeUndefined()
    }
    expect(answer(db, today, '新建任务 去取书', undefined, 'local-recall').proposal).toBeUndefined()
    expect(answer(db, today, '今天的天气').text).toContain('演示')
    expect(day(db, today).water).toBe(1200)
  })
  it('先出待确认，按用户改过的数值写入，撤销不影响后来增加的其他记录', () => {
    const draft = answer(db, today, '帮我记一下，喝了350毫升水').proposal!
    expect(draft).toMatchObject({ type: 'water', amount: 350, date: today })
    if (draft.type !== 'water') throw Error('未得到饮水建议')
    const saved = applyProposal(db, { ...draft, amount: 250 })!
    expect(day(saved.db, today).water).toBe(1450)
    const edited = mutate(saved.db, today, { type: 'water', amount: 500 })
    const undone = undoProposal(edited, saved.receipt)!
    expect(day(undone, today).water).toBe(1700)
    expect(undoProposal(undone, saved.receipt)).toBeNull()
  })
  it('任务保留日期，并保护随后手动改过的记录', () => {
    const draft = answer(db, today, '明天新建任务：还图书馆的书').proposal!
    expect(draft).toMatchObject({ type: 'task', date: '2027-01-02', title: '还图书馆的书' })
    const saved = applyProposal(db, draft)!
    expect(day(saved.db, today).tomorrowTasks.some(t => t.title === '还图书馆的书')).toBe(true)
    const item = day(saved.db, draft.date).tasks.find(t => t.title === '还图书馆的书')!
    expect(undoProposal(saved.db, saved.receipt)?.tasks).toEqual(db.tasks)
    const changed = mutate(saved.db, draft.date, { type: 'task', task: item })
    expect(undoProposal(changed, saved.receipt)).toBeNull()
  })
})
