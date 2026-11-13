import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { ChatShell } from './ChatShell';

describe('ChatShell', () => {
  it('renders replaceable shell slots', () => {
    render(
      <ChatShell
        header={<div>Header Slot</div>}
        stream={<div>Stream Slot</div>}
        inspector={<div>Inspector Slot</div>}
        composer={<div>Composer Slot</div>}
        inspectorOpen
      />,
    );

    expect(screen.getByText('Header Slot')).toBeInTheDocument();
    expect(screen.getByText('Stream Slot')).toBeInTheDocument();
    expect(screen.getByText('Inspector Slot')).toBeInTheDocument();
    expect(screen.getByText('Composer Slot')).toBeInTheDocument();
  });

  it('exposes stable workbench landmarks for future renderer replacement', () => {
    render(
      <ChatShell
        header={<div>Header Slot</div>}
        stream={<div>Stream Slot</div>}
        inspector={<div>Inspector Slot</div>}
        composer={<div>Composer Slot</div>}
        inspectorOpen
      />,
    );

    expect(screen.getByRole('region', { name: 'AI 对话工作台' })).toBeInTheDocument();
    expect(screen.getByRole('main', { name: '对话流' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '详情栏' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo', { name: '输入区' })).toBeInTheDocument();
  });

  it('keeps the inspector rail mounted when the detail panel is closed', () => {
    render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Persistent Message</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
      />,
    );

    // 面板关闭只是隐藏详情区，详情栏地标与对话流必须保持挂载。
    const inspector = screen.getByRole('complementary', { name: '详情栏' });
    expect(inspector).toHaveAttribute('data-open', 'false');
    expect(screen.getByText('Persistent Message')).toBeInTheDocument();
  });

  it('never renders a floating back-to-bottom button', () => {
    render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
        scrollSignal="1:busy:1"
      />,
    );

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    expect(document.querySelector('.aiwb-jump')).toBeNull();
  });
});

describe('ChatShell clarificationDock 插槽（输入框上方提问卡片）', () => {
  const renderWithDock = (overrides: Record<string, unknown> = {}) => render(
    <ChatShell
      header={<div>Header</div>}
      stream={<div>Stream</div>}
      inspector={<div>Inspector</div>}
      composer={<div>Composer Slot</div>}
      clarificationDock={<div>Dock Slot</div>}
      inspectorOpen
      {...overrides}
    />,
  );

  const getFooterChildrenText = () => {
    const footer = screen.getByRole('contentinfo', { name: '输入区' });
    return Array.from(footer.children).map((node) => node.textContent);
  };

  it('renders the dock slot before the composer in the non-empty branch', () => {
    renderWithDock();

    const footer = screen.getByRole('contentinfo', { name: '输入区' });
    expect(within(footer).getByText('Dock Slot')).toBeInTheDocument();
    // dock 渲染在 composer 之前（输入框上方）。
    expect(getFooterChildrenText()).toEqual(['Dock Slot', 'Composer Slot']);
  });

  it('renders the dock slot before the composer in the startup branch', () => {
    renderWithDock({ isEmpty: true, startup: <div>Startup</div> });

    // 启动态分支同样渲染 dock 插槽，且位于 composer 之前。
    expect(screen.getByText('Startup')).toBeInTheDocument();
    expect(getFooterChildrenText()).toEqual(['Dock Slot', 'Composer Slot']);
  });

  it('leaves no empty dock wrapper DOM when the slot is absent', () => {
    renderWithDock({ clarificationDock: undefined });

    // 不传插槽时不留任何空壳 DOM：footer 内只有 composer。
    expect(getFooterChildrenText()).toEqual(['Composer Slot']);
  });
});
