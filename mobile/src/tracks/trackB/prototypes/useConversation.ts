import { useEffect, useRef, useState } from 'react'
import type { DBData } from '@/shared/desktopCore'
import { toChatMessageQuickMode, type AIQuickTaskModeId } from '@desktop-core/shared/ai/quickTaskModes'
import { answer, applyProposal, freshThread, modes, undoProposal, type Message, type Proposal, type Thread } from './assistant'

export type Conversation = ReturnType<typeof useConversation>

export function useConversation(db: DBData, date: string, replace: (db: DBData) => void) {
  const [threads, setThreads] = useState<Thread[]>(() => [freshThread('first')])
  const [active, select] = useState('first')
  const current = threads.find(t => t.id === active) ?? threads[0]
  const [stream, setStream] = useState<Message>()
  const sending = useRef(false)
  const mode = modes.find(m => m.id === current.mode)
  const canSend = !stream && (!!current.draft.trim() || !!mode?.allowEmptySend)

  function update(patch: Partial<Thread>) {
    setThreads(all => all.map(t => t.id === active ? { ...t, ...patch } : t))
  }
  function patchMessage(id: string, patch: Partial<Message>) {
    setThreads(all => all.map(t => t.id !== active ? t : {
      ...t, messages: t.messages.map(m => m.id === id ? { ...m, ...patch } : m),
    }))
  }
  // One playback clock for all three previews. Closing a tab or changing the layout never resends a turn.
  useEffect(() => {
    if (!stream) return
    const letters = Array.from(stream.text)
    let count = 0
    const tick = window.setInterval(() => {
      count += db.settings?.ai?.enableStreaming === false ? letters.length : Math.max(2, Math.ceil(letters.length / 35))
      const finished = count >= letters.length
      const next: Message = finished ? stream : { ...stream, text: letters.slice(0, count).join(''), status: 'streaming' }
      setThreads(all => all.map(t => t.id !== stream.sessionId ? t : {
        ...t, messages: t.messages.map(m => m.id === stream.id ? next : m),
      }))
      if (finished) {
        window.clearInterval(tick)
        sending.current = false
        setStream(undefined)
      }
    }, 30)
    return () => window.clearInterval(tick)
  }, [stream, db.settings?.ai?.enableStreaming])

  function send() {
    if (sending.current || !canSend) return
    const content = current.draft.trim() || mode?.defaultPrompt || ''
    const last = current.messages.at(-1)
    const continuation = last?.topic === 'askAmount' || last?.topic === 'askTask'
    const reply = answer(db, continuation ? last.date : date, content, last?.topic, current.mode)
    const user: Message = {
      id: crypto.randomUUID(), sessionId: active, date, role: 'user', status: 'complete', text: content,
      quickMode: mode && toChatMessageQuickMode(mode),
    }
    const assistant: Message = { ...reply, id: crypto.randomUUID(), sessionId: active, role: 'assistant', status: 'complete',
      action: reply.proposal ? 'pending' : undefined }
    const next: Thread = { ...current, title: current.messages.length ? current.title : Array.from(content).slice(0, 32).join(''),
      draft: '', mode: undefined, messages: [...current.messages, user, { ...assistant, status: 'streaming', text: '' }] }
    sending.current = true
    setThreads(all => [next, ...all.filter(t => t.id !== active)])
    setStream(assistant)
  }
  function stop() {
    if (!stream) return
    sending.current = false
    setStream(undefined)
    patchMessage(stream.id, { status: 'complete', stopped: true, action: undefined, proposal: undefined,
      evidence: undefined, topic: undefined, sessions: undefined, focusDays: undefined })
  }
  function create() {
    if (sending.current || !current.messages.length && !current.draft && !current.mode) return
    const thread = freshThread(crypto.randomUUID())
    setThreads(all => [thread, ...all.filter(t => t.messages.length || t.draft || t.mode)])
    select(thread.id)
  }
  function reset() {
    sending.current = false
    setStream(undefined)
    select('first')
    setThreads([freshThread('first')])
  }
  function confirm(message: Message, proposal: Proposal) {
    if (message.action !== 'pending') return false
    const result = applyProposal(db, proposal)
    if (!result) return false
    replace(result.db)
    patchMessage(message.id, { proposal, receipt: result.receipt, action: 'saved', draft: undefined })
    return true
  }
  function undo(message: Message) {
    if (!message.receipt || message.action !== 'saved') return false
    const next = undoProposal(db, message.receipt)
    if (!next) return false
    replace(next)
    patchMessage(message.id, { action: 'undone' })
    return true
  }
  return {
    current, mode, threads, canSend, busy: !!stream, create, reset, send, stop, confirm, undo,
    revise: (id: string, date: string, value: string) => patchMessage(id, {draft:{ date, value }}),
    cancel: (id: string) => patchMessage(id, { action: 'cancelled', draft: undefined }),
    choose: (id: string) => { if (!sending.current) select(id) },
    pin: (id: string) => setThreads(all => all.map(t => t.id === id ? { ...t, pinned: !t.pinned } : t)),
    setDraft: (draft: string) => update({ draft }),
    setMode: (id?: AIQuickTaskModeId) => update({ mode: id }),
    quote: (m: Message) => update({ draft: m.text, mode: m.quickMode?.id }),
  }
}
