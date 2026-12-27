import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
});
