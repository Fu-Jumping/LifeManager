import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => ({
    settings: {
      general: {},
      schedule: {},
      focus: {},
      notifications: {},
      interface: {},
      diet: {},
    },
  })),
}));

describe('TaskDatePicker lightweight date formatting bootstrap', () => {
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

    const { default: TaskDatePicker } = await import('./TaskDatePicker');

    await act(async () => {
      render(<TaskDatePicker onChange={() => undefined} />);
    });

    expect(screen.getByRole('button', { name: /今\s*天/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /明\s*天/ })).toBeInTheDocument();
  });
});
