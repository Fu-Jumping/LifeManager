/** @jsxImportSource react */
import { useState } from 'react'
import { getQuadrantLabel, getSceneLabel, getStatusLabel, TASK_SCENES, TASK_STATUSES,
  type Task, type TaskQuadrant, type TaskScene, type TaskStatus } from '@/shared/desktopCore'
import { anchor, newTask } from './model'
import { Icon, SubHeader, Tool, usePreview } from './ui'
import { Glyph, HabitGlyph } from './study/Glyph'
import { useStudy } from './study/study'

const quadrants: TaskQuadrant[] = ['q1', 'q2', 'q3', 'q4', 'someday']

export function TaskRows({ tasks, compact = false, empty = '暂无任务' }: { tasks: Task[]; compact?: boolean; empty?: string }) {
  const { edit, open, route } = usePreview()
  if (!tasks.length) return <p className="empty">{empty}</p>
  return <div className={'task-list' + (compact ? ' compact' : '')}>{tasks.map((task, index) => {
    const done = task.status === 'completed'
    const marked = task.status === 'blocked' || task.status === 'in_review'
    return <div className="task-row" key={task.id} data-index={index + 1} data-done={done} data-q={task.quadrant}>
      <button className="toggle-check" aria-pressed={done} aria-label={(done ? '取消完成 ' : '完成 ') + task.title}
        onClick={() => edit({ type: 'task', task })}><span className="check">{done && <Icon name="check" size={16}/>}</span></button>
      <button className="task-detail" aria-label={'编辑任务 ' + task.title} onClick={() => open('task', task.id)}>
        <span className="task-title"><b>{task.title}</b>{!compact && <small>{getSceneLabel(task.scene)} · {getQuadrantLabel(task.quadrant)}</small>}</span>
        {marked ? <span className="blocked">{getStatusLabel(task.status)}</span> : task.startTime ? <time>{task.startTime}</time>
          : task.occurrenceMeta ? <Icon name="repeat" size={17}/> : <Icon name="chevron-right" size={16}/>}
        {route === '刻度' && <i aria-hidden="true"/>}
      </button>
    </div>
  })}</div>
}
export function HabitRows() {
  const { d, edit, focus } = usePreview()
  const study = useStudy()
  if (!d.habits.length) return <p className="empty">这一天没有到期的习惯</p>
  return <div className="habit-list">{d.habits.map(h => <div key={h.id} className="habit-row">
    <button className="habit-toggle" aria-label={(d.checked(h) ? '取消打卡 ' : '打卡 ') + h.title} aria-pressed={d.checked(h)}
      onClick={() => edit({ type: 'habit', habit: h })}>
      <span className="habit-icon">{study ? <HabitGlyph id={h.id}/> :
        <Icon name={h.type === 'boolean' ? 'drop' : h.title.includes('阅读') ? 'book' : 'bolt'} size={20}/>}</span>
      <span>{h.title}<small>{d.record(h)?.value ?? 0} / {h.goal} {h.unit}</small></span>
      <span className="check">{study ? <Glyph name={d.checked(h) ? 'confirm' : 'add'} size={21}/> :
        <Icon name={d.checked(h) ? 'check' : 'plus'} size={16}/>}</span>
    </button>
    {d.date === anchor && <Tool icon="play" label={'开始专注 ' + h.title} onClick={() => focus({ title: h.title, habitId: h.id })}/>}
  </div>)}</div>
}
export function TasksPage() {
  const { d, open, route, matrix, switchMatrix } = usePreview()
  const [pending, setPending] = useState(false)
  const [activeQuadrant, selectQuadrant] = useState<TaskQuadrant>('q1')
  const tasks = pending ? d.pending : [...d.pending, ...d.tasks.filter(t => t.status === 'completed')]
  const ordered = route === '拾光'
    ? [...tasks].sort((a, b) => (a.startTime ?? '23:59').localeCompare(b.startTime ?? '23:59'))
    : tasks
  const quadrantTasks = tasks.filter(task => (task.quadrant ?? 'someday') === activeQuadrant)
  const unassigned = tasks.filter(task => (task.quadrant ?? 'someday') === 'someday')
  return <><SubHeader title="任务管理"/><div className={'content tasks tasks-' + route}>
    <div className="segment view-switch"><button aria-pressed={!matrix} onClick={() => switchMatrix(false)}><Icon name="checklist"/>清单</button>
      <button aria-pressed={matrix} onClick={() => switchMatrix(true)}><Icon name="grid" size={18}/>四象限</button></div>
    <div className="line-title"><h2>{d.date === anchor ? '今日任务' : '当日任务'}{d.tasks.length > 0 && <small>{d.stats.completion}</small>}</h2>
      <button className="filter" aria-pressed={pending} onClick={() => setPending(!pending)}><Icon name="filter" size={15}/>{pending ? '未完成' : '全部'}</button>
      <Tool className="solid-small" icon="plus" label="新建任务" onClick={() => open('task')}>新建</Tool>
    </div>
    {!matrix ? <div className={'tasks-list-view tasks-list-' + route}><TaskRows tasks={ordered}/></div> : <div className={'matrix-view matrix-view-' + route}>
      <div className="matrix-overview" role="group" aria-label="选择任务优先级">
        {quadrants.slice(0, 4).map(q => {
          const rows = tasks.filter(task => task.quadrant === q)
          return <button key={q} className="matrix-sector" data-q={q} aria-pressed={activeQuadrant === q}
            onClick={() => selectQuadrant(q)}>
            <span>{getQuadrantLabel(q)}</span><strong>{rows.length}</strong>
            {rows.length > 0 && <small>{rows[0].title}</small>}
          </button>
        })}
      </div>
      <section className="matrix-detail" data-q={activeQuadrant}>
        <header><div><small>当前象限</small><h3>{getQuadrantLabel(activeQuadrant)}</h3></div>
          <Tool className="solid-small" icon="plus" label={'添加到' + getQuadrantLabel(activeQuadrant)} onClick={() => open('task', activeQuadrant)}>添加</Tool>
        </header>
        <TaskRows compact tasks={quadrantTasks} empty="这个象限还没有任务"/>
      </section>
      <section className="matrix-unassigned"><header><h3>{getQuadrantLabel('someday')}</h3>
        <Tool icon="plus" label={'添加到' + getQuadrantLabel('someday')} onClick={() => open('task', 'someday')}/></header>
        <TaskRows compact tasks={unassigned} empty="没有搁置的任务"/>
      </section>
    </div>}
  </div></>
}
export function TaskForm() {
  const { d, edit, focus, target } = usePreview()
  const existing = d.tasks.find(task => task.id === target)
  const [task, set] = useState<Task>(() => existing ?? { ...newTask(d.date),
    quadrant: quadrants.find(q => q === target) ?? 'q2' })
  const update = (patch: Partial<Task>) => set({ ...task, ...patch })
  const invalid = Boolean(task.startTime && task.endTime && task.startTime >= task.endTime)
  return <form className="entry task-form" onSubmit={e => {
    e.preventDefault()
    if (!invalid && task.title.trim()) edit({ type: 'saveTask', task })
  }}>
    <div className="entry-fields">
      <label>任务名称<input required aria-label="任务名称" value={task.title} maxLength={160}
        onChange={e => update({ title: e.target.value })}/></label>
      {task.description && <p className="field-note">{task.description}</p>}
      {task.occurrenceMeta && <p className="field-note"><Icon name="repeat" size={16}/>只调整这一天的安排</p>}
      <div className="field-pair">
        <label>开始时间<input type="time" value={task.startTime ?? ''} onChange={e => update({ startTime: e.target.value || undefined })}/></label>
        <label>结束时间<input type="time" value={task.endTime ?? ''} onChange={e => update({ endTime: e.target.value || undefined })}/></label>
      </div>
      {invalid && <p role="alert">结束时间需晚于开始时间</p>}
      <div className="field-pair">
        <label>状态<select value={task.status} onChange={e => update({ status: e.target.value as TaskStatus })}>
          {Object.entries(TASK_STATUSES).map(([id, value]) => <option key={id} value={id}>{value.label}</option>)}</select></label>
        <label>场景<select value={task.scene ?? 'life'} onChange={e => update({ scene: e.target.value as TaskScene })}>
          {Object.entries(TASK_SCENES).map(([id, value]) => <option key={id} value={id}>{value.label}</option>)}</select></label>
      </div>
      <fieldset><legend>四象限</legend><div className="choice-grid">{quadrants.map(q =>
        <button type="button" key={q} data-q={q} aria-pressed={task.quadrant === q} onClick={() => update({ quadrant: q })}>
          <i/>{getQuadrantLabel(q)}{task.quadrant === q && <Icon name="check" size={16}/>}
        </button>)}</div></fieldset>
    </div>
    <div className="form-actions">
      {existing && d.date === anchor && <Tool icon="play" className="outlined" label="开始专注" onClick={() => focus({ title: existing.title, taskId: existing.id })}>专注</Tool>}
      <button disabled={!task.title.trim() || invalid} className="primary" type="submit"><Icon name="check"/>保存任务</button>
    </div>
  </form>
}
