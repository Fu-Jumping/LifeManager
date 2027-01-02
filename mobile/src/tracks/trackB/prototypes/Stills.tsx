/** @jsxImportSource react */
import { objectImage } from './study/study'
import type { MealType } from '@/shared/desktopCore'
type StillKind = 'window' | 'meal' | 'lunch' | 'breakfast' | 'dinner' | 'snack' | 'water' | 'sleep' | 'focus' | 'task' | 'journal'
export function Still({ kind, meal }: { kind: StillKind; meal?: MealType }) {
  const name = meal ?? kind
  const src = objectImage(name === 'window' ? 'morning' : name === 'lunch' ? 'meal' : name)
  return <img className="still" alt="" src={src} width={48} height={48}/>
}
