import type { AIChatMessage, AIChatSession, DBData, FocusLog, Task } from '@/shared/desktopCore'
import { MAX_WATER_AMOUNT_ML } from '@desktop-core/commands/waterModel'
import { AI_QUICK_TASK_MODES, type AIQuickTaskModeId } from '@desktop-core/shared/ai/quickTaskModes'
import { isValidCalendarDate } from '@desktop-core/utils/logicalDate'
import { resolveReflectionWindow } from '@desktop-core/services/reflectionWindow'
import { anchor, day, duration, formatDate, meals, mutate, newTask, offset, qualityText, weekOf } from './model'

export const modes = AI_QUICK_TASK_MODES.filter(m =>
  ['quick-capture', 'local-recall', 'weekly-reflection', 'daily-checkin'].includes(m.id))
export type Proposal = { type: 'task'; date: string; title: string } | { type: 'water'; date: string; amount: number }
export type Receipt = { type: 'task'; value: Task } | { type: 'water'; date: string; id: string; amount: number }
type Topic = 'task' | 'water' | 'focus' | 'diary' | 'sleep' | 'habit' | 'meal' | 'course' | 'summary' | 'askAmount' | 'askTask'
export interface Reply {
  date: string
  text: string
  topic?: Topic
  evidence?: string
  proposal?: Proposal
  sessions?: Pick<FocusLog, 'id' | 'tag' | 'startTime' | 'endTime' | 'duration'>[]
  focusDays?: { date: string; minutes: number }[]
}
export type Message = Pick<AIChatMessage, 'id' | 'sessionId' | 'quickMode' | 'status' | 'role'> & Reply & {
  receipt?: Receipt
  action?: 'pending' | 'cancelled' | 'saved' | 'undone'
  stopped?: boolean
  draft?: { date: string; value: string }
}
export interface Thread extends Pick<AIChatSession, 'id' | 'title' | 'pinned'> {
  messages: Message[]
  draft: string
  mode?: AIQuickTaskModeId
}
export const freshThread = (id: string): Thread => ({ id, title: '新对话', messages: [], draft: '' })

function requestedDate(text: string, selected: string) {
  const explicit = text.match(/(?:(\d{4})[-年])?(\d{1,2})[-月](\d{1,2})日?/)
  if (explicit) {
    const date = [explicit[1] || selected.slice(0, 4), explicit[2].padStart(2, '0'), explicit[3].padStart(2, '0')].join('-')
    return isValidCalendarDate(date) ? date : ''
  }
  if (/前天/.test(text)) return offset(anchor, -2)
  if (/昨天|昨日|昨晚的任务/.test(text)) return offset(anchor, -1)
  if (/后天/.test(text)) return offset(anchor, 2)
  if (/明天|明日|明早/.test(text)) return offset(anchor, 1)
  if (/今天|今日|今晚|今早|昨晚|昨夜/.test(text)) return anchor
  return selected
}

function review(db: DBData, date: string, weekly: boolean): Reply {
  const { weekStart } = resolveReflectionWindow(date)
  const dates = weekly ? weekOf(date).filter(key => key <= anchor) :
    Array.from({ length: 7 }, (_, i) => offset(weekStart, i)).filter(key => key <= anchor)
  if (!dates.length) return { date, text: '这个时间段还没开始，暂时没有可回看的记录。' }
  const days = dates.map(key => day(db, key))
  const sum = (read: (item: typeof days[number]) => number) => days.reduce((n, item) => n + read(item), 0)
  const span = formatDate(dates[0]) + '至' + formatDate(dates[dates.length - 1])
  const sleep = days.filter(d => d.sleepMinutes)
  const sleepLine = sleep.length ? '有睡眠记录的 ' + sleep.length + ' 晚，平均睡了' +
    duration(Math.round(sum(d => d.sleepMinutes ?? 0) / sleep.length)) + '。' : '没有睡眠记录。'
  return { date, text: span + '，共记录了 ' + sum(d => d.minutes) + ' 分钟专注，完成 ' + sum(d => d.done) +
    ' 项计划，写了 ' + days.filter(d => d.stats.words).length + ' 篇日记。\n' + sleepLine,
    focusDays: days.map(({ date, minutes }) => ({ date, minutes })),
    evidence: span + ' · 每日总结' }
}

// These are finite local interactions. Never call a provider or infer that a query authorizes a write.
export function answer(db: DBData, selected: string, input: string, last?: Topic, mode?: AIQuickTaskModeId): Reply {
  const text = input.trim()
  const date = requestedDate(text, selected)
  if (!date) return { date: selected, text: '没有这个日期，请检查月份和日子。' }
  const label = formatDate(date)
  const d = day(db, date)
  const question = /[?？]|多少|还有|哪些|没做|几[杯项个点次小时]|多久|怎么样|如何|是否|了吗|建议|分析|查看|查一下|能不能|是不是|[吗么]$/.test(text)
  const readOnly = mode === 'local-recall' || mode === 'weekly-reflection' || mode === 'daily-checkin'
  const water = /[喝饮补].{0,12}水|水量|饮水|水喝/.test(text.replace(/\s+/g,''))
  const amount = text.normalize('NFKC').match(/(?<![-−.\d])(\d{1,6})\s*(?:毫升|ml)/i)
    ?? (last === 'askAmount' ? text.normalize('NFKC').match(/^(\d{1,6})$/) : null)
  const follow = /^(那|再看|换成|然后|还有|前天|昨天|昨日|明天|今日|今天|明日|这天|上[一周]|比|\d+月)/.test(text)
  const reply = (topic: Topic, value: string, source: string): Reply => ({ date, topic, text: value, evidence: label + ' · ' + source })
  if (/没喝|并未|不想|不打算|不添加|不记录|删除|清空|移除|重置|(?:帮我)?撤[销回]|改成|修改|批量|取消任务|改期|不要|不用|不需要|别记|别加|别创/.test(text)) {
    return { date, text: '未修改任何记录。' }
  }
  if (!readOnly && !question) {
    const task = text.match(/(?:新建|创建|添加|新增|加一个|加个|记一?个?|安排)(?:一[个项条]|个)?(?:待办|任务|计划)[\s：:，,为]*([\s\S]*)/)
      ?? text.match(/^(?:待办|任务)[：:\s]+(.+)/)
    if (task || (last === 'askTask' && !water && !amount)) {
      const title = (task?.[1] ?? text).trim().replace(/^(?:明天|今天|后天|昨天)[，,\s]*/, '')
      if (!title) return { date, topic: 'askTask', text: '这项任务叫什么？' }
      return { date, text: '要把这项任务加到' + label + '吗？',
        proposal: { type: 'task', date, title } }
    }
    if ((water && /喝了|喝过|记|加|补|\+|饮水|毫升|ml/i.test(text)) || (last === 'askAmount' && amount)) {
      if (!amount) return { date, topic: 'askAmount', text: '这次喝了多少毫升？' }
      const n = Number(amount[1])
      if (!n || n + d.water > MAX_WATER_AMOUNT_ML) return { date, text: '请核对这一笔的毫升数，单日总量不能超过 20,000 mL。' }
      return { date, text: '要把这笔饮水记在' + label + '吗？',
        evidence: label + ' · 饮食与饮水', proposal: { type: 'water', date, amount: n } }
    }
  }
  if (mode === 'weekly-reflection' || /本周复盘|这周|本周|近\s*[7七]\s*天/.test(text)) {
    return review(db, date, mode !== 'weekly-reflection' && !/本周复盘|近\s*[7七]\s*天/.test(text))
  }
  if (/对比|比较|比昨天|昨天比/.test(text) && (/专注/.test(text) || last === 'focus')) {
    const today = day(db, anchor).minutes
    const yesterday = day(db, offset(anchor, -1)).minutes
    return { date: anchor, topic: 'focus', text: '今天专注了 ' + today + ' 分钟，昨天 ' + yesterday + ' 分钟。' +
      (today === yesterday ? '两天一样长。' : '今天比昨天' + (today > yesterday ? '多 ' : '少 ') + Math.abs(today - yesterday) + ' 分钟。'),
      evidence: '昨日、今日 · 专注记录' }
  }
  const topic = mode === 'daily-checkin' ? 'summary' : /日记|日誌/.test(text) ? 'diary' : /任务|待办|清单|还有什么|没做完|做什么|安排/.test(text) ? 'task'
    : water || /水|几杯/.test(text) ? 'water' : /专注|番茄/.test(text) ? 'focus' : /睡|起床/.test(text) ? 'sleep'
    : /吃|饮食|午餐|早饭|晚饭/.test(text) ? 'meal' : /习惯|打卡/.test(text) ? 'habit' : /课表|上课|节课|课程/.test(text) ? 'course'
    : /总结|复盘|回顾|回看|今天怎么样|做了什么|有什么记录|过得|日结/.test(text) ? 'summary'
    : follow ? last : undefined
  switch (topic) {
    case 'task': {
      const doneOnly = /已完成|完成了/.test(text) && !/未完成/.test(text)
      const items = doneOnly ? d.tasks.filter(t => t.status === 'completed') : /全部|所有/.test(text) ? d.tasks : d.pending
      const what = doneOnly ? '已完成的任务' : /全部|所有/.test(text) ? '任务' : '未完成的任务'
      return reply(topic, items.length ? label + '有 ' + items.length + ' 项' + what + '。\n' + items.map((t, i) =>
        (i + 1) + '. ' + (t.startTime ? t.startTime + '  ' : '') + t.title + (t.status === 'blocked' ? '（等待中）' : '')).join('\n')
        : label + '没有' + what + '。', '任务管理 · 清单')
    }
    case 'water': return reply(topic, label + (d.water ? '喝了 ' + d.water + ' mL 水，共 ' + d.intakes.length + ' 笔。' : '还没有饮水记录。') +
      '目标是 ' + d.goal + ' mL，' + (d.water >= d.goal ? '已经达标。' : '还差 ' + (d.goal - d.water) + ' mL。'), '健康记录 · 饮食与饮水')
    case 'focus': {
      if (!d.minutes) return reply(topic, label + '没有专注记录。', '专注记录')
      // Snapshot the answer at send time. A later session must not rewrite the transcript.
      const sessions = d.focusLogs.map(({ id, tag, startTime, endTime, duration }) =>
        ({ id, tag:tag || '专注', startTime, endTime, duration })).sort((a,b) => a.startTime.localeCompare(b.startTime))
      const lines = sessions.map(l => l.startTime + '–' + l.endTime + '  ' + l.tag + '，' + l.duration + ' 分钟')
      return { ...reply(topic, label + '一共专注了 ' + d.minutes + ' 分钟。\n' + lines.join('\n'), '专注记录'), sessions }
    }
    case 'diary': return reply(topic, d.journal ? label + '的日记写了 ' + d.stats.words + ' 字。\n' + d.journal : label + '还没写日记。', '日记库')
    case 'sleep': return reply(topic, (d.sleep && d.sleepMinutes !== undefined ? label + '醒来这晚睡了' + duration(d.sleepMinutes ?? 0) + '，睡眠质量为“' +
      qualityText(d.sleep.quality) + '”。\n' + d.sleep.bedTime + ' 上床，' + d.sleep.wakeTime + ' 起床。' : label + '没有夜间睡眠记录。') + (d.napMinutes ? '午睡' + duration(d.napMinutes) + '。' : ''), '睡眠记录 · 按醒来日期')
    case 'meal': return reply(topic, d.dietRecords.length ? label + '记了 ' + d.dietRecords.length + ' 餐。\n' +
      d.dietRecords.map(m => m.time + '  ' + meals[m.type] + ' · ' + m.name).join('\n') : label + '没有饮食记录。', '饮食与饮水')
    case 'habit': return reply(topic, label + '有 ' + d.habits.length + ' 项习惯，完成 ' + d.doneHabits + ' 项。' +
      d.habits.map(h => '\n' + (d.checked(h) ? '已完成' : '未完成') + ' · ' + h.title).join(''), '习惯打卡')
    case 'course': return reply(topic, d.courses.length ? label + '的课表\n' + d.courses.map(c => c.startTime + '  ' + c.course.name + ' · ' + c.location).join('\n')
      : label + '没有课表安排。', '周历与课表')
    case 'summary': {
      const facts = [
        d.tasks.length && '完成计划 ' + d.stats.completion,
        d.minutes && '专注 ' + d.minutes + ' 分钟',
        d.habits.length && '习惯打卡 ' + d.doneHabits + '/' + d.habits.length,
        d.water && '喝水 ' + d.water + ' mL',
        d.dietRecords.length && '记录了 ' + d.dietRecords.length + ' 餐',
        d.sleepMinutes && '夜间睡眠 ' + duration(d.sleepMinutes),
        d.napMinutes && '午睡 ' + duration(d.napMinutes),
        d.stats.words && '日记 ' + d.stats.words + ' 字',
      ].filter(Boolean)
      if (!facts.length) return reply(topic, label + '没有可汇总的记录。', '每日总结')
      return reply(topic, label + '，' + facts.join('，') + '。' +
        (d.pending[0] ? '\n还没完成的有“' + d.pending[0].title + '”' + (d.pending.length > 1 ? '等 ' + d.pending.length + ' 项。' : '。') : ''), '每日总结')
    }
    default: return { date, text: /^(你好|嗨|哈[啰喽]|hi|hello)/i.test(text) ?
      '你好！' :
      '根据现有记录，我无法回答这个问题。' }
  }
}

export function applyProposal(db: DBData, draft: Proposal): { db: DBData; receipt: Receipt } | null {
  const next = draft.type === 'task'
    ? mutate(db, draft.date, { type: 'saveTask', task: newTask(draft.date, draft.title) })
    : mutate(db, draft.date, { type: 'water', amount: draft.amount })
  if (db === next) return null
  if (draft.type === 'task') return { db: next, receipt: { type: 'task', value: next.tasks[next.tasks.length - 1] } }
  const intake = day(next, draft.date).intakes.at(-1)!
  return { db: next, receipt: { type: 'water', date: draft.date, id: intake.intakeId, amount: intake.amount } }
}

// A receipt can only remove what this individual message added. Never restore a whole stale database.
export function undoProposal(db: DBData, receipt: Receipt): DBData | null {
  if (receipt.type === 'task') {
    if (!db.tasks.includes(receipt.value)) return null
    return { ...db, tasks: db.tasks.filter(t => t !== receipt.value) }
  }
  const item = day(db, receipt.date).intakes.find(i => i.intakeId === receipt.id)
  if (!item || item.amount !== receipt.amount) return null
  return mutate(db, receipt.date, { type: 'undoWater', intakeId: receipt.id })
}
