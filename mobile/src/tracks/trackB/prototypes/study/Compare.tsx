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

export function Navigation(){
  const study=useStudy()!
  const {activeTab, navigate, clock}=usePreview()
  const entries=[['home','今日'],['focus','专注'],['ai','AI 助手'],['hub',names[study.variant]],['mine','我的']] as const
  const index=entries.findIndex(([id])=>id===activeTab)
  return <nav className="tabbar ribbon" aria-label="主导航" data-position={index}>
    <svg className="rail" viewBox="0 0 360 80" preserveAspectRatio="none" aria-hidden="true">
      <path d="M33 14H109C148 14 146 1 180 1S212 14 251 14H327A33 33 0 0 1 327 80H33A33 33 0 0 1 33 14Z"/>
    </svg>
    <i className="rail-selection" style={{left:(10+index*20)+'%'}}/>
    {entries.map(([id,label])=><button key={id} className={id==='ai'?'tab-ai':undefined} aria-current={activeTab===id?'page':undefined} aria-label={label} onClick={()=>navigate(id)}>
      {id==='ai'?<img src={objectImage('companion')} alt=""/>:<Glyph name={id==='hub'?study.variant:id} size={25}/>}
      {id==='focus'&&clock.active?<b className="timer-indicator">{clock.display}</b>:label}
    </button>)}
  </nav>
}
