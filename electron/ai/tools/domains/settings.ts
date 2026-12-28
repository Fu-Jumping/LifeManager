import {
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
} from '../../../../src/commands/waterModel';
import { mergeSettingsPatch } from '../../../../src/shared/settings';
import type { AppSettingsPatch } from '../../../../src/types';
import { projectPublicSettings } from '../readTools';
import { findSensitiveSettingsField, PUBLIC_SETTINGS_SECTIONS } from '../riskPolicy';
import {
  blockedOutcome,
  buildObjectSchema,
  clampIntRange,
  isPlainRecord,
  isValidIsoDate,
  normalizeClockTime,
} from '../sharedToolUtils';
import type { AgentRegisteredTool, AgentToolExecutionOutcome } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

const PUBLIC_SETTINGS_SECTION_LABELS: Record<string, string> = {
  general: '基础资料',
  companion: '陪伴风格',
  schedule: '日程与换日',
  focus: '专注设置',
  notifications: '提醒设置',
  interface: '界面外观',
  diet: '饮食与饮水',
  dailySummary: '每日总结',
  ai: '助手偏好',
};

const rejectUnknownSettingsKeys = (
  sectionPath: string,
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null => {
  const unknownKeys = Object.keys(record).filter(
    (k) => record[k] !== undefined && !allowedKeys.has(k),
  );
  if (unknownKeys.length === 0) {
    return null;
  }
  return blockedOutcome(
    'invalid_args',
    `${sectionPath} 包含不支持的字段（${unknownKeys.join('、')}），受支持字段为：${Array.from(allowedKeys).join('、')}。`,
    true,
  );
};

export const createSettingsWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool, createTierCGuardTool } = factory;

  const settingsUpdatePublicTool = buildWriteTool({
    name: 'settings.update_public',
    description:
      '更新公开应用设置（支持 general/companion/schedule/focus/notifications/interface/diet/dailySummary/ai，含 ai.allowWellnessWrites 健康写入开关；涉及 allowWellnessWrites 等高风险项会自动拆出确认卡，同轮低风险项直接生效；禁改密钥/路径）',
    label: '更新公开应用设置',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: PUBLIC_SETTINGS_SECTIONS,
    parameters: buildObjectSchema(['patch'], {
      patch: {
        type: 'object',
        description:
          '公开设置补丁对象，支持分节：general、companion(tone 等)、schedule(dayStartHour/startOfWeek 等)、focus、notifications、interface、diet(dailyWaterGoal)、dailySummary、ai(enableStreaming/allowWellnessWrites/replyLength/weeklyReflectionSchedule)',
      },
    }),
    validateArgs: (args) => {
      if (args.patch !== undefined) {
        if (!isPlainRecord(args.patch) || Object.keys(args.patch).length === 0) {
          return { ok: false, error: 'settings.update_public 需要非空 patch 对象' };
        }
        return { ok: true, normalized: { patch: args.patch } };
      }
      const pickedPatch: Record<string, unknown> = {};
      for (const section of PUBLIC_SETTINGS_SECTIONS) {
        if (args[section] !== undefined) {
          pickedPatch[section] = args[section];
        }
      }
      if (Object.keys(pickedPatch).length === 0) {
        return { ok: false, error: 'settings.update_public 需要非空 patch 对象' };
      }
      return { ok: true, normalized: { patch: pickedPatch } };
    },
    prepare: (args, snapshot) => {
      const rawPatch = args.patch as Record<string, unknown>;
      const sensitiveKey = findSensitiveSettingsField(rawPatch);
      if (sensitiveKey) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            `不允许通过公开设置工具修改敏感配置字段（${sensitiveKey}）。`,
            false,
          ),
        };
      }

      const allowedTopSections = new Set<string>(PUBLIC_SETTINGS_SECTIONS);
      const topKeyErr = rejectUnknownSettingsKeys('settings.update_public.patch', rawPatch, allowedTopSections);
      if (topKeyErr) {
        return { ok: false, outcome: topKeyErr };
      }

      const safePatch: Record<string, unknown> = {};

      if (rawPatch.general !== undefined) {
        if (!isPlainRecord(rawPatch.general)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'general 必须为对象。', true) };
        }
        const generalErr = rejectUnknownSettingsKeys(
          'general',
          rawPatch.general,
          new Set(['username', 'theme', 'signature', 'greetings']),
        );
        if (generalErr) return { ok: false, outcome: generalErr };

        const g: Record<string, unknown> = {};
        if (rawPatch.general.username !== undefined) {
          if (typeof rawPatch.general.username !== 'string') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'general.username 必须为字符串。', true) };
          }
          const trimmedUsername = rawPatch.general.username.trim();
          if (trimmedUsername.length > 64) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'general.username 最多 64 个字符。', true) };
          }
          g.username = trimmedUsername;
        }
        if (rawPatch.general.theme !== undefined) {
          const validThemes = new Set(['emerald', 'sunrise', 'sunset', 'mist', 'sky', 'soil']);
          if (typeof rawPatch.general.theme !== 'string' || !validThemes.has(rawPatch.general.theme)) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                'general.theme 仅支持六种主题色（emerald / sunrise / sunset / mist / sky / soil）；如需切换深浅色模式，请改用 interface.colorModePref 或 interface.themeTimeAuto。',
                true,
              ),
            };
          }
          g.theme = rawPatch.general.theme;
        }
        if (rawPatch.general.signature !== undefined) {
          if (typeof rawPatch.general.signature !== 'string') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'general.signature 必须为字符串。', true) };
          }
          if (rawPatch.general.signature.length > 200) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'general.signature 最多 200 个字符。', true) };
          }
          g.signature = rawPatch.general.signature;
        }
        if (rawPatch.general.greetings !== undefined) {
          if (!isPlainRecord(rawPatch.general.greetings)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'general.greetings 必须为对象。', true) };
          }
          const greetingsErr = rejectUnknownSettingsKeys(
            'general.greetings',
            rawPatch.general.greetings,
            new Set(['morning', 'afternoon', 'evening']),
          );
          if (greetingsErr) return { ok: false, outcome: greetingsErr };

          const safeGreetings: Record<string, unknown> = {};
          for (const slot of ['morning', 'afternoon', 'evening'] as const) {
            const val = rawPatch.general.greetings[slot];
            if (val !== undefined) {
              if (typeof val !== 'string') {
                return { ok: false, outcome: blockedOutcome('invalid_args', `general.greetings.${slot} 必须为字符串。`, true) };
              }
              if (val.length > 120) {
                return { ok: false, outcome: blockedOutcome('invalid_args', `general.greetings.${slot} 最多 120 个字符。`, true) };
              }
              safeGreetings[slot] = val;
            }
          }
          if (Object.keys(safeGreetings).length > 0) g.greetings = safeGreetings;
        }
        if (Object.keys(g).length > 0) safePatch.general = g;
      }

      if (rawPatch.companion !== undefined) {
        if (!isPlainRecord(rawPatch.companion)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'companion 必须为对象。', true) };
        }
        const companionErr = rejectUnknownSettingsKeys(
          'companion',
          rawPatch.companion,
          new Set(['useCustomName', 'customName', 'tone', 'nameUsage', 'lateNightCare', 'focusCare']),
        );
        if (companionErr) return { ok: false, outcome: companionErr };

        const safeCompanion: Record<string, unknown> = {};
        if (rawPatch.companion.useCustomName !== undefined) {
          if (typeof rawPatch.companion.useCustomName !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.useCustomName 必须为布尔值。', true) };
          }
          safeCompanion.useCustomName = rawPatch.companion.useCustomName;
        }
        if (rawPatch.companion.customName !== undefined) {
          if (typeof rawPatch.companion.customName !== 'string') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.customName 必须为字符串。', true) };
          }
          safeCompanion.customName = rawPatch.companion.customName.trim().slice(0, 64);
        }
        if (rawPatch.companion.tone !== undefined) {
          if (rawPatch.companion.tone !== 'gentle' && rawPatch.companion.tone !== 'calm' && rawPatch.companion.tone !== 'light') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.tone 仅支持 gentle / calm / light。', true) };
          }
          safeCompanion.tone = rawPatch.companion.tone;
        }
        if (rawPatch.companion.nameUsage !== undefined) {
          if (rawPatch.companion.nameUsage !== 'balanced' && rawPatch.companion.nameUsage !== 'always' && rawPatch.companion.nameUsage !== 'minimal') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.nameUsage 仅支持 balanced / always / minimal。', true) };
          }
          safeCompanion.nameUsage = rawPatch.companion.nameUsage;
        }
        if (rawPatch.companion.lateNightCare !== undefined) {
          if (typeof rawPatch.companion.lateNightCare !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.lateNightCare 必须为布尔值。', true) };
          }
          safeCompanion.lateNightCare = rawPatch.companion.lateNightCare;
        }
        if (rawPatch.companion.focusCare !== undefined) {
          if (typeof rawPatch.companion.focusCare !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.focusCare 必须为布尔值。', true) };
          }
          safeCompanion.focusCare = rawPatch.companion.focusCare;
        }
        if (Object.keys(safeCompanion).length > 0) safePatch.companion = safeCompanion;
      }

      if (rawPatch.schedule !== undefined) {
        if (!isPlainRecord(rawPatch.schedule)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'schedule 必须为对象。', true) };
        }
        const scheduleErr = rejectUnknownSettingsKeys(
          'schedule',
          rawPatch.schedule,
          new Set(['startOfWeek', 'startHour', 'endHour', 'timeFormat', 'dateFormat', 'dateSeparator', 'dayStartHour']),
        );
        if (scheduleErr) return { ok: false, outcome: scheduleErr };

        const safeSchedule: Record<string, unknown> = {};
        if (rawPatch.schedule.startOfWeek !== undefined) {
          if (rawPatch.schedule.startOfWeek !== 0 && rawPatch.schedule.startOfWeek !== 1) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'schedule.startOfWeek 仅支持 0 或 1。', true) };
          }
          safeSchedule.startOfWeek = rawPatch.schedule.startOfWeek;
        }
        for (const hourKey of ['startHour', 'endHour'] as const) {
          const val = rawPatch.schedule[hourKey];
          if (val !== undefined) {
            if (typeof val !== 'number' || !Number.isFinite(val)) {
              return { ok: false, outcome: blockedOutcome('invalid_args', `schedule.${hourKey} 必须为有效数字。`, true) };
            }
            const rounded = Math.round(val);
            const minHour = hourKey === 'endHour' ? 1 : 0;
            const maxHour = hourKey === 'endHour' ? 24 : 23;
            if (rounded < minHour || rounded > maxHour) {
              return {
                ok: false,
                outcome: blockedOutcome('invalid_args', `schedule.${hourKey} 必须为 ${minHour}..${maxHour} 之间的整数。`, true),
              };
            }
            safeSchedule[hourKey] = rounded;
          }
        }
        if (safeSchedule.startHour !== undefined || safeSchedule.endHour !== undefined) {
          const mergedStartHour = (safeSchedule.startHour as number | undefined)
            ?? snapshot.settings?.schedule?.startHour
            ?? 8;
          const mergedEndHour = (safeSchedule.endHour as number | undefined)
            ?? snapshot.settings?.schedule?.endHour
            ?? 22;
          if (mergedStartHour >= mergedEndHour) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `schedule.startHour（${mergedStartHour}）必须小于 schedule.endHour（${mergedEndHour}）。`,
                true,
              ),
            };
          }
        }
        if (rawPatch.schedule.timeFormat !== undefined) {
          if (rawPatch.schedule.timeFormat !== '12h' && rawPatch.schedule.timeFormat !== '24h') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'schedule.timeFormat 仅支持 12h / 24h。', true) };
          }
          safeSchedule.timeFormat = rawPatch.schedule.timeFormat;
        }
        if (rawPatch.schedule.dateFormat !== undefined) {
          if (
            rawPatch.schedule.dateFormat !== 'YYYY-MM-DD'
            && rawPatch.schedule.dateFormat !== 'YYYY年MM月DD日'
            && rawPatch.schedule.dateFormat !== 'MM/DD/YYYY'
            && rawPatch.schedule.dateFormat !== 'DD.MM.YYYY'
          ) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'schedule.dateFormat 值不受支持。', true) };
          }
          safeSchedule.dateFormat = rawPatch.schedule.dateFormat;
        }
        if (rawPatch.schedule.dateSeparator !== undefined) {
          if (rawPatch.schedule.dateSeparator !== '-' && rawPatch.schedule.dateSeparator !== '/' && rawPatch.schedule.dateSeparator !== '.') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'schedule.dateSeparator 仅支持 - / .。', true) };
          }
          safeSchedule.dateSeparator = rawPatch.schedule.dateSeparator;
        }
        if (rawPatch.schedule.dayStartHour !== undefined) {
          const rawHour = rawPatch.schedule.dayStartHour;
          if (
            typeof rawHour !== 'number'
            || !Number.isInteger(rawHour)
            || rawHour < 0
            || rawHour > 12
          ) {
            return {
              ok: false,
              outcome: blockedOutcome('invalid_args', 'schedule.dayStartHour 必须为 0 到 12 之间的整数。', true),
            };
          }
          safeSchedule.dayStartHour = rawHour;
        }
        if (Object.keys(safeSchedule).length > 0) safePatch.schedule = safeSchedule;
      }

      if (rawPatch.focus !== undefined) {
        if (!isPlainRecord(rawPatch.focus)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'focus 必须为对象。', true) };
        }
        const focusErr = rejectUnknownSettingsKeys(
          'focus',
          rawPatch.focus,
          new Set(['defaultDuration', 'allowManualEntry', 'sounds', 'pomodoro', 'display']),
        );
        if (focusErr) return { ok: false, outcome: focusErr };

        const safeFocus: Record<string, unknown> = {};
        if (rawPatch.focus.defaultDuration !== undefined) {
          if (typeof rawPatch.focus.defaultDuration !== 'number' || !Number.isFinite(rawPatch.focus.defaultDuration)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.defaultDuration 必须为有效数字。', true) };
          }
          safeFocus.defaultDuration = clampIntRange(rawPatch.focus.defaultDuration, 1, 360);
        }
        if (rawPatch.focus.allowManualEntry !== undefined) {
          if (typeof rawPatch.focus.allowManualEntry !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.allowManualEntry 必须为布尔值。', true) };
          }
          safeFocus.allowManualEntry = rawPatch.focus.allowManualEntry;
        }
        if (rawPatch.focus.sounds !== undefined) {
          if (!isPlainRecord(rawPatch.focus.sounds)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.sounds 必须为对象。', true) };
          }
          const soundsErr = rejectUnknownSettingsKeys('focus.sounds', rawPatch.focus.sounds, new Set(['enabled', 'volume']));
          if (soundsErr) return { ok: false, outcome: soundsErr };

          const safeSounds: Record<string, unknown> = {};
          if (rawPatch.focus.sounds.enabled !== undefined) {
            if (typeof rawPatch.focus.sounds.enabled !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.sounds.enabled 必须为布尔值。', true) };
            }
            safeSounds.enabled = rawPatch.focus.sounds.enabled;
          }
          if (rawPatch.focus.sounds.volume !== undefined) {
            if (typeof rawPatch.focus.sounds.volume !== 'number' || !Number.isFinite(rawPatch.focus.sounds.volume)) {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.sounds.volume 必须为有效数字。', true) };
            }
            safeSounds.volume = clampIntRange(rawPatch.focus.sounds.volume, 0, 100);
          }
          if (Object.keys(safeSounds).length > 0) safeFocus.sounds = safeSounds;
        }
        if (rawPatch.focus.pomodoro !== undefined) {
          if (!isPlainRecord(rawPatch.focus.pomodoro)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.pomodoro 必须为对象。', true) };
          }
          const pomodoroErr = rejectUnknownSettingsKeys(
            'focus.pomodoro',
            rawPatch.focus.pomodoro,
            new Set(['enabled', 'rounds', 'shortBreakMinutes', 'longBreakMinutes', 'sets', 'autoStartNext']),
          );
          if (pomodoroErr) return { ok: false, outcome: pomodoroErr };

          const safePomodoro: Record<string, unknown> = {};
          const rawPomodoro = rawPatch.focus.pomodoro;
          if (rawPomodoro.enabled !== undefined) {
            if (typeof rawPomodoro.enabled !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.pomodoro.enabled 必须为布尔值。', true) };
            }
            safePomodoro.enabled = rawPomodoro.enabled;
          }
          if (rawPomodoro.autoStartNext !== undefined) {
            if (typeof rawPomodoro.autoStartNext !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.pomodoro.autoStartNext 必须为布尔值。', true) };
            }
            safePomodoro.autoStartNext = rawPomodoro.autoStartNext;
          }
          const bounds: Record<string, [number, number]> = {
            rounds: [1, 12],
            shortBreakMinutes: [1, 60],
            longBreakMinutes: [0, 60],
            sets: [0, 12],
          };
          for (const [key, [min, max]] of Object.entries(bounds)) {
            const val = rawPomodoro[key];
            if (val !== undefined) {
              if (typeof val !== 'number' || !Number.isFinite(val)) {
                return { ok: false, outcome: blockedOutcome('invalid_args', `focus.pomodoro.${key} 必须为有效数字。`, true) };
              }
              safePomodoro[key] = clampIntRange(val, min, max);
            }
          }
          if (Object.keys(safePomodoro).length > 0) safeFocus.pomodoro = safePomodoro;
        }
        if (rawPatch.focus.display !== undefined) {
          if (!isPlainRecord(rawPatch.focus.display)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display 必须为对象。', true) };
          }
          const displayErr = rejectUnknownSettingsKeys(
            'focus.display',
            rawPatch.focus.display,
            new Set(['clockMode', 'clockHourCycle', 'showClockSeconds', 'fontFamily', 'timeSize']),
          );
          if (displayErr) return { ok: false, outcome: displayErr };

          const safeDisplay: Record<string, unknown> = {};
          const rawDisplay = rawPatch.focus.display;
          if (rawDisplay.clockMode !== undefined) {
            if (rawDisplay.clockMode !== 'timer' && rawDisplay.clockMode !== 'clock' && rawDisplay.clockMode !== 'both') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.clockMode 仅支持 timer / clock / both。', true) };
            }
            safeDisplay.clockMode = rawDisplay.clockMode;
          }
          if (rawDisplay.clockHourCycle !== undefined) {
            if (rawDisplay.clockHourCycle !== '24h' && rawDisplay.clockHourCycle !== '12h') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.clockHourCycle 仅支持 24h / 12h。', true) };
            }
            safeDisplay.clockHourCycle = rawDisplay.clockHourCycle;
          }
          if (rawDisplay.showClockSeconds !== undefined) {
            if (typeof rawDisplay.showClockSeconds !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.showClockSeconds 必须为布尔值。', true) };
            }
            safeDisplay.showClockSeconds = rawDisplay.showClockSeconds;
          }
          if (rawDisplay.fontFamily !== undefined) {
            if (typeof rawDisplay.fontFamily !== 'string') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.fontFamily 必须为字符串。', true) };
            }
            if (rawDisplay.fontFamily.length > 120) {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.fontFamily 最多 120 个字符。', true) };
            }
            let hasControlChar = false;
            for (let idx = 0; idx < rawDisplay.fontFamily.length; idx += 1) {
              const code = rawDisplay.fontFamily.charCodeAt(idx);
              if (code < 32 || code === 127) {
                hasControlChar = true;
                break;
              }
            }
            if (hasControlChar) {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.fontFamily 不能包含控制字符。', true) };
            }
            safeDisplay.fontFamily = rawDisplay.fontFamily;
          }
          if (rawDisplay.timeSize !== undefined) {
            if (rawDisplay.timeSize !== 'compact' && rawDisplay.timeSize !== 'normal' && rawDisplay.timeSize !== 'large') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'focus.display.timeSize 仅支持 compact / normal / large。', true) };
            }
            safeDisplay.timeSize = rawDisplay.timeSize;
          }
          if (Object.keys(safeDisplay).length > 0) safeFocus.display = safeDisplay;
        }
        if (Object.keys(safeFocus).length > 0) safePatch.focus = safeFocus;
      }

      if (rawPatch.notifications !== undefined) {
        if (!isPlainRecord(rawPatch.notifications)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications 必须为对象。', true) };
        }
        const notifErr = rejectUnknownSettingsKeys('notifications', rawPatch.notifications, new Set(['dailySummary', 'focusReminder']));
        if (notifErr) return { ok: false, outcome: notifErr };

        const safeNotifications: Record<string, unknown> = {};
        if (rawPatch.notifications.dailySummary !== undefined) {
          if (!isPlainRecord(rawPatch.notifications.dailySummary)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications.dailySummary 必须为对象。', true) };
          }
          const dsErr = rejectUnknownSettingsKeys('notifications.dailySummary', rawPatch.notifications.dailySummary, new Set(['enabled', 'time']));
          if (dsErr) return { ok: false, outcome: dsErr };

          const safeDailyNotif: Record<string, unknown> = {};
          if (rawPatch.notifications.dailySummary.enabled !== undefined) {
            if (typeof rawPatch.notifications.dailySummary.enabled !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications.dailySummary.enabled 必须为布尔值。', true) };
            }
            safeDailyNotif.enabled = rawPatch.notifications.dailySummary.enabled;
          }
          if (rawPatch.notifications.dailySummary.time !== undefined) {
            const normalizedTime = normalizeClockTime(rawPatch.notifications.dailySummary.time);
            if (!normalizedTime) {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications.dailySummary.time 必须为有效 HH:MM 时间。', true) };
            }
            safeDailyNotif.time = normalizedTime;
          }
          if (Object.keys(safeDailyNotif).length > 0) safeNotifications.dailySummary = safeDailyNotif;
        }
        if (rawPatch.notifications.focusReminder !== undefined) {
          if (!isPlainRecord(rawPatch.notifications.focusReminder)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications.focusReminder 必须为对象。', true) };
          }
          const frErr = rejectUnknownSettingsKeys('notifications.focusReminder', rawPatch.notifications.focusReminder, new Set(['enabled', 'interval']));
          if (frErr) return { ok: false, outcome: frErr };

          const safeReminder: Record<string, unknown> = {};
          if (rawPatch.notifications.focusReminder.enabled !== undefined) {
            if (typeof rawPatch.notifications.focusReminder.enabled !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications.focusReminder.enabled 必须为布尔值。', true) };
            }
            safeReminder.enabled = rawPatch.notifications.focusReminder.enabled;
          }
          if (rawPatch.notifications.focusReminder.interval !== undefined) {
            if (typeof rawPatch.notifications.focusReminder.interval !== 'number' || !Number.isFinite(rawPatch.notifications.focusReminder.interval)) {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'notifications.focusReminder.interval 必须为有效数字。', true) };
            }
            safeReminder.interval = clampIntRange(rawPatch.notifications.focusReminder.interval, 1, 480);
          }
          if (Object.keys(safeReminder).length > 0) safeNotifications.focusReminder = safeReminder;
        }
        if (Object.keys(safeNotifications).length > 0) safePatch.notifications = safeNotifications;
      }

      if (rawPatch.interface !== undefined) {
        if (!isPlainRecord(rawPatch.interface)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'interface 必须为对象。', true) };
        }
        const ifErr = rejectUnknownSettingsKeys(
          'interface',
          rawPatch.interface,
          new Set(['colorModePref', 'themeAccent', 'themeTimeAuto', 'showSplashScreen', 'buttonSfxEnabled', 'closeAction', 'uiZoomFactor']),
        );
        if (ifErr) return { ok: false, outcome: ifErr };

        const safeInterface: Record<string, unknown> = {};
        const rawIf = rawPatch.interface;
        if (rawIf.colorModePref !== undefined) {
          if (rawIf.colorModePref !== 'system' && rawIf.colorModePref !== 'light' && rawIf.colorModePref !== 'dark' && rawIf.colorModePref !== 'schedule') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.colorModePref 仅支持 system / light / dark / schedule。', true) };
          }
          safeInterface.colorModePref = rawIf.colorModePref;
        }
        if (rawIf.themeAccent !== undefined) {
          const validAccents = new Set(['emerald', 'sunrise', 'sunset', 'mist', 'sky', 'soil']);
          if (typeof rawIf.themeAccent !== 'string' || !validAccents.has(rawIf.themeAccent)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.themeAccent 值不受支持。', true) };
          }
          safeInterface.themeAccent = rawIf.themeAccent;
        }
        if (rawIf.themeTimeAuto !== undefined) {
          if (typeof rawIf.themeTimeAuto !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.themeTimeAuto 必须为布尔值。', true) };
          }
          safeInterface.themeTimeAuto = rawIf.themeTimeAuto;
        }
        if (rawIf.showSplashScreen !== undefined) {
          if (typeof rawIf.showSplashScreen !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.showSplashScreen 必须为布尔值。', true) };
          }
          safeInterface.showSplashScreen = rawIf.showSplashScreen;
        }
        if (rawIf.buttonSfxEnabled !== undefined) {
          if (typeof rawIf.buttonSfxEnabled !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.buttonSfxEnabled 必须为布尔值。', true) };
          }
          safeInterface.buttonSfxEnabled = rawIf.buttonSfxEnabled;
        }
        if (rawIf.closeAction !== undefined) {
          if (rawIf.closeAction !== 'ask' && rawIf.closeAction !== 'quit' && rawIf.closeAction !== 'tray') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.closeAction 仅支持 ask / quit / tray。', true) };
          }
          safeInterface.closeAction = rawIf.closeAction;
        }
        if (rawIf.uiZoomFactor !== undefined) {
          if (typeof rawIf.uiZoomFactor !== 'number' || !Number.isFinite(rawIf.uiZoomFactor)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'interface.uiZoomFactor 必须为有效数字。', true) };
          }
          safeInterface.uiZoomFactor = Math.min(2, Math.max(0.5, rawIf.uiZoomFactor));
        }
        if (Object.keys(safeInterface).length > 0) safePatch.interface = safeInterface;
      }

      if (rawPatch.diet !== undefined) {
        if (!isPlainRecord(rawPatch.diet)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'diet 必须为对象。', true) };
        }
        const dietErr = rejectUnknownSettingsKeys('diet', rawPatch.diet, new Set(['dailyWaterGoal']));
        if (dietErr) return { ok: false, outcome: dietErr };

        if (
          snapshot.settings?.ai?.allowWellnessWrites === false
          && !(isPlainRecord(rawPatch.ai) && rawPatch.ai.allowWellnessWrites === true)
        ) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'permission_denied',
              '当前已关闭「允许助手自动记录睡眠、饮食、饮水等健康数据」权限开关，暂禁止通过应用设置修改饮水目标；如需开启，请先征得用户确认并修改 ai.allowWellnessWrites。',
              false,
            ),
          };
        }

        if (rawPatch.diet.dailyWaterGoal !== undefined) {
          if (
            typeof rawPatch.diet.dailyWaterGoal !== 'number'
            || !Number.isFinite(rawPatch.diet.dailyWaterGoal)
            || rawPatch.diet.dailyWaterGoal < MIN_WATER_GOAL_ML
            || rawPatch.diet.dailyWaterGoal > MAX_WATER_GOAL_ML
          ) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `diet.dailyWaterGoal 必须为 ${MIN_WATER_GOAL_ML}..${MAX_WATER_GOAL_ML} 毫升之间的数字。`,
                true,
              ),
            };
          }
          safePatch.diet = { dailyWaterGoal: Math.round(rawPatch.diet.dailyWaterGoal) };
        }
      }

      if (rawPatch.dailySummary !== undefined) {
        if (!isPlainRecord(rawPatch.dailySummary)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'dailySummary 必须为对象。', true) };
        }
        const dailySummaryErr = rejectUnknownSettingsKeys('dailySummary', rawPatch.dailySummary, new Set(['sections']));
        if (dailySummaryErr) return { ok: false, outcome: dailySummaryErr };

        if (rawPatch.dailySummary.sections !== undefined) {
          if (!isPlainRecord(rawPatch.dailySummary.sections)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'dailySummary.sections 必须为对象。', true) };
          }
          const allowedSectionKeys = [
            'sleep', 'focus', 'diet', 'journal', 'tasks', 'projectProgress', 'habits', 'tomorrowTasks',
          ] as const;
          const sectionsErr = rejectUnknownSettingsKeys(
            'dailySummary.sections',
            rawPatch.dailySummary.sections,
            new Set<string>(allowedSectionKeys),
          );
          if (sectionsErr) return { ok: false, outcome: sectionsErr };

          const safeSections: Record<string, unknown> = {};
          for (const key of allowedSectionKeys) {
            const val = rawPatch.dailySummary.sections[key];
            if (val !== undefined) {
              if (typeof val !== 'boolean') {
                return { ok: false, outcome: blockedOutcome('invalid_args', `dailySummary.sections.${key} 必须为布尔值。`, true) };
              }
              safeSections[key] = val;
            }
          }
          if (Object.keys(safeSections).length > 0) {
            safePatch.dailySummary = { sections: safeSections };
          }
        }
      }

      if (rawPatch.ai !== undefined) {
        if (!isPlainRecord(rawPatch.ai)) {
          return { ok: false, outcome: blockedOutcome('invalid_args', 'ai 必须为对象。', true) };
        }
        const aiErr = rejectUnknownSettingsKeys(
          'ai',
          rawPatch.ai,
          new Set(['enableStreaming', 'allowWellnessWrites', 'replyLength', 'weeklyReflectionSchedule']),
        );
        if (aiErr) return { ok: false, outcome: aiErr };

        const safeAi: Record<string, unknown> = {};
        if (rawPatch.ai.enableStreaming !== undefined) {
          if (typeof rawPatch.ai.enableStreaming !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.enableStreaming 必须为布尔值。', true) };
          }
          safeAi.enableStreaming = rawPatch.ai.enableStreaming;
        }
        if (rawPatch.ai.allowWellnessWrites !== undefined) {
          if (typeof rawPatch.ai.allowWellnessWrites !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.allowWellnessWrites 必须为布尔值。', true) };
          }
          safeAi.allowWellnessWrites = rawPatch.ai.allowWellnessWrites;
        }
        if (rawPatch.ai.replyLength !== undefined) {
          if (rawPatch.ai.replyLength !== 'concise' && rawPatch.ai.replyLength !== 'balanced' && rawPatch.ai.replyLength !== 'detailed') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.replyLength 仅支持 concise / balanced / detailed。', true) };
          }
          safeAi.replyLength = rawPatch.ai.replyLength;
        }
        if (rawPatch.ai.weeklyReflectionSchedule !== undefined) {
          if (!isPlainRecord(rawPatch.ai.weeklyReflectionSchedule)) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.weeklyReflectionSchedule 必须为对象。', true) };
          }
          const wrsErr = rejectUnknownSettingsKeys(
            'ai.weeklyReflectionSchedule',
            rawPatch.ai.weeklyReflectionSchedule,
            new Set(['enabled', 'weekday', 'lastPromptedDate']),
          );
          if (wrsErr) return { ok: false, outcome: wrsErr };

          const safeWrs: Record<string, unknown> = {};
          const rawWrs = rawPatch.ai.weeklyReflectionSchedule;
          if (rawWrs.enabled !== undefined) {
            if (typeof rawWrs.enabled !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.weeklyReflectionSchedule.enabled 必须为布尔值。', true) };
            }
            safeWrs.enabled = rawWrs.enabled;
          }
          if (rawWrs.weekday !== undefined) {
            if (rawWrs.weekday !== 'monday' && rawWrs.weekday !== 'friday' && rawWrs.weekday !== 'saturday' && rawWrs.weekday !== 'sunday') {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.weeklyReflectionSchedule.weekday 仅支持 monday / friday / saturday / sunday。', true) };
            }
            safeWrs.weekday = rawWrs.weekday;
          }
          if (rawWrs.lastPromptedDate !== undefined) {
            if (rawWrs.lastPromptedDate !== null && !isValidIsoDate(rawWrs.lastPromptedDate)) {
              return { ok: false, outcome: blockedOutcome('invalid_args', 'ai.weeklyReflectionSchedule.lastPromptedDate 必须为 YYYY-MM-DD 或 null。', true) };
            }
            safeWrs.lastPromptedDate = typeof rawWrs.lastPromptedDate === 'string'
              ? rawWrs.lastPromptedDate.trim()
              : null;
          }
          if (Object.keys(safeWrs).length > 0) safeAi.weeklyReflectionSchedule = safeWrs;
        }
        if (Object.keys(safeAi).length > 0) safePatch.ai = safeAi;
      }

      if (Object.keys(safePatch).length === 0) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', '未包含受支持的公开设置字段。', true),
        };
      }

      const sectionNames = Object.keys(safePatch).map(
        (section) => PUBLIC_SETTINGS_SECTION_LABELS[section] ?? '应用设置',
      );
      const wellnessToggle =
        isPlainRecord(safePatch.ai) && typeof safePatch.ai.allowWellnessWrites === 'boolean'
          ? safePatch.ai.allowWellnessWrites
          : undefined;
      const isOnlyWellnessToggle =
        wellnessToggle !== undefined
        && Object.keys(safePatch).length === 1
        && Object.keys(safePatch.ai as Record<string, unknown>).length === 1;
      const planLabel = isOnlyWellnessToggle ? '更改健康数据写入权限' : '更新公开设置';
      const planSummary = isOnlyWellnessToggle
        ? `${wellnessToggle ? '开启' : '关闭'}「允许助手自动记录睡眠、饮食、饮水等健康数据」权限`
        : `更新公开应用设置（${sectionNames.join('、')}）`;
      const doneSummary = isOnlyWellnessToggle
        ? `已${wellnessToggle ? '开启' : '关闭'}「允许助手自动记录睡眠、饮食、饮水等健康数据」权限`
        : `已更新公开应用设置（${sectionNames.join('、')}）`;
      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: planLabel,
          summary: planSummary,
          mutate: (draft) => {
            const currentSettings = (draft.settings ?? {}) as Record<string, unknown>;
            const previousPatch: Record<string, unknown> = {};
            for (const [section, sectionValues] of Object.entries(safePatch)) {
              if (isPlainRecord(sectionValues)) {
                const currentSection = isPlainRecord(currentSettings[section])
                  ? (currentSettings[section] as Record<string, unknown>)
                  : {};
                const prevSection: Record<string, unknown> = {};
                for (const key of Object.keys(sectionValues)) {
                  prevSection[key] =
                    currentSection[key] === undefined
                      ? null
                      : structuredClone(currentSection[key]);
                }
                previousPatch[section] = prevSection;
              } else {
                previousPatch[section] =
                  currentSettings[section] === undefined
                    ? null
                    : structuredClone(currentSettings[section]);
              }
            }
            const merged = mergeSettingsPatch(draft.settings ?? {}, safePatch as AppSettingsPatch);
            draft.settings = merged;
            return {
              changedKeys: ['settings'],
              data: { updatedSections: Object.keys(safePatch), settings: projectPublicSettings(merged) },
              summary: doneSummary,
              undoToken: serializeTypedUndoToken({
                kind: 'patch-restore',
                domain: 'settings',
                previousPatch,
              }),
              mutatedCollections: ['settings'],
            };
          },
        },
      };
    },
  });

  const tierCGuardTools: AgentRegisteredTool[] = [
    createTierCGuardTool('records.hard_delete', '永久硬删除记录（Tier C 永久禁用）'),
    createTierCGuardTool('system.clear_all', '清空全库数据（Tier C 永久禁用）'),
    createTierCGuardTool('settings.api_key', '修改模型 API Key / 密钥配置（Tier C 永久禁用）'),
    createTierCGuardTool('settings.privacy', '修改隐私与数据外发开关（Tier C 永久禁用）'),
  ];

  return [settingsUpdatePublicTool, ...tierCGuardTools];
};
