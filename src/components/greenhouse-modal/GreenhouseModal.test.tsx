import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DeleteOutlined, EditOutlined } from '@ant-design/icons';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  greenhouseModalCompatClassNames,
  GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
  GreenhouseModal,
  greenhouseModalDecorLevels,
  greenhouseModalFloatingPanelClassNames,
} from './index';

type TestResizeObserverInstance = {
  callback: ResizeObserverCallback;
  observe: ReturnType<typeof vi.fn>;
  unobserve: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

const resizeObserverInstances: TestResizeObserverInstance[] = [];

class TestResizeObserver {
  callback: ResizeObserverCallback;
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    resizeObserverInstances.push(this);
  }
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  writable: true,
  value: TestResizeObserver,
});

beforeEach(() => {
  resizeObserverInstances.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GreenhouseModal', () => {
  it('渲染统一温室弹窗外壳、标题栏、内容区和关闭按钮', async () => {
    const onClose = vi.fn();

    render(
      <GreenhouseModal open title="新建任务" onClose={onClose} kind="form">
        <div>任务内容</div>
      </GreenhouseModal>,
    );

    expect(screen.getByTestId('greenhouse-modal-shell')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '新建任务' })).toBeInTheDocument();
    expect(screen.getByText('新建任务')).toBeInTheDocument();
    expect(screen.getByText('任务内容')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭弹窗' })).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__header')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__body')).toHaveClass('transient-scrollbars');
    expect(document.querySelector('.greenhouse-modal__texture')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__mist-layer')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__specular-layer')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__condensation-layer')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__ripple-surface')).toBeInTheDocument();

    expect(document.querySelector('.greenhouse-modal__asset-layer')).not.toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__asset-decor')).not.toBeInTheDocument();
    expect(document.querySelector('[data-greenhouse-modal-decor-anchor]')).not.toBeInTheDocument();
    expect(screen.getByTestId('greenhouse-modal-shell').querySelector('img')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    await waitFor(() =>
      expect(screen.getByTestId('greenhouse-modal-shell')).toHaveClass('greenhouse-modal__shell--closing'),
    );
  });

  it('标题栏按钮按顺序渲染，并把危险操作隔开', () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    render(
      <GreenhouseModal
        open
        title="任务详情"
        onClose={vi.fn()}
        headerActions={[
          { key: 'edit', label: '编辑任务', icon: <EditOutlined />, onClick: onEdit },
          { key: 'delete', label: '删除任务', icon: <DeleteOutlined />, onClick: onDelete, danger: true },
        ]}
      >
        <div>详情内容</div>
      </GreenhouseModal>,
    );

    const actions = Array.from(document.querySelectorAll('.greenhouse-modal__header-action'));
    expect(actions.map((item) => item.getAttribute('aria-label'))).toEqual(['编辑任务', '删除任务', '关闭弹窗']);
    expect(document.querySelector('.greenhouse-modal__danger-divider')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除任务' })).toHaveClass('greenhouse-modal__header-action--danger');

    const editButton = screen.getByRole('button', { name: '编辑任务' });
    editButton.focus();
    expect(editButton).toHaveFocus();
    fireEvent.click(editButton);
    fireEvent.click(screen.getByRole('button', { name: '删除任务' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('固定底部操作区与内容区分开渲染', () => {
    render(
      <GreenhouseModal
        open
        title="编辑任务"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存任务</button>}
      >
        <div>表单内容</div>
      </GreenhouseModal>,
    );

    expect(document.querySelector('.greenhouse-modal--fixed-footer')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__footer')).toContainElement(screen.getByText('保存任务'));
    expect(document.querySelector('.greenhouse-modal__body')).toContainElement(screen.getByText('表单内容'));
  });

  it('内容高度变化时将测量高度写入外壳变量，并在内容收回后缩回', async () => {
    const { rerender } = render(
      <GreenhouseModal
        open
        title="日期与项目设置"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存</button>}
      >
        <div style={{ height: 120 }}>单日</div>
      </GreenhouseModal>,
    );

    const shell = screen.getByTestId('greenhouse-modal-shell') as HTMLElement;
    const header = document.querySelector('.greenhouse-modal__header') as HTMLElement;
    const body = document.querySelector('.greenhouse-modal__body') as HTMLElement;
    const footer = document.querySelector('.greenhouse-modal__footer') as HTMLElement;
    const setElementRect = (element: HTMLElement, rect: Partial<DOMRectReadOnly>) => {
      Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 680,
          height: rect.height ?? 0,
          top: rect.top ?? 0,
          left: rect.left ?? 0,
          right: rect.right ?? 680,
          bottom: rect.bottom ?? rect.height ?? 0,
          x: rect.left ?? 0,
          y: rect.top ?? 0,
          toJSON: () => ({}),
        }),
      });
    };
    Object.defineProperty(header, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ height: 68, width: 680, top: 0, left: 0, right: 680, bottom: 68 }),
    });
    Object.defineProperty(footer, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ height: 64, width: 680, top: 0, left: 0, right: 680, bottom: 64 }),
    });
    setElementRect(body, { top: 68, height: 120, bottom: 188 });
    setElementRect(body.firstElementChild as HTMLElement, { top: 68, height: 120, bottom: 188 });
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 120 });
    resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);

    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('252px'));

    rerender(
      <GreenhouseModal
        open
        title="日期与项目设置"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存</button>}
      >
        <div style={{ height: 320 }}>项目</div>
      </GreenhouseModal>,
    );
    setElementRect(body, { top: 68, height: 320, bottom: 388 });
    setElementRect(body.firstElementChild as HTMLElement, { top: 68, height: 320, bottom: 388 });
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 320 });
    resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);

    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('452px'));

    rerender(
      <GreenhouseModal
        open
        title="日期与项目设置"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存</button>}
      >
        <div style={{ height: 120 }}>单日</div>
      </GreenhouseModal>,
    );
    setElementRect(body, { top: 68, height: 320, bottom: 388 });
    setElementRect(body.firstElementChild as HTMLElement, { top: 68, height: 120, bottom: 188 });
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 320 });
    resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);

    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('252px'));
  });

  it('内容被旧外壳高度拉伸时，先释放旧高度再测量，避免缩回后留空白', async () => {
    let naturalContentHeight = 320;
    const { rerender } = render(
      <GreenhouseModal
        open
        title="用户选项"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存设置</button>}
      >
        <div data-testid="stretchy-settings-panel">自定义设置</div>
      </GreenhouseModal>,
    );

    const shell = screen.getByTestId('greenhouse-modal-shell') as HTMLElement;
    const header = document.querySelector('.greenhouse-modal__header') as HTMLElement;
    const body = document.querySelector('.greenhouse-modal__body') as HTMLElement;
    const footer = document.querySelector('.greenhouse-modal__footer') as HTMLElement;
    const content = screen.getByTestId('stretchy-settings-panel') as HTMLElement;

    Object.defineProperty(header, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ height: 68, width: 680, top: 0, left: 0, right: 680, bottom: 68 }),
    });
    Object.defineProperty(footer, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ height: 64, width: 680, top: 0, left: 0, right: 680, bottom: 64 }),
    });
    Object.defineProperty(content, 'offsetTop', {
      configurable: true,
      get: () => 0,
    });
    Object.defineProperty(content, 'offsetHeight', {
      configurable: true,
      get: () => (shell.style.height === 'auto' ? naturalContentHeight : 320),
    });
    Object.defineProperty(body, 'scrollHeight', {
      configurable: true,
      get: () => naturalContentHeight,
    });

    resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);

    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('452px'));

    naturalContentHeight = 120;
    rerender(
      <GreenhouseModal
        open
        title="用户选项"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存设置</button>}
      >
        <div data-testid="stretchy-settings-panel">自定义设置已关闭</div>
      </GreenhouseModal>,
    );
    resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);

    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('252px'));
    expect(shell.style.height).toBe('252px');
  });

  it('初始高度锁定后，内容高度变化保持过渡类并更新到新高度', async () => {
    const { rerender } = render(
      <GreenhouseModal
        open
        title="高度动效"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存</button>}
      >
        <div data-testid="height-motion-panel">基础内容</div>
      </GreenhouseModal>,
    );

    const shell = screen.getByTestId('greenhouse-modal-shell') as HTMLElement;
    const header = document.querySelector('.greenhouse-modal__header') as HTMLElement;
    const body = document.querySelector('.greenhouse-modal__body') as HTMLElement;
    const footer = document.querySelector('.greenhouse-modal__footer') as HTMLElement;

    const setElementHeight = (element: HTMLElement, height: number) => {
      Object.defineProperty(element, 'offsetHeight', {
        configurable: true,
        get: () => height,
      });
      Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 680,
          height,
          top: 0,
          left: 0,
          right: 680,
          bottom: height,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }),
      });
    };
    const setBodyContentHeight = (height: number) => {
      const content = screen.getByTestId('height-motion-panel') as HTMLElement;
      Object.defineProperty(content, 'offsetTop', { configurable: true, get: () => 0 });
      setElementHeight(content, height);
      setElementHeight(body, height);
      Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => height });
    };
    const flushMeasure = () => {
      resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);
    };

    setElementHeight(header, 68);
    setElementHeight(footer, 64);
    setBodyContentHeight(120);
    flushMeasure();

    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('252px'));

    await waitFor(() => expect(shell).toHaveClass('greenhouse-modal__shell--height-transition-ready'), {
      timeout: 700,
    });

    rerender(
      <GreenhouseModal
        open
        title="高度动效"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存</button>}
      >
        <div data-testid="height-motion-panel">展开后的内容</div>
      </GreenhouseModal>,
    );

    setBodyContentHeight(360);
    flushMeasure();

    expect(shell).toHaveClass('greenhouse-modal__shell--height-transition-ready');
    await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toBe('492px'));
    expect(shell.style.height).toBe('492px');
  });

  it('提供浮在弹窗上方的小面板统一样式类名和装饰等级', () => {
    expect(GREENHOUSE_MODAL_FLOATING_PANEL_CLASS).toBe('greenhouse-modal-floating-panel');
    expect(greenhouseModalFloatingPanelClassNames).toEqual({
      select: 'greenhouse-modal-floating-panel',
      datePicker: 'greenhouse-modal-floating-panel',
      dropdown: 'greenhouse-modal-floating-panel',
      tooltip: 'greenhouse-modal-floating-panel',
      popconfirm: 'greenhouse-modal-floating-panel',
    });
    expect(greenhouseModalCompatClassNames).toEqual({
      root: 'greenhouse-modal-root greenhouse-modal-compat-root',
      modal: 'greenhouse-modal-compat',
      confirm: 'greenhouse-modal-compat greenhouse-modal-compat--confirm',
      drawer: 'greenhouse-modal-drawer',
    });
    expect(greenhouseModalDecorLevels).toEqual(['none', 'soft', 'medium']);
  });

  it('使用温室专用打开动效，避免回退到默认放大效果', () => {
    render(
      <GreenhouseModal open title="动效检查" onClose={vi.fn()}>
        <div>内容</div>
      </GreenhouseModal>,
    );

    const modal = document.querySelector('.greenhouse-modal');
    expect(modal).toHaveClass('greenhouse-modal--motion-stable');
    expect(modal).not.toHaveClass('ant-zoom-enter');
    expect(modal).not.toHaveClass('ant-zoom-appear');
  });

  it('标题栏关闭按钮先播放温室关闭阶段，再通知父级关闭', async () => {
    const onClose = vi.fn();

    render(
      <GreenhouseModal open title="关闭动效检查" onClose={onClose}>
        <div>内容</div>
      </GreenhouseModal>,
    );

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    await waitFor(() =>
      expect(screen.getByTestId('greenhouse-modal-shell')).toHaveClass('greenhouse-modal__shell--closing'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('greenhouse-modal-shell')).toHaveClass('greenhouse-modal__shell--close-active'),
    );
    expect(onClose).not.toHaveBeenCalled();

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: 800 });
  });

  it('父级关闭后移除遮罩和弹窗节点，避免关闭后页面点击被挡住', async () => {
    const { rerender } = render(
      <GreenhouseModal open title="关闭清理检查" onClose={vi.fn()}>
        <div>内容</div>
      </GreenhouseModal>,
    );

    expect(screen.getByTestId('greenhouse-modal-shell')).toBeInTheDocument();
    expect(document.querySelector('.ant-modal-mask')).toBeInTheDocument();

    rerender(
      <GreenhouseModal open={false} title="关闭清理检查" onClose={vi.fn()}>
        <div>内容</div>
      </GreenhouseModal>,
    );

    await waitFor(() => expect(screen.queryByTestId('greenhouse-modal-shell')).not.toBeInTheDocument(), {
      timeout: 1000,
    });
    expect(document.querySelector('.ant-modal-mask')).not.toBeInTheDocument();
    expect(document.querySelector('.ant-modal-wrap')).not.toBeInTheDocument();
  });

  it('点击交互控件时生成短命水纹，并在计时后自动清理', async () => {
    render(
      <GreenhouseModal
        open
        title="水纹检查"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存</button>}
      >
        <input aria-label="任务名称" />
      </GreenhouseModal>,
    );

    fireEvent.pointerDown(screen.getByRole('button', { name: '保存' }), { clientX: 18, clientY: 24 });

    expect(document.querySelector('.greenhouse-modal__ripple')).toBeInTheDocument();

    await waitFor(
      () => expect(document.querySelector('.greenhouse-modal__ripple')).not.toBeInTheDocument(),
      { timeout: 1100 },
    );
  });

  it('样式合同覆盖玻璃输入槽、覆盖式细滑块、选择框按钮安全间距和短命水纹动效', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/greenhouse-modal/GreenhouseModal.css', 'utf8') as string;

    expect(css).not.toContain('.greenhouse-modal__asset-layer');
    expect(css).not.toContain('.greenhouse-modal__asset-decor');
    expect(css).not.toContain('.greenhouse-modal__leaf-shadow');
    expect(css).toContain('--greenhouse-modal-field');
    expect(css).toContain('--greenhouse-modal-mist-opacity');
    expect(css).toContain('@keyframes greenhouse-modal-mist-drift');
    expect(css).toContain('@keyframes greenhouse-modal-ripple-vanish');
    expect(css).toContain('@keyframes greenhouse-modal-condensation-shift');
    expect(css).not.toContain('greenhouse-modal-ripple-bloom');
    expect(css).not.toContain('greenhouse-modal-panel-float');
    expect(css).not.toContain('filter: blur(2px)');
    expect(css).toMatch(/\.greenhouse-modal__mist-layer[\s\S]*animation:\s*greenhouse-modal-mist-drift/);
    expect(css).toMatch(/\.greenhouse-modal__specular-layer[\s\S]*animation:\s*greenhouse-modal-specular-sweep/);
    expect(css).toMatch(/\.greenhouse-modal__condensation-layer[\s\S]*pointer-events:\s*none/);
    expect(css).toMatch(/\.greenhouse-modal__condensation-layer[\s\S]*animation:\s*greenhouse-modal-condensation-shift/);
    expect(css).toMatch(/\.greenhouse-modal__ripple-surface[\s\S]*pointer-events:\s*none/);
    expect(css).toMatch(/\.greenhouse-modal__ripple[\s\S]*animation:\s*greenhouse-modal-ripple-vanish 720ms ease-out forwards/);
    expect(css).toMatch(/\.greenhouse-modal-motion-enter-active\s+\.greenhouse-modal__mist-layer[\s\S]*animation:\s*greenhouse-modal-open-mist/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-input[\s\S]*backdrop-filter:\s*blur/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select:not\(\.ant-select-customize-input\)[\s\S]*background:[\s\S]*var\(--greenhouse-modal-field\)/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select\s+\.ant-select-content[\s\S]*background:\s*transparent/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select\s+\.ant-select-content-value[\s\S]*background:\s*transparent/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select\s+\.ant-tag[\s\S]*background:[\s\S]*rgba/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select-selector[\s\S]*background:\s*transparent/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-radio-button-wrapper[\s\S]*linear-gradient/);
    expect(css).toMatch(/\.greenhouse-modal__shell[\s\S]*height:\s*var\(--greenhouse-modal-measured-height/);
    expect(css).toMatch(/\.greenhouse-modal__shell--height-transition-ready[\s\S]*transition:[\s\S]*height\s+1100ms/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.greenhouse-modal__shell[\s\S]*transition-duration:\s*0\.01ms/);
    expect(css).not.toMatch(/\.greenhouse-modal__shell\s+\.ant-select-allow-clear\s+\.ant-select-content[\s\S]*padding-inline-end:\s*58px/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select-allow-clear\s+\.ant-select-content[\s\S]*padding-inline-end:\s*34px/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select\s+\.ant-select-content-value[\s\S]*width:\s*100%/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-select\s+\.ant-tag\s+span[\s\S]*overflow:\s*visible/);
    expect(css).toMatch(/\.task-edit-greenhouse-form__side\s+\.ant-select[\s\S]*min-width:\s*0/);
    expect(css).toMatch(/\.greenhouse-modal__shell[\s\S]*will-change:\s*height,\s*max-height/);
    expect(css).toContain('.task-date-config-greenhouse');
    expect(css).toMatch(/\.task-date-config-greenhouse__section\s*\{[\s\S]*var\(--greenhouse-modal-panel\)/);
    expect(css).toMatch(/\.task-date-config-greenhouse__grid[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(css).toMatch(/\.task-date-config-greenhouse__field-row[\s\S]*grid-template-columns/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-picker,[\s\S]*\.greenhouse-modal__shell\s+\.ant-input-number,[\s\S]*\.greenhouse-modal__shell\s+\.ant-select:not\(\.ant-select-customize-input\)/);
    expect(css).toMatch(/\.greenhouse-modal__shell\s+\.ant-radio-button-wrapper[\s\S]*linear-gradient/);
    expect(css).toMatch(/\.greenhouse-modal-floating-panel\s+\.ant-select-item-option[\s\S]*background:[\s\S]*rgba/);
    expect(css).toMatch(/\.greenhouse-modal-floating-panel\s+\.ant-select-item-option-selected[\s\S]*linear-gradient/);
    expect(css).toMatch(/\.greenhouse-modal-floating-panel\s+\.ant-picker-header[\s\S]*background:\s*transparent/);
    expect(css).toMatch(
      /\.greenhouse-modal-floating-panel\.ant-tooltip\s+\.ant-tooltip-container\s*\{[\s\S]*border:\s*none\s*!important\s*;/,
    );
    expect(css).toMatch(/\.greenhouse-modal-floating-panel\.ant-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*display:\s*none\s*!important\s*;/);
    expect(css).toMatch(/\.greenhouse-modal-floating-panel\.ant-tooltip::after\s*\{[\s\S]*background:\s*var\(--lm-passive-tooltip-fill\)/);
    expect(css).toMatch(/\.greenhouse-modal__header-action--danger\.ant-btn:hover[\s\S]*rgba\(244,\s*158,\s*91/);
    expect(css).toMatch(/\.greenhouse-modal-floating-panel\.ant-select-dropdown[\s\S]*scrollbar-gutter:\s*auto/);
    expect(css).toContain('.greenhouse-modal-form-stack');
    expect(css).toContain('.greenhouse-modal-section-card');
    expect(css).toContain('.greenhouse-modal-scroll-panel');
    expect(css).toContain('.greenhouse-modal-compat-root .ant-modal-mask');
    expect(css).toContain('.greenhouse-modal-compat--confirm.ant-modal-confirm');
    expect(css).toContain('.greenhouse-modal-drawer .ant-drawer-content');
    expect(css).toMatch(/\.greenhouse-modal-floating-panel[\s\S]*::-webkit-scrollbar-track[\s\S]*background:\s*transparent/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.greenhouse-modal__mist-layer[\s\S]*animation:\s*none/);
  });

  it('全局弹窗换肤覆盖关键旧弹窗和小浮层入口', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const readSource = (path: string) => readFileSync(path, 'utf8') as string;

    const focusPaperModalFiles = [
      'src/components/SupplementaryFocusModal.tsx',
      'src/components/FocusRecordDetailModal.tsx',
    ];

    focusPaperModalFiles.forEach((path) => {
      const source = readSource(path);
      expect(source, path).toContain('PaperModal');
      expect(source, path).toContain('greenhouseModalFloatingPanelClassNames');
      expect(source, path).not.toContain('GreenhouseModal');
    });

    const greenhouseModalFiles = [
      'src/components/HabitForm.tsx',
      'src/components/TomorrowPlanningModal.tsx',
      'src/pages/DailySummary.tsx',
      'src/pages/Notes/index.tsx',
      'src/pages/JournalLibrary/JournalLibraryWorkspace.tsx',
      'src/components/countdown/CountdownFormModal.tsx',
    ];

    greenhouseModalFiles.forEach((path) => {
      const source = readSource(path);
      expect(source, path).toContain('GreenhouseModal');
      expect(source, path).not.toMatch(/<Modal\b/);
    });

    [
      'src/pages/Calendar/components/CourseEditModal.tsx',
      'src/pages/Calendar/components/SemesterConfigModal.tsx',
      'src/pages/Calendar/components/CourseDetailModal.tsx',
      'src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx',
      'src/pages/Calendar/index.tsx',
    ].forEach((path) => {
      const source = readSource(path);
      expect(source, path).toContain('PaperModal');
      expect(source, path).toContain('calendar-paper-modal');
      expect(source, path).not.toMatch(/<Modal\b/);
    });

    const weeklyReviewSource = readSource('src/pages/Calendar/components/WeeklyReviewModal.tsx');
    expect(weeklyReviewSource).toContain('<Modal');
    expect(weeklyReviewSource).toContain('calendar-paper-review-modal');
    expect(weeklyReviewSource).toContain('calendar-paper-confirm-root');

    [
      'src/components/settings/DataSettings.tsx',
      'src/pages/Notes/index.tsx',
      'src/pages/HabitTracker.tsx',
      'src/App.tsx',
    ].forEach((path) => {
      expect(readSource(path), path).toContain('greenhouseModalCompatClassNames');
    });

    [
      'src/pages/Notes/components/TopBar/NotesTopBar.tsx',
      'src/pages/Notes/components/FileSidebar/FileTree.tsx',
      'src/pages/Notes/components/Editor/NotesBlockTypeControls.tsx',
      'src/pages/focus-timer/FocusTimerBackgroundPanel.tsx',
      'src/pages/focus-timer/FocusTimerAudioPanel.tsx',
      'src/pages/focus-timer/FocusTimerDisplayPanel.tsx',
      'src/pages/Statistics/components/Progress/ProgressStatistics.tsx',
      'src/components/settings/FocusSettings.tsx',
      'src/components/settings/NotificationSettings.tsx',
      'src/components/settings/ScheduleSettings.tsx',
      'src/components/AIAssistant/CandidateCards.tsx',
      'src/components/BlockEditor/Toolbar.tsx',
      'src/components/BlockEditor/BlockEditor.tsx',
      'src/pages/Notes/components/Editor/NotesBlockTypeControls.tsx',
      'src/pages/Notes/components/Editor/NotesUndoRedo.tsx',
    ].forEach((path) => {
      expect(readSource(path), path).toContain('greenhouseModalFloatingPanelClassNames');
    });

    const aiCandidateCardsSource = readSource('src/components/AIAssistant/CandidateCards.tsx');
    const aiCandidateSelectCount = aiCandidateCardsSource.match(/<Select\b/g)?.length ?? 0;
    const aiCandidateSkinnedSelectCount = aiCandidateCardsSource
      .match(/classNames=\{aiCandidateSelectClassNames\}/g)?.length ?? 0;
    expect(aiCandidateSkinnedSelectCount).toBe(aiCandidateSelectCount);
  });

  it('健康/饮食弹窗与浮层使用纸面合同且不再挂温室皮肤', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const readSource = (path: string) => readFileSync(path, 'utf8') as string;

    [
      'src/pages/DietRecord/components/DietEntryModal.tsx',
      'src/pages/DietRecord/components/DietIconPicker.tsx',
      'src/pages/DietRecord/components/WaterTracker.tsx',
    ].forEach((path) => {
      const source = readSource(path);
      expect(source, path).toContain('PaperModal');
      expect(source, path).not.toMatch(/<GreenhouseModal\b/);
      expect(source, path).not.toContain('greenhouseModalFloatingPanelClassNames');
      expect(source, path).not.toContain('figmaGreenhouse');
    });

    [
      'src/pages/DietRecord/components/DietQuickEntryCard.tsx',
      'src/pages/HealthRecord/components/HealthRecordScene.tsx',
      'src/pages/HealthRecord/components/SleepHealthSection.tsx',
    ].forEach((path) => {
      const source = readSource(path);
      expect(source, path).toContain('paper-floating');
      expect(source, path).not.toContain('greenhouseModalFloatingPanelClassNames');
      expect(source, path).not.toContain('figmaGreenhouse');
    });
  });

  it('任务管理弹窗与浮层使用纸面合同且不再挂温室皮肤', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const readSource = (path: string) => readFileSync(path, 'utf8') as string;

    [
      'src/components/TaskEditModal.tsx',
      'src/components/TaskInfoModal.tsx',
      'src/components/ProgressTaskInfoModal.tsx',
      'src/components/TaskDateConfigModal.tsx',
      'src/components/RecycleBinModal.tsx',
    ].forEach((path) => {
      const source = readSource(path);
      expect(source, path).toContain('PaperModal');
      expect(source, path).not.toMatch(/<GreenhouseModal\b/);
      expect(source, path).not.toContain('greenhouseModalFloatingPanelClassNames');
    });

    expect(readSource('src/pages/task-manager/components/TaskManagerToolbar.tsx'))
      .toContain('PaperPopover');
    expect(readSource('src/pages/task-manager/components/TaskManagerFilterPanel.tsx'))
      .toContain('task-manager-filter-panel');

    [
      'src/pages/task-manager/components/TaskManagerToolbar.tsx',
      'src/pages/task-manager/components/TaskManagerFilterPanel.tsx',
      'src/pages/task-manager/components/TaskManagerCalendarView.tsx',
      'src/pages/task-manager/components/TaskManagerTaskCard.tsx',
      'src/pages/task-manager/components/TaskManagerDraggableTaskCard.tsx',
      'src/pages/task-manager/components/TaskManagerGanttView.tsx',
      'src/pages/task-manager/components/TaskManagerTaskTableView.tsx',
      'src/components/TaskQuadrants.tsx',
    ].forEach((path) => {
      const source = readSource(path);
      expect(source, path).not.toContain('greenhouseModalFloatingPanelClassNames');
      expect(source, path).not.toContain('figmaGreenhouse');
    });

    expect(readSource('src/components/TaskQuadrants.tsx'))
      .toContain("classNames={{ root: 'task-manager-paper-popconfirm' }}");
    expect(readSource('src/pages/task-manager/components/TaskManagerDraggableTaskCard.tsx'))
      .toContain("classNames={{ root: 'task-manager-paper-popconfirm' }}");
    expect(readSource('src/pages/task-manager/components/TaskManagerGanttView.tsx'))
      .toContain("classNames={{ root: 'task-manager-paper-popconfirm' }}");
  });

  it('温室弹窗开合动效保持更慢可见且水汽层有进入退出细节', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/greenhouse-modal/GreenhouseModal.css', 'utf8') as string;

    expect(css).toMatch(/\.greenhouse-modal-root\s+\.greenhouse-modal-motion-appear,[\s\S]*?\.greenhouse-modal-root\s+\.greenhouse-modal-motion-enter\s*\{[\s\S]*?scale\(0\.97[2-9]\)[\s\S]*?opacity:\s*0\.8/);
    expect(css).toMatch(/\.greenhouse-modal-root\s+\.greenhouse-modal-motion-appear-active,[\s\S]*?\.greenhouse-modal-root\s+\.greenhouse-modal-motion-enter-active\s*\{[\s\S]*?transform\s+300ms[\s\S]*?opacity\s+300ms/);
    expect(css).toMatch(/\.greenhouse-modal-root\s+\.greenhouse-modal-motion-leave-active\s*\{[\s\S]*?scale\(0\.98[0-5]\)[\s\S]*?transform\s+240ms[\s\S]*?opacity\s+240ms/);
    expect(css).toMatch(/\.greenhouse-modal-root\s+\.greenhouse-modal--closing\s+\.greenhouse-modal__shell,[\s\S]*?\.greenhouse-modal__shell\.greenhouse-modal__shell--closing\s*\{[\s\S]*?transform\s+420ms[\s\S]*?opacity\s+420ms/);

    expect(css).toMatch(/@keyframes\s+greenhouse-modal-open-condensation/);
    expect(css).toMatch(/@keyframes\s+greenhouse-modal-open-specular/);
    expect(css).toMatch(/@keyframes\s+greenhouse-modal-close-mist/);
    expect(css).toMatch(/@keyframes\s+greenhouse-modal-close-condensation/);
    expect(css).toMatch(/@keyframes\s+greenhouse-modal-close-specular/);

    expect(css).toMatch(/\.greenhouse-modal-motion-enter-active\s+\.greenhouse-modal__mist-layer[\s\S]*animation:\s*greenhouse-modal-open-mist\s+340ms/);
    expect(css).toMatch(/\.greenhouse-modal-motion-enter-active\s+\.greenhouse-modal__condensation-layer[\s\S]*animation:\s*greenhouse-modal-open-condensation\s+340ms/);
    expect(css).toMatch(/\.greenhouse-modal-motion-enter-active\s+\.greenhouse-modal__specular-layer[\s\S]*animation:\s*greenhouse-modal-open-specular\s+320ms/);
    expect(css).toMatch(/\.greenhouse-modal-motion-leave-active\s+\.greenhouse-modal__mist-layer[\s\S]*animation:\s*greenhouse-modal-close-mist\s+240ms/);
    expect(css).toMatch(/\.greenhouse-modal-motion-leave-active\s+\.greenhouse-modal__condensation-layer[\s\S]*animation:\s*greenhouse-modal-close-condensation\s+240ms/);
    expect(css).toMatch(/\.greenhouse-modal-motion-leave-active\s+\.greenhouse-modal__specular-layer[\s\S]*animation:\s*greenhouse-modal-close-specular\s+240ms/);
  });

  it('真实水汽材质不能退回机械规则点阵', async () => {
    const fsSpecifier = 'node:fs';
    const { existsSync, readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/greenhouse-modal/GreenhouseModal.css', 'utf8') as string;
    const assetReadme = 'src/assets/greenhouse-modal/README.md';

    expect(css).toContain('--greenhouse-modal-condensation-mist');
    expect(css).toContain('--greenhouse-modal-condensation-droplets');
    expect(css).toContain('--greenhouse-modal-condensation-streaks');
    expect(css).toContain('condensation-mist.png');
    expect(css).toContain('condensation-droplets.png');
    expect(css).toContain('condensation-streaks.png');

    const mechanicalDotPattern = /radial-gradient\(circle at [^)]*,\s*rgba\([^)]*\)\s*0\s+0\.\d+px,\s*transparent\s+1\.\d+px\)/;
    expect(css).not.toMatch(mechanicalDotPattern);
    expect(css).not.toMatch(/background-size:\s*18px\s+22px,\s*26px\s+30px,\s*34px\s+38px/);
    expect(css).not.toMatch(/background-size:\s*18px\s+20px,\s*31px\s+35px/);

    expect(existsSync(assetReadme)).toBe(true);
    const readme = readFileSync(assetReadme, 'utf8') as string;
    expect(readme).toContain('项目内生成');
    expect(readme).toContain('无外部版权依赖');
  });
});
