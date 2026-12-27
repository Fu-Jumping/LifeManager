import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ReasoningEffortSelect } from './ReasoningEffortSelect';
import { REASONING_EFFORT_OPTIONS } from './reasoningEffortOptions';

describe('ReasoningEffortSelect', () => {
  it('chip 显示当前档位，弹层渲染四档与说明', () => {
    const onChange = vi.fn();
    render(<ReasoningEffortSelect value="medium" onChange={onChange} />);

    const trigger = screen.getByTestId('ai-chat-effort-trigger');
    expect(trigger).toHaveAttribute('aria-label', '思考强度');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveTextContent('思考 · 中');
    expect(screen.queryByTestId('ai-chat-effort-menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);

    const menu = screen.getByTestId('ai-chat-effort-menu');
    expect(menu).toBeInTheDocument();
    const options = screen.getAllByTestId('ai-chat-effort-option');
    expect(options.map((node) => node.dataset.effort)).toEqual([
      'default',
      'low',
      'medium',
      'high',
    ]);
    expect(options[2].dataset.current).toBe('true');
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('深度推理，响应更慢')).toBeInTheDocument();
  });

  it('点击选项回调新档位并收起弹层', () => {
    const onChange = vi.fn();
    render(<ReasoningEffortSelect value="default" onChange={onChange} />);

    fireEvent.click(screen.getByTestId('ai-chat-effort-trigger'));
    const options = screen.getAllByTestId('ai-chat-effort-option');
    fireEvent.click(options[3]);

    expect(onChange).toHaveBeenCalledWith('high');
    expect(screen.queryByTestId('ai-chat-effort-menu')).not.toBeInTheDocument();
  });

  it('支持键盘导航与 Enter 选中、Esc 关闭', () => {
    const onChange = vi.fn();
    render(<ReasoningEffortSelect value="default" onChange={onChange} />);

    const trigger = screen.getByTestId('ai-chat-effort-trigger');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getByTestId('ai-chat-effort-menu')).toBeInTheDocument();

    const menu = screen.getByTestId('ai-chat-effort-menu');
    expect(document.activeElement).toBe(menu);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    fireEvent.keyDown(menu, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('low');
    expect(screen.queryByTestId('ai-chat-effort-menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const reopened = screen.getByTestId('ai-chat-effort-menu');
    fireEvent.keyDown(reopened, { key: 'End' });
    fireEvent.keyDown(reopened, { key: ' ' });
    expect(onChange).toHaveBeenLastCalledWith('high');

    fireEvent.click(trigger);
    const again = screen.getByTestId('ai-chat-effort-menu');
    fireEvent.keyDown(again, { key: 'End' });
    fireEvent.keyDown(again, { key: 'Home' });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('default');

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByTestId('ai-chat-effort-menu'), { key: 'Escape' });
    expect(screen.queryByTestId('ai-chat-effort-menu')).not.toBeInTheDocument();
  });

  it('四档常量覆盖 default 与三档显式强度', () => {
    expect(REASONING_EFFORT_OPTIONS.map((option) => option.value)).toEqual([
      'default',
      'low',
      'medium',
      'high',
    ]);
  });

  it('AI-184: defers Escape when a higher modal dialog is open', () => {
    render(
      <div>
        <div role="dialog" aria-label="外部弹窗">modal</div>
        <ReasoningEffortSelect value="default" onChange={vi.fn()} />
      </div>,
    );
    fireEvent.click(screen.getByTestId('ai-chat-effort-trigger'));
    expect(screen.getByTestId('ai-chat-effort-menu')).toBeInTheDocument();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(screen.getByTestId('ai-chat-effort-menu')).toBeInTheDocument();
  });
});
