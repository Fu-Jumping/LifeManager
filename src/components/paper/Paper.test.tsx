import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  PaperButton,
  PaperModal,
  PaperPage,
  PaperPopover,
  PaperTabs,
  PaperTag,
} from './index';

describe('Paper components', () => {
  it('uses the shared paper token names instead of page-local fallbacks', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const paperCss = readFileSync('src/components/paper/paper.css', 'utf8');
    expect(paperCss).toContain('var(--lm-paper-font,');
    expect(paperCss).toContain('var(--lm-paper-line-height, 1.5)');
    expect(paperCss).toContain('var(--lm-paper-space-6, 24px)');
    expect(paperCss).toContain('var(--lm-paper-line,');
    expect(paperCss).not.toMatch(/--lm-paper-(?:font-ui|leading|space-5|border)\b/);
  });

  it('uses the integrated system font stack for paper overlays', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const paperTokens = readFileSync('src/styles/paper.css', 'utf8');
    const paperOverlays = readFileSync('src/styles/paper-overlays.css', 'utf8');
    const themeProvider = readFileSync('src/context/ThemeProvider.tsx', 'utf8');

    expect(paperTokens).toContain("--lm-paper-font: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;");
    expect(themeProvider).not.toContain('OPPO Sans 4.0');
    expect(paperOverlays).not.toContain('OPPO Sans 4.0');
    expect(paperOverlays).toContain('font-family: var(--lm-paper-font) !important;');
    expect(paperOverlays).toMatch(/\.ant-tooltip[\s\S]*font-family:\s*var\(--lm-paper-font\)/);
    expect(paperOverlays).toMatch(/\.ant-tooltip[\s\S]*pointer-events:\s*none/);
    expect(paperOverlays).toMatch(/\.ant-popover[\s\S]*font-family:\s*var\(--lm-paper-font\)/);
    expect(paperOverlays).toMatch(/\.paper-modal__shell input,\s*\.paper-modal__shell textarea,\s*\.paper-modal__shell select\s*\{[^}]*font-family:\s*var\(--lm-paper-font\) !important/);
  });

  it('scopes paper danger feedback to task-management message portals', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const paperOverlays = readFileSync('src/styles/paper-overlays.css', 'utf8');

    expect(paperOverlays).toMatch(/body:has\(\.task-manager-page-root\) \.ant-message-notice-content:has\(> \.ant-message-error\)\s*\{[^}]*background:\s*var\(--lm-paper-danger-soft\)/);
    expect(paperOverlays).toMatch(/body:has\(\.task-manager-page-root\) \.ant-message-error,\s*body:has\(\.task-manager-page-root\) \.ant-message-error \.anticon\s*\{[^}]*color:\s*var\(--lm-paper-danger\)/);
  });

  it('exposes reading and workbench page landmarks without dropping caller content', () => {
    const { rerender } = render(
      <PaperPage variant="reading" data-testid="reading-page">
        <PaperButton type="primary">新建任务</PaperButton>
        <PaperTag tone="accent">进行中</PaperTag>
      </PaperPage>,
    );

    expect(screen.getByRole('main', { name: '' })).toBe(screen.getByTestId('reading-page'));
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument();
    expect(screen.getByText('进行中')).toHaveClass('paper-tag--accent');
    expect(screen.getByTestId('reading-page')).toHaveClass('paper-page--reading');

    rerender(<PaperPage variant="workbench" data-testid="workbench-page">工作区</PaperPage>);
    expect(screen.getByTestId('workbench-page')).toHaveClass('paper-page--workbench');
    expect(screen.getByTestId('workbench-page')).toHaveTextContent('工作区');
  });

  it('moves keyboard selection between task views and blocks disabled tabs', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <PaperTabs
        ariaLabel="任务视图"
        items={[{ value: 'table', label: '列表' }, { value: 'kanban', label: '看板' }]}
        activeKey="table"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: '看板' }));
    expect(onChange).toHaveBeenLastCalledWith('kanban');
    const tableTab = screen.getByRole('tab', { name: '列表' });
    tableTab.focus();
    fireEvent.keyDown(tableTab, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('kanban');
    fireEvent.keyDown(tableTab, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('kanban');
    fireEvent.keyDown(tableTab, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('table');

    rerender(
      <PaperTabs
        ariaLabel="任务视图"
        items={[{ value: 'table', label: '列表' }, { value: 'kanban', label: '看板' }]}
        activeKey="table"
        onChange={onChange}
        disabled
      />,
    );
    expect(screen.getAllByRole('tab')[0]).toBeDisabled();
    expect(screen.getAllByRole('tab')[1]).toBeDisabled();
  });

  it('keeps primary button activation and paper tag tones observable', () => {
    const onClick = vi.fn();
    render(
      <>
        <PaperButton type="primary" onClick={onClick}>保存任务</PaperButton>
        <PaperTag tone="danger">已逾期</PaperTag>
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByText('已逾期')).toHaveClass('paper-tag--danger');
  });

  it('preserves modal close behavior while using the paper modal shell', async () => {
    const onClose = vi.fn();
    render(
      <PaperModal open title="编辑任务" onClose={onClose} fixedFooter footer={<button type="button">保存</button>}>
        任务内容
      </PaperModal>,
    );

    expect(screen.getByRole('dialog', { name: '编辑任务' })).toBeInTheDocument();
    expect(document.querySelector('.paper-modal')).toBeInTheDocument();
    expect(document.querySelector('.paper-modal__footer')).toHaveTextContent('保存');
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('opens a popover on click and applies the paper floating class', async () => {
    render(
      <PaperPopover trigger="click" content={<div>选择日期</div>}>
        <button type="button">日期</button>
      </PaperPopover>,
    );

    fireEvent.click(screen.getByRole('button', { name: '日期' }));
    expect(await screen.findByText('选择日期')).toBeInTheDocument();
    expect(document.querySelector('.ant-popover')).toHaveClass('paper-floating');
  });

  it('no longer exports the zero-reference shells removed in the batch-1 cleanup', async () => {
    const paperModule = await import('./index');
    for (const removed of ['PaperCard', 'PaperInput', 'PaperListRow', 'PaperSection', 'PaperToolbar']) {
      expect(paperModule).not.toHaveProperty(removed);
    }
  });

  it('intercepts close animations with onBeforeClose, defaults stackLevel=2 zIndex, uses Figma close icon, and excludes AutoComplete from select padding', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const modalCss = readFileSync('src/components/paper/PaperModal.css', 'utf8');
    expect(modalCss).toContain(':not(.ant-select-customize-input):not(.ant-select-customize)');

    const onClose = vi.fn();
    let allowClose = false;
    const onBeforeClose = vi.fn(() => allowClose);

    render(
      <PaperModal
        open
        title="双层验证弹窗"
        stackLevel={2}
        onBeforeClose={onBeforeClose}
        onClose={onClose}
      >
        弹窗正文
      </PaperModal>,
    );

    const closeBtn = screen.getByRole('button', { name: '关闭弹窗' });
    expect(closeBtn.querySelector('[data-figma-icon="close"]')).toBeInTheDocument();
    expect(document.querySelector('.ant-modal-wrap')).toHaveStyle({ zIndex: '1020' });

    fireEvent.click(closeBtn);
    expect(onBeforeClose).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('.paper-modal--closing')).toBeNull();

    allowClose = true;
    fireEvent.click(closeBtn);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
