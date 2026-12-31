import { fireEvent, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ChatCodeBlock } from './ChatCodeBlock';

describe('ChatCodeBlock 基础结构', () => {
  it('renders code body with the 代码 badge and a copy button when no language', () => {
    const { container, getByRole } = render(<ChatCodeBlock code={'const a = 1;\nconst b = 2;'} />);

    expect(container.querySelector('.aiwb-codeblock__pre code')?.textContent).toContain('const a = 1;');
    expect(container.querySelector('.aiwb-codeblock__lang')?.textContent).toBe('代码');
    expect(getByRole('button', { name: '复制代码' })).toBeTruthy();
  });

  it('updates rendered code when the streaming code prop changes', () => {
    const { rerender, container } = render(<ChatCodeBlock code="const a = 1;" />);

    expect(container.querySelector('code')?.textContent).toBe('const a = 1;');
    rerender(<ChatCodeBlock code="const a = 12;" />);
    expect(container.querySelector('code')?.textContent).toBe('const a = 12;');
  });

  it('copies via navigator.clipboard and shows 已复制 feedback', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { getByRole } = render(<ChatCodeBlock code="copy me" />);
    fireEvent.click(getByRole('button', { name: '复制代码' }));

    await waitFor(() => expect(getByRole('button', { name: '复制代码' }).textContent).toContain('已复制'));
    expect(writeText).toHaveBeenCalledWith('copy me');
  });

  it('falls back to execCommand copy when clipboard API is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });
    document.execCommand = vi.fn(() => true);

    const { getByRole } = render(<ChatCodeBlock code="fallback copy" />);
    fireEvent.click(getByRole('button', { name: '复制代码' }));

    await waitFor(() => expect(getByRole('button', { name: '复制代码' }).textContent).toContain('已复制'));
    expect(vi.mocked(document.execCommand)).toHaveBeenCalledWith('copy');
  });
});

describe('ChatCodeBlock 语法高亮（highlight.js 异步加载）', () => {
  it('applies highlighting asynchronously for a registered language', async () => {
    const { container } = render(
      <ChatCodeBlock code={'const a = 1;\n// 注释'} language="typescript" />,
    );

    // 初始为纯文本占位，高亮加载完成后注入 token span。
    await waitFor(() => {
      expect(container.querySelector('.hljs-keyword')).not.toBeNull();
    });
    expect(container.querySelector('code')?.textContent).toBe('const a = 1;\n// 注释');
  });

  it('keeps plain text for an unregistered language', async () => {
    const { container } = render(
      <ChatCodeBlock code={'graph TD\nA-->B'} language="not-a-language" />,
    );

    await waitFor(() => {
      // 等一拍确认未触发高亮注入（未注册语言不走 hljs.highlight）。
      expect(container.querySelector('.aiwb-codeblock__code')?.textContent).toBe('graph TD\nA-->B');
    });
    expect(container.querySelector('[class*="hljs-"]')).toBeNull();
  });

  it('skips highlighting while the fence is still unclosed (streaming)', () => {
    const { container } = render(
      <ChatCodeBlock code="const a = 1;" language="typescript" closed={false} />,
    );

    expect(container.querySelector('[class*="hljs-"]')).toBeNull();
    expect(container.querySelector('code')?.textContent).toBe('const a = 1;');
  });

  it('degrades to plain text when highlighting throws', async () => {
    const core = (await import('highlight.js/lib/core')).default;
    const highlightSpy = vi.spyOn(core, 'highlight').mockImplementation(() => {
      throw new Error('hljs boom');
    });

    const { container } = render(
      <ChatCodeBlock code="const a = 1;" language="typescript" />,
    );

    await waitFor(() => expect(highlightSpy).toHaveBeenCalled());
    expect(container.querySelector('[class*="hljs-"]')).toBeNull();
    expect(container.querySelector('code')?.textContent).toBe('const a = 1;');
    highlightSpy.mockRestore();
  });

  it('resolves language aliases like shell to bash before querying hljs', async () => {
    const { container } = render(
      <ChatCodeBlock code={'if [ -f "a.txt" ]; then echo "ok"; fi'} language="shell" />,
    );

    expect(container.querySelector('.aiwb-codeblock__lang')?.textContent).toBe('bash');
    await waitFor(() => {
      expect(container.querySelector('[class*="hljs-"]')).not.toBeNull();
    });
    expect(container.querySelector('code')?.textContent).toBe(
      'if [ -f "a.txt" ]; then echo "ok"; fi',
    );
  });

  it('resets cached hljsPromise after a transient load failure so later mounts recover', async () => {
    vi.resetModules();
    let shouldFail = true;
    vi.doMock('highlight.js/lib/core', async () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('transient chunk load error');
      }
      const actual = await vi.importActual<typeof import('highlight.js/lib/core')>(
        'highlight.js/lib/core',
      );
      return actual;
    });

    try {
      const { ChatCodeBlock: IsolatedCodeBlock } = await import('./ChatCodeBlock');
      const first = render(<IsolatedCodeBlock code="const a = 1;" language="typescript" />);
      await waitFor(() => {
        expect(first.container.querySelector('code')?.textContent).toBe('const a = 1;');
      });
      // 首次动态加载失败降级为纯文本，但不能永久污染后续高亮。
      expect(first.container.querySelector('[class*="hljs-"]')).toBeNull();
      first.unmount();

      const second = render(<IsolatedCodeBlock code="const b = 2;" language="typescript" />);
      await waitFor(() => {
        expect(second.container.querySelector('.hljs-keyword')).not.toBeNull();
      });
      second.unmount();
    } finally {
      vi.doUnmock('highlight.js/lib/core');
      vi.resetModules();
    }
  });

  it('skips automatic syntax highlighting for oversized or giant single-line blocks and allows opt-in highlight (T14-06)', async () => {
    const giantLine = `const x = "${'a'.repeat(2100)}";`;
    const { container } = render(<ChatCodeBlock code={giantLine} language="typescript" />);

    expect(container.querySelector('code')?.textContent).toBe(giantLine);
    expect(container.querySelector('[class*="hljs-"]')).toBeNull();

    const optInBtn = container.querySelector('[data-testid="ai-codeblock-enable-highlight"]');
    expect(optInBtn).not.toBeNull();
    fireEvent.click(optInBtn!);

    await waitFor(() => {
      expect(container.querySelector('.hljs-keyword')).not.toBeNull();
    });
  });

  it('clears stale highlightedHtml immediately when code changes or highlight throws (AI-175)', async () => {
    const { container, rerender } = render(
      <ChatCodeBlock code="const first = 1;" language="typescript" />,
    );
    await waitFor(() => {
      expect(container.querySelector('.hljs-keyword')).not.toBeNull();
    });

    vi.resetModules();
    vi.doMock('highlight.js/lib/core', () => ({
      default: {
        registerLanguage: vi.fn(),
        getLanguage: vi.fn(() => true),
        highlight: vi.fn(() => {
          throw new Error('boom');
        }),
      },
    }));
    try {
      const { ChatCodeBlock: ThrowingBlock } = await import('./ChatCodeBlock');
      rerender(<ChatCodeBlock code="const second = 2;" language="typescript" />);
      // 同步更新瞬间应先退回纯文本，不保留上一份代码的 HTML
      expect(container.querySelector('code')?.textContent).toBe('const second = 2;');

      const failing = render(<ThrowingBlock code="const fail = 3;" language="typescript" />);
      await waitFor(() => {
        expect(failing.container.querySelector('[class*="hljs-"]')).toBeNull();
        expect(failing.container.querySelector('code')?.textContent).toBe('const fail = 3;');
      });
      failing.unmount();
    } finally {
      vi.doUnmock('highlight.js/lib/core');
      vi.resetModules();
    }
  });

  it('does not crash or resolve Object.prototype keys when code-fence language is __proto__ or constructor', () => {
    const protoView = render(<ChatCodeBlock code="const x = 1;" language="__proto__" closed={false} />);
    expect(protoView.container.querySelector('.aiwb-codeblock__lang')?.textContent).toBe('__proto__');
    protoView.unmount();

    const ctorView = render(<ChatCodeBlock code="const y = 2;" language="constructor" />);
    expect(ctorView.container.querySelector('.aiwb-codeblock__lang')?.textContent).toBe('constructor');
    ctorView.unmount();
  });
});
