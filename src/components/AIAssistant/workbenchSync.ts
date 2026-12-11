import type { AIChatStreamEvent } from '../../types/aiStream';
import type {
  AgentMiniChartSpec,
  AgentWorkbenchArtifact,
  AgentWorkbenchScheduleSlot,
  AgentWorkbenchStateDelta,
  AgentWorkbenchStateSnapshot,
  AgentWorkbenchTriageDomain,
  AgentWorkbenchTriageItem,
} from '../../types/aiWorkbench';

/**
 * 用户在右侧工作台对当前交互产物进行的手动编辑动作。
 */
export type WorkbenchUserEditAction =
  | {
      type: 'update-note-draft';
      title?: string;
      content?: string;
      relativePath?: string;
      targetHeading?: string;
    }
  | {
      type: 'toggle-triage-item';
      itemId: string;
      selected: boolean;
    }
  | {
      type: 'update-triage-item';
      itemId: string;
      title?: string;
      date?: string;
      detail?: string;
    }
  | {
      type: 'update-schedule-slot';
      slotId: string;
      planDate?: string;
      startTime?: string;
      endTime?: string;
    };

const VALID_TRIAGE_DOMAINS = new Set<AgentWorkbenchTriageDomain>([
  'task',
  'diet',
  'water',
  'sleep',
  'habit',
  'journal',
  'memory',
]);

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const cloneTriageItem = (item: AgentWorkbenchTriageItem): AgentWorkbenchTriageItem => ({
  ...item,
});

const normalizeTriageItem = (raw: unknown): AgentWorkbenchTriageItem | null => {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    typeof raw.id !== 'string'
    || !raw.id
    || typeof raw.title !== 'string'
    || typeof raw.selected !== 'boolean'
    || typeof raw.domain !== 'string'
    || !VALID_TRIAGE_DOMAINS.has(raw.domain as AgentWorkbenchTriageDomain)
  ) {
    return null;
  }
  return {
    id: raw.id,
    domain: raw.domain as AgentWorkbenchTriageDomain,
    title: raw.title,
    selected: raw.selected,
    ...(typeof raw.detail === 'string' ? { detail: raw.detail } : {}),
    ...(typeof raw.date === 'string' ? { date: raw.date } : {}),
  };
};

const cloneScheduleSlot = (slot: AgentWorkbenchScheduleSlot): AgentWorkbenchScheduleSlot => ({
  ...slot,
});

const normalizeScheduleSlot = (raw: unknown): AgentWorkbenchScheduleSlot | null => {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    typeof raw.id !== 'string'
    || !raw.id
    || typeof raw.title !== 'string'
    || typeof raw.planDate !== 'string'
  ) {
    return null;
  }
  return {
    id: raw.id,
    title: raw.title,
    planDate: raw.planDate,
    ...(typeof raw.taskId === 'string' ? { taskId: raw.taskId } : {}),
    ...(typeof raw.startTime === 'string' ? { startTime: raw.startTime } : {}),
    ...(typeof raw.endTime === 'string' ? { endTime: raw.endTime } : {}),
    ...(typeof raw.estimatedMinutes === 'number' && Number.isFinite(raw.estimatedMinutes)
      ? { estimatedMinutes: raw.estimatedMinutes }
      : {}),
    ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
  };
};

const normalizeMiniChartSpec = (raw: unknown): AgentMiniChartSpec | null => {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    typeof raw.title !== 'string'
    || (raw.kind !== 'line' && raw.kind !== 'bar')
    || typeof raw.xKey !== 'string'
    || !Array.isArray(raw.series)
    || !Array.isArray(raw.data)
  ) {
    return null;
  }
  const series = raw.series
    .filter((item): item is Record<string, unknown> => isPlainRecord(item))
    .filter((item) => typeof item.key === 'string' && typeof item.label === 'string')
    .map((item) => ({
      key: item.key as string,
      label: item.label as string,
      ...(typeof item.color === 'string' ? { color: item.color } : {}),
      ...(typeof item.unit === 'string' ? { unit: item.unit } : {}),
    }));

  const data = raw.data
    .filter((row): row is Record<string, unknown> => isPlainRecord(row))
    .map((row) => ({ ...row }) as Record<string, string | number | null>);

  return {
    title: raw.title,
    kind: raw.kind,
    xKey: raw.xKey,
    ...(typeof raw.subtitle === 'string' ? { subtitle: raw.subtitle } : {}),
    ...(typeof raw.sampleDays === 'number' && Number.isFinite(raw.sampleDays)
      ? { sampleDays: raw.sampleDays }
      : {}),
    series,
    data,
  };
};

const normalizeArtifact = (raw: unknown): AgentWorkbenchArtifact | null => {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (typeof raw.id !== 'string' || !raw.id || typeof raw.title !== 'string') {
    return null;
  }

  switch (raw.kind) {
    case 'note-draft': {
      if (typeof raw.content !== 'string') {
        return null;
      }
      return {
        kind: 'note-draft',
        id: raw.id,
        title: raw.title,
        content: raw.content,
        ...(typeof raw.relativePath === 'string' ? { relativePath: raw.relativePath } : {}),
        ...(typeof raw.targetHeading === 'string' ? { targetHeading: raw.targetHeading } : {}),
      };
    }
    case 'brain-dump-triage': {
      if (!Array.isArray(raw.items)) {
        return null;
      }
      const items = raw.items
        .map(normalizeTriageItem)
        .filter((item): item is AgentWorkbenchTriageItem => item !== null);
      if (items.length !== raw.items.length) {
        return null;
      }
      return {
        kind: 'brain-dump-triage',
        id: raw.id,
        title: raw.title,
        ...(typeof raw.summary === 'string' ? { summary: raw.summary } : {}),
        items,
      };
    }
    case 'energy-schedule': {
      if (!Array.isArray(raw.slots)) {
        return null;
      }
      const slots = raw.slots
        .map(normalizeScheduleSlot)
        .filter((slot): slot is AgentWorkbenchScheduleSlot => slot !== null);
      if (slots.length !== raw.slots.length) {
        return null;
      }
      return {
        kind: 'energy-schedule',
        id: raw.id,
        title: raw.title,
        ...(typeof raw.dateRangeLabel === 'string' ? { dateRangeLabel: raw.dateRangeLabel } : {}),
        slots,
      };
    }
    case 'pattern-chart': {
      const chart = normalizeMiniChartSpec(raw.chart);
      if (!chart) {
        return null;
      }
      return {
        kind: 'pattern-chart',
        id: raw.id,
        title: raw.title,
        ...(typeof raw.conclusion === 'string' ? { conclusion: raw.conclusion } : {}),
        chart,
      };
    }
    case 'source-comparison': {
      if (
        typeof raw.leftLabel !== 'string'
        || typeof raw.leftContent !== 'string'
        || typeof raw.rightLabel !== 'string'
        || typeof raw.rightContent !== 'string'
      ) {
        return null;
      }
      return {
        kind: 'source-comparison',
        id: raw.id,
        title: raw.title,
        leftLabel: raw.leftLabel,
        leftContent: raw.leftContent,
        rightLabel: raw.rightLabel,
        rightContent: raw.rightContent,
      };
    }
    default:
      return null;
  }
};

const safeParseJson = (payload: string): unknown => {
  if (!payload || !payload.trim()) {
    return null;
  }
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    return null;
  }
};

const applyDeltaPatchToArtifact = (
  current: AgentWorkbenchArtifact,
  patch: Record<string, unknown>,
): AgentWorkbenchArtifact | null => {
  let changed = false;
  const nextTitle = typeof patch.title === 'string' ? patch.title : current.title;
  if (typeof patch.title === 'string') {
    changed = true;
  }

  switch (current.kind) {
    case 'note-draft': {
      const next: AgentWorkbenchArtifact = {
        ...current,
        title: nextTitle,
        content: typeof patch.content === 'string' ? patch.content : current.content,
        ...(typeof patch.relativePath === 'string' ? { relativePath: patch.relativePath } : {}),
        ...(typeof patch.targetHeading === 'string' ? { targetHeading: patch.targetHeading } : {}),
      };
      if (
        typeof patch.content === 'string'
        || typeof patch.relativePath === 'string'
        || typeof patch.targetHeading === 'string'
      ) {
        changed = true;
      }
      return changed ? next : null;
    }
    case 'brain-dump-triage': {
      let nextItems = current.items.map(cloneTriageItem);
      if (Array.isArray(patch.items)) {
        const normalized = patch.items
          .map(normalizeTriageItem)
          .filter((item): item is AgentWorkbenchTriageItem => item !== null);
        if (normalized.length === patch.items.length) {
          nextItems = normalized;
          changed = true;
        }
      }
      const nextSummary = typeof patch.summary === 'string' ? patch.summary : current.summary;
      if (typeof patch.summary === 'string') {
        changed = true;
      }
      if (!changed) {
        return null;
      }
      return {
        ...current,
        title: nextTitle,
        ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
        items: nextItems,
      };
    }
    case 'energy-schedule': {
      let nextSlots = current.slots.map(cloneScheduleSlot);
      if (Array.isArray(patch.slots)) {
        const normalized = patch.slots
          .map(normalizeScheduleSlot)
          .filter((slot): slot is AgentWorkbenchScheduleSlot => slot !== null);
        if (normalized.length === patch.slots.length) {
          nextSlots = normalized;
          changed = true;
        }
      }
      const nextRange =
        typeof patch.dateRangeLabel === 'string' ? patch.dateRangeLabel : current.dateRangeLabel;
      if (typeof patch.dateRangeLabel === 'string') {
        changed = true;
      }
      if (!changed) {
        return null;
      }
      return {
        ...current,
        title: nextTitle,
        ...(nextRange !== undefined ? { dateRangeLabel: nextRange } : {}),
        slots: nextSlots,
      };
    }
    case 'pattern-chart': {
      let nextChart = current.chart;
      if (isPlainRecord(patch.chart)) {
        const merged = normalizeMiniChartSpec({
          ...current.chart,
          ...patch.chart,
        });
        if (merged) {
          nextChart = merged;
          changed = true;
        }
      }
      const nextConclusion =
        typeof patch.conclusion === 'string' ? patch.conclusion : current.conclusion;
      if (typeof patch.conclusion === 'string') {
        changed = true;
      }
      if (!changed) {
        return null;
      }
      return {
        ...current,
        title: nextTitle,
        ...(nextConclusion !== undefined ? { conclusion: nextConclusion } : {}),
        chart: nextChart,
      };
    }
    case 'source-comparison': {
      const next: AgentWorkbenchArtifact = {
        ...current,
        title: nextTitle,
        leftLabel: typeof patch.leftLabel === 'string' ? patch.leftLabel : current.leftLabel,
        leftContent: typeof patch.leftContent === 'string' ? patch.leftContent : current.leftContent,
        rightLabel: typeof patch.rightLabel === 'string' ? patch.rightLabel : current.rightLabel,
        rightContent: typeof patch.rightContent === 'string' ? patch.rightContent : current.rightContent,
      };
      if (
        typeof patch.leftLabel === 'string'
        || typeof patch.leftContent === 'string'
        || typeof patch.rightLabel === 'string'
        || typeof patch.rightContent === 'string'
      ) {
        changed = true;
      }
      return changed ? next : null;
    }
  }
};

/**
 * 创建初始空工作台状态快照。
 */
export const createInitialWorkbenchState = (): AgentWorkbenchStateSnapshot => ({
  artifact: null,
  revision: 0,
  updatedAt: '',
  dirtyByUser: false,
});

/**
 * 把 Agent 流式 UI 同步事件（ui-artifact-open / ui-state-snapshot / ui-state-delta）
 * 不可变地归并到当前工作台快照；格式异常或无关事件安全忽略。
 */
export const applyAgentStreamWorkbenchEvent = (
  state: AgentWorkbenchStateSnapshot,
  event: AIChatStreamEvent,
): AgentWorkbenchStateSnapshot => {
  if (
    event.kind !== 'ui-artifact-open'
    && event.kind !== 'ui-state-snapshot'
    && event.kind !== 'ui-state-delta'
  ) {
    return state;
  }

  const parsed = safeParseJson(event.payload);
  if (!isPlainRecord(parsed)) {
    return state;
  }

  if (event.kind === 'ui-artifact-open') {
    const rawArtifact = isPlainRecord(parsed.artifact) ? parsed.artifact : parsed;
    const artifact = normalizeArtifact(rawArtifact);
    if (!artifact) {
      return state;
    }
    return {
      artifact,
      revision: state.revision + 1,
      updatedAt: event.at || state.updatedAt,
      dirtyByUser: false,
    };
  }

  if (event.kind === 'ui-state-snapshot') {
    if (Object.prototype.hasOwnProperty.call(parsed, 'artifact')) {
      let nextArtifact: AgentWorkbenchArtifact | null = null;
      if (parsed.artifact !== null) {
        nextArtifact = normalizeArtifact(parsed.artifact);
        if (!nextArtifact) {
          return state;
        }
      }
      const nextRevision =
        typeof parsed.revision === 'number' && Number.isFinite(parsed.revision) && parsed.revision >= 0
          ? parsed.revision
          : state.revision;
      const nextUpdatedAt =
        typeof parsed.updatedAt === 'string' && parsed.updatedAt
          ? parsed.updatedAt
          : event.at || state.updatedAt;
      const nextDirty = typeof parsed.dirtyByUser === 'boolean' ? parsed.dirtyByUser : false;
      return {
        artifact: nextArtifact,
        revision: nextRevision,
        updatedAt: nextUpdatedAt,
        dirtyByUser: nextDirty,
      };
    }

    const artifact = normalizeArtifact(parsed);
    if (!artifact) {
      return state;
    }
    return {
      artifact,
      revision: state.revision,
      updatedAt: event.at || state.updatedAt,
      dirtyByUser: false,
    };
  }

  // ui-state-delta
  if (!state.artifact) {
    return state;
  }
  if (typeof parsed.artifactId === 'string' && parsed.artifactId !== state.artifact.id) {
    return state;
  }
  if (typeof parsed.kind === 'string' && parsed.kind !== state.artifact.kind) {
    return state;
  }

  const patch = isPlainRecord(parsed.changes) ? parsed.changes : parsed;
  const updatedArtifact = applyDeltaPatchToArtifact(state.artifact, patch);
  if (!updatedArtifact) {
    return state;
  }

  return {
    artifact: updatedArtifact,
    revision: state.revision + 1,
    updatedAt: event.at || state.updatedAt,
    dirtyByUser: false,
  };
};

/**
 * 把用户在右侧工作台的手动编辑应用到当前状态快照，并生成供下一轮 Agent 使用的增量 delta。
 */
export const applyUserWorkbenchEdit = (
  state: AgentWorkbenchStateSnapshot,
  action: WorkbenchUserEditAction,
  nowIso?: string,
): { state: AgentWorkbenchStateSnapshot; delta: AgentWorkbenchStateDelta | null } => {
  const artifact = state.artifact;
  if (!artifact) {
    return { state, delta: null };
  }

  const updatedAt = nowIso ?? new Date().toISOString();

  if (action.type === 'update-note-draft') {
    if (artifact.kind !== 'note-draft') {
      return { state, delta: null };
    }
    const changes: Record<string, unknown> = {};
    const changedLabels: string[] = [];

    let nextTitle = artifact.title;
    let nextContent = artifact.content;
    let nextRelativePath = artifact.relativePath;
    let nextTargetHeading = artifact.targetHeading;

    if (action.title !== undefined && action.title !== artifact.title) {
      nextTitle = action.title;
      changes.title = action.title;
      changedLabels.push('标题');
    }
    if (action.content !== undefined && action.content !== artifact.content) {
      nextContent = action.content;
      changes.content = action.content;
      changedLabels.push('正文');
    }
    if (action.relativePath !== undefined && action.relativePath !== (artifact.relativePath ?? '')) {
      nextRelativePath = action.relativePath;
      changes.relativePath = action.relativePath;
      changedLabels.push('路径');
    }
    if (
      action.targetHeading !== undefined
      && action.targetHeading !== (artifact.targetHeading ?? '')
    ) {
      nextTargetHeading = action.targetHeading;
      changes.targetHeading = action.targetHeading;
      changedLabels.push('小节');
    }

    if (changedLabels.length === 0) {
      return { state, delta: null };
    }

    const nextRevision = state.revision + 1;
    const nextArtifact: AgentWorkbenchArtifact = {
      kind: 'note-draft',
      id: artifact.id,
      title: nextTitle,
      content: nextContent,
      ...(nextRelativePath !== undefined ? { relativePath: nextRelativePath } : {}),
      ...(nextTargetHeading !== undefined ? { targetHeading: nextTargetHeading } : {}),
    };

    const nextState: AgentWorkbenchStateSnapshot = {
      artifact: nextArtifact,
      revision: nextRevision,
      updatedAt,
      dirtyByUser: true,
    };

    const delta: AgentWorkbenchStateDelta = {
      revision: nextRevision,
      artifactId: artifact.id,
      kind: 'note-draft',
      changes,
      summary: `用户修改了笔记草稿「${nextTitle || artifact.title}」（${changedLabels.join('、')}）`,
      updatedAt,
    };

    return { state: nextState, delta };
  }

  if (action.type === 'toggle-triage-item') {
    if (artifact.kind !== 'brain-dump-triage') {
      return { state, delta: null };
    }
    const target = artifact.items.find((item) => item.id === action.itemId);
    if (!target || target.selected === action.selected) {
      return { state, delta: null };
    }

    const nextItems = artifact.items.map((item) =>
      item.id === action.itemId ? { ...item, selected: action.selected } : cloneTriageItem(item));
    const nextRevision = state.revision + 1;
    const nextArtifact: AgentWorkbenchArtifact = {
      ...artifact,
      items: nextItems,
    };
    const nextState: AgentWorkbenchStateSnapshot = {
      artifact: nextArtifact,
      revision: nextRevision,
      updatedAt,
      dirtyByUser: true,
    };
    const delta: AgentWorkbenchStateDelta = {
      revision: nextRevision,
      artifactId: artifact.id,
      kind: 'brain-dump-triage',
      changes: {
        itemId: action.itemId,
        selected: action.selected,
        title: target.title,
      },
      summary: `用户${action.selected ? '勾选' : '取消勾选'}了整理项「${target.title}」`,
      updatedAt,
    };
    return { state: nextState, delta };
  }

  if (action.type === 'update-triage-item') {
    if (artifact.kind !== 'brain-dump-triage') {
      return { state, delta: null };
    }
    const target = artifact.items.find((item) => item.id === action.itemId);
    if (!target) {
      return { state, delta: null };
    }

    const changes: Record<string, unknown> = { itemId: action.itemId };
    const changedLabels: string[] = [];
    let nextTitle = target.title;
    let nextDate = target.date;
    let nextDetail = target.detail;

    if (action.title !== undefined && action.title !== target.title) {
      nextTitle = action.title;
      changes.title = action.title;
      changedLabels.push('标题');
    }
    if (action.date !== undefined && action.date !== (target.date ?? '')) {
      nextDate = action.date;
      changes.date = action.date;
      changedLabels.push('日期');
    }
    if (action.detail !== undefined && action.detail !== (target.detail ?? '')) {
      nextDetail = action.detail;
      changes.detail = action.detail;
      changedLabels.push('详情');
    }

    if (changedLabels.length === 0) {
      return { state, delta: null };
    }

    const nextItems = artifact.items.map((item) =>
      item.id === action.itemId
        ? {
            ...item,
            title: nextTitle,
            ...(nextDate !== undefined ? { date: nextDate } : {}),
            ...(nextDetail !== undefined ? { detail: nextDetail } : {}),
          }
        : cloneTriageItem(item));

    const nextRevision = state.revision + 1;
    const nextState: AgentWorkbenchStateSnapshot = {
      artifact: {
        ...artifact,
        items: nextItems,
      },
      revision: nextRevision,
      updatedAt,
      dirtyByUser: true,
    };
    const delta: AgentWorkbenchStateDelta = {
      revision: nextRevision,
      artifactId: artifact.id,
      kind: 'brain-dump-triage',
      changes,
      summary: `用户修改了整理项「${nextTitle || target.title}」（${changedLabels.join('、')}）`,
      updatedAt,
    };
    return { state: nextState, delta };
  }

  if (action.type === 'update-schedule-slot') {
    if (artifact.kind !== 'energy-schedule') {
      return { state, delta: null };
    }
    const target = artifact.slots.find((slot) => slot.id === action.slotId);
    if (!target) {
      return { state, delta: null };
    }

    const changes: Record<string, unknown> = { slotId: action.slotId };
    const changedLabels: string[] = [];
    let nextPlanDate = target.planDate;
    let nextStartTime = target.startTime;
    let nextEndTime = target.endTime;

    if (action.planDate !== undefined && action.planDate !== target.planDate) {
      nextPlanDate = action.planDate;
      changes.planDate = action.planDate;
      changedLabels.push('日期');
    }
    if (action.startTime !== undefined && action.startTime !== (target.startTime ?? '')) {
      nextStartTime = action.startTime;
      changes.startTime = action.startTime;
      changedLabels.push('开始时间');
    }
    if (action.endTime !== undefined && action.endTime !== (target.endTime ?? '')) {
      nextEndTime = action.endTime;
      changes.endTime = action.endTime;
      changedLabels.push('结束时间');
    }

    if (changedLabels.length === 0) {
      return { state, delta: null };
    }

    const nextSlots = artifact.slots.map((slot) =>
      slot.id === action.slotId
        ? {
            ...slot,
            planDate: nextPlanDate,
            ...(nextStartTime !== undefined ? { startTime: nextStartTime } : {}),
            ...(nextEndTime !== undefined ? { endTime: nextEndTime } : {}),
          }
        : cloneScheduleSlot(slot));

    const nextRevision = state.revision + 1;
    const nextState: AgentWorkbenchStateSnapshot = {
      artifact: {
        ...artifact,
        slots: nextSlots,
      },
      revision: nextRevision,
      updatedAt,
      dirtyByUser: true,
    };
    const delta: AgentWorkbenchStateDelta = {
      revision: nextRevision,
      artifactId: artifact.id,
      kind: 'energy-schedule',
      changes,
      summary: `用户调整了日程项「${target.title}」（${changedLabels.join('、')}）`,
      updatedAt,
    };
    return { state: nextState, delta };
  }

  return { state, delta: null };
};
