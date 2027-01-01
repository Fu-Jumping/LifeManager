/** @jsxImportSource react */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { stripMarkdownToPlainText } from '@desktop-core/utils/markdownPlainText'
import { MAX_WATER_AMOUNT_ML } from '@desktop-core/commands/waterModel'
import { isValidCalendarDate } from '@desktop-core/utils/logicalDate'
import { Landscape, Glass } from './art'
import { modes, type Message } from './assistant'
import { day, formatDate, weekday } from './model'
import { Icon, Tool, usePreview, type IconName } from './ui'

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
    <input type="search" aria-label="搜索对话" placeholder="搜索对话" value={filter} onChange={e => setFilter(e.target.value)}/>
    <button className="outlined" disabled={chat.busy} onClick={() => { chat.create(); open(null) }}><Icon name="plus"/>新对话</button>
    <div>{list.map(thread => <div className="session-row" key={thread.id}>
      <button aria-pressed={thread.id === chat.current.id} disabled={chat.busy} onClick={() => { chat.choose(thread.id); open(null) }}>
        <b>{thread.title}</b><small>{thread.draft ? '草稿 · ' + thread.draft : thread.messages.at(-1)?.text || '尚未发送消息'}</small></button>
      <Tool label={thread.pinned ? '取消置顶' : '置顶'} className={thread.pinned ? 'pinned' : ''} icon="star" onClick={() => chat.pin(thread.id)}/>
    </div>)}{!list.length && <p className="empty">没有匹配的对话</p>}</div>
  </div>
}
export function ModeList() {
  const { chat, open } = usePreview()
  return <div className="menu-list">{modes.map(m => <button key={m.id} aria-pressed={m.id === chat.mode?.id}
    onClick={() => { chat.setMode(m.id === chat.mode?.id ? undefined : m.id); open(null) }}>
    <Icon name={symbols[m.id]}/>{m.label}<Icon name="check"/>
  </button>)}</div>
}
function Start({ input }: { input: InputRef }) {
  const { chat, d, route, open, navigate } = usePreview()
  return <div className="chat-start">
    {route === '竹笺' && <button className="chat-journal" onClick={() => open('journal')}>
      <Landscape/><span><Icon name="book"/>日记<Icon name="chevron-right" size={15}/></span>
      <p>{stripMarkdownToPlainText(d.journal) || '这一天还没写日记'}</p></button>}
    {route === '刻度' && <div className="chat-snapshot">
      <button onClick={() => navigate('tasks')}><strong>{d.pending.length}</strong>未完成任务<Icon name="chevron-right" size={13}/></button>
      <button onClick={() => navigate('focus')}><strong>{d.minutes}′</strong>专注时长<Icon name="chevron-right" size={13}/></button>
      <button onClick={() => navigate('habits')}><strong>{d.doneHabits}/{d.habits.length}</strong>习惯打卡<Icon name="chevron-right" size={13}/></button>
    </div>}
    {route === '拾光' && <button className="chat-last" onClick={() => open('water')}>
      <Glass ratio={d.water/d.goal}/><span>饮水记录 <Icon name="chevron-right" size={14}/><strong>{d.water} mL</strong>
        {d.intakes.length ? '最近一笔 ' + d.intakes.at(-1)?.time : '还没记录'}</span></button>}
    <div className="chat-modes">{modes.map(m => <button key={m.id} aria-pressed={m.id === chat.mode?.id}
      onClick={() => { chat.setMode(chat.mode?.id === m.id ? undefined : m.id); input.current?.focus() }}>
      <Icon name={symbols[m.id]} size={19}/>{m.label}</button>)}</div>
  </div>
}
function Action({ message }: { message: Message }) {
  const { chat, db, navigate } = usePreview()
  const proposal = message.proposal!
  const water = proposal.type === 'water'
  const [value, change] = useState(water ? String(proposal.amount) : proposal.title)
  const [date, setDate] = useState(proposal.date)
  const [error, report] = useState('')
  const state = message.action
  const pending = state === 'pending'
  const valid = isValidCalendarDate(date)
  const validValue = water ? Number.isSafeInteger(+value) && +value > 0 : !!value.trim()
  const total = water && valid ? day(db, date).water : 0
  const exceeds = water && total + Number(value) > MAX_WATER_AMOUNT_ML
  return <div className="action-card" data-action={state}>
    <div><Icon name={water ? 'drop' : 'checklist'} size={19}/><b>{water ? '记录饮水' : '新建任务'}</b>
      <small>{pending ? '待确认' : state === 'saved' ? '已记入演示数据' : state === 'undone' ? '已撤销' : '已取消'}</small></div>
    {pending ? <form onSubmit={e => {
      e.preventDefault()
      if (!validValue || !valid || exceeds) return
      const saved = chat.confirm(message, water ? {type: 'water', date, amount:+value} : {type: 'task', date, title:value.trim()})
      report(saved ? '' : '这笔没有保存，请检查填写内容。')
    }}>
      {water ? <label>增加饮水量（mL）<input type="number" min="1" inputMode="numeric" value={value} onChange={e => change(e.target.value)}/></label> :
        <label>任务名称<input type="text" maxLength={160} value={value} onChange={e => change(e.target.value)}/></label>}
      <label>日期<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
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
function MessageRow({ message, input }: { message: Message; input: InputRef }) {
  const { chat, tell } = usePreview()
  const mine = message.role === 'user'
  const loading = message.status === 'streaming'
  const copy = async () => {
    try { await navigator.clipboard.writeText(message.text); tell('已复制') }
    catch { tell('无法自动复制，请长按消息选择文字') }
  }
  return <article className={mine ? 'outgoing' : 'incoming'}>
    {message.quickMode && <small>{message.quickMode.label}</small>}
    {!mine && <b className="byline"><Icon name="sparkle" size={17}/>青竹 <small>模拟回复</small></b>}
    <p className="message-text">{message.text}{loading && <span className="writing">•••</span>}</p>
    {message.stopped && <small>已停止生成</small>}
    {!loading && message.evidence && <div className="evidence"><Icon name="book" size={14}/>{message.evidence}</div>}
    {!loading && message.proposal && <Action message={message}/>}
    {!loading && message.text && <div className="msg-tools">
      <Tool label={mine ? '复制消息' : '复制回复'} icon="copy" onClick={copy}/>
      {mine && <Tool label="引用到输入框" icon="quote" onClick={() => { chat.quote(message); input.current?.focus() }}/>}
    </div>}
  </article>
}
export function AssistantView() {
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
  }, [current.draft])
  useLayoutEffect(() => {
    if (mode && mode.id !== previousMode.current && panel === null && document.activeElement?.closest('.phone')?.getAttribute('data-route') === route) {
      input.current?.focus({ preventScroll: true })
    }
    previousMode.current = mode?.id
  }, [mode, panel, route])
  useLayoutEffect(() => { follow.current = true }, [current.id, last?.id])
  useLayoutEffect(() => {
    if (!follow.current || !log.current || !last) return
    log.current.scrollTop = log.current.scrollHeight
  }, [last, current.messages, current.draft, mode])
  const placeholders: Record<string,string> = { 'quick-capture':'说说要加的任务或喝水量…', 'local-recall':'回看近 7 天，或输入问题…',
    'weekly-reflection':'回看本周记录…', 'daily-checkin':'查看这一天的记录…' }
  return <div className="assistant">
    <header className="chat-header">
      <Tool icon="history" label="对话列表" disabled={busy} onClick={() => open('sessions')}/>
      <h1>{current.messages.length ? current.title : 'AI 助手'}</h1>
      <Tool icon="file-plus" label="新对话" disabled={busy} onClick={() => { chat.create(); input.current?.focus() }}/>
    </header>
    <div className="chat-info"><button aria-label="选择日期" onClick={() => open('date')}><Icon name="calendar" size={15}/>{formatDate(d.date)} {weekday(d.date)}<Icon name="chevron-down" size={14}/></button>
      <button onClick={() => open('info')}><Icon name="info" size={15}/>本地演示 · 未连接模型</button></div>
    <div className="chat-log" ref={log} role="log" aria-label="对话消息" onScroll={event => {
      const node = event.currentTarget
      follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 36
      setAbove(!follow.current)
    }}>
      {!current.messages.length ? <Start input={input}/> : current.messages.map(m => <MessageRow key={m.id} message={m} input={input}/>)}
    </div>
    <form className="compose" onSubmit={event => { event.preventDefault(); chat.send() }}>
      {above && current.messages.length > 0 && <Tool className="to-end" label="回到底部" icon="arrow-down" onClick={() => { const node = log.current; if (node) node.scrollTop = node.scrollHeight }}/>}
      {mode && <button type="button" className="mode-chip" onClick={() => chat.setMode()} aria-label={'取消' + mode.label}>{mode.label}<Icon name="close" size={14}/></button>}
      <div className="compose-line">
        <Tool icon="plus" label="快捷模式" onClick={() => open('modes')}/>
        <textarea ref={input} aria-label="消息输入框" rows={1} enterKeyHint="send" value={current.draft}
          onChange={e => chat.setDraft(e.target.value)} placeholder={mode ? placeholders[mode.id] : '发消息，查记录或记一笔…'}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Backspace' && !current.draft) chat.setMode()
            if (e.key === '/' && !current.draft) { e.preventDefault(); open('modes') }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); chat.send() }
          }}/>
        {busy ? <Tool icon="stop" className="send" label="停止生成" onClick={chat.stop}/> :
          <button type="submit" className="send" aria-label="发送" disabled={!chat.canSend} onMouseDown={e => e.preventDefault()}><Icon name="arrow-up" size={22}/></button>}
      </div>
    </form>
  </div>
}
