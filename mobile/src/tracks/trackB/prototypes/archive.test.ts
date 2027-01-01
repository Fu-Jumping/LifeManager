import { describe, expect, it } from 'vitest'
import { anchor, createPreviewData, mutate, offset, sleepError } from './model'
import { buildArchive, filterArchive } from './archive'

describe('跨日检索和日期边界', () => {
  it('完整查找日记、专注内容和新增的饮水，包括今天和往前第六天', () => {
    let db = createPreviewData()
    for (const delta of [-7,-6,0]) db = mutate(db, offset(anchor, delta), { type:'journal', text:'长文'.repeat(100) + '草木染' })
    db = mutate(db, anchor, { type:'water', amount:315 })
    const archive = buildArchive(db)
    expect(filterArchive(archive, '草木染', 'diary', 'week').map(i => i.date)).toEqual([anchor, offset(anchor,-6)])
    expect(filterArchive(archive, '草木染', 'all', 'all')).toHaveLength(3)
    expect(filterArchive(archive, '315', 'water', 'week')).toHaveLength(1)
    expect(filterArchive(archive, '拆解', 'focus', 'week')).toHaveLength(1)
    expect(archive.find(i => i.kind === 'task')?.detail).not.toMatch(/life|work|study/)
  })
  it('即使当天只有打卡，也能查到', () => {
    const db = createPreviewData()
    const date = '2026-12-30'
    const bare = { ...db, journals:{}, dietRecords:[], waterRecords:[], sleepRecords:[], focusLogs:[], tasks:[] }
    expect(buildArchive(bare).filter(x => x.date === date && x.kind === 'habit')).toHaveLength(2)
  })
  it('与桌面睡眠编辑一致，允许短暂跨夜，拒绝超过八小时的午睡', () => {
    const test = (startTime:string,endTime:string) => sleepError('22:00','06:00',0,0,[{id:'nap',startTime,endTime,duration:0}])
    expect(test('23:50','00:20')).toBe('')
    expect(test('09:00','17:01')).toContain('8 小时')
  })
})
