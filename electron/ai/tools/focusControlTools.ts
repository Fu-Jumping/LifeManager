import type {
  DBData,
  FocusFloatingDisplaySettings,
  FocusFloatingLayoutPreset,
  HabitRecord,
  PomodoroSettings,
  ProgressRecord,
  Task,
} from '../../../src/types';
import type {
  FocusSessionMode,
  FocusSessionSelection,
  FocusSessionStartInput,
} from '../../../src/shared/focusSessionTypes';
import { normalizePomodoroSettings } from '../../../src/shared/pomodoroSettings';
import { FOCUS_FLOATING_SIZE_LIMITS } from '../../../src/focus-floating/focusFloatingDisplaySettings';
import type { FocusFloatingWindowManager } from '../../focusFloatingWindow';
import type {
  FocusSessionIdlePreviewInput,
  FocusSessionRuntime,
  FocusSessionStopSnapshot,
} from '../../focusSessionRuntime';
import { attachPostWriteCheckToUndoToken } from './agentUndo';
import type {
  AgentRegisteredTool,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';
import { createScopedWriteMiddleware } from './toolMiddleware';
import { serializeTypedUndoToken } from './undoTypes';

export const MAX_FOCUS_DURATION_MINUTES = 360;
export const MAX_FOCUS_DURATION_SECONDS = MAX_FOCUS_DURATION_MINUTES * 60;

export interface FocusControlToolsDeps {
  focusRuntime?: FocusSessionRuntime | null;
  focusFloatingManager?: FocusFloatingWindowManager | null;
  getFocusFloatingManager?: () => FocusFloatingWindowManager | null;
  getSnapshot?: () => DBData;
  checkFocusLockGate?: (action: 'ai-focus-control' | 'cli-focus-control') => {
    allowed: boolean;
    reason?: string;
    mode?: 'off' | 'offscreen' | 'work-focus';
  };
}

const VALID_MODES = new Set<FocusSessionMode>(['pomodoro', 'custom', 'stopwatch']);
const VALID_FLOATING_ACTIONS = new Set([
  'show',
  'hide',
  'toggle',
  'reveal_main',
  'get_settings',
  'update_settings',
]);
const VALID_LAYOUT_PRESETS = new Set<FocusFloatingLayoutPreset>(['compact', 'standard', 'bar']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeSelection = (
  raw: unknown,
): { ok: true; value: Exclude<FocusSessionSelection, null> } | { ok: false; error: string } => {
  if (raw === undefined || raw === null) {
    return { ok: true, value: { type: 'custom', label: '专注时间' } };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'selection 必须是对象' };
  }
  const type = raw.type;
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : '';
  if (type === 'task') {
    if (typeof raw.taskId !== 'string' || !raw.taskId.trim()) {
      return { ok: false, error: 'task 类型 selection 必须提供 taskId' };
    }
    return {
      ok: true,
      value: { type: 'task', taskId: raw.taskId.trim(), label: label || '任务专注' },
    };
  }
  if (type === 'habit') {
    if (typeof raw.habitId !== 'string' || !raw.habitId.trim()) {
      return { ok: false, error: 'habit 类型 selection 必须提供 habitId' };
    }
    return {
      ok: true,
      value: { type: 'habit', habitId: raw.habitId.trim(), label: label || '习惯专注' },
    };
  }
  if (type === 'custom') {
    return {
      ok: true,
      value: { type: 'custom', label: label || '专注时间' },
    };
  }
  return { ok: false, error: 'selection.type 必须是 task、habit 或 custom' };
};

const normalizePomodoroCycle = (
  raw: unknown,
): { ok: true; value?: PomodoroSettings } | { ok: false; error: string } => {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'cycle 必须是对象' };
  }
  const normalized = normalizePomodoroSettings(raw as Partial<PomodoroSettings>);
  return {
    ok: true,
    value: normalized,
  };
};

const runtimeUnavailable = (): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code: 'error',
  message: '实时专注计时器当前不可用或尚未启动。',
  recoverable: true,
});

const formatFocusModeLabel = (mode: FocusSessionMode): string =>
  mode === 'pomodoro' ? '番茄钟' : mode === 'stopwatch' ? '正计时' : '自定义';

const formatFloatingActionSummary = (
  action: 'show' | 'hide' | 'toggle' | 'reveal_main' | 'get_settings' | 'update_settings',
): string => {
  switch (action) {
    case 'show':
      return '显示专注悬浮窗';
    case 'hide':
      return '隐藏专注悬浮窗';
    case 'toggle':
      return '切换专注悬浮窗显示状态';
    case 'reveal_main':
      return '呼出主窗口';
    case 'update_settings':
      return '更新专注悬浮窗外观设置';
    case 'get_settings':
      return '读取专注悬浮窗显示设置';
  }
};

export const createFocusControlTools = (
  deps: FocusControlToolsDeps,
): AgentRegisteredTool[] => {
  const middleware = createScopedWriteMiddleware();

  const focusStartTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.start',
      description: '启动实时专注计时器（番茄钟/自定义/正计时）。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['pomodoro', 'custom', 'stopwatch'] },
          customMinutes: { type: 'number' },
          initialTimeSeconds: { type: 'number' },
          selection: {
            type: 'object',
            description: '关联目标：{ type: "task"|"habit"|"custom", taskId?, habitId?, label }',
          },
          soundsEnabled: { type: 'boolean' },
          cycle: {
            type: 'object',
            description: '可选番茄钟循环：{ enabled?, rounds?, shortBreakMinutes?, longBreakMinutes?, autoStartNext? }',
          },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      const hasExplicitMode = args.mode !== undefined;
      const mode: FocusSessionMode = hasExplicitMode
        ? (args.mode as FocusSessionMode)
        : 'pomodoro';
      if (!VALID_MODES.has(mode)) {
        return { ok: false, error: 'mode 必须是 pomodoro、custom 或 stopwatch' };
      }
      const hasExplicitCustomMinutes = args.customMinutes !== undefined;
      let roundedMinutes: number | undefined;
      if (hasExplicitCustomMinutes) {
        if (
          typeof args.customMinutes !== 'number'
          || !Number.isFinite(args.customMinutes)
          || args.customMinutes < 1
          || args.customMinutes > MAX_FOCUS_DURATION_MINUTES
        ) {
          return { ok: false, error: `customMinutes 必须是 1..${MAX_FOCUS_DURATION_MINUTES} 之间的分钟数` };
        }
        roundedMinutes = Math.trunc(args.customMinutes);
      }
      const hasExplicitInitialSeconds = args.initialTimeSeconds !== undefined;
      let normalizedInitialSeconds: number | undefined;
      if (hasExplicitInitialSeconds) {
        if (
          typeof args.initialTimeSeconds !== 'number'
          || !Number.isFinite(args.initialTimeSeconds)
          || args.initialTimeSeconds < 0
          || args.initialTimeSeconds > MAX_FOCUS_DURATION_SECONDS
        ) {
          return {
            ok: false,
            error: `initialTimeSeconds 必须是 0..${MAX_FOCUS_DURATION_SECONDS} 之间的秒数`,
          };
        }
        if (hasExplicitMode && mode !== 'stopwatch' && Math.trunc(args.initialTimeSeconds) < 1) {
          return { ok: false, error: '非正计时模式下 initialTimeSeconds 必须至少为 1 秒' };
        }
        normalizedInitialSeconds = Math.trunc(args.initialTimeSeconds);
      }
      const hasExplicitSelection = args.selection !== undefined;
      let normalizedSelection: FocusSessionStartInput['selection'] | undefined;
      if (hasExplicitSelection) {
        const selectionResult = normalizeSelection(args.selection);
        if (!selectionResult.ok) {
          return { ok: false, error: selectionResult.error };
        }
        normalizedSelection = selectionResult.value;
      }
      if (args.soundsEnabled !== undefined && typeof args.soundsEnabled !== 'boolean') {
        return { ok: false, error: 'soundsEnabled 必须是布尔值' };
      }
      const cycleResult = normalizePomodoroCycle(args.cycle);
      if (!cycleResult.ok) {
        return { ok: false, error: cycleResult.error };
      }

      const normalized: Record<string, unknown> = {
        ...(hasExplicitMode ? { mode } : {}),
        ...(roundedMinutes !== undefined ? { customMinutes: roundedMinutes } : {}),
        ...(normalizedInitialSeconds !== undefined ? { initialTimeSeconds: normalizedInitialSeconds } : {}),
        ...(normalizedSelection !== undefined ? { selection: normalizedSelection } : {}),
        ...(args.soundsEnabled !== undefined ? { soundsEnabled: args.soundsEnabled === true } : {}),
        ...(cycleResult.value ? { cycle: cycleResult.value } : {}),
      };
      return { ok: true, normalized };
    },
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'focus.start',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        prepare: async () => {
          if (!deps.focusRuntime) {
            return { ok: false, outcome: runtimeUnavailable() };
          }
          const current = deps.focusRuntime.getSnapshot();
          if (current.status === 'running' || current.status === 'paused') {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'conflict',
                message: '当前已有进行中或暂停中的专注会话，请先结束当前专注。',
                recoverable: true,
              },
            };
          }
          const rawArgs = args as Partial<FocusSessionStartInput>;
          const resolvedMode: FocusSessionMode =
            rawArgs.mode
            ?? (current.status === 'idle' && current.selection ? current.mode : 'pomodoro');
          const hasExplicitCustomMinutes =
            typeof rawArgs.customMinutes === 'number' && Number.isFinite(rawArgs.customMinutes);
          const hasExplicitInitialSeconds =
            typeof rawArgs.initialTimeSeconds === 'number' && Number.isFinite(rawArgs.initialTimeSeconds);
          if (
            hasExplicitCustomMinutes
            && (rawArgs.customMinutes! < 1 || rawArgs.customMinutes! > MAX_FOCUS_DURATION_MINUTES)
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: `customMinutes 必须是 1..${MAX_FOCUS_DURATION_MINUTES} 之间的分钟数`,
                recoverable: true,
              },
            };
          }
          if (
            hasExplicitInitialSeconds
            && (rawArgs.initialTimeSeconds! < 0 || rawArgs.initialTimeSeconds! > MAX_FOCUS_DURATION_SECONDS)
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: `initialTimeSeconds 必须是 0..${MAX_FOCUS_DURATION_SECONDS} 之间的秒数`,
                recoverable: true,
              },
            };
          }
          if (
            hasExplicitInitialSeconds
            && resolvedMode !== 'stopwatch'
            && Math.trunc(rawArgs.initialTimeSeconds!) < 1
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: '非正计时模式下 initialTimeSeconds 必须至少为 1 秒',
                recoverable: true,
              },
            };
          }
          const inheritedIdleSeconds =
            !hasExplicitCustomMinutes
            && !hasExplicitInitialSeconds
            && resolvedMode !== 'stopwatch'
            && current.status === 'idle'
            && current.initialTimeSeconds > 0
              ? Math.min(MAX_FOCUS_DURATION_SECONDS, Math.trunc(current.initialTimeSeconds))
              : undefined;
          const resolvedCustomMinutes = hasExplicitCustomMinutes
            ? Math.trunc(rawArgs.customMinutes!)
            : inheritedIdleSeconds !== undefined
              ? Math.min(MAX_FOCUS_DURATION_MINUTES, Math.max(1, Math.round(inheritedIdleSeconds / 60)))
              : current.status === 'idle' && current.customMinutes > 0
                ? Math.min(MAX_FOCUS_DURATION_MINUTES, Math.trunc(current.customMinutes))
                : 25;
          const resolvedInitialSeconds = hasExplicitInitialSeconds
            ? Math.trunc(rawArgs.initialTimeSeconds!)
            : inheritedIdleSeconds !== undefined
              ? inheritedIdleSeconds
              : resolvedMode === 'stopwatch'
                ? 0
                : Math.min(MAX_FOCUS_DURATION_SECONDS, resolvedCustomMinutes * 60);
          const resolvedSelection: FocusSessionStartInput['selection'] =
            rawArgs.selection
            ?? (current.status === 'idle' && current.selection
              ? current.selection
              : { type: 'custom', label: '自由专注' });
          const resolvedCycle = rawArgs.cycle ? { ...rawArgs.cycle } : undefined;
          const input: FocusSessionStartInput = {
            mode: resolvedMode,
            customMinutes: resolvedCustomMinutes,
            initialTimeSeconds: resolvedInitialSeconds,
            selection: resolvedSelection,
            soundsEnabled: rawArgs.soundsEnabled === true,
            ...(resolvedCycle ? { cycle: resolvedCycle } : {}),
          };
          if (deps.getSnapshot) {
            const snap = deps.getSnapshot();
            const selection = input.selection;
            if (selection.type === 'task') {
              const matchedTask = (snap.tasks ?? []).find(
                (t) => t.id === selection.taskId && !t.deletedAt,
              );
              if (!matchedTask) {
                return {
                  ok: false,
                  outcome: {
                    kind: 'blocked',
                    code: 'not_found',
                    message: `未找到要绑定专注的任务：${selection.taskId}`,
                    recoverable: true,
                  },
                };
              }
              if ((!selection.label || !selection.label.trim() || selection.label === '任务专注') && matchedTask.title.trim()) {
                input.selection = { ...selection, label: matchedTask.title.trim() };
              }
            } else if (selection.type === 'habit') {
              const matchedHabit = (snap.habits ?? []).find(
                (h) => h.id === selection.habitId && !h.deletedAt && !h.archived,
              );
              if (!matchedHabit) {
                return {
                  ok: false,
                  outcome: {
                    kind: 'blocked',
                    code: 'not_found',
                    message: `未找到要绑定专注的习惯：${selection.habitId}`,
                    recoverable: true,
                  },
                };
              }
              if ((!selection.label || !selection.label.trim() || selection.label === '习惯专注') && matchedHabit.title.trim()) {
                input.selection = { ...selection, label: matchedHabit.title.trim() };
              }
            }
          }

          const boundSelection = input.selection;
          const expectedVersions = deps.getSnapshot && boundSelection.type === 'task'
            ? [{
                collection: 'tasks' as const,
                entityId: boundSelection.taskId,
                expectedUpdatedAt: (deps.getSnapshot().tasks ?? []).find((t) => t.id === boundSelection.taskId)?.updatedAt ?? null,
              }]
            : deps.getSnapshot && boundSelection.type === 'habit'
              ? [{
                  collection: 'habits' as const,
                  entityId: boundSelection.habitId,
                  expectedUpdatedAt: (deps.getSnapshot().habits ?? []).find((h) => h.id === boundSelection.habitId)?.updatedAt ?? null,
                }]
              : [];
          return {
            ok: true,
            plan: {
              label: '启动专注计时',
              summary: `启动${formatFocusModeLabel(input.mode)}专注「${input.selection.label}」${
                input.mode === 'stopwatch'
                  ? ''
                  : `（${Math.max(1, Math.round(input.initialTimeSeconds / 60))} 分钟）`
              }`,
              draftArgs: { ...args },
              expectedVersions,
              execute: async () => {
                const live = deps.focusRuntime!.getSnapshot();
                if (live.status === 'running' || live.status === 'paused') {
                  return {
                    kind: 'blocked',
                    code: 'conflict',
                    message: '当前已有进行中或暂停中的专注会话，请先结束当前专注。',
                    recoverable: true,
                  };
                }
                if (deps.getSnapshot) {
                  const liveSnap = deps.getSnapshot();
                  if (boundSelection.type === 'task') {
                    const activeTask = (liveSnap.tasks ?? []).find(
                      (t) => t.id === boundSelection.taskId && !t.deletedAt,
                    );
                    if (!activeTask) {
                      return {
                        kind: 'blocked',
                        code: 'not_found',
                        message: `目标任务已删除或不存在：${boundSelection.taskId}`,
                        recoverable: true,
                      };
                    }
                  } else if (boundSelection.type === 'habit') {
                    const activeHabit = (liveSnap.habits ?? []).find(
                      (h) => h.id === boundSelection.habitId && !h.deletedAt && !h.archived,
                    );
                    if (!activeHabit) {
                      return {
                        kind: 'blocked',
                        code: 'not_found',
                        message: `目标习惯已删除、归档或不存在：${boundSelection.habitId}`,
                        recoverable: true,
                      };
                    }
                  }
                }
                const snapshot = await deps.focusRuntime!.start(input);
                return {
                  kind: 'ok',
                  data: { snapshot },
                  summary: `已启动${formatFocusModeLabel(input.mode)}专注「${input.selection.label}」。`,
                  mutatedCollections: ['focusSession'],
                };
              },
            },
          };
        },
      }),
  };

  const focusPauseTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.pause',
      description: '暂停当前正在运行的实时专注计时器。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (): AgentToolValidationResult => ({ ok: true, normalized: {} }),
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'focus.pause',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        prepare: async () => {
          const lockDecision = deps.checkFocusLockGate?.(
            ctx.bypassHitlWithSnapshot ? 'cli-focus-control' : 'ai-focus-control',
          );
          if (lockDecision && !lockDecision.allowed) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: lockDecision.reason ?? '当前处于专注锁定中，禁止代为暂停专注。',
                recoverable: false,
              },
            };
          }
          if (!deps.focusRuntime) {
            return { ok: false, outcome: runtimeUnavailable() };
          }
          const current = deps.focusRuntime.getSnapshot();
          if (current.status !== 'running') {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: '当前没有正在运行的专注计时，无法暂停。',
                recoverable: true,
              },
            };
          }
          return {
            ok: true,
            plan: {
              label: '暂停专注计时',
              summary: `暂停当前正在运行的专注计时（${current.displayTime}）`,
              draftArgs: {},
              expectedVersions: [],
              execute: async () => {
                const liveLockDecision = deps.checkFocusLockGate?.(
                  ctx.bypassHitlWithSnapshot ? 'cli-focus-control' : 'ai-focus-control',
                );
                if (liveLockDecision && !liveLockDecision.allowed) {
                  return {
                    kind: 'blocked',
                    code: 'permission_denied',
                    message: liveLockDecision.reason ?? '当前处于专注锁定中，禁止代为暂停专注。',
                    recoverable: false,
                  };
                }
                const live = deps.focusRuntime!.getSnapshot();
                if (live.status !== 'running') {
                  return {
                    kind: 'blocked',
                    code: 'invalid_args',
                    message: '当前没有正在运行的专注计时，无法暂停。',
                    recoverable: true,
                  };
                }
                const snapshot = deps.focusRuntime!.pause();
                return {
                  kind: 'ok',
                  data: { snapshot },
                  summary: `已暂停当前专注计时（${snapshot.displayTime}）。`,
                  mutatedCollections: ['focusSession'],
                };
              },
            },
          };
        },
      }),
  };

  const focusResumeTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.resume',
      description: '继续恢复处于暂停状态的实时专注计时器。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (): AgentToolValidationResult => ({ ok: true, normalized: {} }),
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'focus.resume',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        prepare: async () => {
          if (!deps.focusRuntime) {
            return { ok: false, outcome: runtimeUnavailable() };
          }
          const current = deps.focusRuntime.getSnapshot();
          if (current.status !== 'paused') {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: '当前专注并未处于暂停状态，无法继续。',
                recoverable: true,
              },
            };
          }
          return {
            ok: true,
            plan: {
              label: '继续专注计时',
              summary: `恢复当前暂停中的专注计时（${current.displayTime}）`,
              draftArgs: {},
              expectedVersions: [],
              execute: async () => {
                const live = deps.focusRuntime!.getSnapshot();
                if (live.status !== 'paused') {
                  return {
                    kind: 'blocked',
                    code: 'invalid_args',
                    message: '当前专注并未处于暂停状态，无法继续。',
                    recoverable: true,
                  };
                }
                const snapshot = deps.focusRuntime!.resume();
                if (snapshot.status !== 'running') {
                  return {
                    kind: 'blocked',
                    code: 'conflict',
                    message: '专注计时器当前正在结算阶段，暂无法恢复计时，请稍后再试。',
                    recoverable: true,
                  };
                }
                return {
                  kind: 'ok',
                  data: { snapshot },
                  summary: `已恢复专注计时（${snapshot.displayTime}）。`,
                  mutatedCollections: ['focusSession'],
                };
              },
            },
          };
        },
      }),
  };

  const focusStopTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.stop',
      description: '停止实时专注计时器（不足 1 分钟时默认不保存虚假记录）。',
      parameters: {
        type: 'object',
        properties: {
          save: { type: 'boolean', description: '是否保存专注记录（默认 true，需至少专注满 1 分钟）' },
          completed: { type: 'boolean', description: '仅在完整跑完整个目标时长时传 true；中途停止或不足 1 分钟请传 false' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.save !== undefined && typeof args.save !== 'boolean') {
        return { ok: false, error: 'save 必须是布尔值' };
      }
      if (args.completed !== undefined && typeof args.completed !== 'boolean') {
        return { ok: false, error: 'completed 必须是布尔值' };
      }
      return {
        ok: true,
        normalized: {
          save: args.save !== false,
          completed: args.completed === true,
        },
      };
    },
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'focus.stop',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        prepare: async () => {
          const lockDecision = deps.checkFocusLockGate?.(
            ctx.bypassHitlWithSnapshot ? 'cli-focus-control' : 'ai-focus-control',
          );
          if (lockDecision && !lockDecision.allowed) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: lockDecision.reason ?? '当前处于专注锁定中，禁止代为结束专注。',
                recoverable: false,
              },
            };
          }
          if (!deps.focusRuntime) {
            return { ok: false, outcome: runtimeUnavailable() };
          }
          const current = deps.focusRuntime.getSnapshot();
          if (current.status !== 'running' && current.status !== 'paused') {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: '当前没有进行中或暂停中的专注计时，无法停止。',
                recoverable: true,
              },
            };
          }
          const save = args.save !== false;
          const requestedCompleted = args.completed === true;
          return {
            ok: true,
            plan: {
              label: '结束专注计时',
              summary: save
                ? '停止当前专注计时并保存有效专注记录'
                : '停止并重置当前专注计时（不保存记录）',
              draftArgs: { save, completed: requestedCompleted },
              expectedVersions: [],
              execute: async () => {
                const liveLockDecision = deps.checkFocusLockGate?.(
                  ctx.bypassHitlWithSnapshot ? 'cli-focus-control' : 'ai-focus-control',
                );
                if (liveLockDecision && !liveLockDecision.allowed) {
                  return {
                    kind: 'blocked',
                    code: 'permission_denied',
                    message: liveLockDecision.reason ?? '当前处于专注锁定中，禁止代为结束专注。',
                    recoverable: false,
                  };
                }
                const live = deps.focusRuntime!.getSnapshot();
                if (live.status !== 'running' && live.status !== 'paused') {
                  return {
                    kind: 'blocked',
                    code: 'invalid_args',
                    message: '当前没有进行中或暂停中的专注计时，无法停止。',
                    recoverable: true,
                  };
                }
                // 防止模型在刚启动（0 秒/不足 1 分钟）时误传 completed:true 伪造 1 分钟专注记录。
                const liveElapsedSeconds = Math.max(0, Math.floor((live.elapsedMs ?? 0) / 1000));
                const effectiveCompleted = requestedCompleted && liveElapsedSeconds >= 60;
                const rawBefore = save && deps.getSnapshot ? deps.getSnapshot() : null;
                const beforeSnapshot = rawBefore
                  ? {
                      focusLogs: structuredClone(rawBefore.focusLogs ?? []),
                      tasks: structuredClone(rawBefore.tasks ?? []),
                      progressRecords: structuredClone(rawBefore.progressRecords ?? []),
                      habitRecords: structuredClone(rawBefore.habitRecords ?? []),
                    }
                  : null;
                const snapshot: FocusSessionStopSnapshot = await deps.focusRuntime!.stop({
                  save,
                  completed: effectiveCompleted,
                  ...(ctx.externalBatchId ? { externalBatchId: ctx.externalBatchId } : {}),
                });
                const actuallySaved = snapshot.lastStopSaved === true;
                const finalElapsedSeconds = Math.max(
                  liveElapsedSeconds,
                  Math.floor((snapshot.lastStoppedElapsedMs ?? snapshot.elapsedMs ?? 0) / 1000),
                );
                let persistedDurationMinutes = 0;

                let undoToken: string | undefined;
                let mutatedCollections: string[] | undefined = actuallySaved ? ['focusLogs', 'focusSession'] : ['focusSession'];

                const receipt = snapshot.lastStopMutationReceipt;
                if (actuallySaved && receipt && receipt.createdFocusLogIds.length > 0) {
                  const afterSnapshot = deps.getSnapshot?.();
                  const createdIds = receipt.createdFocusLogIds;
                  if (typeof receipt.persistedDurationMinutes === 'number' && Number.isFinite(receipt.persistedDurationMinutes)) {
                    persistedDurationMinutes = receipt.persistedDurationMinutes;
                  } else if (afterSnapshot) {
                    const createdIdSet = new Set(createdIds);
                    persistedDurationMinutes = (afterSnapshot.focusLogs ?? [])
                      .filter((log) => createdIdSet.has(log.id))
                      .reduce((sum, log) => sum + (Number.isFinite(Number(log.duration)) ? Number(log.duration) : 0), 0);
                  }
                  const previousTasks = receipt.previousTasks ?? [];
                  const createdProgressIds = receipt.createdProgressIds ?? [];
                  const previousProgressRecords = receipt.previousProgressRecords ?? [];
                  const createdHabitIds = receipt.createdHabitIds ?? [];
                  const previousHabitRecords = receipt.previousHabitRecords ?? [];

                  const rawToken = serializeTypedUndoToken({
                    kind: 'create-rollback',
                    domain: 'focusLogs',
                    createdIds,
                    ...(previousTasks.length > 0 ? { previousTasks } : {}),
                    ...(createdProgressIds.length > 0 ? { createdProgressIds } : {}),
                    ...(previousProgressRecords.length > 0 ? { previousProgressRecords } : {}),
                    ...(createdHabitIds.length > 0 ? { createdHabitIds } : {}),
                    ...(previousHabitRecords.length > 0 ? { previousHabitRecords } : {}),
                  });
                  undoToken = afterSnapshot
                    ? attachPostWriteCheckToUndoToken(afterSnapshot, rawToken)
                    : rawToken;

                  const collections = new Set<string>(['focusLogs']);
                  if (previousTasks.length > 0) collections.add('tasks');
                  if (createdProgressIds.length > 0 || previousProgressRecords.length > 0) {
                    collections.add('progressRecords');
                  }
                  if (createdHabitIds.length > 0 || previousHabitRecords.length > 0) {
                    collections.add('habitRecords');
                  }
                  mutatedCollections = [...collections];
                } else if (actuallySaved && !receipt && beforeSnapshot && deps.getSnapshot) {
                  const afterSnapshot = deps.getSnapshot();
                  const beforeFocusIds = new Set((beforeSnapshot.focusLogs ?? []).map((item) => item.id));
                  const createdLogs = (afterSnapshot.focusLogs ?? [])
                    .filter((item) => !beforeFocusIds.has(item.id));
                  const createdIds = createdLogs.map((item) => item.id);
                  persistedDurationMinutes = createdLogs.reduce(
                    (sum, log) => sum + (Number.isFinite(Number(log.duration)) ? Number(log.duration) : 0),
                    0,
                  );

                  if (createdIds.length > 0) {
                    const afterTasksById = new Map((afterSnapshot.tasks ?? []).map((task) => [task.id, task]));
                    const previousTasks: Task[] = [];
                    for (const prevTask of beforeSnapshot.tasks ?? []) {
                      const nextTask = afterTasksById.get(prevTask.id);
                      if (!nextTask || JSON.stringify(prevTask) !== JSON.stringify(nextTask)) {
                        previousTasks.push(prevTask);
                      }
                    }

                    const beforeProgressById = new Map(
                      (beforeSnapshot.progressRecords ?? []).map((rec) => [rec.id, rec]),
                    );
                    const afterProgressById = new Map(
                      (afterSnapshot.progressRecords ?? []).map((rec) => [rec.id, rec]),
                    );
                    const createdProgressIds: string[] = [];
                    const previousProgressRecords: ProgressRecord[] = [];
                    for (const nextRec of afterSnapshot.progressRecords ?? []) {
                      if (!beforeProgressById.has(nextRec.id)) {
                        createdProgressIds.push(nextRec.id);
                      }
                    }
                    for (const prevRec of beforeSnapshot.progressRecords ?? []) {
                      const nextRec = afterProgressById.get(prevRec.id);
                      if (!nextRec || JSON.stringify(prevRec) !== JSON.stringify(nextRec)) {
                        previousProgressRecords.push(prevRec);
                      }
                    }

                    const beforeHabitById = new Map(
                      (beforeSnapshot.habitRecords ?? []).map((rec) => [rec.id, rec]),
                    );
                    const afterHabitById = new Map(
                      (afterSnapshot.habitRecords ?? []).map((rec) => [rec.id, rec]),
                    );
                    const createdHabitIds: string[] = [];
                    const previousHabitRecords: HabitRecord[] = [];
                    for (const nextRec of afterSnapshot.habitRecords ?? []) {
                      if (!beforeHabitById.has(nextRec.id)) {
                        createdHabitIds.push(nextRec.id);
                      }
                    }
                    for (const prevRec of beforeSnapshot.habitRecords ?? []) {
                      const nextRec = afterHabitById.get(prevRec.id);
                      if (!nextRec || JSON.stringify(prevRec) !== JSON.stringify(nextRec)) {
                        previousHabitRecords.push(prevRec);
                      }
                    }

                    const rawToken = serializeTypedUndoToken({
                      kind: 'create-rollback',
                      domain: 'focusLogs',
                      createdIds,
                      ...(previousTasks.length > 0 ? { previousTasks } : {}),
                      ...(createdProgressIds.length > 0 ? { createdProgressIds } : {}),
                      ...(previousProgressRecords.length > 0 ? { previousProgressRecords } : {}),
                      ...(createdHabitIds.length > 0 ? { createdHabitIds } : {}),
                      ...(previousHabitRecords.length > 0 ? { previousHabitRecords } : {}),
                    });
                    undoToken = attachPostWriteCheckToUndoToken(afterSnapshot, rawToken);

                    const collections = new Set<string>(['focusLogs']);
                    if (previousTasks.length > 0) collections.add('tasks');
                    if (createdProgressIds.length > 0 || previousProgressRecords.length > 0) {
                      collections.add('progressRecords');
                    }
                    if (createdHabitIds.length > 0 || previousHabitRecords.length > 0) {
                      collections.add('habitRecords');
                    }
                    mutatedCollections = [...collections];
                  }
                }

                return {
                  kind: 'ok',
                  data: {
                    snapshot,
                    saved: actuallySaved,
                    completed: effectiveCompleted,
                    elapsedSeconds: finalElapsedSeconds,
                    persistedDurationMinutes,
                  },
                  summary: actuallySaved
                    ? `已停止专注计时并保存 ${persistedDurationMinutes || Math.max(1, Math.floor(finalElapsedSeconds / 60))} 分钟专注记录（实际计时 ${finalElapsedSeconds} 秒）。`
                    : save
                      ? `已停止专注计时（实际计时仅 ${finalElapsedSeconds} 秒，不足 1 分钟，未保存记录）。`
                      : '已停止并重置专注计时（未保存记录）。',
                  ...(undoToken ? { undoToken } : {}),
                  ...(mutatedCollections ? { mutatedCollections } : {}),
                };
              },
            },
          };
        },
      }),
  };

  const focusSetIdlePreviewTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.set_idle_preview',
      description: '更新专注空闲预览参数。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['pomodoro', 'custom', 'stopwatch'] },
          customMinutes: { type: 'number' },
          initialTimeSeconds: { type: 'number' },
          remainingSeconds: { type: 'number' },
          selection: {
            type: ['object', 'null'],
            description: '绑定目标：{ type: "task"|"habit"|"custom", taskId?, habitId?, label }（传 null 清空）',
          },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      const preview: FocusSessionIdlePreviewInput = {};
      if (args.mode !== undefined) {
        if (!VALID_MODES.has(args.mode as FocusSessionMode)) {
          return { ok: false, error: 'mode 必须是 pomodoro、custom 或 stopwatch' };
        }
        preview.mode = args.mode as FocusSessionMode;
      }
      if (args.customMinutes !== undefined) {
        if (
          typeof args.customMinutes !== 'number'
          || !Number.isFinite(args.customMinutes)
          || args.customMinutes < 1
          || args.customMinutes > MAX_FOCUS_DURATION_MINUTES
        ) {
          return { ok: false, error: `customMinutes 必须是 1..${MAX_FOCUS_DURATION_MINUTES} 之间的数字` };
        }
        preview.customMinutes = Math.trunc(args.customMinutes);
      }
      if (args.initialTimeSeconds !== undefined) {
        if (
          typeof args.initialTimeSeconds !== 'number'
          || !Number.isFinite(args.initialTimeSeconds)
          || args.initialTimeSeconds < 0
          || args.initialTimeSeconds > MAX_FOCUS_DURATION_SECONDS
        ) {
          return {
            ok: false,
            error: `initialTimeSeconds 必须是 0..${MAX_FOCUS_DURATION_SECONDS} 之间的数字`,
          };
        }
        preview.initialTimeSeconds = Math.trunc(args.initialTimeSeconds);
      }
      if (args.remainingSeconds !== undefined) {
        if (
          typeof args.remainingSeconds !== 'number'
          || !Number.isFinite(args.remainingSeconds)
          || args.remainingSeconds < 0
          || args.remainingSeconds > MAX_FOCUS_DURATION_SECONDS
        ) {
          return {
            ok: false,
            error: `remainingSeconds 必须是 0..${MAX_FOCUS_DURATION_SECONDS} 之间的数字`,
          };
        }
        preview.remainingSeconds = Math.trunc(args.remainingSeconds);
      }
      if (args.selection !== undefined) {
        if (args.selection === null) {
          preview.selection = null;
        } else {
          const selRes = normalizeSelection(args.selection);
          if (!selRes.ok) {
            return { ok: false, error: selRes.error };
          }
          preview.selection = selRes.value;
        }
      }
      return { ok: true, normalized: preview as Record<string, unknown> };
    },
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'focus.set_idle_preview',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        prepare: async () => {
          if (!deps.focusRuntime) {
            return { ok: false, outcome: runtimeUnavailable() };
          }
          const current = deps.focusRuntime.getSnapshot();
          if (current.status === 'running' || current.status === 'paused') {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'conflict',
                message: '当前专注计时正在进行或处于暂停状态，请先停止当前会话后再修改空闲预览参数。',
                recoverable: true,
              },
            };
          }
          const previewInput: FocusSessionIdlePreviewInput = { ...(args as FocusSessionIdlePreviewInput) };
          if (
            previewInput.customMinutes !== undefined
            && (
              !Number.isFinite(previewInput.customMinutes)
              || previewInput.customMinutes < 1
              || previewInput.customMinutes > MAX_FOCUS_DURATION_MINUTES
            )
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: `customMinutes 必须是 1..${MAX_FOCUS_DURATION_MINUTES} 之间的数字`,
                recoverable: true,
              },
            };
          }
          if (
            previewInput.initialTimeSeconds !== undefined
            && (
              !Number.isFinite(previewInput.initialTimeSeconds)
              || previewInput.initialTimeSeconds < 0
              || previewInput.initialTimeSeconds > MAX_FOCUS_DURATION_SECONDS
            )
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: `initialTimeSeconds 必须是 0..${MAX_FOCUS_DURATION_SECONDS} 之间的数字`,
                recoverable: true,
              },
            };
          }
          if (
            previewInput.remainingSeconds !== undefined
            && (
              !Number.isFinite(previewInput.remainingSeconds)
              || previewInput.remainingSeconds < 0
              || previewInput.remainingSeconds > MAX_FOCUS_DURATION_SECONDS
            )
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'invalid_args',
                message: `remainingSeconds 必须是 0..${MAX_FOCUS_DURATION_SECONDS} 之间的数字`,
                recoverable: true,
              },
            };
          }
          if (deps.getSnapshot && previewInput.selection) {
            const snap = deps.getSnapshot();
            const sel = previewInput.selection;
            if (sel.type === 'task') {
              const matchedTask = (snap.tasks ?? []).find(
                (t) => t.id === sel.taskId && !t.deletedAt,
              );
              if (!matchedTask) {
                return {
                  ok: false,
                  outcome: {
                    kind: 'blocked',
                    code: 'not_found',
                    message: `未找到要预绑定的任务：${sel.taskId}`,
                    recoverable: true,
                  },
                };
              }
              if ((!sel.label || !sel.label.trim() || sel.label === '任务专注') && matchedTask.title.trim()) {
                previewInput.selection = { ...sel, label: matchedTask.title.trim() };
              }
            } else if (sel.type === 'habit') {
              const matchedHabit = (snap.habits ?? []).find(
                (h) => h.id === sel.habitId && !h.deletedAt && !h.archived,
              );
              if (!matchedHabit) {
                return {
                  ok: false,
                  outcome: {
                    kind: 'blocked',
                    code: 'not_found',
                    message: `未找到要预绑定的习惯：${sel.habitId}`,
                    recoverable: true,
                  },
                };
              }
              if ((!sel.label || !sel.label.trim() || sel.label === '习惯专注') && matchedHabit.title.trim()) {
                previewInput.selection = { ...sel, label: matchedHabit.title.trim() };
              }
            }
          }
          const boundPreviewSel = previewInput.selection;
          const previewExpectedVersions = deps.getSnapshot && boundPreviewSel?.type === 'task'
            ? [{
                collection: 'tasks' as const,
                entityId: boundPreviewSel.taskId,
                expectedUpdatedAt: (deps.getSnapshot().tasks ?? []).find((t) => t.id === boundPreviewSel.taskId)?.updatedAt ?? null,
              }]
            : deps.getSnapshot && boundPreviewSel?.type === 'habit'
              ? [{
                  collection: 'habits' as const,
                  entityId: boundPreviewSel.habitId,
                  expectedUpdatedAt: (deps.getSnapshot().habits ?? []).find((h) => h.id === boundPreviewSel.habitId)?.updatedAt ?? null,
                }]
              : [];
          return {
            ok: true,
            plan: {
              label: '设置专注预设',
              summary: '更新专注计时器空闲预览设置',
              draftArgs: previewInput as Record<string, unknown>,
              expectedVersions: previewExpectedVersions,
              execute: async () => {
                const live = deps.focusRuntime!.getSnapshot();
                if (live.status === 'running' || live.status === 'paused') {
                  return {
                    kind: 'blocked',
                    code: 'conflict',
                    message: '当前专注计时正在进行或处于暂停状态，请先停止当前会话后再修改空闲预览参数。',
                    recoverable: true,
                  };
                }
                if (deps.getSnapshot && boundPreviewSel) {
                  const liveSnap = deps.getSnapshot();
                  if (boundPreviewSel.type === 'task') {
                    const activeTask = (liveSnap.tasks ?? []).find(
                      (t) => t.id === boundPreviewSel.taskId && !t.deletedAt,
                    );
                    if (!activeTask) {
                      return {
                        kind: 'blocked',
                        code: 'not_found',
                        message: `目标任务已删除或不存在：${boundPreviewSel.taskId}`,
                        recoverable: true,
                      };
                    }
                  } else if (boundPreviewSel.type === 'habit') {
                    const activeHabit = (liveSnap.habits ?? []).find(
                      (h) => h.id === boundPreviewSel.habitId && !h.deletedAt && !h.archived,
                    );
                    if (!activeHabit) {
                      return {
                        kind: 'blocked',
                        code: 'not_found',
                        message: `目标习惯已删除、归档或不存在：${boundPreviewSel.habitId}`,
                        recoverable: true,
                      };
                    }
                  }
                }
                const snapshot = deps.focusRuntime!.setIdlePreview(previewInput);
                return {
                  kind: 'ok',
                  data: { snapshot },
                  summary: `已更新专注计时器空闲预览设置（${snapshot.displayTime}）。`,
                  mutatedCollections: ['focusSession'],
                };
              },
            },
          };
        },
      }),
  };

  const focusFloatingControlTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.floating_control',
      description: '控制专注悬浮窗显示与外观设置。',
      parameters: {
        type: 'object',
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['show', 'hide', 'toggle', 'reveal_main', 'get_settings', 'update_settings'],
          },
          settingsPatch: {
            type: 'object',
            description: `外观补丁：{ layoutPreset?: "compact"|"standard"|"bar", showTargetName?: boolean, width?: ${FOCUS_FLOATING_SIZE_LIMITS.minWidth}..${FOCUS_FLOATING_SIZE_LIMITS.maxWidth}, height?: ${FOCUS_FLOATING_SIZE_LIMITS.minHeight}..${FOCUS_FLOATING_SIZE_LIMITS.maxHeight} }`,
          },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.action !== 'string' || !VALID_FLOATING_ACTIONS.has(args.action)) {
        return {
          ok: false,
          error: 'action 必须是 show、hide、toggle、reveal_main、get_settings 或 update_settings',
        };
      }
      let settingsPatch: Partial<FocusFloatingDisplaySettings> | undefined;
      if (args.settingsPatch !== undefined) {
        if (!isPlainObject(args.settingsPatch)) {
          return { ok: false, error: 'settingsPatch 必须是对象' };
        }
        const patch: Partial<FocusFloatingDisplaySettings> = {};
        if (args.settingsPatch.layoutPreset !== undefined) {
          if (!VALID_LAYOUT_PRESETS.has(args.settingsPatch.layoutPreset as FocusFloatingLayoutPreset)) {
            return { ok: false, error: 'layoutPreset 必须是 compact、standard 或 bar' };
          }
          patch.layoutPreset = args.settingsPatch.layoutPreset as FocusFloatingLayoutPreset;
        }
        if (args.settingsPatch.showTargetName !== undefined) {
          if (typeof args.settingsPatch.showTargetName !== 'boolean') {
            return { ok: false, error: 'showTargetName 必须是布尔值' };
          }
          patch.showTargetName = args.settingsPatch.showTargetName;
        }
        if (args.settingsPatch.width !== undefined) {
          if (
            typeof args.settingsPatch.width !== 'number'
            || !Number.isFinite(args.settingsPatch.width)
            || args.settingsPatch.width < FOCUS_FLOATING_SIZE_LIMITS.minWidth
            || args.settingsPatch.width > FOCUS_FLOATING_SIZE_LIMITS.maxWidth
          ) {
            return {
              ok: false,
              error: `width 必须是 ${FOCUS_FLOATING_SIZE_LIMITS.minWidth}..${FOCUS_FLOATING_SIZE_LIMITS.maxWidth} 之间的数字`,
            };
          }
          patch.width = Math.trunc(args.settingsPatch.width);
        }
        if (args.settingsPatch.height !== undefined) {
          if (
            typeof args.settingsPatch.height !== 'number'
            || !Number.isFinite(args.settingsPatch.height)
            || args.settingsPatch.height < FOCUS_FLOATING_SIZE_LIMITS.minHeight
            || args.settingsPatch.height > FOCUS_FLOATING_SIZE_LIMITS.maxHeight
          ) {
            return {
              ok: false,
              error: `height 必须是 ${FOCUS_FLOATING_SIZE_LIMITS.minHeight}..${FOCUS_FLOATING_SIZE_LIMITS.maxHeight} 之间的数字`,
            };
          }
          patch.height = Math.trunc(args.settingsPatch.height);
        }
        settingsPatch = patch;
      }
      if (args.action === 'update_settings' && (!settingsPatch || Object.keys(settingsPatch).length === 0)) {
        return { ok: false, error: 'update_settings 需要提供有效的 settingsPatch 字段' };
      }
      return {
        ok: true,
        normalized: {
          action: args.action,
          ...(settingsPatch ? { settingsPatch } : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      if (args.action === 'get_settings') {
        if (ctx.allowedTools !== undefined && !ctx.allowedTools.has('focus.floating_control')) {
          return {
            kind: 'blocked',
            code: 'tool_not_allowed',
            message: '当前对话状态下暂不允许读取专注悬浮窗显示设置。',
            recoverable: false,
          };
        }
        if (ctx.signal?.aborted) {
          return {
            kind: 'blocked',
            code: 'error',
            message: '当前运行已取消，未读取悬浮窗设置。',
            recoverable: false,
          };
        }
        const manager = deps.getFocusFloatingManager
          ? deps.getFocusFloatingManager()
          : deps.focusFloatingManager ?? null;
        if (!manager) {
          return {
            kind: 'ok',
            data: {
              available: false,
              headless: true,
              action: 'get_settings',
              message: '当前处于无窗口或后台运行模式，暂不支持操作桌面悬浮窗。',
            },
            summary: '当前处于无窗口或后台运行模式，暂不支持操作桌面悬浮窗。',
          };
        }
        return {
          kind: 'ok',
          data: {
            available: true,
            action: 'get_settings',
            visible: manager.isVisible(),
            displaySettings: manager.getDisplaySettings(),
          },
          summary: '已读取专注悬浮窗显示设置。',
        };
      }
      return middleware.run({
        toolName: 'focus.floating_control',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        prepare: async () => {
          const action = args.action as
            | 'show'
            | 'hide'
            | 'toggle'
            | 'reveal_main'
            | 'update_settings';
          const lockDecision = deps.checkFocusLockGate?.(
            ctx.bypassHitlWithSnapshot ? 'cli-focus-control' : 'ai-focus-control',
          );
          if (
            action !== 'hide'
            && lockDecision
            && !lockDecision.allowed
            && lockDecision.mode !== 'work-focus'
          ) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: action === 'reveal_main'
                  ? '当前处于离屏锁屏模式，禁止呼出主窗口。'
                  : action === 'update_settings'
                    ? '当前处于离屏锁屏模式，禁止修改专注悬浮窗外观设置。'
                    : '当前处于离屏锁屏模式，禁止呼出专注悬浮窗。',
                recoverable: false,
              },
            };
          }
          return {
            ok: true,
            plan: {
              label: '控制专注悬浮窗',
              summary: formatFloatingActionSummary(action),
              draftArgs: {
                action,
                ...(args.settingsPatch !== undefined ? { settingsPatch: args.settingsPatch } : {}),
              },
              expectedVersions: [],
              execute: async () => {
                const liveLockDecision = deps.checkFocusLockGate?.(
                  ctx.bypassHitlWithSnapshot ? 'cli-focus-control' : 'ai-focus-control',
                );
                if (
                  action !== 'hide'
                  && liveLockDecision
                  && !liveLockDecision.allowed
                  && liveLockDecision.mode !== 'work-focus'
                ) {
                  return {
                    kind: 'blocked',
                    code: 'permission_denied',
                    message: action === 'reveal_main'
                      ? '当前处于离屏锁屏模式，禁止呼出主窗口。'
                      : action === 'update_settings'
                        ? '当前处于离屏锁屏模式，禁止修改专注悬浮窗外观设置。'
                        : '当前处于离屏锁屏模式，禁止呼出专注悬浮窗。',
                    recoverable: false,
                  };
                }
                const manager = deps.getFocusFloatingManager
                  ? deps.getFocusFloatingManager()
                  : deps.focusFloatingManager ?? null;
                if (!manager) {
                  return {
                    kind: 'ok',
                    data: {
                      available: false,
                      headless: true,
                      action,
                      message: '当前处于无窗口或后台运行模式，暂不支持操作桌面悬浮窗。',
                    },
                    summary: '当前处于无窗口或后台运行模式，暂不支持操作桌面悬浮窗。',
                  };
                }

                let nextSettings = manager.getDisplaySettings();
                if (action === 'show') {
                  await manager.show();
                } else if (action === 'hide') {
                  manager.hide();
                } else if (action === 'toggle') {
                  await manager.toggle();
                } else if (action === 'reveal_main') {
                  manager.revealMainWindow();
                } else if (action === 'update_settings') {
                  nextSettings = manager.updateDisplaySettings(
                    (args.settingsPatch ?? {}) as Partial<FocusFloatingDisplaySettings>,
                  );
                }

                return {
                  kind: 'ok',
                  data: {
                    available: true,
                    action,
                    visible: manager.isVisible(),
                    displaySettings: nextSettings,
                  },
                  summary: action === 'update_settings'
                    ? `已更新专注悬浮窗外观设置（${nextSettings.width}×${nextSettings.height}）。`
                    : action === 'reveal_main'
                      ? '已呼出主窗口。'
                      : `已执行专注悬浮窗操作（当前${manager.isVisible() ? '显示' : '隐藏'}）。`,
                };
              },
            },
          };
        },
      });
    },
  };

  return [
    focusStartTool,
    focusPauseTool,
    focusResumeTool,
    focusStopTool,
    focusSetIdlePreviewTool,
    focusFloatingControlTool,
  ];
};
