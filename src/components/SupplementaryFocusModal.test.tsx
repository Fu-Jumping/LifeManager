import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { findFocusLogConflicts, isFocusLogDraftInFuture } from '../utils/focusLogForm';
import SupplementaryFocusModal from './SupplementaryFocusModal';
import { getDB } from '../services/db';
import { addFocusSession } from '../commands/focus';

vi.mock('./MarkdownEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value?: string) => void }) => (
    <textarea data-testid="markdown-editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
}));

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
}));

vi.mock('../utils/focusLogForm', async () => {
  const actual = await vi.importActual<typeof import('../utils/focusLogForm')>('../utils/focusLogForm');
  return {
    ...actual,
    isFocusLogDraftInFuture: vi.fn(() => false),
    findFocusLogConflicts: vi.fn(() => []),
  };
});

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

describe('SupplementaryFocusModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (addFocusSession as any).mockResolvedValue(undefined);
    (getDB as any).mockResolvedValue({
      tasks: [{ id: 'task-1', title: '数学刷题', deletedAt: undefined }],
      habits: [{ id: 'habit-1', title: '晨读', archived: false }],
      focusLogs: [],
    });
  });

  const setTimeInput = (input: HTMLElement, value: string) => {
    fireEvent.mouseDown(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    fireEvent.blur(input);
  };

  it('requires explicit cross-midnight opt-in when endTime < startTime, rejects equal start/end times, and allows saving when checked', async () => {
    const errorSpy = vi.fn();
    const successSpy = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: errorSpy, success: successSpy } as any,
      modal: {} as any,
      notification: {} as any,
    });
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <SupplementaryFocusModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    const timeInputs = within(modal).getAllByPlaceholderText('选择时间');
    const startInput = timeInputs[0];
    const endInput = timeInputs[1];

    // Equal startTime and endTime should be blocked
    setTimeInput(startInput, '22:00');
    setTimeInput(endInput, '22:00');

    fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('开始时间与结束时间不能相同');
    });
    expect(addFocusSession).not.toHaveBeenCalled();

    // endTime < startTime without checking cross-midnight should be blocked
    errorSpy.mockClear();
    setTimeInput(startInput, '23:30');
    setTimeInput(endInput, '00:15');

    fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('结束时间不能早于开始时间；如跨零点请勾选“跨午夜”');
    });
    expect(addFocusSession).not.toHaveBeenCalled();

    // Checking cross-midnight allows saving with cross-midnight duration
    const crossCheckbox = within(modal).getByRole('checkbox', { name: /跨午夜/ });
    fireEvent.click(crossCheckbox);
    fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));

    await waitFor(() => {
      expect(addFocusSession).toHaveBeenCalledWith(
        expect.objectContaining({
          startTime: '23:30',
          endTime: '00:15',
          duration: 45,
        }),
        { dateKind: 'logical' },
      );
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);

    useAppSpy.mockRestore();
  }, 60000);

  it('uses unified title/labels, highlights active duration preset, and supports 1439m max duration', async () => {
    render(
      <AntdApp>
        <SupplementaryFocusModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    expect(within(modal).getByText('补录专注记录')).toBeInTheDocument();
    expect(within(modal).getByText('记录内容/笔记')).toBeInTheDocument();
    const durationInput = within(modal).getByRole('spinbutton');
    expect(durationInput).toHaveAttribute('aria-valuemax', '1439');
    const preset25 = within(modal).getByRole('button', { name: '25 分钟' });
    fireEvent.click(preset25);
    expect(preset25).toHaveClass('is-active');
    expect(preset25).toHaveAttribute('aria-pressed', 'true');
  });

  it('FOC-01/FOC-02: defaults to logical date and passes dayStartHour + logical dateKind on submit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 3, 11, 1, 30, 0));
    const futureSpy = vi.mocked(isFocusLogDraftInFuture);
    const conflictSpy = vi.mocked(findFocusLogConflicts);
    (getDB as any).mockResolvedValue({
      tasks: [{ id: 'task-1', title: '数学刷题', deletedAt: undefined }],
      habits: [{ id: 'habit-1', title: '晨读', archived: false }],
      focusLogs: [],
      settings: { schedule: { dayStartHour: 4 } },
    });

    try {
      render(
        <AntdApp>
          <SupplementaryFocusModal
            visible
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
          />
        </AntdApp>,
      );

      const modal = await screen.findByRole('dialog');
      await waitFor(() => {
        const dateInput = modal.querySelector('.ant-picker input') as HTMLInputElement | null;
        expect(dateInput?.value).toBe('2026-04-10');
      });

      const timeInputs = within(modal).getAllByPlaceholderText('选择时间');
      setTimeInput(timeInputs[0], '00:30');
      setTimeInput(timeInputs[1], '01:00');
      fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));

      await waitFor(() => {
        expect(addFocusSession).toHaveBeenCalledWith(
          expect.objectContaining({
            date: '2026-04-10',
            startTime: '00:30',
            endTime: '01:00',
            duration: 30,
          }),
          { dateKind: 'logical' },
        );
      });
      expect(futureSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        { dayStartHour: 4, dateKind: 'logical' },
      );
      expect(conflictSpy).toHaveBeenCalledWith(
        expect.anything(),
        [],
        { dayStartHour: 4, draftDateKind: 'logical' },
      );
    } finally {
      vi.useRealTimers();
    }
  }, 60000);

  it('resets form fields, markdown content, tagDirty, lastDurationType, and cross-midnight on visible close/reopen', async () => {
    const { rerender } = render(
      <SupplementaryFocusModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    const modal = await screen.findByRole('dialog');
    const tagInput = within(modal).getByPlaceholderText('例如：高数第四章刷题') as HTMLInputElement;
    const editor = within(modal).getByTestId('markdown-editor') as HTMLTextAreaElement;
    const crossCheckbox = within(modal).getByRole('checkbox', { name: /跨午夜/ }) as HTMLInputElement;

    fireEvent.change(tagInput, { target: { value: '自定义标签' } });
    fireEvent.change(editor, { target: { value: '临时笔记内容' } });
    fireEvent.click(crossCheckbox);
    expect(tagInput.value).toBe('自定义标签');
    expect(editor.value).toBe('临时笔记内容');
    expect(crossCheckbox.checked).toBe(true);

    rerender(
      <SupplementaryFocusModal
        visible={false}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    rerender(
      <SupplementaryFocusModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    const reopenedModal = await screen.findByRole('dialog');
    expect((within(reopenedModal).getByPlaceholderText('例如：高数第四章刷题') as HTMLInputElement).value).toBe('自主学习');
    expect((within(reopenedModal).getByTestId('markdown-editor') as HTMLTextAreaElement).value).toBe('');
    expect((within(reopenedModal).getByRole('checkbox', { name: /跨午夜/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('FOC-4: closes without false dirty prompt on unedited close, tracks preset/MarkdownEditor edits, and disables form while saving', async () => {
    const confirmSpy = vi.fn(() => ({ destroy: vi.fn() }));
    const onCancel = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: vi.fn(), success: vi.fn() } as any,
      modal: { confirm: confirmSpy } as any,
      notification: {} as any,
    });

    try {
      const { rerender } = render(
        <AntdApp>
          <SupplementaryFocusModal visible onCancel={onCancel} onSuccess={vi.fn()} />
        </AntdApp>,
      );

      const modal = await screen.findByRole('dialog');
      await waitFor(() => expect(getDB).toHaveBeenCalled());

      // Unedited close after mount + getDB hydration must close directly without confirm dialog
      fireEvent.click(within(modal).getByRole('button', { name: /取\s*消/ }));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(onCancel).toHaveBeenCalledTimes(1);

      // Clicking a quick duration preset marks dirty
      onCancel.mockClear();
      fireEvent.click(within(modal).getByRole('button', { name: '45 分钟' }));
      fireEvent.click(within(modal).getByRole('button', { name: /取\s*消/ }));
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy).toHaveBeenCalledWith(expect.objectContaining({
        title: '尚未保存补录内容，是否直接关闭？',
      }));
      expect(onCancel).not.toHaveBeenCalled();

      // Reopen fresh and edit only MarkdownEditor -> marks dirty
      confirmSpy.mockClear();
      rerender(
        <AntdApp>
          <SupplementaryFocusModal visible={false} onCancel={onCancel} onSuccess={vi.fn()} />
        </AntdApp>,
      );
      rerender(
        <AntdApp>
          <SupplementaryFocusModal visible onCancel={onCancel} onSuccess={vi.fn()} />
        </AntdApp>,
      );
      const reopened = await screen.findByRole('dialog');
      fireEvent.change(within(reopened).getByTestId('markdown-editor'), { target: { value: '补录笔记' } });
      fireEvent.click(within(reopened).getByRole('button', { name: /取\s*消/ }));
      expect(confirmSpy).toHaveBeenCalledTimes(1);

      // While addFocusSession is in flight, form fields and quick preset buttons are disabled
      let resolveAdd!: () => void;
      (addFocusSession as any).mockImplementationOnce(
        () => new Promise<void>((resolve) => {
          resolveAdd = resolve;
        }),
      );
      const timeInputs = within(reopened).getAllByPlaceholderText('选择时间');
      setTimeInput(timeInputs[0], '10:00');
      setTimeInput(timeInputs[1], '10:30');
      fireEvent.click(within(reopened).getByRole('button', { name: /保存记录/ }));

      await waitFor(() => {
        expect(addFocusSession).toHaveBeenCalledTimes(1);
      });
      expect(within(reopened).getByPlaceholderText('例如：高数第四章刷题')).toBeDisabled();
      expect(within(reopened).getByRole('button', { name: '25 分钟' })).toBeDisabled();
      resolveAdd();
    } finally {
      useAppSpy.mockRestore();
    }
  }, 60000);

  it('FOC-9: validates duration <= start/end span and displays actionable Chinese error instead of generic save failure', async () => {
    const errorSpy = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: errorSpy, success: vi.fn() } as any,
      modal: { confirm: vi.fn() } as any,
      notification: {} as any,
    });

    try {
      render(
        <AntdApp>
          <SupplementaryFocusModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />
        </AntdApp>,
      );

      const modal = await screen.findByRole('dialog');
      const timeInputs = within(modal).getAllByPlaceholderText('选择时间');
      setTimeInput(timeInputs[0], '10:00');
      setTimeInput(timeInputs[1], '10:30');
      fireEvent.click(within(modal).getByRole('button', { name: '60 分钟' }));

      fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));
      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith('专注时长不能超过起止时间跨度');
      });
      expect(errorSpy).not.toHaveBeenCalledWith('保存失败，请重试');
      expect(addFocusSession).not.toHaveBeenCalled();
    } finally {
      useAppSpy.mockRestore();
    }
  });

  it('T05-09: initializes the date picker from defaultDate when provided', async () => {
    render(
      <AntdApp>
        <SupplementaryFocusModal
          visible
          defaultDate="2026-04-10"
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    const dateInput = within(modal).getByDisplayValue('2026-04-10');
    expect(dateInput).toBeInTheDocument();
  });

  it('LM-067: rejects whitespace-only tag and still fetches latest getDB() dayStartHour when isConcurrent is checked', async () => {
    vi.mocked(getDB).mockResolvedValue({
      settings: { schedule: { dayStartHour: 4 } },
      focusLogs: [],
      tasks: [],
      habits: [],
    } as any);
    vi.mocked(addFocusSession).mockResolvedValue(undefined as any);
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <SupplementaryFocusModal visible onCancel={vi.fn()} onSuccess={onSuccess} />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    const tagInput = within(modal).getByLabelText('专注内容');
    await waitFor(() => expect(tagInput).toHaveValue('自主学习'));
    fireEvent.change(tagInput, { target: { value: '   ' } });
    const timeInputs = within(modal).getAllByPlaceholderText('选择时间');
    setTimeInput(timeInputs[0], '10:00');
    setTimeInput(timeInputs[1], '10:30');
    fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));

    expect(await within(modal).findByText('请输入专注内容', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(addFocusSession).not.toHaveBeenCalled();

    vi.mocked(getDB).mockClear();
    fireEvent.change(tagInput, { target: { value: '有效专注' } });
    fireEvent.click(within(modal).getByRole('checkbox', { name: '允许时间重叠' }));
    fireEvent.click(within(modal).getByRole('button', { name: /保存记录/ }));

    await waitFor(() => {
      expect(getDB).toHaveBeenCalled();
      expect(addFocusSession).toHaveBeenCalledTimes(1);
    });
  });
});
