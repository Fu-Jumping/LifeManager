import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { message } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => (() => undefined) as any);
    const onSuccess = vi.fn();

    render(
      <SupplementaryFocusModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
      />,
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
      expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
        startTime: '23:30',
        endTime: '00:15',
        duration: 45,
      }));
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);

    errorSpy.mockRestore();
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
});
