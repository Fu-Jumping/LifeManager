/** @jsxImportSource react */
// The active silhouette and jade accent share the same geometry as the resting icon.
const fill='var(--glyph-fill,none)'
const cut='var(--glyph-cut,currentColor)'
const glyphs={
  home:<><path fill={fill} d="M3 12q0-2 1.9-3.5l6.7-5.1q2.4-1.8 4.8 0l6.7 5.1Q25 10 25 12l-.9 9q-.4 3.4-4 3.4H7.9q-3.6 0-4-3.4Z"/><path d="M10.2 19.5q3.8 2 7.6 0" stroke={cut}/></>,
  ai:<><path fill={fill} d="M3 15.5C3 10 7.1 7 13.9 7S25 10 25 15.5 20.4 24 13.7 24c-2 0-3.6-.3-5.2-.7l-4.3 1.4.9-3.9Q3 19 3 15.5Z"/><path d="M10.4 14.2v2.9m7.2-2.9v2.9" strokeWidth="2.4" stroke={cut}/><path d="M14 7Q12 3 8.5 3M14 7q.4-4.4 4.7-5"/></>,
  tasks:<><rect x="4" y="4.5" width="20" height="20" rx="6" fill={fill}/><path d="m9 14 3.5 3.5 6.8-7.3" stroke={cut} strokeWidth="2.5"/></>,
  browse:<><rect x="3.5" y="3.5" width="8.2" height="8.2" rx="2.5" fill={fill}/><circle cx="20.4" cy="7.6" r="4.1" fill={fill}/><rect x="3.5" y="16.2" width="8.2" height="8.2" rx="2.5" fill={fill}/><rect x="16.3" y="16.2" width="8.2" height="8.2" rx="2.5" fill={fill}/></>,
  hub:<><path fill={fill} d="M7.6 3.4h12.9q3 0 3 3v15q0 3-3 3H7.6q-3.2 0-3.2-3.2V6.6q0-3.2 3.2-3.2Z"/><path stroke={cut} d="M9.4 3.6v20.6M14 9h5m-5 4.6h3.4"/></>,
  focus:<><circle cx="14" cy="15.5" r="9.9" fill={fill}/><path d="M11.4 2.6h5.2M14 2.6v2.7M22 8l1.7-1.7"/><path d="M14 15.5l3.2-4.2" stroke={cut}/><circle cx="14" cy="15.5" r="1" stroke={cut}/></>,
  mine:<><circle cx="14" cy="8.5" r="5.6" fill={fill}/><path d="M14 17.1q8.2 0 9.6 5.1.7 2.6-2.6 2.6H7q-3.3 0-2.6-2.6Q5.8 17.1 14 17.1Z" fill={fill}/></>,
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
export function Glyph({ name, size=25 }:{ name:GlyphName; size?:number }) {
  return <svg className="glyph" width={size} height={size} viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.05" aria-hidden="true">{glyphs[name]}</svg>
}
