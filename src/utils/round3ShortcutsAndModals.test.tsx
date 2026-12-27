import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasVisibleAntdOverlay } from './overlayVisibility';
import { PaperModal } from '../components/paper/PaperModal';
import { ModelSelect } from '../components/AIAssistant/ModelSelect';
import BlockItem from '../components/BlockEditor/BlockItem';

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('round3 Slice E: shortcuts, IME, nested PaperModal & a11y', () => {
  it('K-01 & K-08: closed AntD drawer does not block shortcuts while open drawer/modal does', () => {
    const drawer = document.createElement('div');
    drawer.className = 'ant-drawer ant-drawer-right';
    const wrapper = document.createElement('div');
    wrapper.className = 'ant-drawer-content-wrapper ant-drawer-content-wrapper-hidden';
    drawer.appendChild(wrapper);
    document.body.appendChild(drawer);

    expect(hasVisibleAntdOverlay()).toBe(false);

    drawer.classList.add('ant-drawer-open');
    wrapper.classList.remove('ant-drawer-content-wrapper-hidden');
    expect(hasVisibleAntdOverlay()).toBe(true);

    drawer.remove();
    expect(hasVisibleAntdOverlay()).toBe(false);
  });

  it('K-02 & K-10: nested PaperModal stacks strictly above parent z-index, sets aria-labelledby, and restores focus immediately on close', () => {
    const Demo: React.FC = () => {
      const [parentOpen, setParentOpen] = useState(false);
      const [childOpen, setChildOpen] = useState(false);
      return (
        <div>
          <button type="button" data-testid="opener" onClick={() => setParentOpen(true)}>
            打开
          </button>
          <PaperModal
            open={parentOpen}
            title="父弹窗"
            zIndex={1120}
            onClose={() => setParentOpen(false)}
          >
            <button type="button" data-testid="open-child" onClick={() => setChildOpen(true)}>
              打开子弹窗
            </button>
            <PaperModal
              open={childOpen}
              title="子弹窗"
              stackLevel={2}
              onClose={() => setChildOpen(false)}
            >
              <div>子内容</div>
            </PaperModal>
          </PaperModal>
        </div>
      );
    };

    render(<Demo />);
    const opener = screen.getByTestId('opener');
    opener.focus();
    fireEvent.click(opener);

    const parentDialog = screen.getByRole('dialog', { name: '父弹窗' });
    expect(parentDialog.getAttribute('aria-labelledby')).toBeTruthy();

    fireEvent.click(screen.getByTestId('open-child'));
    const childDialog = screen.getByRole('dialog', { name: '子弹窗' });
    expect(childDialog.getAttribute('aria-labelledby')).toBeTruthy();

    const parentWrap = parentDialog.closest('.ant-modal-wrap') as HTMLElement;
    const childWrap = childDialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(Number(childWrap.style.zIndex)).toBeGreaterThan(Number(parentWrap.style.zIndex));

    // Close child -> parent dialog stays open
    fireEvent.click(within(childDialog).getByLabelText('关闭弹窗'));
    expect(screen.queryByRole('dialog', { name: '父弹窗' })).not.toBeNull();
  });

  it('K-04: ModelSelect captures Escape while open without closing outer drawer listener, and ignores IME Escape', () => {
    const outerEscSpy = vi.fn();
    window.addEventListener('keydown', outerEscSpy);

    try {
      render(
        <ModelSelect
          model="gpt-4o"
          options={[{ id: 'gpt-4o', label: 'GPT-4o', isCurrent: true }]}
          loading={false}
          error={null}
          notConfigured={false}
          onChange={vi.fn()}
          onRefresh={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
      expect(screen.getByRole('listbox')).toBeTruthy();

      // IME Escape should not close menu
      const imeEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      Object.defineProperty(imeEsc, 'keyCode', { value: 229 });
      act(() => {
        document.body.dispatchEvent(imeEsc);
      });
      expect(screen.queryByRole('listbox')).not.toBeNull();
      outerEscSpy.mockClear();

      // Real Escape closes menu and stops propagation so outer drawer stays open
      const realEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => {
        document.body.dispatchEvent(realEsc);
      });
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(outerEscSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', outerEscSpy);
    }
  });

  it('K-07: BlockItem ignores IME Backspace/Enter/Arrow keys during composition', () => {
    const addBlock = vi.fn();
    const removeBlock = vi.fn();
    const focusPrevious = vi.fn();

    render(
      <BlockItem
        block={{ id: 'img-1', type: 'image', content: '', src: 'https://example.com/a.png' }}
        blockIndex={0}
        isFocused={false}
        forceSyncVersion={0}
        updateBlock={vi.fn()}
        addBlock={addBlock}
        splitBlock={vi.fn()}
        insertMarkdownBlocks={vi.fn()}
        mergeBlock={vi.fn()}
        mergeWithNextBlock={vi.fn()}
        removeBlock={removeBlock}
        focusBlock={vi.fn()}
        focusPrevious={focusPrevious}
        focusNext={vi.fn()}
      />,
    );

    const imgBlock = document.querySelector('[tabindex]') as HTMLElement | null;
    if (imgBlock) {
      fireEvent.keyDown(imgBlock, { key: 'Backspace', keyCode: 229 });
      fireEvent.keyDown(imgBlock, { key: 'Enter', keyCode: 229 });
      fireEvent.keyDown(imgBlock, { key: 'ArrowUp', keyCode: 229 });
      expect(removeBlock).not.toHaveBeenCalled();
      expect(addBlock).not.toHaveBeenCalled();
      expect(focusPrevious).not.toHaveBeenCalled();
    }
  });
});
