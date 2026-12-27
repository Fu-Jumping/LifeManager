import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  mergeSettingsPatch,
  normalizeSettings,
} from '../shared/settings';
import { DEFAULT_FOCUS_LOCK_SETTINGS } from '../shared/focusLockTypes';
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot';
import type { AppSettingsPatch } from '../types';
import { saveSettings, updateUserSettings } from './settings';

describe('settings focus.lock desktop persistence (P0-1)', () => {
  const originalElectronAPI = (window as { electronAPI?: Window['electronAPI'] }).electronAPI;

  afterEach(() => {
    resetRawDbSnapshotForTests();
    if (originalElectronAPI === undefined) {
      delete (window as { electronAPI?: Window['electronAPI'] }).electronAPI;
    } else {
      (window as { electronAPI?: Window['electronAPI'] }).electronAPI = originalElectronAPI;
    }
    vi.restoreAllMocks();
  });

  const setupDesktopMockDb = (initialPatch?: AppSettingsPatch) => {
    let storedJson = JSON.stringify(mergeSettings(initialPatch));

    const dbRead = vi.fn(async () => ({
      settings: mergeSettings(JSON.parse(storedJson) as AppSettingsPatch),
    }));

    const dbUpdate = vi.fn(async (key: string, value: unknown) => {
      if (key === 'settings') {
        const current = mergeSettings(JSON.parse(storedJson) as AppSettingsPatch);
        const next = normalizeSettings(
          mergeSettingsPatch(current, value as AppSettingsPatch),
        ).settings;
        storedJson = JSON.stringify(next);
      }
      return {
        settings: mergeSettings(JSON.parse(storedJson) as AppSettingsPatch),
      };
    });

    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead,
      dbUpdate,
    };
    resetRawDbSnapshotForTests();

    return {
      dbRead,
      dbUpdate,
      readPersistedSettings: () => mergeSettings(JSON.parse(storedJson) as AppSettingsPatch),
    };
  };

  it('updateUserSettings({ focus: { lock: ... } }) 产出非空增量 patch 并真实落盘，不丢弃规则与阈值', async () => {
    const { dbUpdate, readPersistedSettings } = setupDesktopMockDb();

    const updated = await updateUserSettings({
      focus: {
        lock: {
          defaultMode: 'work-focus',
          emergencyUnlockMode: 'hold_5s',
          holdSeconds: 8,
          cooldownSeconds: 90,
          minReasonLength: 16,
          pauseDuringBreak: false,
          appListMode: 'whitelist',
          minimizeBlockedApp: false,
          appRules: [
            { id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true },
          ],
          siteListMode: 'blacklist',
          siteRules: [
            { id: 'site:bilibili.com', pattern: 'https://www.bilibili.com/', label: 'B 站', enabled: true },
          ],
          siteAllowExceptions: [
            { id: 'allow:bilibili.com/video/BV1xx', pattern: 'bilibili.com/video/BV1xx', enabled: true },
          ],
        },
      },
    });

    expect(dbUpdate).toHaveBeenCalledTimes(1);
    const [key, patch] = dbUpdate.mock.calls[0] as [string, AppSettingsPatch];
    expect(key).toBe('settings');
    expect(patch.focus?.lock).toBeDefined();
    expect(patch.focus?.lock).toEqual(expect.objectContaining({
      defaultMode: 'work-focus',
      emergencyUnlockMode: 'hold_5s',
      holdSeconds: 8,
      cooldownSeconds: 90,
      minReasonLength: 16,
      pauseDuringBreak: false,
      appListMode: 'whitelist',
      minimizeBlockedApp: false,
      appRules: [
        { id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true },
      ],
      siteRules: [
        { id: 'site:bilibili.com', pattern: 'bilibili.com', label: 'B 站', enabled: true },
      ],
      siteAllowExceptions: [
        { id: 'allow:bilibili.com/video/BV1xx', pattern: 'bilibili.com/video/BV1xx', enabled: true },
      ],
    }));

    expect(updated.settings.focus.lock?.defaultMode).toBe('work-focus');
    expect(readPersistedSettings().focus.lock).toEqual(expect.objectContaining({
      defaultMode: 'work-focus',
      emergencyUnlockMode: 'hold_5s',
      holdSeconds: 8,
      appListMode: 'whitelist',
      appRules: [
        { id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true },
      ],
      siteAllowExceptions: [
        { id: 'allow:bilibili.com/video/BV1xx', pattern: 'bilibili.com/video/BV1xx', enabled: true },
      ],
    }));

    // 增量修改单字段时保留已有规则不被覆盖
    await saveSettings({
      focus: {
        lock: {
          defaultMode: 'offscreen',
        },
      },
    });
    expect(dbUpdate).toHaveBeenCalledTimes(2);
    expect(dbUpdate.mock.calls[1][1]).toEqual({
      focus: {
        lock: {
          defaultMode: 'offscreen',
        },
      },
    });
    expect(readPersistedSettings().focus.lock?.defaultMode).toBe('offscreen');
    expect(readPersistedSettings().focus.lock?.appRules).toHaveLength(1);

    // 清空规则数组也能显式落盘
    await saveSettings({
      focus: {
        lock: {
          appRules: [],
        },
      },
    });
    expect(dbUpdate.mock.calls[2][1]).toEqual({
      focus: {
        lock: {
          appRules: [],
        },
      },
    });
    expect(readPersistedSettings().focus.lock?.appRules).toEqual([]);
  });

  it('恢复默认设置通过全量 diffSettingsPatch 正确重置 focus.lock 并深拷贝默认规则数组', async () => {
    const { dbUpdate, readPersistedSettings } = setupDesktopMockDb({
      focus: {
        lock: {
          defaultMode: 'offscreen',
          emergencyUnlockMode: 'hold_5s',
          holdSeconds: 10,
          pauseDuringBreak: false,
          appListMode: 'whitelist',
          appRules: [
            { id: 'app:qq', name: 'QQ.exe', label: 'QQ', enabled: true },
          ],
          siteRules: [
            { id: 'site:weibo.com', pattern: 'weibo.com', label: '微博', enabled: true },
          ],
        },
      },
    });

    const resetResult = await saveSettings({
      general: { ...DEFAULT_SETTINGS.general },
      companion: { ...DEFAULT_SETTINGS.companion },
      schedule: { ...DEFAULT_SETTINGS.schedule },
      focus: {
        ...DEFAULT_SETTINGS.focus,
        sounds: { ...DEFAULT_SETTINGS.focus.sounds },
        pomodoro: { ...DEFAULT_SETTINGS.focus.pomodoro },
        display: { ...DEFAULT_SETTINGS.focus.display },
      },
      notifications: {
        dailySummary: { ...DEFAULT_SETTINGS.notifications.dailySummary },
        focusReminder: { ...DEFAULT_SETTINGS.notifications.focusReminder },
      },
      interface: { ...DEFAULT_SETTINGS.interface },
      diet: { ...DEFAULT_SETTINGS.diet },
      dailySummary: {
        sections: { ...DEFAULT_SETTINGS.dailySummary.sections },
      },
    });

    expect(dbUpdate).toHaveBeenCalledTimes(1);
    const [, diffPatch] = dbUpdate.mock.calls[0] as [string, AppSettingsPatch];
    expect(diffPatch.focus?.lock).toEqual(expect.objectContaining({
      defaultMode: DEFAULT_FOCUS_LOCK_SETTINGS.defaultMode,
      emergencyUnlockMode: DEFAULT_FOCUS_LOCK_SETTINGS.emergencyUnlockMode,
      holdSeconds: DEFAULT_FOCUS_LOCK_SETTINGS.holdSeconds,
      pauseDuringBreak: DEFAULT_FOCUS_LOCK_SETTINGS.pauseDuringBreak,
      appListMode: DEFAULT_FOCUS_LOCK_SETTINGS.appListMode,
      appRules: [],
      siteRules: [],
    }));

    expect(readPersistedSettings().focus.lock).toEqual(DEFAULT_FOCUS_LOCK_SETTINGS);
    // 确认返回的规则数组不是 DEFAULT_SETTINGS.focus.lock 的共享引用
    expect(resetResult.settings.focus.lock?.appRules).not.toBe(DEFAULT_SETTINGS.focus.lock?.appRules);
    resetResult.settings.focus.lock?.appRules.push({
      id: 'app:mutated',
      name: 'Mutated.exe',
      enabled: true,
    });
    expect(DEFAULT_SETTINGS.focus.lock?.appRules).toEqual([]);
  });
});
