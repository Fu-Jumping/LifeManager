import { render, screen } from '@testing-library/react';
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
});
