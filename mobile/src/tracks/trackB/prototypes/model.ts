import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter'
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter'
import {
  buildDailySummaryPayload, shiftCalendarDate, resolvePositiveWaterGoal, isProjectTask,
  findActiveHabitRecord, isActiveFocusLog, findWaterRecordForDate,
  type DBData, type Habit, type MealType, type SleepQuality, type SleepNapSession, type Task, type DietFeeling,
  type DietRecord, type FoodSource, type FocusLog, type DailyWater,
} from '@/shared/desktopCore'
import {
  addWaterIntakeToRecords, buildSetDailyWaterAmountRecords, MAX_WATER_AMOUNT_ML, MIN_WATER_GOAL_ML, MAX_WATER_GOAL_ML,
  softDeleteWaterIntakeFromRecords, setWaterGoalOnRecords,
} from '@desktop-core/commands/waterModel'
import { calculateDuration } from '@desktop-core/utils/timeUtils'
import { isHabitDueOnDate } from '@desktop-core/utils/habitSchedule'
import { isValidCalendarDate, parseHourMinute } from '@desktop-core/utils/logicalDate'
import { getIsoWeekdayFromDateStr, resolveCourseSessionsForDate } from '@desktop-core/shared/courseScheduleProjection'
import { hasOverlappingNapSessions, resolveNetSleepDurationMinutes, resolveTotalNapDurationMinutes, hasMainNightSleepTime } from '@desktop-core/services/wellnessTrends'
import { MEAL_LABELS } from '@desktop-core/constants/diet'
import { QUALITY_OPTIONS } from '@desktop-core/components/Sleep/constants'

export const anchor = MOBILE_ANCHOR_DATE
export const week = '一二三四五六日'
export const weekOf = (date: string) => Array.from({ length: 7 }, (_, i) =>
  shiftCalendarDate(date, i + 1 - (getIsoWeekdayFromDateStr(date) ?? 1)))
export const dates = weekOf(anchor)
export const meals = MEAL_LABELS as Record<MealType, string>
export const demoTime = '13:30'
export const formatDate = (date: string) => Number(date.slice(5, 7)) + '月' + Number(date.slice(-2)) + '日'
export const weekday = (date: string) => '星期' + week[(getIsoWeekdayFromDateStr(date) ?? 1) - 1]
export const duration = (min: number) => (min >= 60 ? Math.floor(min / 60) + '小时' : '') +
  (min % 60 || !min ? min % 60 + '分钟' : '')
export const qualityText = (n: number) => QUALITY_OPTIONS.find(item => item.value === n)?.label ?? '未评分'
export const pad = (n: number) => String(n).padStart(2, '0')
export const clockAt = (minute: number) => pad(Math.floor((minute + 1440) % 1440 / 60)) + ':' + pad((minute + 1440) % 60)
export const offset = (date: string, delta: number) => shiftCalendarDate(date, delta)
export const isoAt = (date: string) => date + 'T' + demoTime + ':00.000+08:00'

// Copywriting for the sample reader stays here. No mutation of the shared fixtures or actual user data.
export function createPreviewData() {
  const data = createDemoSeedDBData(anchor)
  data.journals[anchor].lifeLog = '新年的第一天，醒得比闹钟早。煎了两片吐司，趁豆浆还热，把昨天没理完的稿子看完了。\n\n下午去图书馆。回来的时候，想绕湖跑一圈。'
  data.journals[anchor].mood = '轻松'
  data.journals[dates[3]].lifeLog = '年底最后一天。和同学分了一碗热腾腾的牛肉面，回到宿舍才想起，明天要换新台历了。'
  data.journals[dates[3]].mood = '平静'
  data.aiChatSessions = []
  data.aiChatMessages = []
  return data
}

export function visibleIntakes(record?: DailyWater) {
  return (record?.intakes ?? []).filter(item => !item.deletedAt).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.intakeId.localeCompare(b.intakeId))
}

export function day(db: DBData, date: string) {
  const data = buildDailySummaryPayload(db, date, { logicalToday: anchor })
  const record = (habit: Habit) => findActiveHabitRecord(data.habitRecords, habit.id, date)
  const habits = data.habits.filter(habit => isHabitDueOnDate(habit, date, data.dayStartHour, {
    respectCreatedAt: true, hasRecord: !!record(habit), targetDateKind: 'logical',
  }))
  const checked = (habit: Habit) => !!record(habit)?.completed
  const tasks = data.tasks.filter(t => !isProjectTask(t))
  const pending = tasks.filter(t => t.status !== 'completed')
  const goal = resolvePositiveWaterGoal(data.waterRecord?.goal, db.settings?.diet?.dailyWaterGoal)
  return {
    ...data, tasks, projects: data.tasks.filter(isProjectTask), habits, checked, record,
    doneHabits: habits.filter(checked).length, water: data.waterRecord?.amount ?? 0, goal,
    pending, done: tasks.length - pending.length, intakes: visibleIntakes(data.waterRecord),
    minutes: db.focusLogs.filter(log => isActiveFocusLog(log) && log.date === date && log.duration > 0)
      .reduce((n, log) => n + log.duration, 0),
    sleepMinutes: data.sleep && hasMainNightSleepTime(data.sleep) ? resolveNetSleepDurationMinutes(data.sleep) : undefined,
    napMinutes: data.sleep ? resolveTotalNapDurationMinutes(data.sleep) : 0,
    mood: db.journals[date]?.mood,
    courses: resolveCourseSessionsForDate({ courses: db.courses, semesters: db.semesters,
      courseExceptions: db.courseExceptions, dateStr: date, includeCancelled: false }),
  }
}
export type Day = ReturnType<typeof day>
export type Edit =
  | { type: 'meal'; name: string; meal: MealType; time: string; id?: string; feeling?: DietFeeling | null; tags?: FoodSource[]; cost?: number | null }
  | { type: 'water' | 'setWater' | 'goal'; amount: number }
  | { type: 'undoWater'; intakeId?: string }
  | { type: 'sleep'; bed: string; wake: string; quality: SleepQuality; wakeEnergy?: 1 | 2 | 3 | 4 | 5;
      sleepLatencyMinutes?: number; nightAwakenings?: number; naps?: SleepNapSession[]; tags?: string[]; memo?: string }
  | { type: 'task' | 'saveTask'; task: Task }
  | { type: 'habit'; habit: Habit }
  | { type: 'journal'; text: string }
  | { type: 'focus'; log: FocusLog }

export function newTask(date: string, title = ''): Task {
  return { id: '', title, dateMode: 'single', status: 'todo', planDate: date, quadrant: 'q2', scene: 'life',
    isDailyPlan: true, timeSpent: 0, createdAt: isoAt(date), updatedAt: isoAt(date) }
}

function saveTask(db: DBData, task: Task, iso: string): DBData {
  if (!task.title.trim()) return db
  if (task.occurrenceMeta) {
    const { taskId, occurrenceDate } = task.occurrenceMeta
    const existing = db.taskOccurrences?.find(r => r.id === task.id)
    const others = (db.taskOccurrences ?? []).filter(r => r.id !== task.id)
    return { ...db, taskOccurrences: [...others, {
      createdAt: iso, ...existing, id: task.id, taskId, occurrenceDate, updatedAt: iso,
      statusOverride: task.status, titleOverride: task.title.trim(), quadrantOverride: task.quadrant,
      sceneOverride: task.scene, startTimeOverride: task.startTime ?? null, endTimeOverride: task.endTime ?? null,
    }] }
  }
  const next = { ...task, title: task.title.trim(), updatedAt: iso }
  if (!task.id) {
    const id = 'task-' + crypto.randomUUID()
    return { ...db, tasks: [...db.tasks, { ...next, id }] }
  }
  return { ...db, tasks: db.tasks.map(t => t.id === task.id ? next : t) }
}

function waterChange(db: DBData, date: string, edit: Extract<Edit, {type: 'water' | 'setWater' | 'undoWater' | 'goal'}>): DBData {
  const record = findWaterRecordForDate(db.waterRecords, date)
  const defaultGoal = resolvePositiveWaterGoal(record?.goal, db.settings?.diet?.dailyWaterGoal)
  const opts = { defaultGoal, nowIso: isoAt(date) }
  if (edit.type === 'undoWater') {
    const intakeId = edit.intakeId ?? visibleIntakes(record).at(-1)?.intakeId
    if (!intakeId) return db
    const result = softDeleteWaterIntakeFromRecords(db.waterRecords, { date, intakeId }, opts)
    return result.changed ? { ...db, waterRecords: result.records } : db
  }
  if (!Number.isSafeInteger(edit.amount) || edit.amount < 0 || edit.amount > MAX_WATER_AMOUNT_ML) return db
  if (edit.type === 'goal') {
    if (edit.amount < MIN_WATER_GOAL_ML || edit.amount > MAX_WATER_GOAL_ML) return db
    const result = setWaterGoalOnRecords(db.waterRecords, { date, goal: edit.amount }, opts)
    return { ...db, waterRecords: result.records }
  }
  // The demo clock is fixed. Give simultaneous intakes distinct, ordered identifiers.
  const intakeId = 'preview-' + String((record?.intakes.length ?? 0) + 1).padStart(6, '0')
  const input = { date, time: demoTime, intakeId }
  if (edit.type === 'setWater') {
    const result = buildSetDailyWaterAmountRecords(db.waterRecords, { ...input, targetAmount: edit.amount }, opts)
    return result.changed ? { ...db, waterRecords: result.records } : db
  }
  if (!edit.amount || (record?.amount ?? 0) + edit.amount > MAX_WATER_AMOUNT_ML) return db
  const result = addWaterIntakeToRecords(db.waterRecords, { ...input, amount: edit.amount }, opts)
  return { ...db, waterRecords: result.records }
}

export function sleepError(bed: string, wake: string, latency?: number, awakenings?: number, naps: SleepNapSession[] = []) {
  const total = calculateDuration(bed, wake)
  const napOnly = !bed && !wake && naps.length > 0
  if (!napOnly && !total) return '请检查入睡和醒来时间，两者不能相同'
  if (latency !== undefined && (!Number.isInteger(latency) || latency < 0 || latency > 360)) return '入睡耗时请填 0 到 360 的整数'
  if (napOnly && latency) return '只记午睡时请清空入睡耗时'
  if (!napOnly && latency !== undefined && latency >= total) return '入睡耗时要短于在床时间'
  if (awakenings !== undefined && (!Number.isInteger(awakenings) || awakenings < 0 || awakenings > 20)) return '夜醒次数请填 0 到 20 的整数'
  if (naps.some(n => !n.startTime || !n.endTime || !calculateDuration(n.startTime, n.endTime))) return '请检查午睡起止时间，两者不能相同'
  if (naps.some(n => calculateDuration(n.startTime,n.endTime) > 480)) return '午睡时长不能超过 8 小时'
  if (hasOverlappingNapSessions(naps)) return '两段午睡的时间有重叠，请调整后再保存'
  return ''
}

export function mutate(db: DBData, date: string, edit: Edit): DBData {
  if (!isValidCalendarDate(date)) return db
  const iso = isoAt(date)
  switch (edit.type) {
    case 'meal': {
      if (!edit.name.trim() || !parseHourMinute(edit.time, { allow24: false })) return db
      const favorite = db.dietFavorites?.find(f => !f.deletedAt && f.name === edit.name)
      const original = db.dietRecords.find(item => item.id === edit.id && item.date === date)
      if (edit.id && !original) return db
      const value: DietRecord = {
        id: 'meal-' + db.dietRecords.length, date, createdAt: iso, icons: favorite?.icons,
        ...original, time: edit.time, type: edit.meal, name: edit.name.trim(), updatedAt: iso,
        tags: edit.tags ?? original?.tags ?? favorite?.tags ?? [],
        feeling: edit.feeling === null ? undefined : edit.feeling ?? original?.feeling ?? favorite?.feeling,
        cost: edit.cost === null ? undefined : edit.cost ?? original?.cost,
      }
      return { ...db, dietRecords: original ? db.dietRecords.map(item => item === original ? value : item) : [...db.dietRecords, value] }
    }
    case 'water': case 'setWater': case 'undoWater': case 'goal': return waterChange(db, date, edit)
    case 'sleep': {
      const minutes = calculateDuration(edit.bed, edit.wake)
      if (sleepError(edit.bed, edit.wake, edit.sleepLatencyMinutes, edit.nightAwakenings, edit.naps)) return db
      const original = day(db, date).sleep
      return { ...db, sleepRecords: [...db.sleepRecords.filter(s => s.id !== original?.id), {
        id: 'sleep-' + date, date, createdAt: iso, ...original,
        bedTime: edit.bed, wakeTime: edit.wake, duration: minutes, source: 'manual',
        tags: edit.tags ?? original?.tags ?? [], memo: edit.memo ?? original?.memo,
        quality: edit.quality, wakeEnergy: 'wakeEnergy' in edit ? edit.wakeEnergy : original?.wakeEnergy,
        sleepLatencyMinutes: 'sleepLatencyMinutes' in edit ? edit.sleepLatencyMinutes : original?.sleepLatencyMinutes,
        nightAwakenings: 'nightAwakenings' in edit ? edit.nightAwakenings : original?.nightAwakenings,
        naps: edit.naps ?? original?.naps ?? [], updatedAt: iso,
      }] }
    }
    case 'journal':
      return { ...db, journals: { ...db.journals, [date]: { ...db.journals[date], date,
        lifeLog: edit.text, updatedAt: iso } } }
    case 'habit': {
      const { habit } = edit
      const others = db.habitRecords.filter(r => r.date !== date || r.habitId !== habit.id)
      const original = findActiveHabitRecord(db.habitRecords, habit.id, date)
      if (original?.completed) return { ...db, habitRecords: others }
      return { ...db, habitRecords: [...others, { id: date + habit.id, habitId: habit.id,
        date, ...original, value: habit.goal, completed: true, updatedAt: iso }] }
    }
    case 'task': return saveTask(db, { ...edit.task, status: edit.task.status === 'completed' ? 'todo' : 'completed' }, iso)
    case 'saveTask': return saveTask(db, edit.task, iso)
    case 'focus': return { ...db, focusLogs: [...db.focusLogs, edit.log] }
  }
}

export type Event = { id: string; time: string; title: string; detail: string; kind: 'water' | 'meal' | 'sleep' | 'focus' }
export function eventsFor(d: Day): Event[] {
  const entries: Event[] = []
  if (d.sleep && d.sleepMinutes !== undefined) entries.push({ id: d.sleep.id, time: d.sleep.wakeTime, title: '昨夜睡眠',
    detail: duration(d.sleepMinutes ?? 0) + ' · ' + qualityText(d.sleep.quality), kind: 'sleep' })
  for (const nap of d.sleep?.naps ?? []) entries.push({ id:nap.id, time:nap.startTime, title:'午睡',
    detail:duration(nap.duration) + (nap.note ? ' · ' + nap.note : ''), kind:'sleep' })
  for (const meal of d.dietRecords) entries.push({ id: meal.id, time: meal.time, title: meals[meal.type], detail: meal.name, kind: 'meal' })
  for (const log of d.focusLogs) entries.push({ id: log.id, time: log.startTime, title: log.tag || '专注', detail: '专注 ' + log.duration + ' 分钟', kind: 'focus' })
  for (const cup of d.intakes.slice().reverse()) entries.push({ id: cup.intakeId, time: cup.time, title: '喝水', detail: cup.amount + ' mL', kind: 'water' })
  return entries.sort((a, b) => b.time.localeCompare(a.time))
}
