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

describe('HomeTemplateStudioModal & HomeTemplateApplyModal (real TemplateRichEditor)', () => {
  it('supports WYSIWYG chip insertion/removal, non-<pre> live preview, search filter, and Esc cancelling delete confirm first', async () => {
    const onSaveStore = vi.fn(async () => true);
    const onApplyTemplate = vi.fn();
    const onClose = vi.fn();
    const initialStore: JournalTemplateStore = {
      version: 2,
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
      autoApplyOnNewDay: true,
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
          onApplyTemplate={onApplyTemplate}
          onClose={onClose}
        />
      </AntdApp>,
    );

    const editor = await screen.findByTestId('home-template-content-input');
    expect(editor.getAttribute('data-canonical-markdown')).toContain('{{focusDuration}}');

    // Insert dynamic chip directly into WYSIWYG editor
    fireEvent.click(screen.getByTestId('home-template-chip-waterSummary'));
    await waitFor(() => {
      expect(editor.getAttribute('data-canonical-markdown')).toContain('{{waterSummary}}');
    });

    // Switch to preview mode — must render formatted rich preview, NOT raw <pre>
    fireEvent.click(screen.getByText('实时预览'));
    const dialog = screen.getByTestId('home-template-dialog');
    await waitFor(() => {
      expect(dialog.querySelector('pre')).toBeNull();
      expect(within(dialog).getAllByText(/2026-12-20/).length).toBeGreaterThanOrEqual(1);
      expect(within(dialog).getByText(/1400 \/ 2000 mL/)).toBeInTheDocument();
    });

    // Search filter narrows sidebar items
    const searchInput = screen.getByPlaceholderText('搜索模板…');
    fireEvent.change(searchInput, { target: { value: '读书' } });
    expect(screen.getByText('读书摘记模板')).toBeInTheDocument();
    expect(screen.queryByText('工作复盘模板')).not.toBeInTheDocument();
    fireEvent.change(searchInput, { target: { value: '' } });

    // Re-clicking active template does not wipe edits
    fireEvent.click(screen.getByText('工作复盘模板'));
    fireEvent.click(screen.getByText('编辑'));
    expect(screen.getByTestId('home-template-content-input').getAttribute('data-canonical-markdown')).toContain('{{waterSummary}}');

    // Delete confirm cancels on Esc BEFORE closing the studio modal
    const deleteBtn = screen.getByRole('button', { name: /删除.*工作复盘模板|删除模板/ });
    fireEvent.click(deleteBtn);
    expect(screen.getByTestId('home-template-delete-confirm-bar')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('home-template-delete-confirm-bar')).not.toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Presets remain non-empty and read-only copy works
    fireEvent.click(screen.getByText(PRESET_JOURNAL_TEMPLATES[0]!.name));
    expect(screen.getByRole('button', { name: '复制并编辑' })).toBeInTheDocument();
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
      version: 2,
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
    fireEvent.click(screen.getByTestId('home-template-save-btn'));
    expect(onSaveStore).toHaveBeenCalledTimes(1);

    // Delete tpl-alpha while the first save is still in flight
    fireEvent.click(screen.getByTestId('home-template-delete-tpl-alpha'));
    fireEvent.click(screen.getByTestId('home-template-delete-confirm-tpl-alpha'));
    expect(onSaveStore).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveDeleteSave(true);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('home-template-item-tpl-alpha')).not.toBeInTheDocument();

    // Stale first save settles afterwards -> must NOT resurrect tpl-alpha
    await act(async () => {
      resolveEarlierSave(true);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('home-template-item-tpl-alpha')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-template-item-tpl-beta')).toBeInTheDocument();
  });

  it('composes overlapping mutations on latest intended store without resurrecting deleted templates or dropping edits', async () => {
    const savedStores: JournalTemplateStore[] = [];
    let resolveFirst!: (ok: boolean) => void;
    let resolveSecond!: (ok: boolean) => void;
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
      });

    const initialStore: JournalTemplateStore = {
      version: 2,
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
          onClose={vi.fn()}
        />
      </AntdApp>,
    );

    // Edit tpl-alpha and kick off save #1 (in flight)
    const nameInput = await screen.findByTestId('home-template-name-input');
    fireEvent.change(nameInput, { target: { value: '模板甲-已修改' } });
    fireEvent.click(screen.getByTestId('home-template-save-btn'));
    expect(onSaveStore).toHaveBeenCalledTimes(1);

    // While save #1 is still in flight, delete tpl-beta -> save #2 must preserve tpl-alpha's new name AND remove tpl-beta
    fireEvent.click(screen.getByTestId('home-template-delete-tpl-beta'));
    fireEvent.click(screen.getByTestId('home-template-delete-confirm-tpl-beta'));
    expect(onSaveStore).toHaveBeenCalledTimes(2);

    expect(savedStores[1]!.customTemplates.map((t) => t.id)).toEqual(['tpl-alpha']);
    expect(savedStores[1]!.customTemplates[0]!.name).toBe('模板甲-已修改');

    await act(async () => {
      resolveFirst(true);
      resolveSecond(true);
      await Promise.resolve();
    });

    expect(screen.queryByTestId('home-template-item-tpl-beta')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-template-item-tpl-alpha')).toHaveTextContent('模板甲-已修改');
  });

  it('resyncs workingStore when an earlier mutation commits after a later mutation fails, and keeps modal open if user edits during async close-save', async () => {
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
      version: 2,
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

    // 1) Save #1 updates tpl-alpha; while in flight, Save #2 deletes tpl-beta and fails first
    const nameInput = await screen.findByTestId('home-template-name-input');
    fireEvent.change(nameInput, { target: { value: '模板甲-已提交' } });
    fireEvent.click(screen.getByTestId('home-template-save-btn'));
    fireEvent.click(screen.getByTestId('home-template-delete-tpl-beta'));
    fireEvent.click(screen.getByTestId('home-template-delete-confirm-tpl-beta'));
    expect(onSaveStore).toHaveBeenCalledTimes(2);

    // Save #2 fails -> rolls back to initialStore (tpl-alpha: 模板甲)
    await act(async () => {
      resolveSecond(false);
      await Promise.resolve();
    });
    expect(screen.getByTestId('home-template-item-tpl-alpha')).toHaveTextContent('模板甲');

    // Save #1 then resolves true -> workingStore must resync to committedStore (模板甲-已提交)
    await act(async () => {
      resolveFirst(true);
      await Promise.resolve();
    });
    expect(screen.getByTestId('home-template-item-tpl-alpha')).toHaveTextContent('模板甲-已提交');

    // 2) Edit draft, trigger close (Save #3 in flight), then keep typing before Save #3 resolves -> modal must NOT close
    fireEvent.change(screen.getByTestId('home-template-name-input'), { target: { value: '关闭前第一版' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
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
