/** @jsxImportSource react */
// The navigation rail adds color to these parts without changing their outlines.
const glyphs={
  home:<>
    <rect className="tab-fill" x="3.3" y="5" width="21.4" height="19.8" rx="4.9"/>
    <path className="tab-tint" d="M3.3 11.1V9.9A4.9 4.9 0 0 1 8.2 5h11.6a4.9 4.9 0 0 1 4.9 4.9v1.2Z" stroke="none"/>
    <path className="tab-rule" d="M3.6 11.1h20.8"/>
    <path className="tab-trim" d="M8.5 2.7v4.5m11-4.5v4.5"/>
    <circle className="tab-dot" cx="14" cy="17.9" r="2.65"/>
  </>,
  focus:<>
    <path className="tab-trim" d="M11.2 2.3h5.6M14 2.4v3.7m7.1 2.8 2-2.1"/>
    <circle className="tab-fill" cx="14" cy="15.9" r="9.6"/>
    <path className="tab-mark" d="M10.1 13.5l3.9 2.4 4-4.6"/>
  </>,
  ai:<>
    <path className="tab-tint" d="M9.3 7.8Q7.1 6.4 7 3.6q4.9-.5 6.6 4 1-5 6.8-5.3 0 3.5-2.5 5.5" strokeWidth="1.65"/>
    <path className="tab-fill" d="M2.7 15.8c0-5.5 4.1-8.1 11.3-8.1s11.3 2.6 11.3 8.1c0 5.6-4.3 8-11.3 8a20 20 0 0 1-5-.6l-3.5 2.1q-.8.4-.6-.6l.7-3.1q-2.9-2-2.9-5.8Z"/>
    <path className="tab-mark" d="M10.3 14.4v2.8m6.8-2.8v2.8" strokeWidth="2.4"/>
  </>,
  browse:<>
    <rect className="tab-fill" x="3.1" y="3.1" width="8.8" height="8.8" rx="2.9"/>
    <circle className="tab-tint" cx="20.5" cy="7.5" r="4.4"/>
    <rect className="tab-fill" x="3.1" y="16.1" width="8.8" height="8.8" rx="2.9"/>
    <rect className="tab-fill" x="16.1" y="16.1" width="8.8" height="8.8" rx="2.9"/>
  </>,
  mine:<>
    <circle className="tab-tint" cx="14" cy="8.8" r="5.8"/>
    <path className="tab-fill" d="M14 17.3c5.9 0 10.4 2.8 10.4 6q0 1.8-2.5 1.8H6.1q-2.5 0-2.5-1.8c0-3.2 4.5-6 10.4-6Z"/>
  </>,
  tasks:<><rect className="tab-fill" x="3.6" y="3.6" width="20.8" height="20.8" rx="5.8"/><path className="tab-mark" d="m8.8 13.8 4 3.7 6.3-7"/></>,
  taskNote:<path d="M18.3 3.1H8.5q-4 0-4 4v13.8q0 4 4 4h11q4 0 4-4V8.3L18.3 3.1Zm-1 0v3.6q0 2.5 2.5 2.5h3.7M9.5 13.8h9m-9 5h5.2"/>,
  drink:<path d="M4.7 3.8h18.6L21 21.7q-.4 3-3.4 3h-7.2q-3 0-3.4-3ZM6 13.1q3.8-2.9 8-.6t8-.6"/>,
  run:<path d="M3 17.5 4.8 8q.3-1.6 1.7-.6c2.8 2 4.3 1.2 5.7-.4l5.6 5.7c1.3 1.4 2.5 1.6 4.7 2.2 2.1.6 3 2.2 3 4.2v1q0 1.9-2.4 1.9H5q-2.5 0-2-4.5Zm.3-1.5c6.9-1 9 2.4 15 2.4h7m-11.5-9.6-2 2.1m5.3 1-2 2.1"/>,
  read:<path d="M14 7C10.5 4.9 7 4.6 2.8 5.6v16q5.8-1.6 11.2 1.5 5.4-3.1 11.2-1.5v-16C21 4.6 17.5 4.9 14 7Zm0 0v16"/>,
  habit:<><circle cx="14" cy="14" r="11"/><path d="m8.9 14.4 3.6 3.6 7.2-8"/></>,
  summary:<><path d="M14 6Q9 3 3 4.7V23q5.5-1.7 11 1 5.5-2.7 11-1V4.7Q19 3 14 6Zm0 0v18"/><path d="M18 4.5V13l2.1-1.7 2.1 1.4V4.3"/></>,
  schedule:<><rect x="3" y="5" width="22" height="19.8" rx="5"/><path d="M8.6 2.8v4.4m10.8-4.4v4.4M3 11h22m-16.8 5h4m-4 4.2h9.2"/></>,
  palette:<><path d="M25.4 13c0 4.8-2.7 5.4-6.8 5.4-2.6 0-2.5 1.9-1.6 3.6 1.4 2.8-1 3.5-3.2 3.4a11.4 11.4 0 1 1 11.6-12.4Z"/><path d="M8 13h.1m3.7-4.8h.1m5.9.6h.1" strokeWidth="3"/></>,
  sync:<path d="M3 12a11.2 11.2 0 0 1 19.9-4.8l1.7 2M24.6 4v5.2h-5.2M25 16a11.2 11.2 0 0 1-19.9 4.8l-1.7-2m0 5.2v-5.2h5.2"/>,
  shield:<path d="M14 2.4q4 2.7 10 3.8v6c0 6.2-3.8 10.6-10 13.4C7.8 22.8 4 18.4 4 12.2v-6q6-1.1 10-3.8Zm-4.3 11.3 3 3 5.9-6.2"/>,
  about:<><circle cx="14" cy="14" r="11.1"/><path d="M14 13v6.6"/><path d="M14 8.5v.1" strokeWidth="2.9"/></>,
  next:<path d="m10.8 6 8 8-8 8"/>,
  search:<><circle cx="12.3" cy="12.3" r="8.9"/><path d="m19 19 6 6"/></>,
  confirm:<path d="m5 14.1 5.8 5.8L23 7.7" strokeWidth="3.1"/>,
  sound:<><path d="M3 12v4m5-8v12m6-16v20m6-16v12m5-8v4"/></>,
  mute:<><path d="M4 16v-4q0-2 2-2h3l6.2-5v18L9 18H6q-2 0-2-2Zm16-4.8 5 5m0-5-5 5"/></>,
  scene:<><rect x="3.2" y="4" width="21.6" height="20" rx="5"/><circle cx="10" cy="10.5" r="2"/><path d="M4 21l5-4.6q1.2-1.1 2.4 0l1.8 1.5 4.6-5q1.3-1.2 2.5 0l4.4 4.7"/></>,
  clock:<><rect x="2" y="5.7" width="24" height="16.6" rx="4"/><path d="M14 6v16M7 11h1.5v6m10-6h1.4v6"/></>,
  down:<path d="m7 11 7 7 7-7"/>,
  expand:<path d="M4 10V6q0-2 2-2h4m8 0h4q2 0 2 2v4m0 8v4q0 2-2 2h-4m-8 0H6q-2 0-2-2v-4"/>,
  shrink:<path d="M10 3v5q0 2-2 2H3m14-7v5q0 2 2 2h5m0 8h-5q-2 0-2 2v5m-7 0v-5q0-2-2-2H3"/>,
  play:<path fill="currentColor" stroke="none" d="M6 6.8q0-4.9 4.5-2.5l12.4 7.1q4.2 2.6 0 5.2l-12.4 7.1Q6 26.2 6 21Z"/>,
  pause:<path d="M9 6v16M19 6v16" strokeWidth="5.4"/>,
  stop:<rect x="5" y="5" width="18" height="18" rx="4" fill="currentColor" stroke="none"/>,
  stats:<path d="M5 22V12m9 10V5m9 17v-6" strokeWidth="4.5"/>,
  add:<path d="M4 14h20M14 4v20"/>,
  edit:<><path d="m19.5 4.1 4.4 4.5-13.6 13.6-6.6 1.7 1.9-6.5 13.9-13.3ZM15.8 7.7l4.5 4.5"/></>,
  quiet:<><path d="M4 8h20M4 14h15M4 20h9"/></>,
  send:<path d="M14 23V5m-8 8 8-8 8 8"/>,
}
export type GlyphName=keyof typeof glyphs
// The preview has three illustrated habits. Completion type describes how to log one, not its subject.
const habitSymbols:Partial<Record<string,GlyphName>>={
  'demo-habit-1':'drink', 'demo-habit-2':'run', 'demo-habit-3':'read',
}
export function HabitGlyph({id}:{id:string}) {
  return <Glyph name={habitSymbols[id]??'habit'} size={29}/>
}
export function Glyph({ name, size=25 }:{ name:GlyphName; size?:number }) {
  return <svg className="glyph" data-glyph={name} width={size} height={size} viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.05" aria-hidden="true">{glyphs[name]}</svg>
}
