import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import HomeTemplateStudioModal from '../HomeTemplateStudioModal';
import HomeTemplateApplyModal from '../HomeTemplateApplyModal';
import {
  PRESET_JOURNAL_TEMPLATES,
  SAMPLE_TEMPLATE_CONTEXT,
  type JournalTemplateStore,
} from '../../../services/dailyJournalTemplates';

describe('HomeTemplateStudioModal & HomeTemplateApplyModal (Redesigned Studio)', () => {
  it('supports WYSIWYG editing, direct preset editing + reset, preset hiding/unhiding, source chip insertion, highlighted preview, and Esc cancelling in-place delete confirm', async () => {
    const onSaveStore = vi.fn(async () => true);
    const onApplyTemplate = vi.fn();
    const onClose = vi.fn();
    const initialStore: JournalTemplateStore = {
      version: 3,
      customTemplates: [
        {
          id: 'tpl-alpha',
          name: '工作复盘模板',
          content: '## {{date}}\n- 专注：{{focusDuration}}',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
        {
          id: 'tpl-beta',
          name: '读书摘记模板',
          content: '## {{date}}\n> 一句话',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
      ],
      defaultTemplateId: null,
      autoApplyOnNewDay: false,
    };

    render(
      <AntdApp>
        <HomeTemplateStudioModal
          open
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          targetDate="2026-12-20"
          contextKind="daily"
          entryMode="manage"
          initialActiveTemplateId="tpl-alpha"
          onSaveStore={onSaveStore}
          onApplyTemplate={onApplyTemplate}
          onClose={onClose}
        />
      </AntdApp>,
    );

    // Top global bar clearly reflects blank-start state
    expect(screen.getByTestId('home-template-blank-state')).toHaveTextContent('新的一天默认空白开始');
    // In manage mode, primary action is 完成
    expect(screen.getByTestId('home-template-done-btn')).toHaveTextContent('完成');

    const editor = await screen.findByTestId('home-template-content-input');
    expect(editor.getAttribute('data-canonical-markdown')).toContain('{{focusDuration}}');

    // Insert dynamic chip directly into WYSIWYG editor
    fireEvent.click(screen.getByTestId('home-template-chip-waterSummary'));
    await waitFor(() => {
      expect(editor.getAttribute('data-canonical-markdown')).toContain('{{waterSummary}}');
    });

    // Switch to preview mode — hides toolbars & renders highlighted dynamic chips without <pre>
    fireEvent.click(screen.getByText('实时预览'));
    const dialog = screen.getByTestId('home-template-dialog');
    await waitFor(() => {
      expect(dialog.querySelector('pre')).toBeNull();
      expect(dialog.querySelector('.lm-htpl-toolbars')).toBeNull();
      expect(dialog.querySelectorAll('mark.lm-htpl-preview-var').length).toBeGreaterThanOrEqual(2);
      expect(within(dialog).getByText(/1400 \/ 2000 mL/)).toBeInTheDocument();
    });

    // Switch to source mode — format bar hidden, dynamic chips enabled and insert {{habitsSummary}} into textarea
    fireEvent.click(screen.getByText('源码'));
    const sourceInput = await screen.findByTestId('home-template-source-input');
    expect(screen.queryByTestId('home-template-fmt-h3')).not.toBeInTheDocument();
    const habitsChip = screen.getByTestId('home-template-chip-habitsSummary');
    expect(habitsChip).not.toBeDisabled();
    fireEvent.click(habitsChip);
    await waitFor(() => {
      expect((sourceInput as HTMLTextAreaElement).value).toContain('{{habitsSummary}}');
    });

    // Search filter narrows sidebar items
    const searchInput = screen.getByPlaceholderText('搜索模板…');
    fireEvent.change(searchInput, { target: { value: '读书摘记' } });
    expect(screen.getByText('读书摘记模板')).toBeInTheDocument();
    expect(screen.queryByText('工作复盘模板')).not.toBeInTheDocument();
    fireEvent.change(searchInput, { target: { value: '' } });

    // Trigger in-place delete confirm from row menu, then cancel with Esc BEFORE closing modal
    fireEvent.click(screen.getByTestId('home-template-more-tpl-alpha'));
    fireEvent.click(await screen.findByText('删除模板'));
    expect(screen.getByTestId('home-template-delete-confirm-bar')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('home-template-delete-confirm-bar')).not.toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Presets are directly editable (no read-only copy gate), can be reset, and can be hidden/unhidden
    const preset = PRESET_JOURNAL_TEMPLATES[0]!;
    fireEvent.click(screen.getByText(preset.name));
    await waitFor(() => {
      expect(screen.getByTestId('home-template-name-input')).toHaveValue(preset.name);
    });
    fireEvent.change(screen.getByTestId('home-template-name-input'), { target: { value: '我的晨间启动' } });
    fireEvent.keyDown(screen.getByTestId('home-template-source-input'), { key: 's', ctrlKey: true });
    const resetBtn = await screen.findByTestId('home-template-reset-preset-btn');
    fireEvent.click(resetBtn);
    await waitFor(() => {
      expect(screen.getByTestId('home-template-name-input')).toHaveValue(preset.name);
    });

    // Hide preset and restore from hidden drawer
    fireEvent.click(screen.getByTestId(`home-template-more-${preset.id}`));
    fireEvent.click(await screen.findByText('隐藏此预设'));
    await waitFor(() => {
      expect(screen.queryByTestId(`home-template-item-${preset.id}`)).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('home-template-hidden-toggle'));
    fireEvent.click(await screen.findByTestId(`home-template-unhide-${preset.id}`));
    await waitFor(() => {
      expect(screen.getByTestId(`home-template-item-${preset.id}`)).toBeInTheDocument();
    });
  });

  it('does not persist empty new-template drafts when closed untouched, and requires explicit confirm for staged drafts', async () => {
    const onSaveStore = vi.fn(async () => true);
    const onClose = vi.fn();
    const initialStore: JournalTemplateStore = {
      version: 3,
      customTemplates: [],
      defaultTemplateId: null,
      autoApplyOnNewDay: false,
    };

    const { rerender } = render(
      <AntdApp>
        <HomeTemplateStudioModal
          open
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          onSaveStore={onSaveStore}
          onClose={onClose}
        />
      </AntdApp>,
    );

    // Click 新建模板 then immediately click 完成 without typing -> ZERO DB writes
    fireEvent.click(screen.getByTestId('home-template-new-btn'));
    expect(screen.getByTestId('home-template-item-draft')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('home-template-done-btn'));
    expect(onSaveStore).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    // Reopen with staged initialDraft -> discard does not write; confirm writes
    rerender(
      <AntdApp>
        <HomeTemplateStudioModal
          open={false}
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          onSaveStore={onSaveStore}
          onClose={onClose}
        />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <HomeTemplateStudioModal
          open
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          initialDraft={{ name: '2026-12-27 模板', content: '## 今日复盘\n- 很顺手', sourceLabel: '2026-12-27 记录' }}
          onSaveStore={onSaveStore}
          onClose={onClose}
        />
      </AntdApp>,
    );
    expect(screen.getByTestId('home-template-staged-draft-bar')).toBeInTheDocument();
    expect(onSaveStore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('home-template-confirm-draft-btn'));
    await waitFor(() => {
      expect(onSaveStore).toHaveBeenCalledTimes(1);
    });
  });

  it('renders HomeTemplateApplyModal with Append primary, Replace danger-outlined, visible char count, and rich non-<pre> preview', () => {
    const onAppend = vi.fn();
    const onReplace = vi.fn();
    const { container } = render(
      <AntdApp>
        <HomeTemplateApplyModal
          open
          templateName="晚间复盘"
          previewText={'## 2026-12-27 晚间复盘\n\n- 完成 **3 项**'}
          targetDate="2026-12-27"
          existingChars={42}
          onAppend={onAppend}
          onReplace={onReplace}
          onCancel={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByText(/42 字/)).toBeInTheDocument();
    expect(container.querySelector('pre')).toBeNull();
    const appendBtn = screen.getByRole('button', { name: '追加到末尾' });
    const replaceBtn = screen.getByRole('button', { name: '替换当前内容' });
    expect(appendBtn.className).toMatch(/primary|themed/);
    expect(replaceBtn.className).toMatch(/danger|outlined/);

    fireEvent.click(appendBtn);
    expect(onAppend).toHaveBeenCalledTimes(1);
    fireEvent.click(replaceBtn);
    expect(onReplace).toHaveBeenCalledTimes(1);
  });

  it('does not resurrect a deleted template when an earlier in-flight save settles afterwards', async () => {
    let resolveEarlierSave!: (ok: boolean) => void;
    let resolveDeleteSave!: (ok: boolean) => void;
    const onSaveStore = vi.fn<(nextStore: JournalTemplateStore) => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        resolveEarlierSave = resolve;
      }))
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        resolveDeleteSave = resolve;
      }));

    const initialStore: JournalTemplateStore = {
      version: 3,
      customTemplates: [
        {
          id: 'tpl-alpha',
          name: '工作复盘模板',
          content: '## {{date}}\n- 专注：{{focusDuration}}',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
        {
          id: 'tpl-beta',
          name: '读书摘记模板',
          content: '## {{date}}\n> 一句话',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
      ],
      defaultTemplateId: 'tpl-alpha',
      autoApplyOnNewDay: false,
    };

    render(
      <AntdApp>
        <HomeTemplateStudioModal
          open
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          targetDate="2026-12-20"
          contextKind="daily"
          initialActiveTemplateId="tpl-alpha"
          onSaveStore={onSaveStore}
          onApplyTemplate={vi.fn()}
          onClose={vi.fn()}
        />
      </AntdApp>,
    );

    const nameInput = await screen.findByTestId('home-template-name-input');
    fireEvent.change(nameInput, { target: { value: '改名中的模板' } });
    fireEvent.keyDown(screen.getByTestId('home-template-content-input'), { key: 's', ctrlKey: true });
    expect(onSaveStore).toHaveBeenCalledTimes(1);

    // Delete tpl-alpha while the first save is still in flight
    fireEvent.click(screen.getByTestId('home-template-more-tpl-alpha'));
    fireEvent.click(await screen.findByText('删除模板'));
    fireEvent.click(screen.getByTestId('home-template-delete-confirm-tpl-alpha'));
    expect(onSaveStore).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveDeleteSave(true);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('home-template-item-tpl-alpha')).not.toBeInTheDocument();

    await act(async () => {
      resolveEarlierSave(true);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('home-template-item-tpl-alpha')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-template-item-tpl-beta')).toBeInTheDocument();
  });

  it('composes overlapping mutations on latest intended store and keeps modal open if user edits during async close-save', async () => {
    let resolveFirst!: (ok: boolean) => void;
    let resolveSecond!: (ok: boolean) => void;
    let resolveCloseSave!: (ok: boolean) => void;
    const savedStores: JournalTemplateStore[] = [];
    const onSaveStore = vi.fn<(nextStore: JournalTemplateStore) => Promise<boolean>>()
      .mockImplementationOnce((nextStore) => {
        savedStores.push(nextStore);
        return new Promise<boolean>((resolve) => {
          resolveFirst = resolve;
        });
      })
      .mockImplementationOnce((nextStore) => {
        savedStores.push(nextStore);
        return new Promise<boolean>((resolve) => {
          resolveSecond = resolve;
        });
      })
      .mockImplementationOnce((nextStore) => {
        savedStores.push(nextStore);
        return new Promise<boolean>((resolve) => {
          resolveCloseSave = resolve;
        });
      })
      .mockResolvedValue(true);
    const onClose = vi.fn();

    const initialStore: JournalTemplateStore = {
      version: 3,
      customTemplates: [
        {
          id: 'tpl-alpha',
          name: '模板甲',
          content: '## {{date}}\n- 甲',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
        {
          id: 'tpl-beta',
          name: '模板乙',
          content: '## {{date}}\n- 乙',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
      ],
      defaultTemplateId: null,
      autoApplyOnNewDay: false,
    };

    render(
      <AntdApp>
        <HomeTemplateStudioModal
          open
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          targetDate="2026-12-20"
          contextKind="daily"
          initialActiveTemplateId="tpl-alpha"
          onSaveStore={onSaveStore}
          onApplyTemplate={vi.fn()}
          onClose={onClose}
        />
      </AntdApp>,
    );

    const nameInput = await screen.findByTestId('home-template-name-input');
    fireEvent.change(nameInput, { target: { value: '模板甲-已提交' } });
    fireEvent.keyDown(screen.getByTestId('home-template-content-input'), { key: 's', ctrlKey: true });

    fireEvent.click(screen.getByTestId('home-template-more-tpl-beta'));
    fireEvent.click(await screen.findByText('删除模板'));
    fireEvent.click(screen.getByTestId('home-template-delete-confirm-tpl-beta'));
    expect(onSaveStore).toHaveBeenCalledTimes(2);
    expect(savedStores[1]!.customTemplates.map((t) => t.id)).toEqual(['tpl-alpha']);
    expect(savedStores[1]!.customTemplates[0]!.name).toBe('模板甲-已提交');

    // Save #2 fails -> rolls back to initialStore (tpl-alpha: 模板甲)
    await act(async () => {
      resolveSecond(false);
      await Promise.resolve();
    });
    expect(screen.getByTestId('home-template-item-tpl-alpha')).toHaveTextContent('模板甲');

    // Save #1 then resolves true -> workingStore resyncs to committedStore (模板甲-已提交)
    await act(async () => {
      resolveFirst(true);
      await Promise.resolve();
    });
    expect(screen.getByTestId('home-template-item-tpl-alpha')).toHaveTextContent('模板甲-已提交');

    // Edit draft, click 完成 (Save #3 in flight), then keep typing before Save #3 resolves -> modal must NOT close
    fireEvent.change(screen.getByTestId('home-template-name-input'), { target: { value: '关闭前第一版' } });
    fireEvent.click(screen.getByTestId('home-template-done-btn'));
    expect(onSaveStore).toHaveBeenCalledTimes(3);

    fireEvent.change(screen.getByTestId('home-template-name-input'), { target: { value: '关闭期间补打的新字' } });

    await act(async () => {
      resolveCloseSave(true);
      await Promise.resolve();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('home-template-name-input')).toHaveValue('关闭期间补打的新字');
  });
});
