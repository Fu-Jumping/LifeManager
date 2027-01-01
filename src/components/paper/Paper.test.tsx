import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  PaperModal,
  PaperPage,
  PaperPopover,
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
    expect(paperOverlays).toMatch(/html\[data-color-mode='dark'\] body:has\(\.task-manager-page-root\) \.ant-message-notice-content:has\(> \.ant-message-error\)\s*\{[^}]*background:\s*color-mix\(/);
    expect(paperOverlays).toMatch(/html\[data-color-mode='dark'\] body:has\(\.task-manager-page-root\) \.ant-message-error,\s*html\[data-color-mode='dark'\] body:has\(\.task-manager-page-root\) \.ant-message-error \.anticon\s*\{[^}]*color:\s*var\(--lm-paper-danger-strong\)/);
  });

  it('exposes reading and workbench page landmarks without dropping caller content', () => {
    const { rerender } = render(
      <PaperPage variant="reading" data-testid="reading-page">
        <button type="button">新建任务</button>
        <span>进行中</span>
      </PaperPage>,
    );

    expect(screen.getByRole('main', { name: '' })).toBe(screen.getByTestId('reading-page'));
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument();
    expect(screen.getByText('进行中')).toBeInTheDocument();
    expect(screen.getByTestId('reading-page')).toHaveClass('paper-page--reading');

    rerender(<PaperPage variant="workbench" data-testid="workbench-page">工作区</PaperPage>);
    expect(screen.getByTestId('workbench-page')).toHaveClass('paper-page--workbench');
    expect(screen.getByTestId('workbench-page')).toHaveTextContent('工作区');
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

  it('cancels pending close timer when reopened within 560ms so the reopened modal stays open', async () => {
    const { act } = await import('@testing-library/react');
    vi.useFakeTimers();
    const onClose = vi.fn();

    try {
      const { rerender } = render(
        <PaperModal open title="快开快关弹窗" onClose={onClose}>
          弹窗内容
        </PaperModal>,
      );

      expect(screen.getByRole('dialog', { name: '快开快关弹窗' })).toBeInTheDocument();

      rerender(
        <PaperModal open={false} title="快开快关弹窗" onClose={onClose}>
          弹窗内容
        </PaperModal>,
      );

      act(() => {
        vi.advanceTimersByTime(200);
      });

      rerender(
        <PaperModal open title="快开快关弹窗" onClose={onClose}>
          弹窗内容
        </PaperModal>,
      );

      act(() => {
        vi.advanceTimersByTime(600);
      });

      expect(screen.getByRole('dialog', { name: '快开快关弹窗' })).toBeInTheDocument();
      expect(document.querySelector('.paper-modal--closing')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses DSGhostButton for header actions and close button without importing AntD Button, and applies paper-floating-panel via AntD 6 classNames.root', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const modalSource = readFileSync('src/components/paper/PaperModal.tsx', 'utf8');
    const modalCss = readFileSync('src/components/paper/PaperModal.css', 'utf8');
    const paperSource = readFileSync('src/components/paper/Paper.tsx', 'utf8');

    expect(modalSource).not.toMatch(/\bButton\b/);
    expect(paperSource).not.toContain('overlayClassName={`paper-floating');
    expect(modalCss).toMatch(/\.paper-modal__body\s*\{[^}]*position:\s*relative/);
    expect(modalCss).not.toMatch(/\.paper-modal__shell\s*\{[^}]*box-sizing:\s*border-box/);

    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <>
        <PaperModal
          open
          title="操作按钮弹窗"
          onClose={() => undefined}
          headerActions={[
            { key: 'edit', label: '编辑', icon: <span data-testid="edit-icon" />, onClick: onEdit },
            { key: 'del', label: '删除', icon: <span data-testid="del-icon" />, onClick: onDelete, danger: true },
          ]}
        >
          内容
        </PaperModal>
        <PaperPopover trigger="click" content={<div>气泡内容</div>}>
          <button type="button">触发气泡</button>
        </PaperPopover>
      </>,
    );

    const closeBtn = screen.getByRole('button', { name: '关闭弹窗' });
    const editBtn = screen.getByRole('button', { name: '编辑' });
    const delBtn = screen.getByRole('button', { name: '删除' });

    expect(closeBtn).toHaveClass('lm-ds-ghost-btn', 'paper-modal__header-action--close');
    expect(closeBtn).not.toHaveClass('ant-btn');
    expect(editBtn).toHaveClass('lm-ds-ghost-btn', 'paper-modal__header-action');
    expect(delBtn).toHaveClass('lm-ds-ghost-btn', 'paper-modal__header-action--danger');

    fireEvent.click(editBtn);
    fireEvent.click(delBtn);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '触发气泡' }));
    expect(await screen.findByText('气泡内容')).toBeInTheDocument();
    expect(document.querySelector('.ant-popover')).toHaveClass('paper-floating', 'paper-floating-panel');
  });

  it('blocks closing when closeDisabled is true and sets inert immediately on close', async () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      const { rerender } = render(
        <PaperModal open closeDisabled title="锁定弹窗" onClose={onClose}>
          <input aria-label="输入框" />
        </PaperModal>,
      );

      const closeBtn = screen.getByRole('button', { name: '关闭弹窗' });
      expect(closeBtn).toBeDisabled();
      fireEvent.click(closeBtn);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();

      rerender(
        <PaperModal open closeDisabled={false} title="锁定弹窗" onClose={onClose}>
          <input aria-label="输入框" />
        </PaperModal>,
      );

      fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
      expect(onClose).toHaveBeenCalledTimes(1);

      rerender(
        <PaperModal open={false} closeDisabled={false} title="锁定弹窗" onClose={onClose}>
          <input aria-label="输入框" />
        </PaperModal>,
      );

      const shell = document.querySelector('.paper-modal__shell');
      expect(shell).toHaveAttribute('inert');
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports optional hideHeader and fixed shellHeight with ariaLabel for the settings center', () => {
    render(
      <PaperModal
        open
        title="用户选项"
        ariaLabel="用户选项"
        hideHeader
        shellHeight="fixed"
        onClose={vi.fn()}
        dataTestId="frameless-fixed-shell"
      >
        <div>设置主体</div>
      </PaperModal>,
    );

    const dialog = screen.getByRole('dialog', { name: '用户选项' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.getAttribute('aria-labelledby')).toBeNull();
    expect(document.querySelector('.paper-modal__header')).toBeNull();

    const shell = screen.getByTestId('frameless-fixed-shell');
    expect(shell).toHaveClass('paper-modal__shell--frameless');
    expect(shell).toHaveClass('paper-modal__shell--fixed-height');
    expect(shell.getAttribute('style') ?? '').not.toContain('height:');
  });

  it('PR1-11 & HS-4: applies paper-modal__shell--fixed-footer on shell and keeps stateless transient-scrollbars on body scroll', async () => {
    render(
      <PaperModal
        open
        title="无顶栏定底弹窗"
        ariaLabel="无顶栏定底弹窗"
        hideHeader
        fixedFooter
        footer={<button type="button">确定</button>}
        onClose={vi.fn()}
        dataTestId="frameless-fixed-footer-shell"
      >
        <div style={{ height: 1200 }}>超长内容</div>
      </PaperModal>,
    );

    const shell = screen.getByTestId('frameless-fixed-footer-shell');
    expect(shell).toHaveClass('paper-modal__shell--frameless');
    expect(shell).toHaveClass('paper-modal__shell--fixed-footer');

    const body = shell.querySelector('.paper-modal__body') as HTMLDivElement;
    expect(body).toHaveClass('transient-scrollbars');
    expect(body).not.toHaveClass('is-scrolling');

    fireEvent.scroll(body, { target: { scrollTop: 120 } });
    expect(body.scrollTop).toBe(120);
    expect(body).toHaveClass('transient-scrollbars');
    expect(body).not.toHaveClass('is-scrolling');
  });

  it('T13-05: styles AntD 6 .ant-modal-container alongside .ant-modal-content in paper-overlays.css', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const overlaysCss = readFileSync('src/styles/paper-overlays.css', 'utf8');

    expect(overlaysCss).toContain('.paper-modal-compat.ant-modal .ant-modal-container');
    expect(overlaysCss).toContain('.ant-modal .ant-modal-container');
    expect(overlaysCss).toContain('.paper-modal-compat.ant-modal .ant-modal-content');
    expect(overlaysCss).toContain('.ant-modal .ant-modal-content');
  });

  it('T13-09: automatically increments stackLevel and zIndex for nested PaperModal and observes deep subtree mutations', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const modalSource = readFileSync('src/components/paper/PaperModal.tsx', 'utf8');
    expect(modalSource).toMatch(
      /mutationObserver\.observe\(bodyRef\.current,\s*\{\s*childList:\s*true,\s*subtree:\s*true,\s*attributes:\s*true,\s*attributeFilter:\s*\['class',\s*'style',\s*'hidden',\s*'open'\],\s*\}\)/,
    );

    render(
      <PaperModal open title="外层弹窗" onClose={vi.fn()}>
        <div>
          外层内容
          <PaperModal open title="内层嵌套弹窗" onClose={vi.fn()}>
            <div>内层内容</div>
          </PaperModal>
        </div>
      </PaperModal>,
    );

    const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap'));
    const dialogs = Array.from(document.querySelectorAll('.paper-modal'));
    expect(wraps).toHaveLength(2);
    expect(dialogs[0]).toHaveClass('paper-modal--stack-base');
    expect(dialogs[1]).toHaveClass('paper-modal--stack-top');
    expect(wraps[1]).toHaveStyle({ zIndex: '1100' });
  });

  it('AUD-058 & AUD-064: marks wrap closing immediately for hasVisibleOverlay() and restores focus to trigger after 560ms close (standalone Escape + nested stackLevel=2)', async () => {
    const { act } = await import('@testing-library/react');
    const { useState } = await import('react');
    const { hasVisibleOverlay } = await import('../../utils/overlayVisibility');

    vi.useFakeTimers();
    try {
      const Harness = () => {
        const [standaloneOpen, setStandaloneOpen] = useState(false);
        const [outerOpen, setOuterOpen] = useState(false);
        const [innerOpen, setInnerOpen] = useState(false);
        return (
          <div>
            <button type="button" data-testid="standalone-trigger" onClick={() => setStandaloneOpen(true)}>
              打开独立弹窗
            </button>
            <PaperModal open={standaloneOpen} title="独立焦点弹窗" onClose={() => setStandaloneOpen(false)}>
              <input data-testid="standalone-input" aria-label="独立输入" />
            </PaperModal>

            <button type="button" data-testid="outer-trigger" onClick={() => setOuterOpen(true)}>
              打开外层
            </button>
            <PaperModal open={outerOpen} title="外层焦点弹窗" onClose={() => setOuterOpen(false)}>
              <button type="button" data-testid="inner-trigger" onClick={() => setInnerOpen(true)}>
                打开内层
              </button>
              <PaperModal
                open={innerOpen}
                stackLevel={2}
                title="内层焦点弹窗"
                onClose={() => setInnerOpen(false)}
              >
                <input data-testid="inner-input" aria-label="内层输入" />
              </PaperModal>
            </PaperModal>
          </div>
        );
      };

      render(<Harness />);

      // 1) Standalone modal: open via trigger, close via Escape -> wrap marked closing immediately, focus restored only after 560ms
      const standaloneTrigger = screen.getByTestId('standalone-trigger');
      standaloneTrigger.focus();
      fireEvent.click(standaloneTrigger);

      const standaloneInput = screen.getByTestId('standalone-input');
      standaloneInput.focus();
      expect(hasVisibleOverlay()).toBe(true);

      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27 });
      expect(document.querySelector('.ant-modal-wrap')).toHaveClass('paper-modal-wrap--closing');
      expect(hasVisibleOverlay()).toBe(false);
      expect(document.activeElement).not.toBe(standaloneTrigger);

      await act(async () => {
        vi.advanceTimersByTime(600);
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(standaloneTrigger);

      // 2) Nested stackLevel=2 modal: closing inner restores focus to innerTrigger inside outer; closing outer restores to outerTrigger
      const outerTrigger = screen.getByTestId('outer-trigger');
      outerTrigger.focus();
      fireEvent.click(outerTrigger);

      const innerTrigger = screen.getByTestId('inner-trigger');
      innerTrigger.focus();
      fireEvent.click(innerTrigger);

      const innerInput = screen.getByTestId('inner-input');
      innerInput.focus();
      expect(hasVisibleOverlay()).toBe(true);

      const closeButtons = screen.getAllByRole('button', { name: '关闭弹窗' });
      fireEvent.click(closeButtons[closeButtons.length - 1]);
      const wrapsDuringInnerClose = Array.from(document.querySelectorAll('.ant-modal-wrap'));
      expect(wrapsDuringInnerClose[1]).toHaveClass('paper-modal-wrap--closing');
      expect(document.activeElement).not.toBe(innerTrigger);

      await act(async () => {
        vi.advanceTimersByTime(600);
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(innerTrigger);
      expect(hasVisibleOverlay()).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
      expect(document.querySelector('.ant-modal-wrap')).toHaveClass('paper-modal-wrap--closing');
      expect(hasVisibleOverlay()).toBe(false);
      expect(document.activeElement).not.toBe(outerTrigger);

      await act(async () => {
        vi.advanceTimersByTime(600);
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(outerTrigger);
    } finally {
      vi.useRealTimers();
    }
  });

  it('yields Escape to equal-zIndex later modals and ignores repeated Escape key events', () => {
    const onClose = vi.fn();
    render(
      <PaperModal open title="底层表单弹窗" onClose={onClose}>
        内容
      </PaperModal>,
    );

    // Equal zIndex=1000 later overlay (e.g. AntD modal.confirm) must take Escape priority
    const topConfirmWrap = document.createElement('div');
    topConfirmWrap.className = 'ant-modal-wrap';
    topConfirmWrap.style.zIndex = '1000';
    topConfirmWrap.innerHTML = '<div class="ant-modal">确认</div>';
    document.body.appendChild(topConfirmWrap);

    try {
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
      expect(onClose).not.toHaveBeenCalled();

      topConfirmWrap.remove();

      // Held Escape key-repeat must not cascade-close
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27, repeat: true });
      expect(onClose).not.toHaveBeenCalled();

      // Single Escape closes once no higher/equal later overlay remains
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      topConfirmWrap.remove();
    }
  });

  it('captures and restores trigger focus for conditionally-mounted PaperModal under StrictMode', async () => {
    const { act } = await import('@testing-library/react');
    const { StrictMode, useState } = await import('react');

    const ConditionalHarness = () => {
      const [mounted, setMounted] = useState(false);
      return (
        <div>
          <button type="button" data-testid="cond-trigger" onClick={() => setMounted(true)}>
            打开条件弹窗
          </button>
          {mounted ? (
            <PaperModal open title="条件挂载弹窗" onClose={() => setMounted(false)}>
              <input data-testid="cond-input" aria-label="条件输入" />
            </PaperModal>
          ) : null}
        </div>
      );
    };

    render(
      <StrictMode>
        <ConditionalHarness />
      </StrictMode>,
    );

    const trigger = screen.getByTestId('cond-trigger');
    trigger.focus();
    fireEvent.click(trigger);

    const input = await screen.findByTestId('cond-input');
    input.focus();
    expect(document.activeElement).toBe(input);

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId('cond-input')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('dismisses PaperPopover on Escape without deadlocking an enclosing PaperModal and restores trigger focus', async () => {
    const { act } = await import('@testing-library/react');
    const onModalClose = vi.fn();

    render(
      <PaperModal open title="含气泡弹窗" onClose={onModalClose}>
        <PaperPopover trigger="click" destroyOnHidden content={<div data-testid="popover-inner">气泡详情</div>}>
          <button type="button" data-testid="popover-trigger">
            打开气泡
          </button>
        </PaperPopover>
      </PaperModal>,
    );

    const popTrigger = screen.getByTestId('popover-trigger');
    popTrigger.focus();
    fireEvent.click(popTrigger);
    expect(await screen.findByTestId('popover-inner')).toBeInTheDocument();

    // First Escape closes PaperPopover only (does not close PaperModal) and returns focus to trigger
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onModalClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(popTrigger);
    await waitFor(() => {
      expect(screen.queryByTestId('popover-inner')).toBeNull();
    }, { timeout: 2500 });

    // Second Escape closes the enclosing PaperModal cleanly
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
    expect(onModalClose).toHaveBeenCalledTimes(1);
  });

  it('elevates PaperPopover zIndex inside stackLevel=3 PaperModal, respects nested PaperPopovers, and ignores leaving dropdowns on Escape', async () => {
    const { act } = await import('@testing-library/react');
    const onModalClose = vi.fn();

    render(
      <PaperModal open stackLevel={3} title="三层弹窗" onClose={onModalClose}>
        <PaperPopover
          trigger="click"
          destroyOnHidden
          content={(
            <div data-testid="outer-popover">
              外层气泡
              <PaperPopover
                trigger="click"
                destroyOnHidden
                zIndex={1120}
                content={<div data-testid="inner-popover">内层气泡</div>}
              >
                <button type="button" data-testid="inner-popover-trigger">
                  打开内层气泡
                </button>
              </PaperPopover>
            </div>
          )}
        >
          <button type="button" data-testid="l3-popover-trigger">
            打开三层气泡
          </button>
        </PaperPopover>
      </PaperModal>,
    );

    // Mount a leaving dropdown that should NOT block Escape
    const leavingDropdown = document.createElement('div');
    leavingDropdown.className = 'ant-select-dropdown ant-slide-up-leave ant-slide-up-leave-active';
    leavingDropdown.style.zIndex = '2000';
    document.body.appendChild(leavingDropdown);

    try {
      const outerTrigger = screen.getByTestId('l3-popover-trigger');
      outerTrigger.focus();
      fireEvent.click(outerTrigger);
      const outerContent = await screen.findByTestId('outer-popover');
      const outerPopoverRoot = outerContent.closest('.ant-popover') as HTMLElement | null;
      expect(outerPopoverRoot).not.toBeNull();
      expect(Number.parseInt(outerPopoverRoot?.style.zIndex || '0', 10)).toBeGreaterThanOrEqual(1070);

      const innerTrigger = screen.getByTestId('inner-popover-trigger');
      innerTrigger.focus();
      fireEvent.click(innerTrigger);
      expect(await screen.findByTestId('inner-popover')).toBeInTheDocument();

      // First Escape closes only the higher inner popover
      await act(async () => {
        fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(screen.queryByTestId('inner-popover')).toBeNull();
      }, { timeout: 2500 });
      expect(screen.getByTestId('outer-popover')).toBeInTheDocument();
      expect(onModalClose).not.toHaveBeenCalled();

      // Second Escape closes the outer popover (ignoring the leaving dropdown) and restores focus
      await act(async () => {
        fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(screen.queryByTestId('outer-popover')).toBeNull();
      }, { timeout: 2500 });
      expect(onModalClose).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(outerTrigger);

      // Third Escape closes the stackLevel=3 modal
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape', keyCode: 27 });
      expect(onModalClose).toHaveBeenCalledTimes(1);
    } finally {
      leavingDropdown.remove();
    }
  });

  it('resets titlebar inset for fullscreen portaled modals, guards disabled button hovers, and uses strong accent focus borders', () => {
    const fsModule = (
      process as unknown as {
        getBuiltinModule: (name: 'fs') => { readFileSync: (p: string, enc: 'utf8') => string };
      }
    ).getBuiltinModule('fs');
    const modalCss = fsModule.readFileSync('src/components/paper/PaperModal.css', 'utf8');
    const overlaysCss = fsModule.readFileSync('src/styles/paper-overlays.css', 'utf8');

    expect(modalCss).toMatch(/body:has\(\.lm-app-shell--fullscreen\)\s+\.paper-modal-root\s*\{[^}]*--lm-shell-titlebar-height:\s*0px;/);
    expect(modalCss).toContain('.paper-modal__footer .ant-btn-primary:not(:disabled):not(.ant-btn-disabled):hover');
    expect(modalCss).toContain('.paper-modal__footer .ant-btn:disabled:not(.ant-btn-loading)');
    expect(modalCss).toMatch(/\.paper-modal__shell\s+\.ant-input:focus[\s\S]*?border-color:\s*var\(--paper-modal-accent-strong\)\s*!important;/);
    expect(overlaysCss).toContain('.paper-modal-root .paper-modal__footer .ant-btn:disabled:not(.ant-btn-loading)');
    expect(overlaysCss).toMatch(/\.paper-modal-root\s+\.paper-modal__shell\s+\.ant-input:focus[\s\S]*?border-color:\s*var\(--lm-paper-accent-strong\)\s*!important;/);
  });
});
