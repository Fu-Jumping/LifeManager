import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import type { AppSettings, AppSettingsPatch } from '../../types';
import { FocusLockSettingsGroup } from './FocusLockSettingsGroup';
import type { SettingsSearchMatchState } from './settingsSearch';

const alwaysMatchSearch: SettingsSearchMatchState = {
  query: '',
  isSearching: false,
  matchingTabs: new Set(['focus']),
  matchesTab: () => true,
  matchesGroup: () => true,
  matchesItem: () => true,
};

const buildSettings = (lockOverrides: Partial<NonNullable<AppSettings['focus']['lock']>> = {}): AppSettings => ({
  ...DEFAULT_SETTINGS,
  focus: {
    ...DEFAULT_SETTINGS.focus,
    lock: {
      ...DEFAULT_SETTINGS.focus.lock!,
      ...lockOverrides,
    },
  },
});

describe('FocusLockSettingsGroup', () => {
  it('支持切换黑/白名单、添加删除软件与网站规则以及学习例外路径，并拒绝系统关键进程', () => {
    const committed: AppSettingsPatch[] = [];
    const onCommit = vi.fn((patch: AppSettingsPatch | null) => {
      if (patch) committed.push(patch);
    });

    const { rerender } = render(
      <FocusLockSettingsGroup
        settings={buildSettings()}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    // 1. 尝试添加系统关键进程 explorer.exe -> 被拒绝并提示
    fireEvent.change(screen.getByTestId('focus-lock-app-input'), {
      target: { value: 'explorer.exe' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(screen.getByTestId('focus-lock-feedback').textContent).toContain('不允许拦截');
    expect(onCommit).not.toHaveBeenCalled();

    // 2. 添加普通软件规则 WeChat.exe -> 提交
    fireEvent.change(screen.getByTestId('focus-lock-app-input'), {
      target: { value: 'WeChat.exe' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(committed.at(-1)?.focus?.lock?.appRules).toEqual([
      expect.objectContaining({ name: 'WeChat.exe', enabled: true }),
    ]);

    // 3. 添加网站规则与学习例外路径
    fireEvent.change(screen.getByTestId('focus-lock-site-input'), {
      target: { value: 'https://www.bilibili.com/' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-site-add-btn'));
    expect(committed.at(-1)?.focus?.lock?.siteRules).toEqual([
      expect.objectContaining({ pattern: 'bilibili.com', enabled: true }),
    ]);

    fireEvent.change(screen.getByTestId('focus-lock-exception-input'), {
      target: { value: 'bilibili.com/video/BV1xx' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-exception-add-btn'));
    expect(committed.at(-1)?.focus?.lock?.siteAllowExceptions).toEqual([
      expect.objectContaining({ pattern: 'bilibili.com/video/bv1xx', enabled: true }),
    ]);

    // 4. 切换紧急解锁方式到轻门槛（长按 5s）
    fireEvent.click(screen.getByText('轻门槛（长按 5s）'));
    expect(committed.at(-1)?.focus?.lock?.emergencyUnlockMode).toBe('hold_5s');

    // 5. 切换桌面软件名单模式为白名单
    fireEvent.click(screen.getAllByText('白名单（仅放行以下）')[0]);
    expect(committed.at(-1)?.focus?.lock?.appListMode).toBe('whitelist');

    // 6. 渲染已有规则后删除
    rerender(
      <FocusLockSettingsGroup
        settings={buildSettings({
          appRules: [{ id: 'app:wechat.exe', name: 'WeChat.exe', label: '微信', enabled: true }],
          siteRules: [{ id: 'site:bilibili.com', pattern: 'bilibili.com', label: 'B 站', enabled: true }],
        })}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    fireEvent.click(screen.getByLabelText('删除软件规则 微信'));
    expect(committed.at(-1)?.focus?.lock?.appRules).toEqual([]);
  });
});
