import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RecycleBinModal from './RecycleBinModal';

const {
  restoreDeletedTaskMock,
  permanentlyDeleteTaskMock,
  clearDeletedTasksMock,
  messageSuccessMock,
  messageErrorMock,
} = vi.hoisted(() => ({
  restoreDeletedTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  permanentlyDeleteTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  clearDeletedTasksMock: vi.fn(async () => ({ changed: true, tasks: [], removedCount: 1 })),
  messageSuccessMock: vi.fn(),
  messageErrorMock: vi.fn(),
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  return {
    ...actual,
    message: {
      ...actual.message,
      success: messageSuccessMock,
      error: messageErrorMock,
    },
  };
});

vi.mock('../commands/tasks', () => ({
  restoreDeletedTask: restoreDeletedTaskMock,
  permanentlyDeleteTask: permanentlyDeleteTaskMock,
  clearDeletedTasks: clearDeletedTasksMock,
}));

vi.mock('../services/db', () => ({
  getDB: vi.fn(async () => ({
    tasks: [
      {
        id: 'deleted-task',
        title: 'Deleted task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
        deletedAt: '2026-03-23T10:00:00.000Z',
      },
    ],
  })),
}));

describe('RecycleBinModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('restores a task through task command', async () => {
    render(
      <RecycleBinModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByTestId('recycle-bin-restore-deleted-task'));

    await waitFor(() => {
      expect(restoreDeletedTaskMock).toHaveBeenCalledWith('deleted-task');
    });
  });

  it('permanently deletes a task through task command', async () => {
    render(
      <RecycleBinModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByTestId('recycle-bin-delete-deleted-task'));
    fireEvent.click(await screen.findByRole('button', { name: /确\s*定|ok/i }));

    await waitFor(() => {
      expect(permanentlyDeleteTaskMock).toHaveBeenCalledWith('deleted-task');
    });
  });

  it('clears deleted tasks through task command', async () => {
    render(
      <RecycleBinModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByTestId('recycle-bin-clear-all'));
    fireEvent.click(await screen.findByRole('button', { name: /确\s*定|ok/i }));

    await waitFor(() => {
      expect(clearDeletedTasksMock).toHaveBeenCalled();
    });
  });
});
