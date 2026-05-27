import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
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
        onToggleInspector={vi.fn()}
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
        onToggleInspector={vi.fn()}
      />,
    );

    expect(screen.getByRole('region', { name: 'AI 对话工作台' })).toBeInTheDocument();
    expect(screen.getByRole('main', { name: '对话流' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '详情栏' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo', { name: '输入区' })).toBeInTheDocument();
  });

  it('can collapse inspector without unmounting the chat stream', () => {
    const onToggleInspector = vi.fn();
    render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Persistent Message</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
        onToggleInspector={onToggleInspector}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '展开详情' }));

    expect(screen.getByText('Persistent Message')).toBeInTheDocument();
    expect(onToggleInspector).toHaveBeenCalledWith(true);
  });
});
