import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  FOCUS_LOCK_APP_PRESETS,
  SYSTEM_EXEMPT_PROCESS_NAMES,
  isSystemExemptProcess,
  normalizeFocusLockSettings,
  normalizeProcessIdentifier,
  normalizeSitePattern,
  shouldBlockDesktopApp,
  type FocusLockRecoveryNotice,
  type FocusLockUnlockChallenge,
  type FocusLockUnlockRequest,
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
        { id: '1', name: '"C:\\Program Files\\Tencent\\WeChat\\WeChat.exe"', label: '微信', enabled: true },
        { id: '2', name: 'wechat.exe', enabled: true },
        { id: '3', name: 'explorer.exe', enabled: true },
        { id: '4', name: 'LifeManager.exe', enabled: true },
        { id: '5', name: 'Taskmgr.exe', enabled: true },
        { id: '6', name: 'com.lifemanager.app', enabled: true },
        { id: '7', name: 'CredentialUIBroker.exe', enabled: true },
        { id: '8', name: 'com.apple.SecurityAgent', enabled: true },
      ],
      siteRules: [
        { id: 's1', pattern: 'https://www.Bilibili.com/ ', label: 'B 站', enabled: true },
        { id: 's2', pattern: 'bilibili.com', enabled: true },
        { id: 's3', pattern: 'bilibili.com|evil.com', enabled: true },
      ],
    });

    expect(normalized.defaultMode).toBe('work-focus');
    expect(normalized.emergencyUnlockMode).toBe('hold_5s');
    expect(normalized.cooldownSeconds).toBe(300);
    expect(normalized.minReasonLength).toBe(6);
    expect(normalized.holdSeconds).toBe(15);
    expect(normalized.gracePeriodSeconds).toBe(30);
    expect(normalized.appRules).toHaveLength(1);
    expect(normalized.appRules[0].name).toBe('C:\\Program Files\\Tencent\\WeChat\\WeChat.exe');
    expect(normalizeProcessIdentifier(normalized.appRules[0].name)).toBe('wechat');
    expect(normalized.siteRules).toHaveLength(1);
    expect(normalized.siteRules[0].pattern).toBe('bilibili.com');
  });

  it('removes generic electron exemption while exempting LifeManager and cross-platform OS interactive processes', () => {
    expect(SYSTEM_EXEMPT_PROCESS_NAMES.has('electron')).toBe(false);
    expect(isSystemExemptProcess('electron')).toBe(false);
    expect(isSystemExemptProcess('Electron.exe')).toBe(false);
    expect(isSystemExemptProcess('"/Applications/Electron.app"')).toBe(false);

    expect(isSystemExemptProcess('Qingzhu.exe')).toBe(true);
    expect(isSystemExemptProcess('青竹.exe')).toBe(true);
    expect(isSystemExemptProcess('cn.qingzhuapp.desktop')).toBe(true);
    expect(isSystemExemptProcess('CN.QINGZHUAPP.DESKTOP')).toBe(true);
    expect(isSystemExemptProcess('LifeManager.exe')).toBe(true);
    expect(isSystemExemptProcess('com.lifemanager.app')).toBe(true);
    expect(isSystemExemptProcess('COM.LIFEMANAGER.APP')).toBe(true);
    expect(isSystemExemptProcess('explorer.exe')).toBe(true);
    expect(isSystemExemptProcess('CredentialUIBroker.exe')).toBe(true);
    expect(isSystemExemptProcess('consent.exe')).toBe(true);
    expect(isSystemExemptProcess('PickerHost.exe')).toBe(true);
    expect(isSystemExemptProcess('ScreenClippingHost.exe')).toBe(true);
    expect(isSystemExemptProcess('SnippingTool.exe')).toBe(true);
    expect(isSystemExemptProcess('ShellHost.exe')).toBe(true);
    expect(isSystemExemptProcess('RuntimeBroker.exe')).toBe(true);
    expect(isSystemExemptProcess('smartscreen.exe')).toBe(true);
    expect(isSystemExemptProcess('conhost.exe')).toBe(true);
    expect(isSystemExemptProcess('OpenWith.exe')).toBe(true);
    expect(isSystemExemptProcess('com.apple.finder')).toBe(true);
    expect(isSystemExemptProcess('SecurityAgent')).toBe(true);
    expect(isSystemExemptProcess('com.apple.SecurityAgent')).toBe(true);
    expect(isSystemExemptProcess('ControlCenter')).toBe(true);
    expect(isSystemExemptProcess('com.apple.controlcenter')).toBe(true);
    expect(isSystemExemptProcess('NotificationCenter')).toBe(true);
    expect(isSystemExemptProcess('com.apple.notificationcenterui')).toBe(true);
    expect(isSystemExemptProcess('CoreAuthA')).toBe(true);
    expect(isSystemExemptProcess('com.apple.CoreAuthA')).toBe(true);
    expect(isSystemExemptProcess('SystemUIServer')).toBe(true);
    expect(isSystemExemptProcess('com.apple.systemuiserver')).toBe(true);
    expect(isSystemExemptProcess('UserNotificationCenter')).toBe(true);
    expect(isSystemExemptProcess('com.apple.UserNotificationCenter')).toBe(true);
    expect(isSystemExemptProcess('screencaptureui')).toBe(true);
    expect(isSystemExemptProcess('com.apple.screencaptureui')).toBe(true);
    expect(isSystemExemptProcess('CoreServicesUIAgent')).toBe(true);
    expect(isSystemExemptProcess('com.apple.coreservices.uiagent')).toBe(true);
    expect(isSystemExemptProcess('SearchUI.exe')).toBe(true);

    const whitelistSettings = {
      appListMode: 'whitelist' as const,
      appRules: [{ id: 'code', name: 'Code.exe', enabled: true }],
    };

    expect(shouldBlockDesktopApp('Qingzhu.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('cn.qingzhuapp.desktop', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('LifeManager.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('com.lifemanager.app', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('explorer.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('CredentialUIBroker.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('com.apple.controlcenter', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('Code.exe', whitelistSettings)).toBe(false);
    expect(shouldBlockDesktopApp('WeChat.exe', whitelistSettings)).toBe(true);
    expect(shouldBlockDesktopApp('Electron.exe', whitelistSettings)).toBe(true);
  });

  it('normalizes quoted paths, .exe, and .app suffixes without breaking reverse-DNS bundle IDs', () => {
    expect(normalizeProcessIdentifier('"C:\\Program Files\\Tencent\\WeChat\\WeChat.exe"')).toBe('wechat');
    expect(normalizeProcessIdentifier("'C:\\Program Files\\Steam\\steam.exe'")).toBe('steam');
    expect(normalizeProcessIdentifier('WeChat.app')).toBe('wechat');
    expect(normalizeProcessIdentifier('"/Applications/WeChat.app"')).toBe('wechat');
    expect(normalizeProcessIdentifier('"/Applications/WeChat.app/"')).toBe('wechat');
    expect(normalizeProcessIdentifier('"/Applications/Visual Studio Code.app"')).toBe('visual studio code');
    expect(normalizeProcessIdentifier('com.lifemanager.app')).toBe('com.lifemanager.app');
    expect(normalizeProcessIdentifier('com.apple.SecurityAgent')).toBe('com.apple.securityagent');
    expect(normalizeProcessIdentifier('""')).toBe('');
    expect(normalizeProcessIdentifier('.exe')).toBe('');
    expect(normalizeProcessIdentifier('.app')).toBe('');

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
    expect(shouldBlockDesktopApp('"/Applications/WeChat.app"', settings)).toBe(true);
    expect(shouldBlockDesktopApp('steam.exe', settings)).toBe(false);
    expect(shouldBlockDesktopApp('Code.exe', settings)).toBe(false);
    expect(FOCUS_LOCK_APP_PRESETS.some((item) => item.name === 'Weixin.exe')).toBe(true);
    expect(FOCUS_LOCK_APP_PRESETS.some((item) => item.name === 'WeChat.exe')).toBe(true);
  });

  it('preserves query parameters and path case in normalizeSitePattern while rejecting illegal DNR characters', () => {
    expect(normalizeSitePattern('  https://WWW.Bilibili.com/video/BV1xx/  ')).toBe('bilibili.com/video/BV1xx');
    expect(normalizeSitePattern('https://www.YouTube.com/watch?v=AbCdEf#t=42s')).toBe('youtube.com/watch?v=AbCdEf');
    expect(normalizeSitePattern('https://www.YouTube.com/watch/?v=AbCdEf&list=PL123')).toBe('youtube.com/watch?v=AbCdEf&list=PL123');
    expect(normalizeSitePattern('https://www.Example.com/?tab=Study')).toBe('example.com/?tab=Study');
    expect(normalizeSitePattern('Example.COM?tab=Study')).toBe('example.com/?tab=Study');
    expect(normalizeSitePattern('https://bilibili.com/video/BV1xx?')).toBe('bilibili.com/video/BV1xx');
    expect(normalizeSitePattern('https://zh.wikipedia.org/wiki/番茄工作法/')).toBe('zh.wikipedia.org/wiki/番茄工作法');

    // Reject illegal DNR reserved chars, internal whitespace, control chars, or empty host
    expect(normalizeSitePattern('bilibili.com|evil.com')).toBe('');
    expect(normalizeSitePattern('||bilibili.com^')).toBe('');
    expect(normalizeSitePattern('bilibili.com^')).toBe('');
    expect(normalizeSitePattern('bilibili.com/*')).toBe('');
    expect(normalizeSitePattern('bilibili.com /video/BV1xx')).toBe('');
    expect(normalizeSitePattern('bilibili.com/video\nfoo')).toBe('');
    expect(normalizeSitePattern('bilibili.com/video\u0000foo')).toBe('');
    expect(normalizeSitePattern('https://')).toBe('');
    expect(normalizeSitePattern('https://www.')).toBe('');
    expect(normalizeSitePattern('/only-path')).toBe('');
    expect(normalizeSitePattern('?v=AbCdEf')).toBe('');

    // LM-011: preserve www.com (with optional port) while rejecting bare TLDs and empty labels
    expect(normalizeSitePattern('www.com')).toBe('www.com');
    expect(normalizeSitePattern('https://www.com:8080/a/')).toBe('www.com:8080/a');
    expect(normalizeSitePattern('https://WWW.Bilibili.com:443/')).toBe('bilibili.com:443');
    expect(normalizeSitePattern('com')).toBe('');
    expect(normalizeSitePattern('cn')).toBe('');
    expect(normalizeSitePattern('org')).toBe('');
    expect(normalizeSitePattern('a..b.com')).toBe('');
    expect(normalizeSitePattern('localhost:5173')).toBe('localhost:5173');
    expect(normalizeSitePattern('127.0.0.1:4190')).toBe('127.0.0.1:4190');
    expect(normalizeSitePattern('[::1]:5173')).toBe('[::1]:5173');
    expect(normalizeSitePattern('例子.测试')).toBe('例子.测试');

    // Reject out-of-range or non-canonical ports while keeping 1..65535
    expect(normalizeSitePattern('example.com:1')).toBe('example.com:1');
    expect(normalizeSitePattern('example.com:65535')).toBe('example.com:65535');
    expect(normalizeSitePattern('example.com:0')).toBe('');
    expect(normalizeSitePattern('example.com:0080')).toBe('');
    expect(normalizeSitePattern('example.com:65536')).toBe('');
    expect(normalizeSitePattern('example.com:99999')).toBe('');
    expect(normalizeSitePattern('[::1]:0')).toBe('');
    expect(normalizeSitePattern('[::1]:99999')).toBe('');

    // Reject invalid IPv4 octets, malformed numeric hostnames, / invalid IPv6 literals and canonicalize valid IPv6
    expect(normalizeSitePattern('999.999.999.999')).toBe('');
    expect(normalizeSitePattern('256.0.0.1')).toBe('');
    expect(normalizeSitePattern('01.02.03.04')).toBe('');
    expect(normalizeSitePattern('127.0.0.1000')).toBe('');
    expect(normalizeSitePattern('192.168.1.9999')).toBe('');
    expect(normalizeSitePattern('1.2')).toBe('');
    expect(normalizeSitePattern('1.2.3.4.5')).toBe('');
    expect(normalizeSitePattern('[not-ipv6]')).toBe('');
    expect(normalizeSitePattern('[2001:0db8::1]:8443/app')).toBe('[2001:db8::1]:8443/app');
    expect(normalizeSitePattern('user@evil.com')).toBe('');
    expect(normalizeSitePattern('evil.com@good.com')).toBe('');
    expect(normalizeSitePattern('foo\\bar.com')).toBe('');
  });

  it('deduplicates site rules case-insensitively on host while preserving distinct path/query casing', () => {
    const normalized = normalizeFocusLockSettings({
      siteRules: [
        { id: '1', pattern: 'https://WWW.Bilibili.com/video/BV1Ab/', enabled: true },
        { id: '2', pattern: 'bilibili.com/video/BV1Ab', enabled: true },
        { id: '3', pattern: 'bilibili.com/video/bv1ab', enabled: true },
        { id: '4', pattern: 'bilibili.com|evil.com', enabled: true },
      ],
      siteAllowExceptions: [
        { id: 'e1', pattern: 'https://www.YouTube.com/watch?v=AbCdEf', enabled: true },
        { id: 'e2', pattern: 'youtube.com/watch?v=AbCdEf', enabled: true },
        { id: 'e3', pattern: 'youtube.com/watch?v=XyZ999', enabled: true },
      ],
    });

    expect(normalized.siteRules.map((item) => item.pattern)).toEqual([
      'bilibili.com/video/BV1Ab',
      'bilibili.com/video/bv1ab',
    ]);
    expect(normalized.siteAllowExceptions.map((item) => item.pattern)).toEqual([
      'youtube.com/watch?v=AbCdEf',
      'youtube.com/watch?v=XyZ999',
    ]);
  });

  it('exports challenge-based unlock and recovery notice contract shapes', () => {
    const challenge: FocusLockUnlockChallenge = {
      challengeId: 'chg-1',
      method: 'cooldown_reason',
      issuedAtMs: 1_700_000_000_000,
      requiredDurationMs: 60_000,
      minReasonLength: 12,
    };
    const request: FocusLockUnlockRequest = {
      method: 'cooldown_reason',
      challengeId: challenge.challengeId,
      reason: '需要临时处理紧急线上故障',
      stopFocusAfterUnlock: true,
      saveFocus: true,
    };
    const notice: FocusLockRecoveryNotice = {
      selectionLabel: '完成算法作业',
      focusedMinutes: 18,
      recoveredAtIso: '2026-12-27T10:00:00.000Z',
    };

    expect(request.challengeId).toBe('chg-1');
    expect('waitedMs' in request).toBe(false);
    expect('heldMs' in request).toBe(false);
    expect(notice.focusedMinutes).toBe(18);
  });
});
