import { useEffect, useState } from 'react'
import type { FocusLog } from '@/shared/desktopCore'
import { anchor, clockAt, demoTime, isoAt, pad } from './model'
import { parseHourMinute } from '@desktop-core/utils/logicalDate'

export type Subject = { title: string; taskId?: string; habitId?: string }
export type Clock = ReturnType<typeof useClock>
const initial: Subject = { title: '自由专注' }

export function useClock() {
  const [subject, setSubject] = useState(initial)
  const [length, setLength] = useState(25)
  const [elapsed, setElapsed] = useState(0)
  const [started, setStarted] = useState<number | null>(null)
  const [base, setBase] = useState(0)
  const [engaged, setEngaged] = useState(false)
  const running = started !== null
  const complete = length > 0 && elapsed >= length * 60
  const seconds = length ? Math.max(0, length * 60 - elapsed) : elapsed
  useEffect(() => {
    if (started === null) return
    const update = () => {
      const value = base + Math.floor((performance.now() - started) / 1000)
      if (length && value >= length * 60) {
        setStarted(null)
        setElapsed(length * 60)
      } else setElapsed(value)
    }
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [base, started, length])
  function reset(all = false) {
    setElapsed(0)
    setStarted(null)
    setBase(0)
    setEngaged(false)
    if (all) { setSubject(initial); setLength(25) }
  }
  function toggle() {
    setBase(elapsed)
    if (running) setStarted(null)
    else { setEngaged(true); setStarted(performance.now()) }
  }
  function finish(): FocusLog | undefined {
    const minutes = Math.floor(elapsed / 60)
    reset()
    if (!minutes) return
    return {
      id: crypto.randomUUID(), date: anchor, tag: subject.title, taskId: subject.taskId, habitId: subject.habitId,
      startTime: demoTime, endTime: clockAt((parseHourMinute(demoTime)?.totalMinutes ?? 0) + minutes),
      duration: minutes, createdAt: isoAt(anchor), updatedAt: isoAt(anchor),
    }
  }
  return { subject, setSubject, length, setLength, elapsed, running, complete, toggle, reset, finish,
    active: running || engaged, display: pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60) }
}
