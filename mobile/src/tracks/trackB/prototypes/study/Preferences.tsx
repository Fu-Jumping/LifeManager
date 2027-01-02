/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DailySummarySections } from '@/shared/desktopCore'
import { PAPER_ACCENT_TOKENS } from '@desktop-core/shared/startupTheme'
import { Icon, Tool, usePreview } from '../ui'
import { pad } from '../model'
import { Glyph, type GlyphName } from './Glyph'
import { useStudy } from './study'
import { stops, modeLabels } from './appearance'
import { ReminderTime } from './ReminderTime'
import { ConnectionLink, ModelAccess, SyncWithPC, Backup, type Connection } from './Connections'

const sectionLabels:Record<keyof DailySummarySections,string>={sleep:'睡眠',focus:'专注',diet:'饮食与饮水',journal:'日记',tasks:'任务清单',projectProgress:'项目进度',habits:'习惯打卡',tomorrowTasks:'明日计划'}
type Setting = {label:string; icon:GlyphName; keywords:string; value?:string}

function Swatches({details=false}:{details?:boolean}){
  const {prefs,save,accent,dark}=useStudy()!
  return <div className="swatches">{stops.map(([id,name,time])=>{
    const color=PAPER_ACCENT_TOKENS[dark?'dark':'light'][id]
    return <button key={id} aria-label={name} aria-pressed={id===accent}
      onClick={()=>save({...prefs,interface:{...prefs.interface,themeAccent:id,themeTimeAuto:false}})}>
      <i style={{background:color.accent,color:color.onAccent}}>{accent===id&&<Glyph name="confirm" size={21}/>}</i>
      {details&&<><span>{name}</span>{prefs.interface.themeTimeAuto&&<time>{time}</time>}</>}
    </button>
  })}</div>
}

export function Profile(){
  const {navigate,dark}=usePreview()
  const {prefs:p,setSection,accent}=useStudy()!
  const [search,show]=useState(false)
  const [text,type]=useState('')
  const open=(key:string)=>{setSection(key);navigate('preferences')}
  const appearance=(dark?'深色':'浅色')+' · '+stops.find(([id])=>id===accent)?.[1]
  const groups:Setting[][]=[
    [
      {label:'每日总结',icon:'summary',keywords:Object.values(sectionLabels).join(' '),value:Object.values(p.dailySummary.sections).filter(Boolean).length+' 个板块'},
      {label:'时间与日程',icon:'schedule',keywords:'日期 换日 起始日 周历 时间制',value:p.schedule.timeFormat==='24h'?'24 小时制':'12 小时制'},
      {label:'专注与提醒',icon:'focus',keywords:'时长 番茄钟 休息 久坐 每周复盘 每日总结 提示音',value:p.focus.defaultDuration+' 分钟'},
      {label:'AI 助手',icon:'ai',keywords:'API 模型 接入 密钥 地址 服务商 篇幅 逐字显示',value:'本地模拟'},
    ],[
      {label:'数据与同步',icon:'sync',keywords:'电脑 配对 备份 恢复 导出 本机',value:'本机'},
      {label:'隐私与安全',icon:'shield',keywords:'读取 写入 权限 健康 联网 外发'},
      {label:'关于青竹',icon:'about',keywords:'版本 诊断'},
    ],
  ]
  if(search) groups.unshift([
    {label:'个人资料',icon:'mine',keywords:'头像 昵称 签名 称呼',value:p.general.username},
    {label:'外观',icon:'palette',keywords:'浅色 深色 主题 强调色 跟随系统 昼夜 自动 随一天时间流转',value:appearance},
  ])
  const terms=text.trim().toLowerCase().split(/\s+/)
  const results=groups.map(group=>group.filter(({label,keywords})=>
    terms.every(term=>(label+keywords).toLowerCase().includes(term)))).filter(group=>group.length)
  return <div className="personal">
    {search ? <header className="pref-search">
      <label className="lookup"><Glyph name="search" size={23}/><input autoFocus aria-label="搜索设置项" type="search" value={text} onChange={e=>type(e.target.value)}/></label>
      <Tool label="关闭搜索" icon="close" onClick={()=>{show(false);type('')}}/>
    </header> : <>
      <header>
        <button className="identity" onClick={()=>open('个人资料')} aria-label="个人资料">
          <strong>{Array.from(p.general.username)[0]}</strong>
          <span><b>{p.general.username}<Glyph name="next" size={19}/></b>{p.general.signature&&<small>{p.general.signature}</small>}</span>
        </button>
        <button className="tool" aria-label="搜索设置" onClick={()=>show(true)}><Glyph name="search" size={25}/></button>
      </header>
      <section className="accent-panel">
        <button aria-label="外观" onClick={()=>open('外观')}><b>外观</b><span>{appearance}<Glyph name="next" size={18}/></span></button>
        <Swatches/>
      </section>
    </>}
    <div className="pref-groups">
      {results.map(items=><section className="pref-group" key={items[0].label}>
        {items.map(({label,icon,value})=><button key={label} aria-label={label} onClick={()=>open(label)}>
          <Glyph name={icon} size={30}/><b>{label}</b>{value&&<small>{value}</small>}<Glyph name="next" size={18}/>
        </button>)}
      </section>)}
      {!results.length&&<p className="empty" role="status">没有匹配的设置</p>}
    </div>
  </div>
}
function Toggle({label,enabled,onChange}:{label:string;enabled?:boolean;onChange:(value:boolean)=>void}){
  return <button className="pref-row" role="switch" aria-checked={!!enabled} onClick={()=>onChange(!enabled)}>{label}<i/></button>
}
function Choices<T extends string|number>({label,values,names,selected,choose,disabled,paired}:{label:string;values:readonly T[]; names?:string[];selected:T;choose:(v:T)=>void;disabled?:boolean;paired?:boolean}){
  return <fieldset className="pref-choice" disabled={disabled} data-paired={paired}><legend>{label}</legend><div>{values.map((v,i)=><button key={v} aria-pressed={selected===v} onClick={()=>choose(v)}>{names?.[i]??v}</button>)}</div></fieldset>
}
function Row({label,children}:{label:string;children:ReactNode}){return <div className="pref-row"><span>{label}</span><strong>{children}</strong></div>}
function EditProfile(){
  const {prefs:p,save}=useStudy()!
  const {back}=usePreview()
  const [draft,set]=useState(p.general)
  return <form className="edit-profile" onSubmit={e=>{e.preventDefault();if(!draft.username.trim())return;save({...p,general:{...draft,username:draft.username.trim()}});back()}}>
    <label>昵称<input value={draft.username} maxLength={24} onChange={e=>set({...draft,username:e.target.value})}/></label>
    <label>个性签名<textarea rows={3} maxLength={100} value={draft.signature??''} onChange={e=>set({...draft,signature:e.target.value})}/></label>
    <button className="primary" disabled={!draft.username.trim()}><Icon name="check"/>保存资料</button>
  </form>
}
export function Preferences(){
  const {section,prefs:p,save,mode,setMode,keyConfigured,syncResult,backup}=useStudy()!
  const [detail,show]=useState<Connection>()
  const content=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{content.current?.closest('.scroller')?.scrollTo(0,0)},[detail,section])
  const {back,db,clock}=usePreview()
  const {schedule:s,focus:f,ai,notifications:n}=p
  const cycle=f.pomodoro
  const sections=p.dailySummary.sections
  const weekly=ai.weeklyReflectionSchedule??{enabled:false,weekday:'sunday' as const}
  return <><header className="subhead"><Tool icon="arrow-left" label="返回" onClick={()=>detail?show(undefined):back()}/><h1>{detail??section}</h1></header><div ref={content} className="pref-detail">
    {detail==='模型接入'?<ModelAccess done={()=>show(undefined)}/>:
      detail==='与电脑同步'?<SyncWithPC/>:detail==='导出备份'?<Backup/>:<>
    {section==='个人资料'&&<EditProfile/>}
    {section==='外观'&&<><Choices label="外观模式" values={['light','dark','system','schedule'] as const} names={Object.values(modeLabels)} selected={mode} choose={setMode}/>
      <h2>主题强调色</h2><Swatches details/>
      <Toggle label="随一天时间流转" enabled={p.interface.themeTimeAuto} onChange={v=>save({...p,interface:{...p.interface,themeTimeAuto:v}})}/></>}
    {section==='每日总结'&&<>{(Object.keys(sectionLabels) as (keyof DailySummarySections)[]).map(k=><Toggle key={k} label={sectionLabels[k]} enabled={sections[k]}
      onChange={v=>save({...p,dailySummary:{...p.dailySummary,sections:{...sections,[k]:v}}})}/>)}</>}
    {section==='时间与日程'&&<>
      <Choices label="每周起始日" values={[1,0] as const} names={['周一','周日']} selected={s.startOfWeek} choose={v=>save({...p,schedule:{...s,startOfWeek:v}})}/>
      <Choices label="新的一天" values={[0,1,2,3,4,5,6]} names={Array.from({length:7},(_,i)=>pad(i)+':00')} selected={s.dayStartHour} choose={v=>save({...p,schedule:{...s,dayStartHour:v}})}/>
      <Choices label="时间制" values={['12h','24h'] as const} names={['12 小时制','24 小时制']} selected={s.timeFormat} choose={v=>save({...p,schedule:{...s,timeFormat:v}})}/>
      <Choices paired label="日期格式" values={['YYYY-MM-DD','YYYY年MM月DD日','MM/DD/YYYY','DD.MM.YYYY'] as const} names={['2027-01-01','2027年01月01日','01/01/2027','01.01.2027']} selected={s.dateFormat} choose={v=>save({...p,schedule:{...s,dateFormat:v}})}/>
    </>}
    {section==='专注与提醒'&&<>
      <Choices label="默认专注时长" values={[15,25,45,60]} names={['15 分钟','25 分钟','45 分钟','60 分钟']} selected={f.defaultDuration} disabled={clock.active} choose={v=>save({...p,focus:{...f,defaultDuration:v}})}/>
      <Choices label="默认番茄钟循环" values={[1,2,3,4,5,6]} names={['1 轮','2 轮','3 轮','4 轮','5 轮','6 轮']} selected={cycle.rounds} choose={v=>save({...p,focus:{...f,pomodoro:{...cycle,rounds:v}}})}/>
      <Choices label="短休息" values={[3,5,10]} names={['3 分钟','5 分钟','10 分钟']} selected={cycle.shortBreakMinutes} choose={v=>save({...p,focus:{...f,pomodoro:{...cycle,shortBreakMinutes:v}}})}/>
      <Choices label="长休息" values={[10,15,20,30]} names={['10 分钟','15 分钟','20 分钟','30 分钟']} selected={cycle.longBreakMinutes} choose={v=>save({...p,focus:{...f,pomodoro:{...cycle,longBreakMinutes:v}}})}/>
      <Toggle label="专注提示音" enabled={f.sounds.enabled} onChange={v=>save({...p,focus:{...f,sounds:{...f.sounds,enabled:v}}})}/>
      <section className="reminder-block">
        <Toggle label="每日总结提醒" enabled={n.dailySummary.enabled} onChange={v=>save({...p,notifications:{...n,dailySummary:{...n.dailySummary,enabled:v}}})}/>
        {n.dailySummary.enabled&&<ReminderTime value={n.dailySummary.time} save={time=>save({...p,notifications:{...n,dailySummary:{...n.dailySummary,time}}})}/>}
      </section>
      <section className="reminder-block">
        <Toggle label="专注久坐提醒" enabled={n.focusReminder.enabled} onChange={v=>save({...p,notifications:{...n,focusReminder:{...n.focusReminder,enabled:v}}})}/>
        {n.focusReminder.enabled&&<Choices label="提醒间隔" values={[60,90,120]} names={['60 分钟','90 分钟','120 分钟']} selected={n.focusReminder.interval} choose={v=>save({...p,notifications:{...n,focusReminder:{...n.focusReminder,interval:v}}})}/>}
      </section>
      <Toggle label="每周复盘提醒" enabled={weekly.enabled} onChange={v=>save({...p,ai:{...ai,weeklyReflectionSchedule:{...weekly,enabled:v}}})}/>
    </>}
    {section==='AI 助手'&&<><ConnectionLink name="模型接入" value={keyConfigured?ai.model:'API Key'} open={show}/>
      <Row label="当前模式">本地模拟</Row>
      <Toggle label="逐字显示回复" enabled={ai.enableStreaming} onChange={v=>save({...p,ai:{...ai,enableStreaming:v}})}/>
      <Choices label="默认回复篇幅" values={['concise','balanced','detailed'] as const} names={['简洁','中等','详尽']} selected={ai.replyLength??'detailed'} choose={v=>save({...p,ai:{...ai,replyLength:v}})}/>
    </>}
    {section==='数据与同步'&&<>
      <ConnectionLink name="与电脑同步" value={syncResult?'演示电脑':'未配对'} open={show}/>
      <ConnectionLink name="导出备份" value={backup?'备份预览':'ZIP'} open={show}/>
      <h2>本机数据</h2><Row label="日记">{Object.values(db.journals).filter(j=>j.lifeLog).length} 篇</Row>
      <Row label="专注记录">{db.focusLogs.filter(t=>!t.deletedAt).length} 段</Row><Row label="饮食记录">{db.dietRecords.filter(t=>!t.deletedAt).length} 条</Row>
    </>}
    {section==='隐私与安全'&&<><Toggle label="允许 AI 读取本机记录" enabled={ai.allowLocalRecordsRead} onChange={v=>save({...p,ai:{...ai,allowLocalRecordsRead:v}})}/>
      <Toggle label="允许 AI 写入健康记录" enabled={ai.allowWellnessWrites} onChange={v=>save({...p,ai:{...ai,allowWellnessWrites:v}})}/>
      <Toggle label="笔记库只读" enabled={ai.notesReadOnly} onChange={v=>save({...p,ai:{...ai,notesReadOnly:v}})}/>
      <Row label="联网搜索">未启用</Row><Row label="数据外发">仅本地</Row></>}
    {section==='关于青竹'&&<><Row label="应用名称">青竹</Row><Row label="英文名称">Qingzhu</Row><Row label="版本">1.0.0</Row></>}
    </>}
  </div></>
}
