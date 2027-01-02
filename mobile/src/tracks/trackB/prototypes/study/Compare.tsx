/** @jsxImportSource react */
import { useState, type ReactNode } from 'react'
import { Icon, Tool, usePreview } from '../ui'
import { Glyph } from './Glyph'
import { navArt, objectImage, useStudy, type Variant } from './study'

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
  const left=index===0
    ? 'M0 49 C0 22 14 2 36 2 L36 2 C36 2 36 2 36 2'
    : `M0 49 C0 31 14 17 32 17 L${x-58} 17 C${x-32} 17 ${x-30} 2 ${x} 2`
  const right=index===4
    ? 'C324 2 324 2 324 2 L324 2 C346 2 360 22 360 49'
    : `C${x+30} 2 ${x+32} 17 ${x+58} 17 L328 17 C346 17 360 31 360 49`
  return left+' '+right+' A32 32 0 0 1 328 81 H32 A32 32 0 0 1 0 49 Z'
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
        {selected ? <img src={navArt[symbol]} draggable={false} alt=""/> : <Glyph name={symbol} size={28}/>}
        {id==='focus'&&clock.active ? <b className="timer-indicator">{clock.display}</b> : <b>{label}</b>}
      </button>
    })}
  </nav>
}
