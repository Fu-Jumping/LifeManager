import { createContext, useContext, useState } from 'react'
import { DEFAULT_SETTINGS } from '@desktop-core/shared/settings'
import type { AppSettings } from '@/shared/desktopCore'
import type { Page } from '../ui'

export const samples = [
  {id:'quick', page:'home', name:'快记'},
  {id:'focus', page:'focus', name:'专注'},
  {id:'ai', page:'ai', name:'AI 助手'},
] as const satisfies readonly { id:string; page:Page; name:string }[]
export const themes = ['海岸','雾林','翻页钟'] as const
export const sounds = ['静音','细雨','海浪'] as const
export type Sound = (typeof sounds)[number]
export type Theme = (typeof themes)[number]
export type Variant = 'browse'|'tasks'
export function useStudySettings(desk:boolean, variant:Variant, prefs:AppSettings=DEFAULT_SETTINGS, save:(next:AppSettings)=>void=()=>{}) {
  const [section, setSection] = useState('')
  const [mode, setMode] = useState('')
  const [planner, plan] = useState({all:true,pending:false,quadrant:'q1' as import('@/shared/desktopCore').TaskQuadrant})
  const [theme, setTheme] = useState<Theme>(desk ? '翻页钟' : '海岸')
  const [immersive, expand] = useState(desk)
  const [sound, setSound] = useState<Sound>('静音')
  const [level, setLevel] = useState(35)
  function reset() { setSection(''); setMode(''); plan({all:true,pending:false,quadrant:'q1'}); setTheme('海岸'); expand(false); setSound('静音'); setLevel(35) }
  return {variant, prefs, save, section, setSection, mode, setMode, planner, plan, theme, setTheme, immersive, expand, sound, setSound, level, setLevel, reset}
}
export const Study = createContext<ReturnType<typeof useStudySettings> | null>(null)
export const useStudy = () => useContext(Study)

const art = {
  breakfast:new URL('./images/breakfast.png',import.meta.url).href,
  dinner:new URL('./images/dinner.png',import.meta.url).href,
  snack:new URL('./images/snack.png',import.meta.url).href,
  companion:new URL('./images/companion.png',import.meta.url).href,
  week:new URL('./images/week.png',import.meta.url).href,
  morning:new URL('./images/morning.png',import.meta.url).href,
  note:new URL('./images/note.png',import.meta.url).href,
  recall:new URL('./images/recall.png',import.meta.url).href,
  focus:new URL('./images/focus.png',import.meta.url).href,
  journal:new URL('./images/journal.png',import.meta.url).href,
  water:new URL('./images/water.png',import.meta.url).href,
  meal:new URL('./images/meal.png',import.meta.url).href,
  task:new URL('./images/task.png',import.meta.url).href,
  sleep:new URL('./images/sleep.png',import.meta.url).href,
}
export type ObjectName = keyof typeof art
export const objectImage = (name:ObjectName) => art[name]
// A single key selects both the line drawing and its own sculpted counterpart.
export const navArt = {
  home: new URL('./images/nav-home.png', import.meta.url).href,
  focus: new URL('./images/nav-focus.png', import.meta.url).href,
  ai: new URL('./images/nav-ai.png', import.meta.url).href,
  browse: new URL('./images/nav-browse.png', import.meta.url).href,
  mine: new URL('./images/nav-mine.png', import.meta.url).href,
  tasks: new URL('./images/nav-tasks.png', import.meta.url).href,
} as const
