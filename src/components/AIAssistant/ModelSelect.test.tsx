import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ModelSelect } from './ModelSelect';
import type { ResolvedAIModelOption } from './modelSelectUtils';

const options: ResolvedAIModelOption[] = [
  { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B', isCurrent: true },
  { id: 'THUDM/GLM-4-9B', label: 'THUDM/GLM-4-9B', isCurrent: false },
  { id: 'deepseek-ai/DeepSeek-V3', label: 'deepseek-ai/DeepSeek-V3', isCurrent: false },
];

const renderModelSelect = (overrides: Partial<Parameters<typeof ModelSelect>[0]> = {}) => {
  const handlers = {
    onChange: vi.fn(),
    onRefresh: vi.fn(),
  };

  render(
    <ModelSelect
      model="Qwen/Qwen3-8B"
      options={options}
      loading={false}
      error={null}
      notConfigured={false}
      providerLabel="SiliconFlow"
      {...handlers}
      {...overrides}
    />,
  );

  return handlers;
};

const openMenu = () => {
  fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
  return screen.getByTestId('ai-chat-model-menu');
};

describe('ModelSelect', () => {
  it('shows the current model on the trigger and opens the menu with real options', () => {
    renderModelSelect();

    const trigger = screen.getByTestId('ai-chat-model-trigger');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveTextContent('Qwen/Qwen3-8B');
    expect(trigger.querySelectorAll('svg')).toHaveLength(1);

    const menu = openMenu();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(menu).toBeInTheDocument();

    const rendered = screen.getAllByTestId('ai-chat-model-option');
    expect(rendered.map((node) => node.dataset.modelId)).toEqual(options.map((item) => item.id));
    expect(screen.getByText('当前')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Qwen3-8B/, selected: true })).toBeInTheDocument();
  });

  it('filters options by search keyword', () => {
    renderModelSelect();
    openMenu();

    fireEvent.change(screen.getByLabelText('搜索模型'), { target: { value: 'glm' } });

    const rendered = screen.getAllByTestId('ai-chat-model-option');
    expect(rendered).toHaveLength(1);
    expect(rendered[0].dataset.modelId).toBe('THUDM/GLM-4-9B');
  });

  it('selects an option, closes the menu, and resets the keyword', () => {
    const handlers = renderModelSelect();
    openMenu();

    fireEvent.change(screen.getByLabelText('搜索模型'), { target: { value: 'glm' } });
    fireEvent.click(screen.getAllByTestId('ai-chat-model-option')[0]);

    expect(handlers.onChange).toHaveBeenCalledWith('THUDM/GLM-4-9B');
    expect(screen.queryByTestId('ai-chat-model-menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    expect(screen.getByLabelText('搜索模型')).toHaveValue('');
  });

  it('supports keyboard navigation with arrows and Enter', () => {
    const handlers = renderModelSelect();
    openMenu();

    const search = screen.getByLabelText('搜索模型');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(handlers.onChange).toHaveBeenCalledWith('THUDM/GLM-4-9B');
  });

  it('closes on Escape and on outside pointer down', () => {
    renderModelSelect();
    openMenu();

    fireEvent.keyDown(screen.getByLabelText('搜索模型'), { key: 'Escape' });
    expect(screen.queryByTestId('ai-chat-model-menu')).not.toBeInTheDocument();

    openMenu();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('ai-chat-model-menu')).not.toBeInTheDocument();
  });

  it('renders loading placeholder while fetching and empty hint when nothing matches', () => {
    const { rerender } = render(
      <ModelSelect
        model="m"
        options={[]}
        loading
        error={null}
        notConfigured={false}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    expect(screen.getByText('正在获取模型列表…')).toBeInTheDocument();

    rerender(
      <ModelSelect
        model="m"
        options={[{ id: 'm', label: 'm', isCurrent: true }]}
        loading={false}
        error={null}
        notConfigured={false}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('搜索模型'), { target: { value: 'zzz' } });
    expect(screen.getByText('无匹配模型')).toBeInTheDocument();
  });

  it('surfaces discovery errors with a retry action', async () => {
    const handlers = renderModelSelect({ error: 'API Key 无效' });
    openMenu();

    const errorLine = screen.getByTestId('ai-chat-model-error');
    expect(errorLine).toHaveTextContent('API Key 无效');

    fireEvent.click(screen.getByTestId('ai-chat-model-retry'));
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('ai-chat-model-refresh'));
    await waitFor(() => expect(handlers.onRefresh).toHaveBeenCalledTimes(2));
  });

  it('shows the not-configured hint without search or refresh and focuses menu for Escape', () => {
    renderModelSelect({ notConfigured: true });

    const menu = openMenu();

    expect(screen.getByTestId('ai-chat-model-not-configured')).toHaveTextContent('请先在设置中完成 AI 接入配置');
    expect(screen.queryByLabelText('搜索模型')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-chat-model-refresh')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(menu);

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByTestId('ai-chat-model-menu')).not.toBeInTheDocument();
  });

  it('supports Home and End keyboard navigation on the menu', () => {
    const handlers = renderModelSelect();
    const menu = openMenu();

    fireEvent.keyDown(menu, { key: 'End' });
    fireEvent.keyDown(menu, { key: 'Enter' });
    expect(handlers.onChange).toHaveBeenCalledWith('deepseek-ai/DeepSeek-V3');

    openMenu();
    const nextMenu = screen.getByTestId('ai-chat-model-menu');
    fireEvent.keyDown(nextMenu, { key: 'End' });
    fireEvent.keyDown(nextMenu, { key: 'Home' });
    fireEvent.keyDown(nextMenu, { key: 'Enter' });
    expect(handlers.onChange).toHaveBeenLastCalledWith('Qwen/Qwen3-8B');
  });

  it('disables the refresh button while loading', () => {
    renderModelSelect({ loading: true });
    openMenu();

    expect(screen.getByTestId('ai-chat-model-refresh')).toBeDisabled();
  });

  it('closes menu and triggers onOpenSettings when clicking configure endpoint in configured and unconfigured states', () => {
    const onOpenSettings = vi.fn();
    const { rerender } = render(
      <ModelSelect
        model="gpt-4.1-mini"
        options={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }]}
        loading={false}
        error={null}
        notConfigured={false}
        onOpenSettings={onOpenSettings}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    openMenu();
    fireEvent.click(screen.getByTestId('ai-chat-model-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ai-chat-model-menu')).toBeNull();

    rerender(
      <ModelSelect
        model=""
        options={[]}
        loading={false}
        error={null}
        notConfigured
        onOpenSettings={onOpenSettings}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    openMenu();
    expect(screen.getByTestId('ai-chat-model-not-configured')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-chat-model-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('ai-chat-model-menu')).toBeNull();
  });

  it('supports reasoning effort slider and tick clicks without selecting a model on slider keys', () => {
    const onReasoningEffortChange = vi.fn();
    const handlers = renderModelSelect({
      reasoningEffort: 'low',
      onReasoningEffortChange,
    });

    openMenu();
    const slider = screen.getByTestId('ai-chat-effort-slider') as HTMLInputElement;
    expect(slider.value).toBe('1');
    expect(screen.getByTestId('ai-chat-effort-value')).toHaveTextContent('低');

    fireEvent.change(slider, { target: { value: '3' } });
    expect(onReasoningEffortChange).toHaveBeenCalledWith('high');

    fireEvent.keyDown(slider, { key: 'Home' });
    fireEvent.keyDown(slider, { key: 'End' });
    fireEvent.keyDown(slider, { key: 'Enter' });
    expect(handlers.onChange).not.toHaveBeenCalled();

    const mediumTick = screen
      .getAllByTestId('ai-chat-effort-option')
      .find((el) => el.dataset.effort === 'medium') as HTMLButtonElement;
    fireEvent.click(mediumTick);
    expect(onReasoningEffortChange).toHaveBeenLastCalledWith('medium');
  });

  it('updates sliding reply-length indicator index and triggers callback', () => {
    const onReplyLengthChange = vi.fn();
    const { rerender } = render(
      <ModelSelect
        model="gpt-4.1-mini"
        options={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }]}
        loading={false}
        error={null}
        notConfigured={false}
        replyLength="detailed"
        onReplyLengthChange={onReplyLengthChange}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    openMenu();
    const indicator = screen.getByTestId('ai-chat-reply-length-indicator');
    expect(indicator.style.getPropertyValue('--seg-index')).toBe('0');

    const balancedBtn = screen
      .getAllByTestId('ai-chat-reply-length-option')
      .find((el) => el.dataset.replyLength === 'balanced') as HTMLButtonElement;
    fireEvent.click(balancedBtn);
    expect(onReplyLengthChange).toHaveBeenCalledWith('balanced');

    rerender(
      <ModelSelect
        model="gpt-4.1-mini"
        options={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }]}
        loading={false}
        error={null}
        notConfigured={false}
        replyLength="balanced"
        onReplyLengthChange={onReplyLengthChange}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ai-chat-reply-length-indicator').style.getPropertyValue('--seg-index')).toBe('1');

    rerender(
      <ModelSelect
        model="gpt-4.1-mini"
        options={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }]}
        loading={false}
        error={null}
        notConfigured={false}
        replyLength="concise"
        onReplyLengthChange={onReplyLengthChange}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ai-chat-reply-length-indicator').style.getPropertyValue('--seg-index')).toBe('2');
  });

  it('clamps highlightIndex when options shrink after refresh so Enter and ArrowUp work immediately (#68 #17)', () => {
    const onChange = vi.fn();
    const initialOptions: ResolvedAIModelOption[] = [
      { id: 'm-0', label: 'm-0', isCurrent: true },
      { id: 'm-1', label: 'm-1', isCurrent: false },
      { id: 'm-2', label: 'm-2', isCurrent: false },
      { id: 'm-3', label: 'm-3', isCurrent: false },
      { id: 'm-4', label: 'm-4', isCurrent: false },
      { id: 'm-5', label: 'm-5', isCurrent: false },
    ];
    const shrunkOptions: ResolvedAIModelOption[] = [
      { id: 'm-0', label: 'm-0', isCurrent: true },
      { id: 'm-1', label: 'm-1', isCurrent: false },
    ];

    const { rerender } = render(
      <ModelSelect
        model="m-0"
        options={initialOptions}
        loading={false}
        error={null}
        notConfigured={false}
        onChange={onChange}
        onRefresh={vi.fn()}
      />,
    );

    openMenu();
    const search = screen.getByLabelText('搜索模型');
    fireEvent.keyDown(search, { key: 'End' });
    expect(screen.getAllByTestId('ai-chat-model-option')[5]).toHaveAttribute('data-highlight', 'true');

    // 刷新后列表缩短为 2 项（keyword 不变），高亮应立即钳制到末项 index=1
    rerender(
      <ModelSelect
        model="m-0"
        options={shrunkOptions}
        loading={false}
        error={null}
        notConfigured={false}
        onChange={onChange}
        onRefresh={vi.fn()}
      />,
    );
    const afterShrink = screen.getAllByTestId('ai-chat-model-option');
    expect(afterShrink).toHaveLength(2);
    expect(afterShrink[1]).toHaveAttribute('data-highlight', 'true');

    // 按一次 ArrowUp 立即回到 index=0 并可回车选中
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    expect(screen.getAllByTestId('ai-chat-model-option')[0]).toHaveAttribute('data-highlight', 'true');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('m-0');
  });

  it('defers Escape when an external modal dialog or rename input is active and closes on focusout (#68 #5)', () => {
    const externalEscSpy = vi.fn();
    render(
      <div>
        <div role="dialog" aria-label="设置弹窗" data-testid="external-settings-dialog">设置</div>
        <button type="button" data-testid="external-focus-btn">外部焦点</button>
        <ModelSelect
          model="Qwen/Qwen3-8B"
          options={options}
          loading={false}
          error={null}
          notConfigured={false}
          onChange={vi.fn()}
          onRefresh={vi.fn()}
        />
      </div>,
    );

    openMenu();
    window.addEventListener('keydown', externalEscSpy);
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(externalEscSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('ai-chat-model-menu')).toBeInTheDocument();

      // focusout 移出 ModelSelect 时自动关闭
      fireEvent.focusOut(screen.getByLabelText('搜索模型'), {
        relatedTarget: screen.getByTestId('external-focus-btn'),
      });
      expect(screen.queryByTestId('ai-chat-model-menu')).not.toBeInTheDocument();
    } finally {
      window.removeEventListener('keydown', externalEscSpy);
    }
  });

  it('AI-181: binds aria-activedescendant to option ids and recalculates menuShiftX on window resize', () => {
    const mockRight = 900;
    let mockBoundaryRight = 800;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('aiwb-workspace__main')) {
          return { width: mockBoundaryRight, height: 600, top: 0, left: 0, right: mockBoundaryRight, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        }
        if (this.classList.contains('aiwb-model-menu')) {
          const shift = Number.parseFloat(this.style.getPropertyValue('--aiwb-model-menu-shift-x')) || 0;
          return { width: 300, height: 320, top: 200, left: mockRight - 300 + shift, right: mockRight + shift, bottom: 520, x: mockRight - 300 + shift, y: 200, toJSON: () => ({}) } as DOMRect;
        }
        return { width: 120, height: 32, top: 530, left: 600, right: 720, bottom: 562, x: 600, y: 530, toJSON: () => ({}) } as DOMRect;
      });

    try {
      render(
        <div className="aiwb-workspace__main">
          <ModelSelect
            model="Qwen/Qwen3-8B"
            options={options}
            loading={false}
            error={null}
            notConfigured={false}
            onChange={vi.fn()}
            onRefresh={vi.fn()}
          />
        </div>,
      );

      openMenu();
      const search = screen.getByLabelText('搜索模型');
      const opts = screen.getAllByTestId('ai-chat-model-option');
      expect(opts[0].id).toBeTruthy();
      expect(search).toHaveAttribute('aria-activedescendant', opts[0].id);

      fireEvent.keyDown(search, { key: 'ArrowDown' });
      expect(search).toHaveAttribute('aria-activedescendant', opts[1].id);

      const menu = screen.getByTestId('ai-chat-model-menu');
      expect(menu.style.getPropertyValue('--aiwb-model-menu-shift-x')).toBe('-108px');

      mockBoundaryRight = 760;
      fireEvent(window, new Event('resize'));
      expect(menu.style.getPropertyValue('--aiwb-model-menu-shift-x')).toBe('-148px');
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('does not hijack Enter or Space on focused provider shortcut buttons inside .aiwb-model-menu__providers', () => {
    const onChange = vi.fn();
    const onOpenProviderSettings = vi.fn();
    render(
      <ModelSelect
        model="Qwen/Qwen3-8B"
        options={options}
        loading={false}
        error={null}
        notConfigured={false}
        providerPreset="openai"
        onOpenProviderSettings={onOpenProviderSettings}
        onChange={onChange}
        onRefresh={vi.fn()}
      />,
    );

    openMenu();
    const providerButtons = document.querySelectorAll('.aiwb-model-menu__providers button');
    expect(providerButtons.length).toBeGreaterThan(0);
    const targetBtn = providerButtons[0] as HTMLButtonElement;
    targetBtn.focus();
    fireEvent.keyDown(targetBtn, { key: 'Enter' });
    fireEvent.keyDown(targetBtn, { key: ' ' });
    expect(onChange).not.toHaveBeenCalled();
  });
});
