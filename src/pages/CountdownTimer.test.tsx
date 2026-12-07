import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CountdownTimer from './CountdownTimer';
import { getDB, updateDB } from '../services/db';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

describe('CountdownTimer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      countdowns: [],
      settings: {
        general: {},
        schedule: {},
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      },
    });
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  });

  // 决策 P-11：原型顶栏/空态主按钮为 DSButton primary（铁律 6 禁亮蓝胶囊），
  // 子页内新建入口收敛到空态创建按钮，断言改写为 lm-ds-btn--primary + 文字 + 加号图标。
  it('renders the create-countdown action as the paper primary button inside the empty state', async () => {
    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    const button = await screen.findByRole('button', { name: /新建重要日子/ });

    await waitFor(() => {
      expect(button.className).toContain('lm-ds-btn--primary');
      expect(button.textContent).toContain('新建重要日子');
      expect(button.querySelector('svg[data-figma-icon="plus"]')).not.toBeNull();
      expect(button.className).not.toContain('ant-btn-round');
    });
  });
});
