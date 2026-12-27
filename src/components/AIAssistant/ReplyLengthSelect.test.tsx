import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ReplyLengthSelect } from './ReplyLengthSelect';
import { REPLY_LENGTH_OPTIONS } from './replyLengthOptions';

describe('ReplyLengthSelect', () => {
  it('displays current reply length chip and renders all 3 options in popover', () => {
    const onChange = vi.fn();
    render(<ReplyLengthSelect value="detailed" onChange={onChange} />);

    const trigger = screen.getByTestId('ai-chat-reply-length-trigger');
    expect(trigger).toHaveAttribute('aria-label', '回复篇幅与风格');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveTextContent('篇幅 · 详尽');
    expect(screen.queryByTestId('ai-chat-reply-length-menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);

    expect(screen.getByTestId('ai-chat-reply-length-menu')).toBeInTheDocument();
    const options = screen.getAllByTestId('ai-chat-reply-length-option');
    expect(options.map((node) => node.dataset.replyLength)).toEqual([
      'detailed',
      'balanced',
      'concise',
    ]);
    expect(options[0].dataset.current).toBe('true');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('calls onChange with selected reply length and closes popover', () => {
    const onChange = vi.fn();
    render(<ReplyLengthSelect value="detailed" onChange={onChange} />);

    fireEvent.click(screen.getByTestId('ai-chat-reply-length-trigger'));
    const options = screen.getAllByTestId('ai-chat-reply-length-option');
    fireEvent.click(options[2]);

    expect(onChange).toHaveBeenCalledWith('concise');
    expect(screen.queryByTestId('ai-chat-reply-length-menu')).not.toBeInTheDocument();
  });

  it('supports keyboard navigation, Enter selection and Esc dismissal', () => {
    const onChange = vi.fn();
    render(<ReplyLengthSelect value="detailed" onChange={onChange} />);

    const trigger = screen.getByTestId('ai-chat-reply-length-trigger');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = screen.getByTestId('ai-chat-reply-length-menu');
    expect(document.activeElement).toBe(menu);

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('balanced');
    expect(screen.queryByTestId('ai-chat-reply-length-menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const reopened = screen.getByTestId('ai-chat-reply-length-menu');
    fireEvent.keyDown(reopened, { key: 'End' });
    fireEvent.keyDown(reopened, { key: ' ' });
    expect(onChange).toHaveBeenLastCalledWith('concise');

    fireEvent.click(trigger);
    const again = screen.getByTestId('ai-chat-reply-length-menu');
    fireEvent.keyDown(again, { key: 'End' });
    fireEvent.keyDown(again, { key: 'Home' });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('detailed');

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByTestId('ai-chat-reply-length-menu'), { key: 'Escape' });
    expect(screen.queryByTestId('ai-chat-reply-length-menu')).not.toBeInTheDocument();
  });

  it('exports detailed, balanced and concise options', () => {
    expect(REPLY_LENGTH_OPTIONS.map((item) => item.value)).toEqual([
      'detailed',
      'balanced',
      'concise',
    ]);
  });

  it('AI-184: defers Escape when a higher modal dialog is open', () => {
    render(
      <div>
        <div role="dialog" aria-label="外部弹窗">modal</div>
        <ReplyLengthSelect value="detailed" onChange={vi.fn()} />
      </div>,
    );
    fireEvent.click(screen.getByTestId('ai-chat-reply-length-trigger'));
    expect(screen.getByTestId('ai-chat-reply-length-menu')).toBeInTheDocument();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(screen.getByTestId('ai-chat-reply-length-menu')).toBeInTheDocument();
  });
});
