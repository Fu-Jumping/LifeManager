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
    const unknown = answer(db, today, '今天的天气')
    expect(unknown.text).toMatch(/无法回答|查不到|没有相关记录/)
    expect(unknown.text).not.toMatch(/演示|样本|模型/)
    expect(unknown.proposal).toBeUndefined()
    expect(unknown.evidence).toBeUndefined()
    expect(answer(db, today, '删除全部任务').text).toContain('未修改')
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

describe('助手范围与本地演示', () => {
  it('回顾只列有内容的项目，保留当天的真实记录', () => {
    const summary = answer(db, '2026-12-30', '每日总结')
    expect(summary.text).toContain('75 分钟')
    expect(summary.text).toContain('2/2')
    expect(summary.text).not.toMatch(/0\s*\/\s*0|还没有饮水记录/)
    const empty = answer(db, '2025-01-01', '每日总结')
    expect(empty.text).not.toMatch(/0\s*\/\s*0|专注 0 分钟/)
  })

  it('分段回复保留原记录，复盘按日期列出有记录的专注分钟', () => {
    const first = answer(db, today, '今天专注了多久？')
    expect(first.sessions?.map(row => [row.id, row.duration])).toEqual([['fl-5',55],['fl-6',40]])
    expect(first.text).toContain('09:30–10:25  产品设计，55 分钟')
    expect(answer(db, today, '那昨天呢？', first.topic).sessions?.[0].startTime).toBe('09:15')
    expect(answer(db, today, '明天专注多久？').sessions).toBeUndefined()
    const weekly = answer(db, today, '近 7 天的专注')
    expect(weekly.focusDays?.map(item => item.minutes)).toEqual([0,0,50,60,75,70,95])
    expect(weekly.focusDays?.[0].date).toBe('2026-12-26')
  })
  it('本周复盘与桌面一致，含演示日在内往前数七天', () => {
    expect(answer(db, today, '帮我做本周复盘', undefined, 'weekly-reflection').text).toContain('12月26日至1月1日')
    expect(answer(db, today, '本周复盘').proposal).toBeUndefined()
    for (const label of ['近7天','近 7 天','最近七天','最近 7 天']) {
      expect(answer(db, today, label+'的任务完成情况', undefined, 'local-recall').text).toContain('12月26日至1月1日')
    }
  })
  it('缺少数量时允许补充。开放问题、否定和范围外的要求不充当任务建议', () => {
    const ask = answer(db, today, '帮我记一下喝水')
    expect(ask.text).toBe('这次喝了多少毫升？')
    expect(answer(db, ask.date, '300', ask.topic).proposal).toMatchObject({ amount:300 })
    expect(answer(db, ask.date, '300').proposal).toBeUndefined()
    expect(answer(db, ask.date, '300 mL', ask.topic).proposal).toMatchObject({ amount:300 })
    expect(answer(db, today, '不要创建任务 交作业').proposal).toBeUndefined()
    expect(answer(db, today, '帮我记后天的任务 回图书馆').proposal).toBeUndefined()
    expect(answer(db, today, '后天新建任务 回图书馆').proposal?.date).toBe('2027-01-03')
    expect(answer(db, today, '喝了-50毫升水').proposal).toBeUndefined()
    expect(answer(db,today,'我喝了 350 mL 水').proposal).toMatchObject({type:'water',amount:350})
    expect(answer(db,today,'我没喝 350 mL 水').proposal).toBeUndefined()
    expect(answer(db,today,'请帮我回看最近 7 天的任务完成情况与记录状态',undefined,'local-recall').text).toContain('12月26日至1月1日')
  })
})
