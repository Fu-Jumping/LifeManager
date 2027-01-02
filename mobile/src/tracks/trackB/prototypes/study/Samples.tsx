/** @jsxImportSource react */
import type { RefObject } from 'react'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { modes } from '../assistant'
import { Icon, usePreview } from '../ui'
import { anchor, weekday, offset } from '../model'
import { Overview } from './Overview'
import { Glyph } from './Glyph'
import { objectImage, type ObjectName } from './study'

const actions = [
  ['meal','饮食'],['water','喝水'],['sleep','睡眠'],['journal','日记'],['task','任务'],['focus','专注'],
] as const
export function ObjectIcon({ kind }:{ kind:ObjectName }) {
  return <img aria-hidden="true" className="sample-object" src={objectImage(kind)} alt="" draggable={false}/>
}
export function QuickObjects() {
  const { open, navigate } = usePreview()
  return <div className="study-grid" aria-label="记录类型">{actions.map(([kind,label])=>
    <button key={kind} onClick={()=>kind==='focus' ? navigate('focus',anchor) : open(kind)}>
      <ObjectIcon kind={kind}/>{label}
    </button>)}
  </div>
}

export function QuickSample() {
  const { d, open, setDate, navigate } = usePreview()
  const text = stripMarkdownToPlainText(d.journal,{ preserveLineBreaks:true })
  return <div className="sample-quick">
    <section className="sample-diary">
      <header><button className="study-date" aria-label="选择日期" onClick={()=>open('date')}>
        <strong>{d.date.slice(-2)}</strong><span>{d.date.slice(0,4)} 年 {Number(d.date.slice(5,7))} 月<br/>{weekday(d.date)} <Glyph name="down" size={16}/></span>
      </button>
      <div className="sample-days">{d.date!==anchor && <button className="today-return" aria-label="回到今天" onClick={()=>setDate(anchor)}>今</button>}<button onClick={()=>setDate(offset(d.date,-1))} aria-label="前一天"><Icon name="chevron-left"/></button>
        <button onClick={()=>setDate(offset(d.date,1))} aria-label="后一天"><Icon name="chevron-right"/></button></div>
      </header>
      <article><header><button className="journal-library" aria-label="日记库" onClick={()=>navigate('library')}>日记<Icon name="chevron-right" size={15}/></button>
        {text && <button onClick={()=>open('journal')} aria-label="编辑日记"><Glyph name="edit" size={19}/>编辑</button>}
        <button className="study-summary-link" onClick={()=>navigate('poster')} aria-label="查看每日总结"><Icon name="share" size={17}/>总结</button></header>
        {text && <button className="sample-excerpt" aria-label="打开日记" onClick={()=>open('journal')}><span>{text}</span></button>}
        <footer>{text ? <span>{d.mood && <><Icon name="smile" size={19}/>{d.mood}</>}<span>{d.stats.words} 字</span></span> :
          <button className="study-write" onClick={()=>open('journal')}><Glyph name="edit" size={20}/>写日记</button>}
          <button className="study-action" onClick={()=>open('quick')}><Glyph name="add" size={20}/>快记</button></footer>
      </article>
    </section>
    <Overview/>
  </div>
}

const shortcuts=[['quick-capture','note'],['local-recall','recall'],['weekly-reflection','week'],['daily-checkin','morning']] as const
export function StartConversation({ input }:{ input:RefObject<HTMLTextAreaElement|null> }) {
  const { chat }=usePreview()
  return <div className="study-welcome">
    <button type="button" className="study-friend" aria-label="输入消息" onClick={()=>input.current?.focus({preventScroll:true})}>
      <ObjectIcon kind="companion"/>
    </button>
    <div className="study-grid" aria-label="快捷操作">{shortcuts.map(([id,kind])=>{
      const item=modes.find(m=>m.id===id)!
      const selected=chat.mode?.id===id
      return <button type="button" key={id} aria-pressed={selected} onClick={()=>{
        chat.setMode(selected ? undefined : id)
        input.current?.focus({preventScroll:true})
      }}><ObjectIcon kind={kind}/>{item.label}</button>
    })}</div>
  </div>
}
