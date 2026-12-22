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
import type { FocusFloatingWindowManager } from '../../focusFloatingWindow';
import type {
  FocusSessionIdlePreviewInput,
  FocusSessionRuntime,
} from '../../focusSessionRuntime';
import { attachPostWriteCheckToUndoToken } from './agentUndo';
import type {
  AgentRegisteredTool,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';

export interface FocusControlToolsDeps {
  focusRuntime?: FocusSessionRuntime | null;
  focusFloatingManager?: FocusFloatingWindowManager | null;
  getFocusFloatingManager?: () => FocusFloatingWindowManager | null;
  getSnapshot?: () => DBData;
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

export const createFocusControlTools = (
  deps: FocusControlToolsDeps,
): AgentRegisteredTool[] => {
  const focusStartTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.start',
      description: '启动实时专注计时器（支持番茄钟、自定义倒计时与正计时，可关联任务或习惯）。',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['pomodoro', 'custom', 'stopwatch'],
            description: '计时模式，默认 pomodoro',
          },
          customMinutes: { type: 'number', description: '专注时长（分钟），默认 25' },
          initialTimeSeconds: { type: 'number', description: '可选初始秒数（正计时默认 0，倒计时默认 customMinutes*60）' },
          selection: {
            type: 'object',
            description: '可选关联目标：{ type: "task"|"habit"|"custom", taskId?, habitId?, label }',
          },
          soundsEnabled: { type: 'boolean', description: '是否开启提示音，默认 false' },
          cycle: { type: 'object', description: '可选番茄钟多轮循环配置' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      const mode: FocusSessionMode = args.mode === undefined
        ? 'pomodoro'
        : (args.mode as FocusSessionMode);
      if (!VALID_MODES.has(mode)) {
        return { ok: false, error: 'mode 必须是 pomodoro、custom 或 stopwatch' };
      }
      const customMinutes = args.customMinutes === undefined
        ? 25
        : Number(args.customMinutes);
      if (!Number.isFinite(customMinutes) || customMinutes < 1 || customMinutes > 360) {
        return { ok: false, error: 'customMinutes 必须是 1..360 之间的分钟数' };
      }
      const roundedMinutes = Math.trunc(customMinutes);
      const initialTimeSeconds = args.initialTimeSeconds === undefined
        ? (mode === 'stopwatch' ? 0 : roundedMinutes * 60)
        : Number(args.initialTimeSeconds);
      if (!Number.isFinite(initialTimeSeconds) || initialTimeSeconds < 0) {
        return { ok: false, error: 'initialTimeSeconds 必须是非负数字' };
      }
      if (mode !== 'stopwatch' && Math.trunc(initialTimeSeconds) < 1) {
        return { ok: false, error: '非正计时模式下 initialTimeSeconds 必须至少为 1 秒' };
      }
      const selectionResult = normalizeSelection(args.selection);
      if (!selectionResult.ok) {
        return { ok: false, error: selectionResult.error };
      }
      if (args.soundsEnabled !== undefined && typeof args.soundsEnabled !== 'boolean') {
        return { ok: false, error: 'soundsEnabled 必须是布尔值' };
      }
      const cycleResult = normalizePomodoroCycle(args.cycle);
      if (!cycleResult.ok) {
        return { ok: false, error: cycleResult.error };
      }

      const normalized: FocusSessionStartInput = {
        mode,
        customMinutes: roundedMinutes,
        initialTimeSeconds: Math.trunc(initialTimeSeconds),
        selection: selectionResult.value,
        soundsEnabled: args.soundsEnabled === true,
        ...(cycleResult.value ? { cycle: cycleResult.value } : {}),
      };
      return { ok: true, normalized: normalized as unknown as Record<string, unknown> };
    },
    execute: async (args) => {
      if (!deps.focusRuntime) {
        return runtimeUnavailable();
      }
      const current = deps.focusRuntime.getSnapshot();
      if (current.status === 'running' || current.status === 'paused') {
        return {
          kind: 'blocked',
          code: 'conflict',
          message: '当前已有进行中或暂停中的专注会话，请先结束当前专注。',
          recoverable: true,
        };
      }
      const input = args as unknown as FocusSessionStartInput;
      const snapshot = await deps.focusRuntime.start(input);
      return {
        kind: 'ok',
        data: { snapshot },
        summary: `已启动${input.mode === 'pomodoro' ? '番茄钟' : input.mode === 'stopwatch' ? '正计时' : '自定义'}专注「${input.selection.label}」。`,
      };
    },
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
    execute: async () => {
      if (!deps.focusRuntime) {
        return runtimeUnavailable();
      }
      const current = deps.focusRuntime.getSnapshot();
      if (current.status !== 'running') {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: '当前没有正在运行的专注计时，无法暂停。',
          recoverable: true,
        };
      }
      const snapshot = deps.focusRuntime.pause();
      return {
        kind: 'ok',
        data: { snapshot },
        summary: `已暂停当前专注计时（${snapshot.displayTime}）。`,
      };
    },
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
    execute: async () => {
      if (!deps.focusRuntime) {
        return runtimeUnavailable();
      }
      const current = deps.focusRuntime.getSnapshot();
      if (current.status !== 'paused') {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: '当前专注并未处于暂停状态，无法继续。',
          recoverable: true,
        };
      }
      const snapshot = deps.focusRuntime.resume();
      return {
        kind: 'ok',
        data: { snapshot },
        summary: `已恢复专注计时（${snapshot.displayTime}）。`,
      };
    },
  };

  const focusStopTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.stop',
      description: '停止当前实时专注计时器，可选择是否保存专注记录以及是否标记为完成。',
      parameters: {
        type: 'object',
        properties: {
          save: { type: 'boolean', description: '是否将已专注时长保存为记录，默认 true' },
          completed: { type: 'boolean', description: '是否标记为正常完成，默认 false' },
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
    execute: async (args) => {
      if (!deps.focusRuntime) {
        return runtimeUnavailable();
      }
      const current = deps.focusRuntime.getSnapshot();
      if (current.status !== 'running' && current.status !== 'paused') {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: '当前没有进行中或暂停中的专注计时，无法停止。',
          recoverable: true,
        };
      }
      const save = args.save !== false;
      const completed = args.completed === true;
      const beforeSnapshot = save && deps.getSnapshot ? structuredClone(deps.getSnapshot()) : null;
      const snapshot = await deps.focusRuntime.stop({ save, completed });
      const actuallySaved = snapshot.lastStopSaved === true;

      let undoToken: string | undefined;
      let mutatedCollections: string[] | undefined = actuallySaved ? ['focusLogs'] : undefined;

      if (actuallySaved && beforeSnapshot && deps.getSnapshot) {
        const afterSnapshot = deps.getSnapshot();
        const beforeFocusIds = new Set((beforeSnapshot.focusLogs ?? []).map((item) => item.id));
        const createdIds = (afterSnapshot.focusLogs ?? [])
          .filter((item) => !beforeFocusIds.has(item.id))
          .map((item) => item.id);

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

          const rawToken = JSON.stringify({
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
        data: { snapshot, saved: actuallySaved, completed },
        summary: actuallySaved
          ? '已停止专注计时并保存记录。'
          : save
            ? '已停止专注计时（未保存记录）。'
            : '已停止并重置专注计时（未保存记录）。',
        ...(undoToken ? { undoToken } : {}),
        ...(mutatedCollections ? { mutatedCollections } : {}),
      };
    },
  };

  const focusSetIdlePreviewTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.set_idle_preview',
      description: '在专注空闲状态下更新预览参数（计时模式、预设时长或绑定目标）。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['pomodoro', 'custom', 'stopwatch'] },
          customMinutes: { type: 'number' },
          initialTimeSeconds: { type: 'number' },
          remainingSeconds: { type: 'number' },
          selection: { type: 'object' },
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
        const mins = Number(args.customMinutes);
        if (!Number.isFinite(mins) || mins < 1 || mins > 360) {
          return { ok: false, error: 'customMinutes 必须是 1..360 之间的数字' };
        }
        preview.customMinutes = Math.trunc(mins);
      }
      if (args.initialTimeSeconds !== undefined) {
        const secs = Number(args.initialTimeSeconds);
        if (!Number.isFinite(secs) || secs < 0) {
          return { ok: false, error: 'initialTimeSeconds 必须是非负数字' };
        }
        preview.initialTimeSeconds = Math.trunc(secs);
      }
      if (args.remainingSeconds !== undefined) {
        const rem = Number(args.remainingSeconds);
        if (!Number.isFinite(rem) || rem < 0) {
          return { ok: false, error: 'remainingSeconds 必须是非负数字' };
        }
        preview.remainingSeconds = Math.trunc(rem);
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
    execute: async (args) => {
      if (!deps.focusRuntime) {
        return runtimeUnavailable();
      }
      const snapshot = deps.focusRuntime.setIdlePreview(args as FocusSessionIdlePreviewInput);
      return {
        kind: 'ok',
        data: { snapshot },
        summary: '已更新专注计时器空闲预览设置。',
      };
    },
  };

  const focusFloatingControlTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.floating_control',
      description: '控制桌面专注悬浮窗（显示、隐藏、切换、呼出主窗口、读取或更新外观设置）；无窗口模式下返回友好提示。',
      parameters: {
        type: 'object',
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['show', 'hide', 'toggle', 'reveal_main', 'get_settings', 'update_settings'],
            description: '悬浮窗操作类型',
          },
          settingsPatch: {
            type: 'object',
            description: '当 action=update_settings 时传入外观补丁（layoutPreset、showTargetName、width、height）',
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
          const width = Number(args.settingsPatch.width);
          if (!Number.isFinite(width) || width < 120 || width > 800) {
            return { ok: false, error: 'width 必须是 120..800 之间的数字' };
          }
          patch.width = Math.trunc(width);
        }
        if (args.settingsPatch.height !== undefined) {
          const height = Number(args.settingsPatch.height);
          if (!Number.isFinite(height) || height < 48 || height > 600) {
            return { ok: false, error: 'height 必须是 48..600 之间的数字' };
          }
          patch.height = Math.trunc(height);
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
    execute: async (args) => {
      const action = args.action as
        | 'show'
        | 'hide'
        | 'toggle'
        | 'reveal_main'
        | 'get_settings'
        | 'update_settings';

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
        summary: action === 'get_settings'
          ? '已读取专注悬浮窗显示设置。'
          : action === 'update_settings'
            ? '已更新专注悬浮窗外观设置。'
            : action === 'reveal_main'
              ? '已呼出主窗口。'
              : `已执行专注悬浮窗操作（当前${manager.isVisible() ? '显示' : '隐藏'}）。`,
      };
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
