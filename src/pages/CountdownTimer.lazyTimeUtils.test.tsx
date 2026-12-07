import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => ({
    countdowns: [],
    settings: {
      general: {},
      schedule: {},
      focus: {},
      notifications: {},
      interface: {},
      diet: {},
    },
  })),
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
}));

describe('CountdownTimer lightweight date formatting bootstrap', () => {
  afterEach(() => {
    vi.doUnmock('../utils/timeUtils');
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing the full timeUtils module during initial render', async () => {
    vi.doMock('../utils/timeUtils', () => {
      throw new Error('timeUtils should not be imported during initial render');
    });

    const { default: CountdownTimer } = await import('./CountdownTimer');

    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    expect(
      await screen.findByRole('button', { name: /新建重要日子/ }),
    ).toBeInTheDocument();
  });
});
