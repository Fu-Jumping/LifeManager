/** @jsxImportSource react */
import { useId } from 'react'

// Reproducible ink contours. A broken shoreline and its reflected strokes share a horizon.
const noise = (n: number) => {
  const raw = Math.sin(n * 73.789 + 0.832) * 43758.5453
  return raw - Math.floor(raw)
}
const one = (value: number) => Number(value.toFixed(1))
function mountains(values: number[], seed: number, trees: number) {
  const ridge: string[] = []
  let forest = ''
  for (let x = 0; x <= 420; x++) {
    const i = x * (values.length - 1) / 420
    const a = Math.floor(i)
    const f = i - a
    const y = one(values[a] + ((values[a + 1] ?? values[a]) - values[a]) * (1 - Math.cos(f * Math.PI)) / 2 +
      Math.sin(x / 6 + seed) * 1.5 + Math.cos(x / 3.3 + seed) * 1.2 + (noise(x + seed) - 0.5) * 2.5)
    ridge.push(x + ',' + y)
    if (!trees || y > 162 || x % 2) continue
    const height = one((noise(seed - x) + .2) * trees)
    forest += 'M' + x + ',' + one(y + 2) + 'l-1.5,-3 .75,0 -.6,-1.8 .8,.2 .55,-' + height + ' 1,4 .6,1 -1,.2 1.5,3Z'
  }
  return 'M' + ridge.join(' ') + 'V168H0Z' + forest
}
const hills = [
  mountains([134,132,135,139,140,135,130,114,109,99,100,83,87,74,62,70,55,48,57,52,45], 61, 0),
  mountains([133,139,139,142,136,139,145,136,125,122,119,123,109,98,103,96,84,80,71,66,63], 3, 0),
  mountains([110,116,120,127,136,143,150,146,151,148,135,132,130,122,117,107,111,104,91,81,75], 47, 2),
  mountains([137,141,143,148,153,157,166,183,185,181,158,146,143,145,140,142,134,128,123,110,108], 1, 4),
  mountains([146,150,151,164,169,190,190,190,190,188,182,181,162,160,154,152,146,144,136,129,133], 5, 8),
]
function needles(x: number, y: number, r: number, seed: number) {
  let path = ''
  for (let i = 0; i < 64; i++) {
    const theta = noise(i - seed) * Math.PI * 1.8 + .4
    const radius = r * (.18 + noise(i + seed) * .82)
    const mx = one(x + Math.sin(theta) * radius), my = one(y + Math.cos(theta) * radius * .48)
    path += 'M' + mx + ' ' + my + 'l' + one((noise(17 + i) - .5) * 6) + ' -3l.4 3Z'
  }
  return path
}
function pine(x: number, y: number, scale: number, seed: number) {
  let path = 'M0 0Q-3 -10 0 -21Q6 -37 0 -58Q5 -50 5 -35T3 -16L5 -2Z'
  for (let i = 0; i < 13; i++) {
    const dx = (i % 2 ? 1 : -1) * (13 - i * .9) * (.7 + noise(seed + i))
    const py = -21 - i * 3
    const px = one(dx + Math.sin(i / 4) * 2 + 1)
    path += 'M2 ' + (py + 7) + 'Q' + one(dx) + ' ' + (py + 4) + ' ' + px + ' ' + py + 'L3 ' + (py + 6) + 'Z'
    path += needles(px, py, Math.max(5, 10 - i * .45), seed + i)
  }
  return <path key={seed} d={path} transform={'translate(' + x + ' ' + y + ') scale(' + scale + ')'}/>
}
const pines = [[279,173,.26],[296,171,.44],[304,173,.33],[312,169,.53],[325,167,.78],[342,165,.33],[351,166,.72],
  [365,164,1.25],[377,161,.6],[385,165,.96],[400,158,1.44],[410,161,.83],[10,178,.35],[28,177,.25],[47,177,.21]]
  .map(([x,y,s],i) => pine(x,y,s,26+i))
const ripples = Array.from({length:118}, (_,i) => {
  const x = noise(i) * 420
  const y = 170 + noise(i * 1.1) * 38
  return 'M' + one(x) + ' ' + one(y) + 'h' + one(noise(i - 8) * 34 + 1)
}).join('')

export function Landscape() {
  const id = useId()
  return <svg className="landscape" viewBox="0 0 420 220" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id={id+'wash'} x2="0" y2="1">
        <stop stopColor="var(--sky)"/><stop offset=".61" stopColor="var(--mist)"/><stop offset=".84" stopColor="var(--lake)"/>
        <stop offset="1" stopColor="var(--paper)"/>
      </linearGradient>
      <linearGradient id={id+'hill'} x2="0" y2="1">
        <stop stopColor="var(--land)"/><stop offset=".78" stopColor="var(--land)" stopOpacity=".54"/>
        <stop offset="1" stopColor="var(--land)" stopOpacity="0"/>
      </linearGradient>
      <linearGradient id={id+'mirror'} x2="0" y2="1">
        <stop stopColor="var(--pine)" stopOpacity=".48"/><stop offset="1" stopColor="var(--pine)" stopOpacity="0"/>
      </linearGradient>
      <clipPath id={id+'valley'}><rect width="420" height="168"/></clipPath>
    </defs>
    <rect width="420" height="220" fill={'url(#'+id+'wash)'}/>
    <circle cx="275" cy="75" r="19" fill="var(--seal)" opacity=".81"/>
    <path d="M204 92q4-1 7 2 1-6 8-7-6 2-7 9-3-4-8-4m16-14q3 0 5 2 2-5 6-5-5 2-6 7-2-3-5-4m-30 28q4-1 7 1 1-5 5-6-4 3-4 8-5-4-8-3" fill="var(--pine)"/>
    <g clipPath={'url(#'+id+'valley)'}>{hills.map((path, i) => <path key={i} d={path} opacity={[.2,.28,.36,.52,.65][i]} fill={'url(#'+id+'hill)'}/>)}</g>
    <g fill="var(--pine)">
      <path d="M252 174q18-4 40-5l9-2 4 1 19-5 14 1 29-6 17 1 36-7v23zM0 166l31 7 62 5H0Z"/>
      {pines}
      <path d="M0 179h109l-86 9-23 7zm269-3h151v31l-15-21-7 13-10-14-12 8-8-12-6 8-2-7-29 10-9-6-13 2Z" fill={'url(#'+id+'mirror)'}/>
    </g>
    <g transform="translate(151 161)">
      <path d="M0 15q20 3 38-1l-6 5H8ZM6 15Q8 4 19 9l5 6zM29 15l-1-7h2l2 7Z" fill="var(--pine)"/>
      <path d="M10 10q6-6 11 0l2 5H12ZM26 7l4-3 4 3Z" fill="#b36938"/>
      <path d="M30 11l13 10" stroke="var(--pine)" strokeWidth="1"/>
      <path d="M-4 21h46m-31 3h24m-11 3h-5" stroke="var(--pine)" opacity=".35"/>
    </g>
    <path d={ripples} stroke="var(--mist)" strokeWidth=".72" opacity=".8"/>
  </svg>
}

// The waterline is the selected day's progress, including partial cups. No static progress illustration.
export function Glass({ ratio }: { ratio: number }) {
  const id = useId()
  const level = 138 - Math.min(1, ratio) * 91
  return <svg className="glass" viewBox="0 0 210 177" aria-hidden="true">
    <defs>
      <clipPath id={id+'rim'}><path d="M50 36L62 137Q66 153 131 145Q142 143 143 136L155 36Z"/></clipPath>
      <linearGradient id={id+'water'} x2=".75" y2="1">
        <stop stopColor="#b6dfde"/><stop offset="1" stopColor="#4a98a2"/></linearGradient>
      <pattern id={id+'linen'} patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="rotate(23)">
        <path d="M0 2h10M2 0v10" stroke="#d98b59" strokeWidth="3" opacity=".53"/>
      </pattern>
      <filter id={id+'grain'}><feTurbulence type="fractalNoise" baseFrequency=".54" numOctaves="2" seed="7"/>
        <feColorMatrix type="saturate" values="0"/></filter>
    </defs>
    <path d="M11 142l69-42 123 21-56 46Z" fill="#fff0cf"/>
    <path d="M11 142l69-42 123 21-56 46Z" fill={'url(#'+id+'linen)'}/>
    <ellipse cx="112" cy="142" rx="69" ry="11" fill="#784728" opacity=".24"/>
    <g fill="#577b4d"><path d="M144 100Q139 50 204 52Q190 91 144 100M150 105Q168 81 205 90Q195 111 150 105"/>
      <path d="M143 106Q128 64 154 32L166 24Q179 56 143 106" fill="#325e4b"/>
      <path d="M143 105Q165 65 194 57M142 111Q174 94 198 94M145 103L162 38" stroke="#bed194" strokeWidth="1.5" fill="none"/></g>
    <path d="M48 36L60 138Q61 153 103 153Q141 153 145 138L157 36Z" fill="#d6f0e9" fillOpacity=".74" stroke="#618c8a" strokeWidth="1.8"/>
    <ellipse cx="102" cy="36" rx="54" ry="13" fill="#e9f6ed" stroke="#85afa9" strokeWidth="2.6"/>
    <g clipPath={'url(#'+id+'rim)'}>
      {ratio > 0 && <><rect x="40" y={level} width="120" height="120" fill={'url(#'+id+'water)'}/>
        <ellipse cx="102" cy={level} rx="54" ry="11" fill="#caeee6" stroke="#76b9b8" strokeWidth="2"/>
        <g stroke="#f8ffef" fill="none" opacity=".85"><circle cx="78" cy="117" r="3"/><circle cx="84" cy="126" r="1.8"/>
          <circle cx="126" cy="112" r="2"/><circle cx="119" cy="126" r="3"/><circle cx="100" cy="134" r="1.6"/></g></>}
      <path d="M51 39L61 42 74 150H61ZM65 40H68L79 139H75ZM138 42l10-3-12 108h-11ZM119 41l8 1-8 100h-6Z" fill="#fffdf0" opacity=".6"/>
      <path d="M73 37l9 116m57-103-9 89M93 44l3 98" stroke="#4b8e90" opacity=".33" strokeWidth="2"/>
      <rect width="170" height="170" filter={'url(#'+id+'grain)'} opacity=".22"/>
    </g>
    <path d="M49 36Q50 50 105 49Q155 49 156 36M66 138Q68 149 109 148" stroke="#fffef4" strokeWidth="3" fill="none"/>
    <g transform="translate(61 38) rotate(-18) scale(.89 1)">
      <circle r="33" fill="#e2932b"/><circle r="31" fill="#f5bf44"/><circle r="27" fill="#fff4bd"/>
      {Array.from({length:9}, (_, i) => <path key={i} transform={'rotate('+i*40+')'} d="M0-3Q-4-8-7-21Q-6-26 6-24Q10-23 6-15Q3-6 0-3" fill={i%2 ? '#f3b336' : '#ffce53'}/>)}
      <path d="M-24-15Q-19-27-4-29" stroke="#fff1a9" strokeWidth="2.5" fill="none"/>
      <path d="M0 0L-5 33" stroke="#fff4ba" strokeWidth="2"/>
    </g>
    <path d="M15 126Q29 108 47 116L58 130Q40 153 15 126" fill="#638353"/>
    <path d="M18 126Q41 132 64 129" stroke="#a9c182" strokeWidth="1.4" fill="none"/>
  </svg>
}
