/** @jsxImportSource react */
import type { MealType } from '@/shared/desktopCore'
import lunch from '@desktop-core/assets/generated-icons/emoji-replacements/diet-meal-lunch.webp'
import breakfast from '@desktop-core/assets/generated-icons/emoji-replacements/diet-meal-breakfast.webp'
import dinner from '@desktop-core/assets/generated-icons/emoji-replacements/diet-meal-dinner.webp'
import snack from '@desktop-core/assets/generated-icons/emoji-replacements/diet-meal-snack.webp'
import water from '@desktop-core/assets/generated-icons/emoji-replacements/diet-water.webp'
import sleep from '@desktop-core/assets/generated-icons/emoji-replacements/sleep-quality-4.webp'
import focus from '@desktop-core/assets/generated-icons/emoji-replacements/companion-focused-day.webp'
import task from '@desktop-core/assets/generated-icons/emoji-replacements/task-status-todo.webp'
import journal from '@desktop-core/assets/generated-icons/emoji-replacements/companion-evening-wrap.webp'

import morning from '@desktop-core/assets/generated-icons/emoji-replacements/companion-day-open.webp'

const stills = { window:morning, meal:lunch, lunch, breakfast, dinner, snack, water, sleep, focus, task, journal }
export function Still({ kind, meal }: { kind: keyof typeof stills; meal?: MealType }) {
  return <img className="still" alt="" src={stills[meal ?? kind]} width={48} height={48}/>
}
