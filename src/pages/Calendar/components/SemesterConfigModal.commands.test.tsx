import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SemesterConfigModal from './SemesterConfigModal';
import { updateDB } from '../../../services/db';

const { saveSemesterConfigMock } = vi.hoisted(() => ({
  saveSemesterConfigMock: vi.fn(async () => ({
    created: false,
    semester: {
      id: 'semester-1',
      name: '2025-2026 First',
      startDate: '2025-09-01',
      totalWeeks: 20,
      isCurrent: true,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2026-04-16T08:00:00.000Z',
      deletedAt: null,
    },
    semesters: [],
  })),
}));

vi.mock('../../../commands/calendar', () => ({
  saveSemesterConfig: saveSemesterConfigMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

describe('SemesterConfigModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('saves semester config through calendar command instead of direct db write', async () => {
    render(
      <SemesterConfigModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
        currentSemester={{
          id: 'semester-1',
          name: '2025-2026 First',
          startDate: '2025-09-01',
          totalWeeks: 20,
          isCurrent: true,
          createdAt: '2025-09-01T00:00:00.000Z',
          updatedAt: '2025-09-01T00:00:00.000Z',
          deletedAt: null,
        }}
      />,
    );

    await waitFor(() => {
      expect(
        document.querySelector('.ant-modal-footer .ant-btn-primary'),
      ).not.toBeNull();
    });
    fireEvent.click(
      document.querySelector(
        '.ant-modal-footer .ant-btn-primary',
      ) as HTMLButtonElement,
    );

    await waitFor(() => {
      expect(saveSemesterConfigMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'semester-1',
          name: '2025-2026 First',
          startDate: '2025-09-01',
          totalWeeks: 20,
        }),
      );
    });
    expect(updateDB).not.toHaveBeenCalled();
  });

  it('defaults new semesters to 16 weeks', async () => {
    render(
      <SemesterConfigModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    expect(await screen.findByRole('spinbutton')).toHaveValue('16');
  });
});
