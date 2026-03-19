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

  it('renders the create-countdown button as a pill button', async () => {
    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    const button = await screen.findByRole('button', { name: /新建倒计时/ });

    await waitFor(() => {
      expect(button.className).toContain('ant-btn-round');
    });
  });
});
