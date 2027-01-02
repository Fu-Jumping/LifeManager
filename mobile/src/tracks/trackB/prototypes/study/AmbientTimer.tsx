/** @jsxImportSource react */
import { useEffect, useState } from 'react'
import { anchor, duration } from '../model'
import { Icon, Tool, usePreview } from '../ui'
import { modeNames, type FocusMode } from '../useClock'
import { Glyph } from './Glyph'
import { sounds, themes, useStudy } from './study'
import { useAmbience } from './ambience'

function FlipCell({ digits }:{ digits:string }) {
  const [before, remember] = useState(digits)
  useEffect(()=>{
    const timer=window.setTimeout(()=>remember(digits),470)
    return ()=>window.clearTimeout(timer)
  },[digits])
  return <span className="flip-cell" data-three={digits.length>2} aria-hidden="true">
    <span className="flip-leaf">{digits}</span>
    {before!==digits && <span key={digits} className="flip-sheets">
      <span className="flip-leaf previous">{before}</span>
      <span className="flip-leaf falling">{before}</span>
      <span className="flip-leaf arriving">{digits}</span>
    </span>}
  </span>
}
function ClockFace() {
  const { clock, open }=usePreview()
  const { theme }=useStudy()!
  const flip = theme === '翻页钟'
  const { active, running, complete, display, subject, mode, length, elapsed }=clock
  const fraction = length ? 1 - elapsed/(length*60) : (elapsed%3600)/3600
  const theta = fraction*2*Math.PI
  const title = complete ? '本轮结束' : running ? '正在专注' : '已暂停'
  const [minutes,seconds]=display.split(':')
  return <div className="ambient-face" data-flip={flip}>
    {!flip && <svg className="ambient-ring" aria-hidden="true" viewBox="0 0 320 320">
      <circle cx="160" cy="160" r="144" fill="none" stroke="currentColor" opacity=".26" strokeWidth="2"/>
      <circle cx="160" cy="160" r="144" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" transform="rotate(-90 160 160)" pathLength="100" strokeDasharray={fraction*100+' 100'}/>
      {Array.from({length:60},(_,n)=><path key={n} d={n%5 ? 'M160 6v3' : 'M160 3v7'} stroke="currentColor" opacity={n%5 ? '.44' : '.95'} strokeWidth={n%5 ? 1.4 : 2} strokeLinecap="round" transform={'rotate('+n*6+' 160 160)'}/>)}
      <circle cx={160+144*Math.sin(theta)} cy={160-144*Math.cos(theta)} r="6.4" stroke="#fff" strokeWidth="2" fill="#ffbf67"/>
    </svg>}
    {active ? <strong className="face-state">{title}</strong> :
      <button className="face-mode" aria-label="选择计时方式" onClick={()=>open('count')}>{modeNames[mode]}<Glyph name="down" size={18}/></button>}
    <div className="face-time" role="timer" aria-label={display} data-long={minutes.length>2}>
      {flip ? <><FlipCell digits={minutes}/><FlipCell digits={seconds}/></> : display}
    </div>
    {active ? <span className="face-task" title={subject.title}><b>{subject.title}</b></span> :
      <button className="face-task" aria-label="选择专注内容" onClick={()=>open('subject')}><b>{subject.title || '选择专注内容'}</b><Glyph name="down" size={18}/></button>}
  </div>
}
export function AmbientTimer() {
  const { clock, d, open, navigate, panel, tell }=usePreview()
  const { sound, setSound, level, immersive, expand, theme }=useStudy()!
  const { active, running, complete }=clock
  useAmbience(sound,level,running || panel==='sound',()=>{setSound('静音'); tell('背景音播放失败')})
  const label = running ? '暂停' : active ? '继续专注' : '开始专注'
  const finish = () => {clock.pause(); open('finish')}
  return <section className="ambient" aria-label="专注时钟" data-active={active} data-flip={theme==='翻页钟'}>
    <header>
      <button className="study-history" aria-label="今日专注记录" onClick={()=>navigate('logs',anchor)}><Glyph name="stats" size={20}/>今日 {duration(d.minutes)}<Icon name="chevron-right" size={15}/></button>
      <button className="study-expand" aria-label={immersive ? '退出沉浸' : '进入沉浸'} title={immersive ? '退出沉浸' : '进入沉浸'} onClick={()=>expand(!immersive)}>
        <Glyph name={immersive ? 'shrink':'expand'}/>
      </button>
    </header>
    <ClockFace/>
    <div className="clock-controls">
      <button className="ambient-tool" aria-label="表盘与背景" onClick={()=>open('scene')}><Glyph name={theme==='翻页钟' ? 'clock':'scene'}/>表盘</button>
      <div className="clock-main">
        {!complete && <button className="clock-toggle" aria-label={label} onClick={()=>{
          if (!clock.subject.title) { open('subject'); return }
          if (!active) expand(true)
          clock.toggle()
        }}><Glyph name={running?'pause':'play'}/>{!active && label}</button>}
        {active && <button aria-label={complete?'结束并核对':'结束本次'} className={complete?'clock-toggle':'clock-stop'} onClick={finish}>
          {complete ? <><Icon name="check"/>结束并核对</> : <Glyph name="stop" size={22}/>}
        </button>}
      </div>
      <button className="ambient-tool" aria-label="背景音" onClick={()=>open('sound')}><Glyph name={sound==='静音'?'mute':'sound'}/>{sound==='静音'?'背景音':sound}</button>
    </div>
  </section>
}
function DurationPicker() {
  const { clock, open }=usePreview()
  const [mode,choose]=useState(clock.mode)
  const [value,type]=useState(clock.customMinutes)
  const ok=mode!=='custom' || (Number.isInteger(+value) && +value>=5 && +value<=180)
  const set=(minutes:number)=>type(String(Math.min(180,Math.max(5,minutes))))
  return <form className="study-picker" onSubmit={e=>{
    e.preventDefault()
    if(ok && !clock.active){
      if (mode==='custom') clock.setCustomMinutes(String(Number(value)))
      clock.setMode(mode);open(null)
    }
  }}>
    {(Object.keys(modeNames) as FocusMode[]).map(id=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>choose(id)}>
      <Icon name={mode===id?'check':'focus'}/>{modeNames[id]}
      {id !== 'stopwatch' && <small>{id === 'pomodoro' ? clock.pomodoro+' 分钟 · 1 轮' : '5–180 分钟'}</small>}
    </button>)}
    {mode==='custom' && <><div className="study-length">
      <Tool icon="minus" label="减少五分钟" disabled={ok && +value<=5} onClick={()=>set(ok?+value-5:25)}/>
      <label><input type="number" inputMode="numeric" min="5" max="180" required aria-label="自定义专注时长，分钟" value={value} onChange={e=>type(e.target.value)}/> 分钟</label>
      <Tool icon="plus" label="增加五分钟" disabled={ok && +value>=180} onClick={()=>set(ok?+value+5:25)}/>
    </div>{!ok && <p role="alert">请填 5 到 180 之间的整数</p>}</>}
    <button className="primary" disabled={!ok}><Icon name="check"/>确定</button>
  </form>
}
export function ClockOptions({ panel }:{ panel:'scene'|'sound'|'count' }) {
  const { theme, setTheme, sound, setSound, level, setLevel }=useStudy()!
  const { open }=usePreview()
  if(panel==='count') return <DurationPicker/>
  if(panel==='scene') return <div className="study-themes">{themes.map(t=>
    <button key={t} aria-pressed={t===theme} onClick={()=>{setTheme(t);open(null)}}>
      <span data-swatch={t}>{t==='翻页钟' && <Glyph name="clock" size={52}/>}</span>
      {t}{t===theme && <Icon name="check" size={18}/>}
    </button>)}</div>
  return <div className="study-picker">
    {sounds.map(t=><button key={t} aria-pressed={sound===t} onClick={()=>setSound(t)}>
      <Glyph name={t==='静音'?'mute':'sound'}/>{t}{t===sound && <Icon name="check"/>}
    </button>)}
    {sound!=='静音' && <label>音量<input aria-label="音量" type="range" value={level} onChange={e=>setLevel(+e.target.value)}/>{level}%</label>}
    <button className="primary" onClick={()=>open(null)}><Icon name="check"/>完成</button>
  </div>
}
