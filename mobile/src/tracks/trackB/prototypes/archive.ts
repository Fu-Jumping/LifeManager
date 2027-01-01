import { getSceneLabel, getStatusLabel, type DBData } from '@/shared/desktopCore'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { anchor, day, eventsFor, offset } from './model'

export const labels = { diary:'日记', meal:'饮食', water:'饮水', sleep:'睡眠', focus:'专注', task:'任务', habit:'习惯' }
export type Kind = keyof typeof labels
export type Item = { key: string; date: string; time?: string; kind: Kind; title: string; detail: string; target?: string }
export type ArchiveState = { query:string; kind:Kind|'all'; period:'week'|'all'; date?:string; expanded?:string; month?:string }
export const initialArchive: ArchiveState = { query:'', kind:'all', period:'all' }

// Only dates represented in the demo are indexed. Future plans live in task management.
export function buildArchive(db: DBData): Item[] {
  const dates = new Set(Object.keys(db.journals))
  for (const group of [db.dietRecords, db.waterRecords, db.sleepRecords, db.focusLogs, db.habitRecords]) {
    for (const item of group) dates.add(item.date)
  }
  for (const task of db.tasks) for (const date of [task.planDate, task.startDate]) if (date) dates.add(date)
  for (const task of db.taskOccurrences ?? []) dates.add(task.occurrenceDate)
  return [...dates].filter(date => date <= anchor).sort().reverse().flatMap(date => {
    const d = day(db, date)
    const results: Item[] = eventsFor(d).map(event => {
      const note = event.kind === 'focus' ? d.focusLogs.find(log => log.id === event.id)?.content : event.kind === 'sleep' ? d.sleep?.memo : ''
      return { ...event, key:event.kind + ':' + date + ':' + event.id, date, target:event.id,
        detail:[event.detail,note].filter(Boolean).join(' · ') }
    })
    const journal = stripMarkdownToPlainText(d.journal, { preserveLineBreaks:true })
    if (journal) results.push({ key:'diary:' + date, date, kind:'diary', title:'日记', detail:journal })
    for (const task of d.tasks) results.push({ key:'task:' + date + ':' + task.id, date, time:task.startTime, kind:'task',
      title:task.title, detail:[getStatusLabel(task.status), getSceneLabel(task.scene), task.description].filter(Boolean).join(' · '), target:task.id })
    for (const habit of d.habits) {
      const record = d.record(habit)
      if (record) results.push({ key:'habit:' + date + ':' + habit.id, date, kind:'habit', title:habit.title,
        detail:(record.completed ? '已打卡 · ' : '') + (record.value ?? 0) + ' / ' + habit.goal + ' ' + habit.unit, target:habit.id })
    }
    return results.sort((a,b) => (b.time ?? '').localeCompare(a.time ?? ''))
  })
}
export function filterArchive(items:Item[], query:string, kind:ArchiveState['kind'], period:ArchiveState['period']) {
  const term = query.trim().toLocaleLowerCase()
  const since = offset(anchor,-6)
  return items.filter(item => (period === 'all' || item.date >= since) && (kind === 'all' || item.kind === kind)
    && [item.title, item.detail, labels[item.kind], item.date, item.time].some(value => value?.toLocaleLowerCase().includes(term)))
}
