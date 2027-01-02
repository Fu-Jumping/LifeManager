import { useEffect, useState } from 'react'
import type { FocusLog } from '@/shared/desktopCore'
import { parseHourMinute } from '@desktop-core/utils/logicalDate'
import { anchor, clockAt, demoTime, isoAt, pad } from './model'

export type Subject = { title: string; taskId?: string; habitId?: string }
export const modeNames = { stopwatch:'正计时', pomodoro:'番茄钟', custom:'自定义倒计时' }
export type FocusMode = keyof typeof modeNames
export type Clock = ReturnType<typeof useClock>
const initial: Subject = { title:'' }
const origin = parseHourMinute(demoTime)!.totalMinutes

// One in-memory timer follows the preview across tabs. The demo's wall clock starts at 13:30.
export function useClock(pomodoro=25) {
  const [subject, setSubject] = useState(initial)
  const [mode, setMode] = useState<FocusMode>('pomodoro')
  const [customMinutes, setCustomMinutes] = useState('45')
  const [elapsed, setElapsed] = useState(0)
  const [started, setStarted] = useState<number | null>(null)
  const [baseMs, setBaseMs] = useState(0)
  const [startMinute, setStartMinute] = useState<number>()
  const [cursor, setCursor] = useState(origin)
  const valid = mode !== 'custom' || (Number.isInteger(+customMinutes) && +customMinutes >= 5 && +customMinutes <= 180)
  const length = mode === 'stopwatch' ? 0 : mode === 'pomodoro' ? pomodoro : valid ? +customMinutes : 0
  const active = startMinute !== undefined
  const running = started !== null
  const complete = length > 0 && elapsed >= length * 60
  const seconds = length ? Math.max(0,length * 60 - elapsed) : elapsed
  const minutes = Math.floor(elapsed / 60)
  const startTime = clockAt(startMinute ?? cursor)
  const endTime = clockAt((startMinute ?? cursor) + minutes)
  useEffect(() => {
    if (started === null) return
    const timer = window.setInterval(() => {
      const value = Math.floor((baseMs + performance.now() - started) / 1000)
      if (length && value >= length * 60) {
        setStarted(null)
        setElapsed(length * 60)
      } else setElapsed(value)
    }, 200)
    return () => window.clearInterval(timer)
  }, [baseMs, started, length])
  function reset(all = false) {
    setElapsed(0)
    setStarted(null)
    setStartMinute(undefined)
    setBaseMs(0)
    if (all) { setSubject(initial); setMode('pomodoro'); setCustomMinutes('45'); setCursor(origin) }
  }
  function pause() {
    if (started === null) return
    const total = baseMs + performance.now() - started
    setBaseMs(total)
    setElapsed(Math.min(length ? length * 60 : Infinity,Math.floor(total / 1000)))
    setStarted(null)
  }
  function toggle(selection: Subject = subject) {
    if (!valid || complete || !selection.title.trim()) return
    if (running) pause()
    else {
      if (!active) {
        setSubject(selection)
        setStartMinute(cursor)
      }
      setStarted(performance.now())
    }
  }
  function finish(): FocusLog | undefined {
    reset()
    if (!minutes) return
    setCursor((startMinute ?? cursor) + minutes)
    return {
      id: crypto.randomUUID(), date:anchor, tag:subject.title, taskId:subject.taskId, habitId:subject.habitId,
      startTime, endTime, duration:minutes, createdAt:isoAt(anchor), updatedAt:isoAt(anchor),
    }
  }
  return { pomodoro, subject, setSubject, mode, setMode, customMinutes, setCustomMinutes, length, elapsed, minutes, valid, startTime, endTime,
    running, complete, active, toggle, pause, reset, finish,
    display:valid ? pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60) : '–:–' }
}
