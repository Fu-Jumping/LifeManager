/** @jsxImportSource react */
import { useState, type ReactNode } from 'react'
import { Icon, Tool, usePreview } from '../ui'
import { Glyph } from './Glyph'
import { objectImage, useStudy, type Variant } from './study'

const variants = ['browse','tasks'] as const
const names = {browse:'浏览',tasks:'任务'}
export function Comparison({ children }:{children:(mode:Variant,dark:boolean)=>ReactNode}) {
  const [choice, choose] = useState<Variant>()
  const [dark, theme] = useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
  return <div className="comparison" data-active={choice ?? 'pair'} data-dark={dark}>
    <header className="compare-head"><div className="brand"><img src={objectImage('companion')} alt=""/>青竹</div>
      <nav aria-label="方案对比"><button className="both" aria-pressed={!choice} onClick={()=>choose(undefined)}><Icon name="compare" size={18}/>并排</button>
        {variants.map((v,i)=><button key={v} className={v} aria-pressed={choice===v} onClick={()=>choose(v)}>{i+1} · {names[v]}</button>)}
      </nav>
      <Tool icon={dark?'sun':'moon'} label={dark?'切换浅色':'切换深色'} onClick={()=>theme(!dark)}/>
    </header>
    <div className="pair-stage">{variants.map((v,i)=><section className="option" data-choice={v} key={v}>
      {children(v,dark)}
      <a href={'?study='+v} target="_blank" rel="noreferrer">{i+1} · {names[v]}<Icon name="expand" size={16}/></a>
    </section>)}</div>
  </div>
}

// One continuous edge. At either end the raised shoulder blends into the end cap.
// All positions use the same path commands so the browser can interpolate them.
function railPath(index:number) {
  // Each tab occupies 72 of the 360 units in the viewBox.
  const x=36+index*72
  const peak=index===0||index===4 ? 4 : 2
  // Mirror the two cap segments. Match the tangent at the join, the vertical
  // end of the lower arc and the horizontal peak under the icon.
  const left=index===0
    ? 'M0 49 C0 36 1 25 9 16 C15 9.25 23 4 36 4 L36 4 C36 4 36 4 36 4'
    : `M0 49 C0 40.16 3.58 32.16 9.37 26.37 C15.16 20.58 23.16 17 32 17 L${x-58} 17 C${x-32} 17 ${x-30} ${peak} ${x} ${peak}`
  const right=index===4
    ? 'C324 4 324 4 324 4 L324 4 C337 4 345 9.25 351 16 C359 25 360 36 360 49'
    : `C${x+30} ${peak} ${x+32} 17 ${x+58} 17 L328 17 C336.84 17 344.84 20.58 350.63 26.37 C356.42 32.16 360 40.16 360 49`
  return [left,right,'A32 32 0 0 1 328 81 H32 A32 32 0 0 1 0 49 Z'].join(' ')
}

export function Navigation(){
  const {variant}=useStudy()!
  const {activeTab, navigate, clock}=usePreview()
  const entries=[['home','今日'],['focus','专注'],['ai','AI 助手'],['hub',names[variant]],['mine','我的']] as const
  const index=entries.findIndex(([id])=>id===activeTab)
  return <nav className="tabbar ribbon" aria-label="主导航">
    <svg className="rail" viewBox="0 0 360 82" preserveAspectRatio="none" aria-hidden="true">
      <path d={railPath(index)}/>
    </svg>
    {entries.map(([id,label])=>{
      const selected=activeTab===id
      const symbol=id==='hub'?variant:id
      return <button key={id} aria-current={selected?'page':undefined} aria-label={label} onClick={()=>navigate(id)}>
        <Glyph name={symbol} size={28}/>
        {id==='focus'&&clock.active ? <b className="timer-indicator">{clock.display}</b> : <b>{label}</b>}
      </button>
    })}
  </nav>
}
