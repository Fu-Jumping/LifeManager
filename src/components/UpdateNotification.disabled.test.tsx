import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import UpdateNotification from './UpdateNotification';

describe('UpdateNotification 更新禁用', () => {
  it('更新功能关闭时不注册任何更新事件监听', () => {
    const api = {
      onUpdateAvailable: vi.fn(() => vi.fn()),
      onUpdateDownloaded: vi.fn(() => vi.fn()),
      onUpdateError: vi.fn(() => vi.fn()),
      quitAndInstall: vi.fn(),
    };

    (window as any).electronAPI = api;

    render(<UpdateNotification />);

    expect(api.onUpdateAvailable).not.toHaveBeenCalled();
    expect(api.onUpdateDownloaded).not.toHaveBeenCalled();
    expect(api.onUpdateError).not.toHaveBeenCalled();
  });
});

