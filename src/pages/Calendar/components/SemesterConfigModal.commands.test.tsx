import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SemesterConfigModal from './SemesterConfigModal';
import { updateDB } from '../../../services/db';

const { saveSemesterConfigMock, setCurrentSemesterMock, softDeleteSemesterMock } = vi.hoisted(() => ({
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
  setCurrentSemesterMock: vi.fn<(semesterId: string) => Promise<{ changed: boolean; semester: Record<string, unknown>; semesters: Array<Record<string, unknown>> }>>(async (semesterId: string) => ({
    changed: true,
    semester: { id: semesterId, isCurrent: true },
    semesters: [],
  })),
  softDeleteSemesterMock: vi.fn<(semesterId: string) => Promise<{ changed: boolean; semester: Record<string, unknown>; semesters: Array<Record<string, unknown>> }>>(async (semesterId: string) => ({
    changed: true,
    semester: { id: semesterId, deletedAt: '2026-04-16T08:00:00.000Z' },
    semesters: [],
  })),
}));

vi.mock('../../../commands/calendar', () => ({
  saveSemesterConfig: saveSemesterConfigMock,
  setCurrentSemester: setCurrentSemesterMock,
  softDeleteSemester: softDeleteSemesterMock,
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
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-10-15T10:00:00'));
    try {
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
    } finally {
      vi.useRealTimers();
    }
  });

  it('T09-02: supports listing, creating, switching, soft-deleting multiple semesters and rejecting overlapping ranges', async () => {
    const sem1 = {
      id: 'sem-1',
      name: '2025 秋',
      startDate: '2025-09-01',
      totalWeeks: 18,
      isCurrent: false,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const sem2 = {
      id: 'sem-2',
      name: '2026 春',
      startDate: '2026-02-23',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
      deletedAt: null,
    };
    const onSemestersChanged = vi.fn();

    render(
      <AntdApp>
        <SemesterConfigModal
          visible
          semesters={[sem1, sem2]}
          currentSemester={sem2}
          viewedSemester={sem1}
          onSemestersChanged={onSemestersChanged}
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    expect(await screen.findByTestId('semester-row-sem-1')).toBeInTheDocument();
    expect(screen.getByTestId('semester-row-sem-2')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2025 秋')).toBeInTheDocument();

    // 切换当前学期
    setCurrentSemesterMock.mockResolvedValueOnce({
      changed: true,
      semester: { ...sem1, isCurrent: true },
      semesters: [
        { ...sem1, isCurrent: true },
        { ...sem2, isCurrent: false },
      ],
    });
    fireEvent.click(screen.getByTestId('semester-set-current-sem-1'));
    await waitFor(() => {
      expect(setCurrentSemesterMock).toHaveBeenCalledWith('sem-1');
    });
    expect(onSemestersChanged).toHaveBeenCalled();

    // 软删除旧学期
    softDeleteSemesterMock.mockResolvedValueOnce({
      changed: true,
      semester: { ...sem1, deletedAt: '2026-04-16T08:00:00.000Z' },
      semesters: [{ ...sem2, isCurrent: true }],
    });
    fireEvent.click(screen.getByTestId('semester-delete-sem-1'));
    await waitFor(() => {
      expect(document.body.querySelector('.ant-popconfirm-buttons .ant-btn-primary')).not.toBeNull();
    });
    const confirmDeleteBtn = document.body.querySelector('.ant-popconfirm-buttons .ant-btn-primary') as HTMLElement;
    fireEvent.click(confirmDeleteBtn);
    await waitFor(() => {
      expect(softDeleteSemesterMock).toHaveBeenCalledWith('sem-1');
    });

    // 新建学期并校验与 sem-2 的日期重叠
    await waitFor(() => {
      expect(screen.getByTestId('semester-create-new-btn')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('semester-create-new-btn'));
    const nameInput = screen.getByPlaceholderText(/^例如：/);
    fireEvent.change(nameInput, { target: { value: '重叠测试学期' } });
    const startInput = screen.getByPlaceholderText('请选择开始日期');
    fireEvent.change(startInput, { target: { value: '2026-03-02' } });
    fireEvent.keyDown(startInput, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: /保存新学期/ }));

    expect(await screen.findByText(/重叠/, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(saveSemesterConfigMock).not.toHaveBeenCalled();
  });

  it('LM-082: renders overlap alert and 区间重叠 tag when active semesters overlap', async () => {
    const semA = {
      id: 'sem-a',
      name: '2026 春',
      startDate: '2026-03-02',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const semB = {
      id: 'sem-b',
      name: '2026 暑期Overlap',
      startDate: '2026-06-01',
      totalWeeks: 8,
      isCurrent: false,
      createdAt: '2026-03-02T00:00:00.000Z',
      updatedAt: '2026-03-02T00:00:00.000Z',
      deletedAt: null,
    };

    render(
      <AntdApp>
        <SemesterConfigModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          currentSemester={semA}
          semesters={[semA, semB]}
        />
      </AntdApp>,
    );

    expect(await screen.findAllByText('区间重叠')).toHaveLength(2);
    expect(screen.getByTestId('semester-overlap-warning')).toHaveTextContent('学期区间重叠');
  });

  it('rejects out-of-range and non-integer totalWeeks after blur instead of silently clamping or reverting', async () => {
    render(
      <AntdApp>
        <SemesterConfigModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          currentSemester={{
            id: 'semester-bounds',
            name: '2026 春',
            startDate: '2026-03-02',
            totalWeeks: 18,
            isCurrent: true,
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    const weeksInput = await screen.findByRole('spinbutton', { name: '总周数' });
    fireEvent.change(weeksInput, { target: { value: '99' } });
    fireEvent.blur(weeksInput);
    expect(weeksInput).toHaveValue('99');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    expect(await screen.findByText('总周数必须为 1–52 的整数', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(saveSemesterConfigMock).not.toHaveBeenCalled();

    fireEvent.change(weeksInput, { target: { value: '1.5' } });
    fireEvent.blur(weeksInput);
    expect(weeksInput).toHaveValue('1.5');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    expect(await screen.findByText('总周数必须为 1–52 的整数', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(saveSemesterConfigMock).not.toHaveBeenCalled();
  });

  it('syncs isCurrent checkbox when deleting the current semester promotes the currently edited semester', async () => {
    const semEdited = {
      id: 'sem-edited',
      name: '2025 秋',
      startDate: '2025-09-01',
      totalWeeks: 18,
      isCurrent: false,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const semCurrent = {
      id: 'sem-current',
      name: '2026 春',
      startDate: '2026-02-23',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
      deletedAt: null,
    };

    render(
      <AntdApp>
        <SemesterConfigModal
          visible
          semesters={[semEdited, semCurrent]}
          currentSemester={semCurrent}
          viewedSemester={semEdited}
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    expect(await screen.findByDisplayValue('2025 秋')).toBeInTheDocument();
    const isCurrentCheckbox = screen.getByRole('checkbox', { name: '设为默认当前学期' });
    expect(isCurrentCheckbox).not.toBeChecked();

    softDeleteSemesterMock.mockResolvedValueOnce({
      changed: true,
      semester: { ...semCurrent, deletedAt: '2026-04-16T08:00:00.000Z' },
      semesters: [{ ...semEdited, isCurrent: true }],
    });
    fireEvent.click(screen.getByTestId('semester-delete-sem-current'));
    await waitFor(() => {
      expect(document.body.querySelector('.ant-popconfirm-buttons .ant-btn-primary')).not.toBeNull();
    });
    fireEvent.click(document.body.querySelector('.ant-popconfirm-buttons .ant-btn-primary') as HTMLElement);

    await waitFor(() => {
      expect(softDeleteSemesterMock).toHaveBeenCalledWith('sem-current');
      expect(screen.getByRole('checkbox', { name: '设为默认当前学期' })).toBeChecked();
    });

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => {
      expect(saveSemesterConfigMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sem-edited',
          isCurrent: true,
        }),
      );
    });
  });

  it('switches form target away when the edited semester is externally removed from semesters prop', async () => {
    const sem1 = {
      id: 'sem-ext-1',
      name: '2025 秋',
      startDate: '2025-09-01',
      totalWeeks: 18,
      isCurrent: false,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const sem2 = {
      id: 'sem-ext-2',
      name: '2026 春',
      startDate: '2026-02-23',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
      deletedAt: null,
    };

    const { rerender } = render(
      <AntdApp>
        <SemesterConfigModal
          visible
          semesters={[sem1, sem2]}
          currentSemester={sem2}
          viewedSemester={sem1}
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    expect(await screen.findByDisplayValue('2025 秋')).toBeInTheDocument();

    // External update removes sem1 while modal stays open
    rerender(
      <AntdApp>
        <SemesterConfigModal
          visible
          semesters={[sem2]}
          currentSemester={sem2}
          viewedSemester={sem2}
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    expect(await screen.findByDisplayValue('2026 春')).toBeInTheDocument();
  });
});
