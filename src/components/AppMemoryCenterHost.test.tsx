import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchDBUpdated } from '../services/dbEvents';
import type { AppSettings } from '../types';

const { readSettingsSnapshotMock } = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn<() => Promise<AppSettings>>(),
}));

vi.mock('../services/settingsSnapshot', () => ({
  readSettingsSnapshot: () => readSettingsSnapshotMock(),
}));

vi.mock('../pages/AIAssistant/hooks/useAIMemoryCenter', () => ({
  useAIMemoryCenter: () => ({
    memorySnapshot: null,
    memoryLoading: false,
    refreshMemory: vi.fn(),
    consolidateMemory: vi.fn(),
    consolidatingMemory: false,
    resolveProfileProposal: vi.fn(),
    upsertProfileField: vi.fn(),
    setProfileLock: vi.fn(),
    updateMemoryItem: vi.fn(),
    softForgetMemoryItem: vi.fn(),
    restoreMemoryItem: vi.fn(),
  }),
}));

vi.mock('./AIAssistant/MemoryCenterModal', () => ({
  MemoryCenterModal: ({ dayStartHour }: { dayStartHour?: number }) => (
    <div data-testid="mock-memory-center-modal" data-day-start-hour={String(dayStartHour ?? 0)} />
  ),
}));

import AppMemoryCenterHost from './AppMemoryCenterHost';

describe('AppMemoryCenterHost', () => {
  beforeEach(() => {
    readSettingsSnapshotMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores stale out-of-order readSettingsSnapshot resolutions when a newer DB_UPDATED_EVENT read finishes first', async () => {
    let resolveFirst!: (settings: AppSettings) => void;
    let resolveSecond!: (settings: AppSettings) => void;

    readSettingsSnapshotMock
      .mockImplementationOnce(
        () => new Promise<AppSettings>((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockImplementationOnce(
        () => new Promise<AppSettings>((resolve) => {
          resolveSecond = resolve;
        }),
      );

    render(<AppMemoryCenterHost open onClose={vi.fn()} />);
    expect(readSettingsSnapshotMock).toHaveBeenCalledTimes(1);

    // Settings update triggers a newer snapshot read before the initial read finishes
    act(() => {
      dispatchDBUpdated('settings', {} as AppSettings);
    });
    expect(readSettingsSnapshotMock).toHaveBeenCalledTimes(2);

    // Newer read resolves first with dayStartHour = 4
    await act(async () => {
      resolveSecond({ schedule: { dayStartHour: 4 } } as AppSettings);
      await Promise.resolve();
    });
    expect(screen.getByTestId('mock-memory-center-modal')).toHaveAttribute('data-day-start-hour', '4');

    // Older initial read resolves later with stale dayStartHour = 1 -> must NOT overwrite 4
    await act(async () => {
      resolveFirst({ schedule: { dayStartHour: 1 } } as AppSettings);
      await Promise.resolve();
    });
    expect(screen.getByTestId('mock-memory-center-modal')).toHaveAttribute('data-day-start-hour', '4');
  });
});
