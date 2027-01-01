import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter'
import { buildDailySummaryPayload, shiftCalendarDate, resolvePositiveWaterGoal, isProjectTask,
  type DBData, type Habit, type MealType, type SleepQuality, type Task } from '@/shared/desktopCore'
import { addWaterIntakeToRecords, MAX_WATER_AMOUNT_ML } from '@desktop-core/commands/waterModel'
import { calculateDuration } from '@desktop-core/utils/timeUtils'

export const anchor = MOBILE_ANCHOR_DATE
export const dates = Array.from({ length: 7 }, (_, i) => shiftCalendarDate(anchor, i - 4))
export const meals = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' }
export const week = '一二三四五六日'
export const demoTime = '13:30'
export const formatDate = (date: string) => Number(date.slice(5, 7)) + '月' + Number(date.slice(-2)) + '日'
export const weekday = (date: string) => '星期' + week[dates.indexOf(date)]
export const duration = (min: number) => (min >= 60 ? Math.floor(min / 60) + '小时' : '') +
  (min % 60 || !min ? min % 60 + '分钟' : '')

export function day(db: DBData, date: string) {
  const data = buildDailySummaryPayload(db, date, { logicalToday: anchor })
  const habits = data.habits.filter(h => !h.archived && !h.deletedAt && (!h.startDate || h.startDate <= date))
  const checked = (habit: Habit) => data.habitRecords.some(r => !r.deletedAt && r.date === date &&
    r.habitId === habit.id && r.completed)
  const water = data.waterRecord?.amount ?? 0
  const goal = resolvePositiveWaterGoal(data.waterRecord?.goal, db.settings?.diet?.dailyWaterGoal)
  const tasks = data.tasks.filter(t => !isProjectTask(t))
  return {
    ...data, tasks, projects: data.tasks.filter(isProjectTask), habits, checked,
    doneHabits: habits.filter(checked).length, water, goal,
    pending: tasks.filter(t => t.status !== 'completed'),
    minutes: db.focusLogs.filter(log => !log.deletedAt && log.date === date).reduce((n, log) => n + log.duration, 0),
    mood: db.journals[date]?.mood,
  }
}
export type Day = ReturnType<typeof day>
export type Edit =
  | { type: 'meal'; name: string; meal: MealType; time: string }
  | { type: 'water'; amount: number }
  | { type: 'sleep'; bed: string; wake: string; quality: SleepQuality }
  | { type: 'task'; task: Task }
  | { type: 'habit'; habit: Habit }
  | { type: 'journal'; text: string }

// The preview never opens the real adapter. A previous immutable snapshot is sufficient for undo.
export function mutate(db: DBData, date: string, edit: Edit): DBData {
  const iso = date + 'T' + demoTime + ':00.000+08:00'
  switch (edit.type) {
    case 'meal': {
      if (!edit.name.trim() || !edit.time) return db
      const favorite = db.dietFavorites?.find(f => f.name === edit.name)
      return { ...db, dietRecords: [...db.dietRecords, {
        id: 'meal-' + db.dietRecords.length, date, time: edit.time, type: edit.meal, name: edit.name.trim(),
        createdAt: iso, updatedAt: iso, tags: favorite?.tags ?? [], icons: favorite?.icons,
      }] }
    }
    case 'water': {
      const { water, goal } = day(db, date)
      if (edit.amount <= 0 || water + edit.amount > MAX_WATER_AMOUNT_ML) return db
      const result = addWaterIntakeToRecords(db.waterRecords,
        { date, time: demoTime, amount: edit.amount, intakeId: 'cup-' + date + '-' + water },
        { defaultGoal: goal, nowIso: iso })
      return { ...db, waterRecords: result.records }
    }
    case 'sleep': {
      const minutes = calculateDuration(edit.bed, edit.wake)
      if (!minutes) return db
      const original = db.sleepRecords.find(s => s.date === date)
      return { ...db, sleepRecords: [...db.sleepRecords.filter(s => s.date !== date), {
        id: 'sleep-' + date, date, createdAt: iso, tags: [], ...original,
        bedTime: edit.bed, wakeTime: edit.wake, duration: minutes, source: 'manual',
        quality: edit.quality, updatedAt: iso,
      }] }
    }
    case 'journal':
      return { ...db, journals: { ...db.journals, [date]: { ...db.journals[date], date,
        lifeLog: edit.text.trim(), updatedAt: iso } } }
    case 'habit': {
      const habit = edit.habit
      const others = db.habitRecords.filter(r => r.date !== date || r.habitId !== habit.id)
      if (others.length !== db.habitRecords.length) return { ...db, habitRecords: others }
      return { ...db, habitRecords: [...others, { id: date + habit.id, habitId: habit.id,
        date, value: habit.goal, completed: true, updatedAt: iso }] }
    }
    case 'task': {
      const { task } = edit
      const status = task.status === 'completed' ? 'todo' : 'completed'
      if (task.occurrenceMeta) {
        const { taskId, occurrenceDate } = task.occurrenceMeta
        const others = (db.taskOccurrences ?? []).filter(r => r.id !== task.id)
        return { ...db, taskOccurrences: [...others, { id: task.id, taskId, occurrenceDate,
          statusOverride: status, createdAt: iso, updatedAt: iso }] }
      }
      return { ...db, tasks: db.tasks.map(t => t.id === task.id ? { ...t, status, updatedAt: iso } : t) }
    }
  }
}

type Event = { time: string; title: string; detail: string; kind: 'water' | 'meal' | 'sleep' | 'focus' }
export function eventsFor(d: Day): Event[] {
  const entries: Event[] = []
  if (d.sleep) entries.push({ time: d.sleep.wakeTime, title: '昨夜睡眠', detail: duration(d.sleep.duration), kind: 'sleep' })
  for (const meal of d.dietRecords) entries.push({ time: meal.time, title: meals[meal.type], detail: meal.name, kind: 'meal' })
  for (const log of d.focusLogs) entries.push({ time: log.startTime, title: log.tag || '专注', detail: '专注 ' + log.duration + ' 分钟', kind: 'focus' })
  for (const cup of d.waterRecord?.intakes ?? []) {
    if (!cup.deletedAt) entries.push({ time: cup.time, title: '喝水', detail: cup.amount + ' mL', kind: 'water' })
  }
  return entries.sort((a, b) => b.time.localeCompare(a.time))
}
