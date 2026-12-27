import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  isSystemExemptProcess,
  normalizeFocusLockSettings,
  normalizeProcessIdentifier,
  shouldBlockDesktopApp,
} from './focusLockTypes';

describe('focusLockTypes', () => {
  it('clamps numeric bounds and drops system-exempt processes from appRules', () => {
    const normalized = normalizeFocusLockSettings({
      defaultMode: 'work-focus',
      emergencyUnlockMode: 'hold_5s',
      cooldownSeconds: 9999,
      minReasonLength: 1,
      holdSeconds: 99,
      gracePeriodSeconds: 5,
      appListMode: 'blacklist',
      appRules: [
        { id: '1', name: 'C:\\Program Files\\Tencent\\WeChat\\WeChat.exe', label: '微信', enabled: true },
        { id: '2', name: 'wechat.exe', enabled: true },
        { id: '3', name: 'explorer.exe', enabled: true },
        { id: '4', name: 'LifeManager.exe', enabled: true },
        { id: '5', name: 'Taskmgr.exe', enabled: true },
      ],
      siteRules: [
        { id: 's1', pattern: 'https://www.Bilibili.com/ ', label: 'B 站', enabled: true },
        { id: 's2', pattern: 'bilibili.com', enabled: true },
      ],
    });

    expect(normalized.defaultMode).toBe('work-focus');
    expect(normalized.emergencyUnlockMode).toBe('hold_5s');
    expect(normalized.cooldownSeconds).toBe(300);
    expect(normalized.minReasonLength).toBe(6);
    expect(normalized.holdSeconds).toBe(15);
    expect(normalized.gracePeriodSeconds).toBe(30);
    expect(normalized.appRules).toHaveLength(1);
    expect(normalizeProcessIdentifier(normalized.appRules[0].name)).toBe('wechat');
    expect(normalized.siteRules).toHaveLength(1);
    expect(normalized.siteRules[0].pattern).toBe('bilibili.com');
  });

  it('always exempts LifeManager and core OS shell processes in both blacklist and whitelist modes', () => {
    expect(isSystemExemptProcess('LifeManager.exe')).toBe(true);
    expect(isSystemExemptProcess('explorer.exe')).toBe(true);
    expect(isSystemExemptProcess('com.apple.finder')).toBe(true);

    const whitelistSettings = {
      appListMode: 'whitelist' as const,
      appRules: [{ id: 'code', name: 'Code.exe', enabled: true }],
    };

    expect(shouldBlockDesktopApp('LifeManager.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('explorer.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('Code.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('WeChat.exe', whitelistSettings)).toBe(true);
  });

  it('matches blacklist rules case-insensitively with or without .exe suffix and ignores disabled rules', () => {
    const settings = {
      ...DEFAULT_FOCUS_LOCK_SETTINGS,
      appListMode: 'blacklist' as const,
      appRules: [
        { id: 'w', name: 'WeChat.exe', enabled: true },
        { id: 's', name: 'steam.exe', enabled: false },
      ],
    };

    expect(shouldBlockDesktopApp('wechat', settings)).toBe(true);
    expect(shouldBlockDesktopApp('C:\\Apps\\WECHAT.EXE', settings)).toBe(true);
    expect(shouldBlockDesktopApp('steam.exe', settings)).toBe(false);
    expect(shouldBlockDesktopApp('Code.exe', settings)).toBe(false);
  });
});
