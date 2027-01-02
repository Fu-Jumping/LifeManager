/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useStudy } from './study/study'
import { StartConversation } from './study/Samples'
import { Glyph } from './study/Glyph'
import { Still } from './Stills'
import { MAX_WATER_AMOUNT_ML } from '@desktop-core/commands/waterModel'
import { isValidCalendarDate } from '@desktop-core/utils/logicalDate'
import { modes, type Message } from './assistant'
import { day, formatDate } from './model'
import { Icon, Tool, usePreview, type IconName, type Page } from './ui'

const symbols: Record<string, IconName> = {
  'quick-capture': 'edit', 'local-recall': 'history', 'weekly-reflection': 'calendar', 'daily-checkin': 'sun',
}
type InputRef = RefObject<HTMLTextAreaElement | null>

export function Sessions() {
    const { chat, open } = usePreview()
  const [filter, setFilter] = useState('')
  const list = chat.threads.filter(thread => thread.title.includes(filter.trim()) || thread.messages.some(m => m.text.includes(filter.trim())))
    .sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned))
    return <div className="entry sessions">
    <label className="session-search"><Icon name="search" size={20}/><input type="search" aria-label="搜索对话" value={filter} onChange={e => setFilter(e.target.value)}/></label>
    <button className="outlined" disabled={chat.busy} onClick={() => { chat.create(); open(null) }}><Icon name="plus"/>新对话</button>
    <div>{list.map(thread => <div className="session-row" key={thread.id}>
      <button aria-pressed={thread.id === chat.current.id} disabled={chat.busy} onClick={() => { chat.choose(thread.id); open(null) }}>
        <b>{thread.title}</b>{(thread.draft || thread.messages.length > 0) &&
          <small>{thread.draft ? '草稿 · ' + thread.draft : thread.messages.at(-1)?.stopped ? '已停止生成' : thread.messages.at(-1)?.text}</small>}</button>
      <Tool label={thread.pinned ? '取消置顶' : '置顶'} className={thread.pinned ? 'pinned' : ''} icon="star" onClick={() => chat.pin(thread.id)}/>
    </div>)}{!list.length && <p className="empty">没有匹配的对话</p>}</div>
  </div>
}
export function ModeList() {
  const { chat, open } = usePreview()
  return <div className="menu-list">{modes.map(m => <button key={m.id} aria-pressed={m.id === chat.mode?.id}
    onClick={() => { chat.setMode(m.id === chat.mode?.id ? undefined : m.id); open(null) }}>
    <Icon name={symbols[m.id]}/>{m.label}<Icon name={m.id === chat.mode?.id ? 'check' : 'chevron-right'}/>
  </button>)}</div>
}
const paths = {
  竹笺: ['local-recall','daily-checkin'],
  刻度: ['quick-capture','local-recall','weekly-reflection','daily-checkin'],
  拾光: ['daily-checkin','local-recall'],
} as const
function Start({ input }: { input:InputRef }) {
  const { chat, route, d } = usePreview()
  const recent = chat.threads.filter(t => t.messages.length && t.id !== chat.current.id).slice(0,2)
  const meter = route === '刻度'
  return <div className="chat-start">
    <div className="welcome">
      {route !== '拾光' && <div className="welcome-art"><Still kind={meter ? 'focus' : 'window'}/></div>}
      {route === '拾光' && <p>{d.dietRecords.length} 餐 · {d.water} mL 饮水 · {d.minutes} 分钟专注</p>}
    </div>
    <div className="mode-shortcuts">{paths[route].map(id => {
      const item = modes.find(m => m.id === id)!
      const selected = chat.mode?.id === id
      return <button key={id} type="button" aria-label={item.label} aria-pressed={selected} onClick={() => {
        chat.setMode(selected ? undefined : item.id)
        input.current?.focus({ preventScroll:true })
      }}><Icon name={symbols[id]} size={meter ? 22 : 18}/>{item.label}
        {meter && <Icon name={selected ? 'check' : 'chevron-right'} size={18}/>}</button>
    })}</div>
    {route === '拾光' && recent.length > 0 && <div className="resume-chats"><h3>继续上次的对话</h3>
      {recent.map(t => <button key={t.id} onClick={() => chat.choose(t.id)}><Icon name="history" size={17}/><span>{t.title}</span><Icon name="chevron-right" size={16}/></button>)}
    </div>}
  </div>
}
function Evidence({ message }: { message:Message }) {
  const { open, navigate } = usePreview()
  const destinations: Partial<Record<NonNullable<Message['topic']>, Page>> = {
    task:'tasks', focus:'logs', habit:'habits', meal:'health', course:'calendar', summary:'home',
  }
  const destination = message.topic && destinations[message.topic]
  const link = destination || ['sleep','water','diary'].includes(message.topic ?? '')
  const line = <><Icon name="book" size={15}/>{message.evidence}</>
  if (!link) return <div className="evidence">{line}</div>
  return <button className="evidence" onClick={() => {
    if (destination) navigate(destination,message.date)
    else open(message.topic === 'diary' ? 'journal' : message.topic === 'water' ? 'water' : 'sleep', undefined, message.date)
  }}>{line}<Icon name="chevron-right" size={14}/></button>
}
function Action({ message }: { message: Message }) {
  const { chat, db, navigate } = usePreview()
  const proposal = message.proposal!
  const water = proposal.type === 'water'
  const value = message.draft?.value ?? (water ? String(proposal.amount) : proposal.title)
  const date = message.draft?.date ?? proposal.date
  const change = (text:string) => chat.revise(message.id, date, text)
  const setDate = (next:string) => chat.revise(message.id, next, value)
  const [error, report] = useState('')
  const state = message.action
  const pending = state === 'pending'
  const valid = isValidCalendarDate(date)
  const validValue = water ? Number.isSafeInteger(+value) && +value > 0 : !!value.trim() && value.length <= 160
  const total = water && valid ? day(db, date).water : 0
  const exceeds = water && total + Number(value) > MAX_WATER_AMOUNT_ML
  return <div className="action-card" data-action={state} data-water={water}>
    <div><Icon name={water ? 'drop' : 'checklist'} size={19}/><b>{water ? '记录饮水' : '新建任务'}</b>
      <small>{pending ? '待确认' : state === 'saved' ? '已保存' : state === 'undone' ? '已撤销' : '已取消'}</small></div>
    {pending ? <form onSubmit={e => {
      e.preventDefault()
      if (!validValue || !valid || exceeds) return
      const saved = chat.confirm(message, water ? {type: 'water', date, amount:+value} : {type: 'task', date, title:value.trim()})
      report(saved ? '' : '这笔没有保存，请检查填写内容。')
    }}>
      {water ? <label>增加量 (mL)<input type="number" min="1" inputMode="numeric" value={value} onChange={e => change(e.target.value)}/></label> :
        <label>任务名称<input type="text" maxLength={160} value={value} onChange={e => change(e.target.value)}/></label>}
      <label>日期<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
      {!water && value.length > 160 && <p role="alert">请把标题缩短到 160 字内</p>}
      {exceeds ? <p role="alert">单日累计不能超过 20,000 mL</p> : water && validValue && valid && <p className="field-note">{total} mL → {total + Number(value)} mL</p>}
      <div className="form-actions"><button type="button" className="outlined" onClick={() => chat.cancel(message.id)}>取消操作</button>
        <button className="primary" disabled={!validValue || !valid || exceeds}><Icon name="check" size={16}/>确认写入</button></div>
    </form> : <><p>{formatDate(proposal.date)} · {water ? proposal.amount + ' mL' : proposal.title}</p>
      {state === 'saved' && <div className="form-actions">
        <button className="outlined" onClick={() => navigate(water ? 'health' : 'tasks', proposal.date)}><Icon name="external-link" size={15}/>去查看</button>
        <button className="outlined" onClick={() => report(chat.undo(message) ? '' : '记录已被修改或撤回，已保留现状。')}><Icon name="undo" size={17}/>撤销</button>
      </div>}</>}
    {error && <p role="alert">{error}</p>}
  </div>
}
function FocusBreakdown({ message }: { message:Message }) {
  const { route, open, navigate } = usePreview()
  const { sessions, focusDays } = message
  if (sessions?.length) {
    const total = sessions.reduce((sum, item) => sum + item.duration, 0)
    return <div className="reply-sessions" aria-label="各段专注">
      {sessions.map(item => <button key={item.id} onClick={() => open('log', item.id, message.date)}>
        <span className="reply-time"><time>{item.startTime}</time><span>–</span><time>{item.endTime}</time></span>
        <span className="reply-subject">{item.tag}</span>
        {route === '刻度' && sessions.length > 1 && <i aria-hidden="true" style={{width:100 * item.duration / total + '%'}}/>}
        <span className="reply-duration">{item.duration} 分钟<Icon name="chevron-right" size={15}/></span>
      </button>)}
    </div>
  }
  if (!focusDays?.some(item => item.minutes)) return null
  const max = Math.max(...focusDays.map(item => item.minutes))
  return <figure className="reply-days"><figcaption>每日专注 <small>分钟</small></figcaption>
    <div>{focusDays.map(({date,minutes}) => <button key={date} disabled={!minutes}
      aria-label={formatDate(date) + (minutes ? '专注 ' + minutes + ' 分钟' : '没有专注记录')}
      onClick={() => navigate('logs',date)}>
      <b>{minutes || '—'}</b><i aria-hidden="true" style={{height:Math.round(minutes / max * 50)}}/>
      <time dateTime={date}>{Number(date.slice(-2))}日</time></button>)}</div>
  </figure>
}
function MessageRow({ message, input, index }: { message: Message; input: InputRef; index: number }) {
  const { chat, tell } = usePreview()
  const mine = message.role === 'user'
  const loading = message.status === 'streaming'
  const copy = async () => {
    try { await navigator.clipboard.writeText(message.text); tell('已复制') }
    catch { tell('无法自动复制，请长按消息选择文字') }
  }
  return <article className={mine ? 'outgoing' : 'incoming'} data-message-index={index + 1}>
    {message.quickMode && <small>{message.quickMode.label}</small>}
    <p dir="auto" className="message-text">{message.sessions ? message.text.split('\n',1)[0] : message.text}{loading && <span className="writing">•••</span>}</p>
    {!loading && (message.sessions || message.focusDays) && <FocusBreakdown message={message}/>}
    {message.stopped && <small>已停止生成</small>}
    {!loading && message.evidence && <Evidence message={message}/>}
    {!loading && message.proposal && <Action message={message}/>}
    {!loading && (message.text || message.stopped) && <div className="msg-tools">
      {message.text && <Tool label={mine ? '复制消息' : '复制回复'} icon="copy" onClick={copy}/>}
      {message.stopped && <Tool icon="edit" label="重新编辑" onClick={() => { chat.quote(chat.current.messages[index-1]); input.current?.focus() }}>重新编辑</Tool>}
      {mine && <Tool label="引用到输入框" icon="quote" onClick={() => { chat.quote(message); input.current?.focus() }}/>}
    </div>}
  </article>
}
export function AssistantView() {
  const sample = Boolean(useStudy())
  const { chat, open, d, panel, route } = usePreview()
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [above, setAbove] = useState(false)
  const { current, mode, busy } = chat
  const last = current.messages.at(-1)
  const previousMode = useRef(mode?.id)
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(112, el.scrollHeight) + 'px'
    if (el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight
  }, [current.draft, route, above])
  useLayoutEffect(() => {
    const field = input.current
    if (!field || !sample) return
    const resize = new ResizeObserver(() => {
      if (field.selectionStart === field.value.length) field.scrollTop = field.scrollHeight
    })
    resize.observe(field)
    return () => resize.disconnect()
  }, [sample])
  useLayoutEffect(() => {
    if (mode && mode.id !== previousMode.current && panel === null && document.activeElement?.closest('.phone') === input.current?.closest('.phone')) {
      input.current?.focus({ preventScroll: true })
    }
    previousMode.current = mode?.id
  }, [mode, panel, route])
  useLayoutEffect(() => { follow.current = true; setAbove(false) }, [current.id, last?.id])
  useLayoutEffect(() => {
    const node = log.current
    if (!node) return
    const observer = new ResizeObserver(() => { if (follow.current && node.querySelector('article')) node.scrollTop = node.scrollHeight })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const node = log.current
    if (!follow.current || !node || !last || node.contains(document.activeElement)) return
    node.scrollTop = node.scrollHeight
  }, [last, current.messages, current.draft, mode])
  return <div className={'assistant assistant-' + (sample ? 'sample' : route)} data-empty={!current.messages.length}>
    <header className="chat-header">
      {sample ? <button className="tool" aria-label="对话列表" disabled={busy} onClick={() => open('sessions')}><Glyph name="quiet"/></button> :
        <Tool icon="history" label="对话列表" disabled={busy} onClick={() => open('sessions')}/>}
      <h1>{current.messages.length ? current.title : 'AI 助手'}</h1>
      <Tool icon="file-plus" label="新对话" disabled={busy} onClick={() => { chat.create(); input.current?.focus() }}/>
    </header>
    <div className="chat-info"><button aria-label="选择日期" onClick={() => open('date')}><Icon name="calendar" size={15}/>{formatDate(d.date)}<Icon name="chevron-down" size={14}/></button>
      <small>本地模拟</small></div>
    <div className="chat-log" ref={log} role="log" aria-label="对话消息" onScroll={event => {
      const node = event.currentTarget
      follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 36
      setAbove(!follow.current)
    }}>
      {!current.messages.length ? (sample ? <StartConversation input={input}/> : <Start input={input}/>) : current.messages.map((message, index) =>
        <MessageRow key={message.id} message={message} input={input} index={index}/>
      )}
    </div>
    <form className="compose" onSubmit={event => { event.preventDefault(); chat.send() }}>
      {mode && <button type="button" className="mode-chip" onClick={() => chat.setMode()} aria-label={'取消' + mode.label}>{mode.label}<Icon name="close" size={14}/></button>}
      <div className="compose-line">
        {sample ? <button type="button" className="tool" aria-label="快捷模式" onClick={() => open('modes')}><Glyph name="add"/></button> :
          <Tool icon="plus" label="快捷模式" onClick={() => open('modes')}/>}
        <textarea ref={input} aria-label="消息输入框" rows={1} enterKeyHint="send" value={current.draft}
          onChange={e => chat.setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Backspace' && !current.draft) chat.setMode()
            if (e.key === '/' && !current.draft) { e.preventDefault(); open('modes') }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); chat.send() }
          }}/>
        {above && current.messages.length > 0 && <Tool className="to-end" label="回到底部" icon="arrow-down" onClick={() => {
          const node = log.current
          if (node) { follow.current = true; node.scrollTop = node.scrollHeight; setAbove(false) }
        }}/>}
        {busy ? <Tool icon="stop" className="send" label="停止生成" onClick={chat.stop}/> :
          <button type="submit" className="send" aria-label="发送" disabled={!chat.canSend} onMouseDown={e => e.preventDefault()}>{sample ? <Glyph name="send"/> : <Icon name="arrow-up" size={22}/>}</button>}
      </div>
    </form>
  </div>
}
