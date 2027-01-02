/** @jsxImportSource react */
import { createContext, useContext, useRef, type ReactNode, type TouchEvent } from 'react'
import { FIGMA_ICON_REGISTRY, type DBData } from '@/shared/desktopCore'
import { anchor, formatDate, offset, weekday, week, weekOf, type Day, type Edit } from './model'
import type { Conversation } from './useConversation'
import type { ArchiveState } from './archive'
import type { Clock, Subject } from './useClock'

export const routes = ['竹笺', '刻度', '拾光'] as const
export type Route = typeof routes[number]
export type Page = 'home' | 'ai' | 'hub' | 'focus' | 'mine' | 'tasks' | 'health' | 'habits' | 'poster' | 'projects' | 'calendar' | 'notes' | 'statistics' | 'logs' | 'library' | 'search' | 'sleep' | 'meals' | 'preferences' | 'notebook'
export type Entry = 'meal' | 'water' | 'sleep'
export type Panel = Entry | 'quick' | 'date' | 'journal' | 'task' | 'sessions' | 'modes' | 'subject' | 'finish' | 'catalog' | 'log' | 'scene' | 'sound' | 'count'
export type IconName = keyof typeof FIGMA_ICON_REGISTRY | 'drop' | 'compare' | 'cup' | 'grid' | 'focus'
export type View = {
  route: Route; page: Page; activeTab: Page; d: Day; db: DBData; dark: boolean; panel: Panel | null
  navigate: (page: Page, date?: string) => void; back: () => void
  archive: ArchiveState; updateArchive: (patch: Partial<ArchiveState>) => void
  open: (panel: Panel | null, target?: string, date?: string) => void; target?: string; setDate: (date: string) => void
  edit: (action: Edit, date?: string) => void; theme: () => void; tell: (message: string) => void
  storySection: number; selectStorySection: (value: number) => void
  matrix: boolean; switchMatrix: (enabled: boolean) => void
  chat: Conversation; clock: Clock; focus: (subject?: Subject) => void
}
export const Preview = createContext<View | null>(null)
export function usePreview() {
  const view = useContext(Preview)
  if (!view) throw new Error('Missing phone preview')
  return view
}
const icons = {
  drop: <path d="M12 2C10 5.5 5 10 5 14.5a7 7 0 0 0 14 0C19 10 14 5.5 12 2ZM8.5 15a3.7 3.7 0 0 0 2.3 3" />,
  cup: <path d="M4.5 3h15l-2 16q-.2 2-2 2h-7q-1.8 0-2-2zM6 11q3-2 6 0t6 0" />,
  compare: <><rect x="2" y="4" width="5" height="16" rx="1.4"/><rect x="9.5" y="4" width="5" height="16" rx="1.4"/><rect x="17" y="4" width="5" height="16" rx="1.4"/></>,
  grid: <><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 3v18M3 12h18"/></>,
  focus: <><circle cx="12" cy="13" r="8.4"/><path d="M12 8v5l3 1.8M9 2h6M19 6l1.5-1.5"/></>,
}
export function Icon({ name, size = 21 }: { name: IconName; size?: number }) {
  const props = { width: size, height: size, 'aria-hidden': true, fill: 'none', className: 'icon' }
  if (name in icons) return <svg {...props} viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round">{icons[name as keyof typeof icons]}</svg>
  const icon = FIGMA_ICON_REGISTRY[name as keyof typeof FIGMA_ICON_REGISTRY]
  // Only the trusted, bundled desktop vector paths go into this SVG.
  return <svg {...props} viewBox={icon.viewBox} dangerouslySetInnerHTML={{ __html: icon.inner }} />
}
export function Tool({ icon, label, onClick, disabled, children, className = '' }: {
  icon: IconName; label: string; onClick: () => void; disabled?: boolean; children?: ReactNode; className?: string
}) {
  return <button type="button" className={'tool ' + className} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <Icon name={icon} />{children}
  </button>
}
export function Heading({ children, action, hint }: { children: ReactNode; action?: () => void; hint?: ReactNode }) {
  return <h2>{action ? <button className="section-link" onClick={action}>{children}
    <span>{hint}<Icon name="chevron-right" size={16}/></span></button> : children}</h2>
}
export function DateRow({ short = false }: { short?: boolean }) {
  const { d, setDate, open } = usePreview()
  return <div className="date-row">
    <Tool icon="chevron-left" label="前一天" onClick={() => setDate(offset(d.date, -1))}/>
    <button onClick={() => open('date')} className="date-text" aria-label="选择日期">
      {formatDate(d.date)}{short ? '' : ' ' + weekday(d.date)} <Icon name="chevron-down" size={15}/>
    </button>
    <Tool icon="chevron-right" label="后一天" onClick={() => setDate(offset(d.date, 1))}/>
  </div>
}
export function WeekStrip() {
  const { d, setDate } = usePreview()
  return <div className="week" aria-label="选择本周日期">{weekOf(d.date).map((date,i) =>
    <button key={date} data-today={date === anchor} aria-label={date} aria-pressed={d.date === date}
      onClick={() => setDate(date)}><span>{week[i]}</span><b>{Number(date.slice(-2))}</b></button>)}</div>
}
export function ExportButton() {
  const { navigate } = usePreview()
  return <Tool className="export" icon="share" label="导出长图" onClick={() => navigate('poster')}>导出长图</Tool>
}
export function SubHeader({ title }: { title: string }) {
  const { back, d, open } = usePreview()
  return <header className="subhead"><Tool icon="arrow-left" label="返回" onClick={back}/>
    <h1>{title}</h1><button className="date-tag" aria-label="选择日期" onClick={() => open('date')}><Icon name="calendar" size={17}/>
    {d.date === anchor ? '今天' : formatDate(d.date)}</button></header>
}
export function useSwipe(move: (delta: number) => void) {
  const origin = useRef<{ x: number; y: number } | null>(null)
  return {
    onTouchStart(e: TouchEvent) {
      const t = e.touches[0]
      origin.current = e.touches.length === 1 && !(e.target as HTMLElement).closest('input,textarea,select,[data-swipe-lock]') ? { x: t.clientX, y: t.clientY } : null
    },
    onTouchEnd(e: TouchEvent) {
      if (!origin.current) return
      const dx = e.changedTouches[0].clientX - origin.current.x
      const dy = e.changedTouches[0].clientY - origin.current.y
      if (Math.abs(dx) > 52 && Math.abs(dx) > 2 * Math.abs(dy)) move(dx < 0 ? 1 : -1)
      origin.current = null
    },
  }
}
