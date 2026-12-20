import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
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
      <AntdApp>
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
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /保\s*存/ }));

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

  it('defaults new semesters to 16 weeks and aligns startDate to startOfWeek and dayStartHour', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 4, 2, 0)); // 周一 02:00 -> dayStartHour=4 时逻辑日期为 2026-05-03（周日）
    try {
      render(
        <AntdApp>
          <SemesterConfigModal
            visible
            startOfWeek={1}
            dayStartHour={4}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      expect(await screen.findByRole('spinbutton')).toHaveValue('16');
      fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
      await waitFor(() => {
        expect(saveSemesterConfigMock).toHaveBeenCalledWith(
          expect.objectContaining({
            startDate: '2026-04-27',
            totalWeeks: 16,
          }),
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('CAL-13: does not show global save error when form validation fails', async () => {
    render(
      <AntdApp>
        <SemesterConfigModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    const nameInput = await screen.findByDisplayValue('2025-2026 第一学期');
    fireEvent.change(nameInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(nameInput).toHaveAttribute('aria-invalid', 'true');
      expect(nameInput.closest('.ant-form-item')).toHaveClass('ant-form-item-has-error');
    });
    expect(await screen.findByText('请输入学期名称')).toBeInTheDocument();
    expect(saveSemesterConfigMock).not.toHaveBeenCalled();
    expect(document.querySelector('.ant-message-error')).toBeNull();
  });
});
