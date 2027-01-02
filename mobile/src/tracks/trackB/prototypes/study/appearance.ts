import { useEffect, useState, type CSSProperties } from 'react'
import {
  PAPER_ACCENT_TOKENS, getStartupBackgroundColor, resolveColorMode, resolveThemeAccentByTime,
} from '@desktop-core/shared/startupTheme'
import type { AppSettings, ColorModePreference, ResolvedThemeMode } from '@/shared/desktopCore'

// Labels mirror the settings rail. The desktop resolver owns the actual boundaries.
export const stops = [
  ['mist','晨雾','00:00'], ['sunrise','朝阳','07:00'], ['sky','晴空','11:30'],
  ['emerald','翠叶','14:00'], ['sunset','暮光','17:30'], ['soil','沃土','20:30'],
] as const
export const modeLabels = {light:'浅色',dark:'深色',system:'跟随系统',schedule:'昼夜自动'}

export function useAppearance(settings: AppSettings['interface'], manualDark: boolean) {
  const [choice,setMode]=useState<ColorModePreference>()
  const mode=choice ?? (manualDark?'dark':'light')
  const [now,tick]=useState(()=>new Date())
  const [systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)')
    let timer=0
    const update=()=>{
      window.clearTimeout(timer)
      const time=new Date()
      tick(time)
      setSystemDark(media.matches)
      if(settings.themeTimeAuto || mode==='schedule') {
        timer=window.setTimeout(update,60000-time.getTime()%60000)
      }
    }
    update()
    media.addEventListener('change',update)
    document.addEventListener('visibilitychange',update)
    window.addEventListener('focus',update)
    return ()=>{
      window.clearTimeout(timer)
      media.removeEventListener('change',update)
      document.removeEventListener('visibilitychange',update)
      window.removeEventListener('focus',update)
    }
  },[mode,settings.themeTimeAuto])
  const dark=resolveColorMode(mode,now,systemDark)==='dark'
  const accent=settings.themeTimeAuto?resolveThemeAccentByTime(now):settings.themeAccent??'emerald'
  return {mode,setMode,dark,accent}
}

export function phonePalette(id:ResolvedThemeMode,dark:boolean) {
  const appearance=dark?'dark':'light'
  const color=PAPER_ACCENT_TOKENS[appearance][id]
  // Strong ink is for small text, not the fill of large controls.
  return {
    '--paper':getStartupBackgroundColor(appearance),'--fill-accent':color.accent,'--fill-ink':color.onAccent,
    '--accent':dark?color.strong:id==='sunrise'?color.strong:color.accent,
    '--on':dark?'#161513':'#fff','--edge-ink':dark?color.strong:color.accent,
  } as CSSProperties
}
