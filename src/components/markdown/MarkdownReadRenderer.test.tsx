import '@testing-library/jest-dom';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MarkdownReadRenderer from './MarkdownReadRenderer';
import NotesExportApp from '../../pages/Notes/NotesExportApp';

type MockMdxMode =
  | 'normal'
  | 'error-on-render'
  | 'error-async'
  | 'silent-empty-prose'
  | 'slow-images'
  | 'broken-svg-image'
  | 'hung-placeholder';

interface MockMdxControl {
  mode: MockMdxMode;
  lastProps: Record<string, unknown> | null;
  setMarkdown: ReturnType<typeof vi.fn>;
  slowImageStage: 'null' | 'placeholder' | 'mounted';
  slowImageSrcs: string[];
  triggerStageUpdate: ((stage: 'null' | 'placeholder' | 'mounted') => void) | null;
}

const mockControl = vi.hoisted<MockMdxControl>(() => ({
  mode: 'normal',
  lastProps: null,
  setMarkdown: vi.fn(),
  slowImageStage: 'null',
  slowImageSrcs: [],
  triggerStageUpdate: null,
}));

const notesReadFileMock = vi.hoisted(() => vi.fn());

vi.mock('../../services/notes', () => ({
  getNotesAPI: () => ({
    readFile: notesReadFileMock,
  }),
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');

  const MDXEditor = ReactMod.forwardRef((props: Record<string, unknown>, ref: React.ForwardedRef<unknown>) => {
    mockControl.lastProps = props;
    const markdown = String(props.markdown ?? '');
    const onError = props.onError as ((payload: { error: string; source: string }) => void) | undefined;
    const [stage, setStage] = ReactMod.useState<'null' | 'placeholder' | 'mounted'>(mockControl.slowImageStage);

    ReactMod.useEffect(() => {
      mockControl.triggerStageUpdate = setStage;
      return () => {
        if (mockControl.triggerStageUpdate === setStage) {
          mockControl.triggerStageUpdate = null;
        }
      };
    }, []);

    ReactMod.useImperativeHandle(ref, () => ({
      setMarkdown: mockControl.setMarkdown,
    }));

    // 模拟真实 RealmWithPlugins.useMemo 在渲染期间同步触发 onError 的场景（兼容转义后的尖括号与原串）
    const hasInvalidMdxSyntax =
      mockControl.mode === 'error-on-render'
      && /<姓名>|Array\\?<string>|<div>unclosed/i.test(markdown);

    if (hasInvalidMdxSyntax) {
      onError?.({
        error: 'Unexpected character before name / unclosed JSX tag',
        source: markdown,
      });
      return ReactMod.createElement(
        'div',
        { className: 'mdxeditor', 'data-testid': 'mdx-readonly' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-root-contenteditable' },
          ReactMod.createElement('div', {
            className: 'markdown-read-prose',
            contentEditable: false,
          }),
        ),
      );
    }

    ReactMod.useEffect(() => {
      if (mockControl.mode === 'error-async' && /<姓名>|Array\\?<string>|<div>unclosed/i.test(markdown)) {
        const timer = setTimeout(() => {
          onError?.({
            error: 'Async MDX parse failure',
            source: markdown,
          });
        }, 20);
        return () => clearTimeout(timer);
      }
      return undefined;
    }, [markdown, onError]);

    if (mockControl.mode === 'error-async' || mockControl.mode === 'silent-empty-prose') {
      return ReactMod.createElement(
        'div',
        { className: 'mdxeditor', 'data-testid': 'mdx-readonly' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-root-contenteditable' },
          ReactMod.createElement('div', {
            className: 'markdown-read-prose',
            contentEditable: false,
          }),
        ),
      );
    }

    if (mockControl.mode === 'slow-images') {
      return ReactMod.createElement(
        'div',
        { className: 'mdxeditor', 'data-testid': 'mdx-readonly' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-root-contenteditable' },
          ReactMod.createElement(
            'div',
            { className: 'markdown-read-prose', contentEditable: false },
            ReactMod.createElement('p', null, '图集正文'),
            stage === 'null'
              ? ReactMod.createElement('span', { 'data-lexical-decorator': 'true' })
              : stage === 'placeholder'
                ? mockControl.slowImageSrcs.map((src, idx) =>
                    ReactMod.createElement(
                      'div',
                      {
                        key: `${src}-${idx}`,
                        className: '_imagePlaceholder_mock123',
                      },
                      ReactMod.createElement('svg', { width: 24, height: 24 }),
                    ),
                  )
                : mockControl.slowImageSrcs.map((src, idx) =>
                    ReactMod.createElement(
                      'div',
                      {
                        key: `${src}-${idx}`,
                        'data-editor-block-type': 'image',
                      },
                      ReactMod.createElement('img', {
                        src,
                        alt: `img-${idx}`,
                        'data-testid': `slow-img-${idx}`,
                      }),
                    ),
                  ),
          ),
        ),
      );
    }

    if (mockControl.mode === 'broken-svg-image') {
      const brokenSvgUri =
        'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(
          '<svg id="imgLoadError" xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>',
        );
      return ReactMod.createElement(
        'div',
        { className: 'mdxeditor', 'data-testid': 'mdx-readonly' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-root-contenteditable' },
          ReactMod.createElement(
            'div',
            { className: 'markdown-read-prose', contentEditable: false },
            ReactMod.createElement('p', null, '破图测试'),
            ReactMod.createElement('img', {
              src: brokenSvgUri,
              alt: 'broken-remote',
              'data-testid': 'broken-svg-img',
            }),
          ),
        ),
      );
    }

    if (mockControl.mode === 'hung-placeholder') {
      return ReactMod.createElement(
        'div',
        { className: 'mdxeditor', 'data-testid': 'mdx-readonly' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-root-contenteditable' },
          ReactMod.createElement(
            'div',
            { className: 'markdown-read-prose', contentEditable: false },
            ReactMod.createElement('p', null, '离线长图'),
            ReactMod.createElement('div', { className: '_imagePlaceholder_hung' }),
          ),
        ),
      );
    }

    return ReactMod.createElement(
      'div',
      { className: 'mdxeditor', 'data-testid': 'mdx-readonly' },
      ReactMod.createElement(
        'div',
        { className: 'mdxeditor-root-contenteditable' },
        ReactMod.createElement(
          'div',
          { className: 'markdown-read-prose', contentEditable: false },
          markdown,
        ),
      ),
    );
  });

  return {
    MDXEditor,
    headingsPlugin: () => ({ name: 'headings' }),
    listsPlugin: () => ({ name: 'lists' }),
    quotePlugin: () => ({ name: 'quote' }),
    thematicBreakPlugin: () => ({ name: 'thematicBreak' }),
    linkPlugin: () => ({ name: 'link' }),
    linkDialogPlugin: () => ({ name: 'linkDialog' }),
    imagePlugin: () => ({ name: 'image' }),
    tablePlugin: () => ({ name: 'table' }),
    frontmatterPlugin: () => ({ name: 'frontmatter' }),
    codeBlockPlugin: (cfg: unknown) => ({ name: 'codeBlock', cfg }),
    codeMirrorPlugin: (cfg: unknown) => ({ name: 'codeMirror', cfg }),
    directivesPlugin: (cfg: unknown) => ({ name: 'directives', cfg }),
    AdmonitionDirectiveDescriptor: {},
  };
});

describe('NOTES-4 & NOTES-5: MarkdownReadRenderer and NotesExportApp hardening', () => {
  const notifyReadyMock = vi.fn();
  const notifyErrorMock = vi.fn();
  const authorizeMediaPathsMock = vi.fn(async () => []);

  beforeEach(() => {
    mockControl.mode = 'normal';
    mockControl.lastProps = null;
    mockControl.setMarkdown.mockReset();
    mockControl.slowImageStage = 'null';
    mockControl.slowImageSrcs = [];
    mockControl.triggerStageUpdate = null;
    notesReadFileMock.mockReset();
    notifyReadyMock.mockReset();
    notifyErrorMock.mockReset();
    authorizeMediaPathsMock.mockReset();
    authorizeMediaPathsMock.mockResolvedValue([]);

    (window as Window & {
      notesExportInternal?: { notifyReady: () => void; notifyError?: (message?: string) => void };
      electronAPI?: { authorizeMediaPaths?: (paths: string[]) => Promise<string[]> };
    }).notesExportInternal = {
      notifyReady: notifyReadyMock,
      notifyError: notifyErrorMock,
    };
    (window as unknown as {
      electronAPI?: { authorizeMediaPaths?: (paths: string[]) => Promise<string[]> };
    }).electronAPI = {
      authorizeMediaPaths: authorizeMediaPathsMock,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    window.history.pushState({}, '', '/');
    delete (window as Window & {
      notesExportInternal?: { notifyReady: () => void; notifyError?: (message?: string) => void };
    }).notesExportInternal;
    delete (window as unknown as {
      electronAPI?: { authorizeMediaPaths?: (paths: string[]) => Promise<string[]> };
    }).electronAPI;
  });

  describe('NOTES-4: fallback rendering on invalid MDX / unclosed angle brackets', () => {
    it.each([
      ['Chinese angle-bracket placeholder', '请填写 <姓名> 后再提交', '请填写 <姓名> 后再提交'],
      ['TypeScript generic syntax', '# 类型说明\n\n返回值类型为 Array<string> 列表', 'Array<string>'],
      ['Unclosed HTML tag', '<div>unclosed\n\n后续正文内容\n\n- 待办一\n- 待办二', '<div>unclosed'],
    ])('falls back to visible formatted content on %s and only signals ready after fallback mounts', async (_label, markdown, expectedText) => {
      vi.useFakeTimers();
      mockControl.mode = 'error-on-render';
      const onRendered = vi.fn();

      render(
        <MarkdownReadRenderer
          markdown={markdown}
          variant="export"
          onRendered={onRendered}
        />,
      );

      // 降级视图已挂载并完整展示可见文本（导出模式下不掺入应用态横幅）
      const fallback = screen.getByTestId('markdown-read-fallback');
      expect(fallback).toBeInTheDocument();
      expect(fallback.textContent).toContain(expectedText);
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.getByTestId('markdown-read-renderer')).toHaveAttribute('data-render-mode', 'fallback');

      // 80ms 稳定窗口前尚未触发，完成后触发一次
      expect(onRendered).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('keeps raw HTML/script tags escaped as plain text and shows a status notice only in app preview mode', () => {
      mockControl.mode = 'error-on-render';
      const markdown = '请填写 <姓名>\n\n<script>window.__xss = true</script>\n\n[安全链接](https://example.com) [危险链接](javascript:alert(1))';

      const { container } = render(<MarkdownReadRenderer markdown={markdown} variant="app" />);

      const fallback = screen.getByTestId('markdown-read-fallback');
      expect(fallback.textContent).toContain('请填写 <姓名>');
      expect(fallback.textContent).toContain('<script>window.__xss = true</script>');
      expect(container.querySelector('script')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('兼容阅读视图');

      const safeLink = screen.getByRole('link', { name: '安全链接' });
      expect(safeLink).toHaveAttribute('href', 'https://example.com');
      expect(safeLink).toHaveAttribute('target', '_blank');
      expect(screen.queryByRole('link', { name: '危险链接' })).not.toBeInTheDocument();
    });

    it('T10-12: keeps trailing # in fallback headings such as ## C# while stripping closing ATX # sequences', () => {
      mockControl.mode = 'error-on-render';
      const markdown = '<div>unclosed\n\n## C#\n\n### C# 基础 ###';

      render(<MarkdownReadRenderer markdown={markdown} variant="export" />);

      const headings = screen.getAllByRole('heading');
      expect(headings.map((heading) => heading.textContent)).toEqual(['C#', 'C# 基础']);
    });

    it('detects silent empty MDX output (without onError) in export mode and switches to fallback before calling onRendered', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'silent-empty-prose';
      const onRendered = vi.fn();

      render(
        <MarkdownReadRenderer
          markdown="<div>unclosed 且未触发 onError 的静默空白场景"
          variant="export"
          onRendered={onRendered}
        />,
      );

      // 第一次 80ms 检查发现正文为空，应触发降级而不是误报就绪
      await act(async () => {
        vi.advanceTimersByTime(90);
      });
      expect(onRendered).not.toHaveBeenCalled();
      expect(screen.getByTestId('markdown-read-fallback')).toHaveTextContent('<div>unclosed');

      // 降级视图绘制稳定后才发出 onRendered
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('waits for async onError fallback before notifying ready in export mode and recovers on valid markdown', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'error-async';
      const onRendered = vi.fn();

      const { rerender } = render(
        <MarkdownReadRenderer
          markdown="Array<string>"
          variant="export"
          onRendered={onRendered}
        />,
      );

      // 20ms 时异步触发 onError -> 切换为 fallback，期间不可误报 ready
      await act(async () => {
        vi.advanceTimersByTime(30);
      });
      expect(onRendered).not.toHaveBeenCalled();
      expect(screen.getByTestId('markdown-read-fallback')).toHaveTextContent('Array<string>');

      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);

      // 切换到有效笔记后恢复 MDX 模式
      mockControl.mode = 'normal';
      rerender(
        <MarkdownReadRenderer
          markdown="# 正常文档"
          variant="app"
          onRendered={onRendered}
        />,
      );
      expect(screen.getByTestId('markdown-read-renderer')).toHaveAttribute('data-render-mode', 'mdx');
      expect(screen.getByTestId('mdx-readonly')).toHaveTextContent('# 正常文档');
    });

    it('recovers cleanly across consecutive invalid notes without render-phase state warnings', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'error-on-render';
      const onRendered = vi.fn();

      const { rerender } = render(
        <MarkdownReadRenderer
          markdown="请填写 <姓名>"
          variant="export"
          onRendered={onRendered}
        />,
      );
      expect(screen.getByTestId('markdown-read-fallback')).toHaveTextContent('请填写 <姓名>');

      rerender(
        <MarkdownReadRenderer
          markdown="返回值 Array<string>"
          variant="export"
          onRendered={onRendered}
        />,
      );
      expect(screen.getByTestId('markdown-read-fallback')).toHaveTextContent('返回值 Array<string>');

      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('NotesExportApp waits for fallback content to paint on invalid MDX before calling notifyReady', async () => {
      mockControl.mode = 'error-on-render';
      window.history.pushState({}, '', '/?notes-export=1&filePath=C%3A%5Cnotes%5Cform.md');
      notesReadFileMock.mockResolvedValue({
        success: true,
        content: '# 报名表\n\n请填写 <姓名> 与 Array<string>',
      });

      render(<NotesExportApp />);

      const fallback = await screen.findByTestId('markdown-read-fallback');
      expect(fallback).toHaveTextContent('请填写 <姓名> 与 Array<string>');

      await waitFor(() => {
        expect(notifyReadyMock).toHaveBeenCalledTimes(1);
      });
      expect(notifyErrorMock).not.toHaveBeenCalled();
    });
  });

  describe('NOTES-5: image extraction, slow/placeholder export readiness, and local pre-authorization', () => {
    it('ignores images inside fenced code blocks, inline code, and unsafe protocols while waiting for real Markdown and HTML <img> tags', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'normal';
      const onRendered = vi.fn();

      // 仅含代码块/行内代码/不安全协议中的图片示例，不应被当成待加载图片阻塞导出
      const mdOnlyIgnoredImages = [
        '```md',
        '![code-fence](https://example.com/ignored-fence.png)',
        '<img src="https://example.com/ignored-fence-html.png" />',
        '```',
        '',
        '行内代码 `![inline](https://example.com/ignored-inline.png)` 与 `<img src="https://example.com/ignored-inline-html.png">`',
        '',
        '![危险图](javascript:alert(1))',
      ].join('\n');

      render(
        <MarkdownReadRenderer
          markdown={mdOnlyIgnoredImages}
          variant="export"
          onRendered={onRendered}
        />,
      );

      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('authorizes and renders local HTML <img> images even inside NOTES-4 fallback mode before signaling ready', async () => {
      mockControl.mode = 'error-on-render';
      const onRendered = vi.fn();

      render(
        <MarkdownReadRenderer
          markdown={'请填写 <姓名>\n\n<img src="C:\\Users\\alice\\resized.png" width="320" alt="缩放图" />'}
          variant="export"
          onRendered={onRendered}
        />,
      );

      const fallbackImg = await screen.findByAltText('缩放图');
      expect(fallbackImg).toHaveAttribute('src', 'lifemanager-file://C/Users/alice/resized.png');
      expect(fallbackImg).toHaveAttribute('width', '320');
      expect(fallbackImg).toHaveAttribute('loading', 'eager');
      expect(authorizeMediaPathsMock).toHaveBeenCalledWith(['C:/Users/alice/resized.png']);
      expect(onRendered).not.toHaveBeenCalled();

      fireEvent.load(fallbackImg);
      await waitFor(() => {
        expect(onRendered).toHaveBeenCalledTimes(1);
      });
    });

    it('waits past 80ms across MDXEditor null -> ImagePlaceholder -> loading <img> phases before calling onRendered', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'slow-images';
      mockControl.slowImageStage = 'null';
      mockControl.slowImageSrcs = [
        'https://example.com/slow-1.png',
        'lifemanager-file://C/Users/alice/resized.png',
      ];
      const onRendered = vi.fn();

      const markdown = [
        '![图一](https://example.com/slow-1.png)',
        '<img src="C:\\Users\\alice\\resized.png" width="320" />',
      ].join('\n\n');

      render(
        <MarkdownReadRenderer
          markdown={markdown}
          variant="export"
          onRendered={onRendered}
        />,
      );

      // Phase 1: ImageEditor 正在等待 imagePreviewHandler 返回（DOM 中无 <img> 也无占位框）
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
      expect(onRendered).not.toHaveBeenCalled();

      // Phase 2: LazyImage 处于 Suspense 占位符状态
      await act(async () => {
        mockControl.triggerStageUpdate?.('placeholder');
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      expect(onRendered).not.toHaveBeenCalled();

      // Phase 3: 两张 <img> 挂载但尚未触发 load
      await act(async () => {
        mockControl.triggerStageUpdate?.('mounted');
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(onRendered).not.toHaveBeenCalled();

      // 第一张图片加载完成，第二张仍在加载 -> 仍不能就绪
      fireEvent.load(screen.getByTestId('slow-img-0'));
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
      expect(onRendered).not.toHaveBeenCalled();

      // 第二张图片加载完成 -> 80ms 稳定后回调一次 onRendered
      fireEvent.load(screen.getByTestId('slow-img-1'));
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('treats MDXEditor broken-image SVG fallback as settled without waiting for the 5s safety timeout', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'broken-svg-image';
      const onRendered = vi.fn();

      render(
        <MarkdownReadRenderer
          markdown="![404](https://example.com/missing.png)"
          variant="export"
          onRendered={onRendered}
        />,
      );

      const brokenImg = screen.getByTestId('broken-svg-img');
      expect(brokenImg).not.toHaveAttribute('src');
      expect(brokenImg).toHaveAttribute('data-lm-image-broken', 'true');

      await act(async () => {
        vi.advanceTimersByTime(120);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('settles cleanly at the bounded safety timeout (5000ms) when an offline remote image never resolves', async () => {
      vi.useFakeTimers();
      mockControl.mode = 'hung-placeholder';
      const onRendered = vi.fn();

      render(
        <MarkdownReadRenderer
          markdown="![离线图](https://offline.invalid/never-resolves.png)"
          variant="export"
          onRendered={onRendered}
        />,
      );

      await act(async () => {
        vi.advanceTimersByTime(2_000);
      });
      expect(onRendered).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(3_100);
      });
      expect(onRendered).toHaveBeenCalledTimes(1);
    });

    it('NotesExportApp pre-authorizes local <img src="..."> paths inside rootDir via electronAPI.authorizeMediaPaths and skips out-of-root paths (LM-087)', async () => {
      mockControl.mode = 'normal';
      window.history.pushState(
        {},
        '',
        '/?notes-export=1&filePath=C%3A%5Cnotes%5Cresized.md&rootPath=C%3A%5Cnotes',
      );
      notesReadFileMock.mockResolvedValue({
        success: true,
        content: '# 含缩放图\n\n<img src="C:\\notes\\assets\\chart.png" width="320" />\n\n<img src="C:\\Users\\alice\\Pictures\\outside.png" width="320" />',
      });

      render(<NotesExportApp />);

      await waitFor(() => {
        expect(authorizeMediaPathsMock).toHaveBeenCalledWith(['C:/notes/assets/chart.png']);
      });
      expect(await screen.findByTestId('mdx-readonly')).toHaveTextContent('# 含缩放图');
    });

    it('T10-08: resolves relative note images with baseDir/rootDir, decodes &amp; in NotesExportApp, and preserves T10-01 XSS filtering', async () => {
      mockControl.mode = 'normal';
      window.history.pushState(
        {},
        '',
        '/?notes-export=1&filePath=C%3A%5Cnotes%5Csub%5Cdoc.md&rootPath=C%3A%5Cnotes',
      );
      notesReadFileMock.mockResolvedValue({
        success: true,
        content: [
          '# 相对路径图片导出',
          '',
          '![相对图](./images/a.png)',
          '<img src="./images/b&amp;c.png" width="240" onerror="alert(1)" />',
          '<img src="../../outside/secret.png" />',
          '<img src="javascript:alert(1)" />',
          '<script>window.__xss=1</script>',
        ].join('\n'),
      });

      render(<NotesExportApp />);

      await waitFor(() => {
        expect(authorizeMediaPathsMock).toHaveBeenCalledWith([
          'C:/notes/sub/images/a.png',
          'C:/notes/sub/images/b&c.png',
        ]);
      });

      const mdx = await screen.findByTestId('mdx-readonly');
      expect(mdx.textContent).not.toContain('onerror');
      expect(mdx.textContent).not.toContain('javascript:');
      expect(mdx.textContent).not.toContain('<script>');
    });

    it('T10-08: renders relative local images in MarkdownReadRenderer fallback mode when baseDir and rootDir are provided', async () => {
      mockControl.mode = 'error-on-render';
      const onRendered = vi.fn();

      render(
        <MarkdownReadRenderer
          markdown={'请填写 <姓名>\n\n![相对图](./images/rel.png)\n\n<img src="./images/scaled&amp;1.png" width="200" alt="实体图" />\n\n![越权](../../secret.png)'}
          baseDir="C:\\notes\\sub"
          rootDir="C:\\notes"
          variant="export"
          onRendered={onRendered}
        />,
      );

      const relImg = await screen.findByAltText('相对图');
      expect(relImg).toHaveAttribute('src', 'lifemanager-file://C/notes/sub/images/rel.png');

      const entityImg = await screen.findByAltText('实体图');
      expect(entityImg).toHaveAttribute('src', 'lifemanager-file://C/notes/sub/images/scaled%261.png');
      expect(authorizeMediaPathsMock).toHaveBeenCalledWith(['C:/notes/sub/images/rel.png']);
      expect(authorizeMediaPathsMock).toHaveBeenCalledWith(['C:/notes/sub/images/scaled&1.png']);

      // Path traversal outside rootDir is NOT rendered as <img>
      expect(screen.queryByAltText('越权')).not.toBeInTheDocument();
      expect(screen.getByText('越权')).toBeInTheDocument();

      fireEvent.load(relImg);
      fireEvent.load(entityImg);
      await waitFor(() => {
        expect(onRendered).toHaveBeenCalledTimes(1);
      });
    });

    it('renders inline KaTeX after currency $10 and preserves body text after unclosed $$ in fallback mode', () => {
      mockControl.mode = 'normal';
      const { container } = render(
        <MarkdownReadRenderer
          markdown="Price is $10 and formula is $x+1$"
          variant="app"
        />,
      );
      expect(container.querySelector('.lm-katex-inline[data-katex-rendered="true"]')).not.toBeNull();
      expect(container.textContent).toContain('$10');

      mockControl.mode = 'error-on-render';
      const { container: fbContainer } = render(
        <MarkdownReadRenderer
          markdown={'请填写 <姓名>\n\n$$\n后续正文不应被未闭合公式吞掉'}
          variant="app"
        />,
      );
      expect(fbContainer.querySelector('.lm-katex-block')).toBeNull();
      expect(fbContainer.textContent).toContain('后续正文不应被未闭合公式吞掉');
    });

    it('renders inline KaTeX with escaped \\$ and trailing \\\\$ in both primary MDX and fallback modes, and does not misclassify leading horizontal rules as frontmatter', () => {
      mockControl.mode = 'normal';
      const { container } = render(
        <MarkdownReadRenderer
          markdown={'价格公式 $\\text{\\$5} + x$ 与换行公式 $a \\\\$ 后续正文'}
          variant="app"
        />,
      );
      const renderedInline = container.querySelectorAll('.lm-katex-inline[data-katex-rendered="true"]');
      expect(renderedInline.length).toBe(2);
      expect(container.textContent).toContain('后续正文');

      mockControl.mode = 'error-on-render';
      const { container: fbContainer } = render(
        <MarkdownReadRenderer
          markdown={'请填写 <姓名>\n\n公式 $a \\\\$ 后续普通文字'}
          variant="app"
        />,
      );
      expect(fbContainer.querySelector('.lm-katex-inline[data-katex-rendered="true"]')).not.toBeNull();
      expect(fbContainer.textContent).toContain('后续普通文字');

      mockControl.mode = 'normal';
      const { container: hrContainer } = render(
        <MarkdownReadRenderer
          markdown={'---\n# 第一章\n正文段落\n---\n# 第二章'}
          variant="app"
        />,
      );
      expect(hrContainer.textContent).toContain('第一章');
      expect(hrContainer.textContent).not.toContain('属性头格式异常');
      expect(hrContainer.textContent).not.toContain('文档属性');
    });

    it('Round 4: preserves YAML frontmatter containing # comments, guards escaped display/fallback math, and keeps HR-wrapped prose in NotesExportApp header check', async () => {
      // 1) Valid YAML frontmatter with a `# comment` line must still be parsed as frontmatter
      mockControl.mode = 'normal';
      const { container: fmContainer } = render(
        <MarkdownReadRenderer
          markdown={'---\n# 笔记元数据\ntitle: 周报\n---\n正文段落'}
          variant="app"
        />,
      );
      expect(fmContainer.querySelector('dl.markdown-read-frontmatter[aria-label="文档属性头"]')).not.toBeNull();
      expect(fmContainer.textContent).toContain('周报');
      expect(fmContainer.textContent).not.toContain('---');
      expect(fmContainer.textContent).not.toContain('# 笔记元数据');

      // 2) Escaped `\$$notDisplay\$$` must not render as display/inline math, while empty `$$  $$x+1$$` still renders `$$x+1$$`
      const { container: mathContainer } = render(
        <MarkdownReadRenderer
          markdown={'\\$$notDisplay\\$$ 与 $$  $$x+1$$'}
          variant="app"
        />,
      );
      const displayNodes = mathContainer.querySelectorAll('.lm-katex-display[data-katex-rendered="true"]');
      expect(displayNodes.length).toBe(1);
      expect(mathContainer.querySelectorAll('.lm-katex-inline[data-katex-rendered="true"]').length).toBe(0);
      expect(mathContainer.textContent).toContain('notDisplay');

      // 3) Fallback mode escapes `\$` so `\$x+1$` stays literal instead of rendering KaTeX
      mockControl.mode = 'error-on-render';
      const { container: fbMathContainer } = render(
        <MarkdownReadRenderer
          markdown={'请填写 <姓名>\n\n字面量 \\$x+1$ 与真公式 $y+2$'}
          variant="app"
        />,
      );
      expect(fbMathContainer.querySelectorAll('.lm-katex-inline[data-katex-rendered="true"]').length).toBe(1);
      expect(fbMathContainer.textContent).toContain('$x+1$');

      // 4) NotesExportApp must NOT treat HR-wrapped prose as frontmatter (keeps filename H1 header)
      mockControl.mode = 'normal';
      window.history.pushState({}, '', '/?notes-export=1&filePath=C%3A%5Cnotes%5Cdiary.md');
      notesReadFileMock.mockResolvedValue({
        success: true,
        content: '---\n今天去公园散步了\n---\n# 第二部分',
      });
      render(<NotesExportApp />);
      expect(await screen.findByRole('heading', { level: 1, name: 'diary' })).toBeInTheDocument();
    });

    it('keeps escaped \\$$x+1$ without a closing $$ literal in renderKatexMathInContainer instead of rendering inline math', () => {
      mockControl.mode = 'normal';
      const { container } = render(
        <MarkdownReadRenderer
          markdown={'字面量 \\$$x+1$ 与合法行内公式 $y+2$'}
          variant="app"
        />,
      );

      const inlineNodes = container.querySelectorAll('.lm-katex-inline[data-katex-rendered="true"]');
      const displayNodes = container.querySelectorAll('.lm-katex-display[data-katex-rendered="true"]');
      expect(displayNodes.length).toBe(0);
      expect(inlineNodes.length).toBe(1);
      expect(container.textContent).toContain('$$x+1$');
    });
  });
});
