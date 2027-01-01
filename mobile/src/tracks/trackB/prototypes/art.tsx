/** @jsxImportSource react */
import { useId } from 'react'
import type { Day } from './model'

// Deterministic, layered brush contours. The same artwork also scales to the 1080px poster.
function ridge(heights: number[], seed: number, trees: number) {
  const edge: string[] = []
  const forest: string[] = []
  const noise = (x: number) => Math.sin(x * 13.3 + seed) * Math.cos(x * 3.19 + seed)
  for (let x = 0; x <= 400; x++) {
    const step = x / 400 * (heights.length - 1)
    const j = Math.floor(step)
    const y = Math.round(heights[j] + (step - j) * ((heights[j+1] ?? 0) - heights[j]) +
      noise(x / 72) * 3.2 + noise(x / 21) * 2 + noise(x) * 1.7)
    edge.push(x + ' ' + y)
    if (trees && x % 2 === 0) {
      const h = Math.round((1.1 + noise(x) + .45 * noise(x/29)) * trees)
      if (h > 2) forest.push('M' + x + ' ' + (y + 2) + 'l' + -h*.19 + ' -2l' + h*.12 + ' -1h-1l' + h*.17 + ' -' + h + 'l' + h*.19 + ' ' + (h + 4) + 'z')
    }
  }
  return 'M' + edge.join('L') + 'V177H0Z' + forest.join('')
}
const ridges = [
  ridge([146,142,134,131,138,125,119,112,117,109,91,94,75,85,66,86,71], 1, 0),
  ridge([161,138,142,130,124,136,131,135,120,114,119,101,109,90,101,81,72], 2, 1),
  ridge([171,161,156,161,143,144,149,134,139,132,137,116,126,114,100,106,91], 4, 3),
  ridge([129,135,145,158,158,164,162,165,167,164,157,156,147,137,125,132,108], 8, 6),
]
export function Landscape() {
  const id = useId()
  return <svg className="landscape" viewBox="0 0 400 180" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor="currentColor"/><stop offset=".8" stopColor="currentColor" stopOpacity=".72"/>
        <stop offset="1" stopColor="currentColor" stopOpacity="0"/>
      </linearGradient>
    </defs>
    <circle cx="292" cy="69" r="20" fill="var(--sun)"/>
    <path d="M204 70q4 0 6 3 2-4 6-5m8-7q3 0 5 3 1-3 5-4m-9 21q5 1 6 4 2-4 6-5" stroke="currentColor" strokeWidth="1.1" fill="none"/>
    {ridges.map((p, i) => <path key={i} d={p} opacity={[.18,.32,.47,.88][i]} fill={'url(#' + id + ')'}/>)}
    <path d="M145 163h85m-51 4h68m-54 4h20m28-14h12m-11 8h34m-177-6h45" stroke="currentColor" opacity=".25" strokeWidth=".8"/>
    <g fill="currentColor" transform="translate(174 148)">
      <path d="M0 10q14 2 36-1l-6 4H8Zm8 0q5-12 13 0M26 10l1-6h2v6Z"/>
      <circle cx="28" cy="3" r="1.4"/><path d="M26 6l13 7" stroke="currentColor"/>
    </g>
  </svg>
}

export function StillLife() {
  return <svg className="still" viewBox="0 0 240 170" aria-hidden="true" strokeLinejoin="round" strokeLinecap="round">
    <g fill="#c68554" opacity=".24"><ellipse cx="132" cy="140" rx="96" ry="15"/><ellipse cx="170" cy="91" rx="63" ry="9"/></g>
    <g transform="translate(142 0) rotate(8 40 59)">
      <path d="M64 40Q103 24 87 56Q79 69 66 65" stroke="#b85e35" strokeWidth="9" fill="none"/>
      <path d="M9 34Q3 64 21 82Q41 92 63 80Q76 62 74 35Z" fill="#dc7745"/>
      <path d="M46 86Q70 64 61 40L74 36Q76 65 63 80Z" fill="#b95e39"/>
      <path d="M17 44Q15 65 25 74" stroke="#f1995f" strokeWidth="4" fill="none"/>
      <ellipse cx="41" cy="34" rx="32.5" ry="13" fill="#ffe2b3"/>
      <ellipse cx="41" cy="35" rx="28" ry="9" fill="#673b29"/>
      <path d="M22 35Q34 31 49 36T66 35" stroke="#aa6940" strokeWidth="2" fill="none"/>
      <path d="M29 22Q18 12 28 2M45 23Q37 15 42 10" stroke="var(--steam)" strokeWidth="3" fill="none"/>
    </g>
    <g transform="rotate(-12 114 112)">
      <path d="M16 82Q65 64 102 88Q145 67 191 84L203 144Q153 134 113 153Q68 134 23 143Z" fill="#35594b"/>
      <path d="M20 79Q61 59 102 84Q147 65 188 81L199 139Q154 127 113 148Q63 121 25 139Z" fill="#d5b98e"/>
      <path d="M20 75Q60 54 102 80Q134 59 187 75L197 135Q151 120 113 145Q73 119 25 134Z" fill="#fff9df"/>
      <path d="M102 80L113 145Q118 138 127 136L115 74Z" fill="#ebdcbb"/>
      <path d="M76 118q-10-33-26-37q16 17 20 29q-21-16-32-9q8 12 32 12q-27 0-34 8q10 6 36-5l20 10" fill="#80946a" stroke="#80946a" strokeWidth="1.7"/>
      <path d="M125 88q22-10 50-3m-48 12q25-10 50-3m-48 12q18-7 36-5m-34 14q25-9 49-3m-47 11q13-5 21-5" fill="none" stroke="#c4ac85" strokeWidth="2"/>
      <path d="M116 142l7 19 5-5 7 3-11-22Z" fill="#cd5830"/>
    </g>
    <g transform="translate(218 93) rotate(40)"><rect width="7.8" height="66" rx="2" fill="#ed9f32"/><path d="M5 0h3v66H5Z" fill="#8f4c30"/><path d="M0 66h8L4 78Z" fill="#dca978"/><path d="M2 73h4l-2 6Z" fill="#473d2d"/></g>
    <path d="M82 34Q52 40 57 74Q61 51 82 34M62 66Q47 38 19 41Q33 61 62 66M66 54Q71 29 51 12Q45 28 66 54M68 55Q87 24 118 32Q116 46 68 55M66 60Q91 37 111 59Q84 68 66 60" fill="#647f58"/>
    <path d="M54 85q6-43 52-50M61 65 35 50m30 7-9-28" fill="none" stroke="#395944" strokeWidth="1.6"/>
    <path d="M26 85C27 59 73 60 75 87C77 121 24 120 26 85Z" fill="#ee9c2f"/>
    <path d="M34 79q3-5 11-6" stroke="#ffce66" fill="none" strokeWidth="4"/>
    <path d="M49 72q-4-17-24-8 12 11 24 8" fill="#4d6e4d"/>
  </svg>
}

export function Rings({ d }: { d: Day }) {
  const values = [1 - d.pending.length / (d.tasks.length || 1), d.doneHabits / (d.habits.length || 1), d.water / d.goal]
  return <svg viewBox="0 0 120 120" aria-hidden="true" className="rings">
    {['#d7ef86','#ffb87e','#87d6cb'].map((color, i) => {
      const radius = 52 - 14 * i
      const value = i === 0 && !d.tasks.length ? 0 : Math.min(values[i], 1)
      return <g key={color} fill="none" strokeWidth="10" transform="rotate(-90 60 60)">
        <circle cx="60" cy="60" r={radius} stroke={color} strokeOpacity=".17"/>
        <circle cx="60" cy="60" r={radius} stroke={color} strokeLinecap="round" opacity={value ? 1 : 0}
          pathLength="100" strokeDasharray="100" strokeDashoffset={100 * (1 - value)}/>
      </g>
    })}
    <path d="M51 60q1-11 18-9Q69 70 54 66l11-11-14 11" fill="#d7ef86"/>
  </svg>
}
