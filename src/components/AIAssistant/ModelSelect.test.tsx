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
});
