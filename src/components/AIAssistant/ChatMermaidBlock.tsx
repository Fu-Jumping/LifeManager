import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Mermaid } from 'mermaid';
import { FigmaIcon } from '../design-system';
import { CloseIcon } from './aiWorkbenchIcons';
import { ChatCodeBlock } from './ChatCodeBlock';
import './chatRichContent.css';

/**
 * AI 消息内 mermaid 图表块（流式渲染域）：动态加载 mermaid 并渲染为 SVG。
 * 渲染前若实例提供 parse() 则先行语法校验，mermaid 在 strict 安全模式下自带
 * 输出净化，成功结果经容器 innerHTML 注入；未闭合流式阶段展示骨架占位，
 * 语法错误等失败场景降级为提示行 + 源码代码块，不阻塞消息流渲染。
 */

type ColorMode = 'light' | 'dark';

const MERMAID_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

/** 纸面浅色 themeVariables：与 --lm-paper-* 观感一致。 */
const PAPER_THEME_VARIABLES = {
  background: '#ffffff',
  primaryColor: '#f6f3ee',
  primaryTextColor: '#1b1c1a',
  primaryBorderColor: '#d6d1c9',
  secondaryColor: '#ffffff',
  secondaryTextColor: '#1b1c1a',
  secondaryBorderColor: '#e7e2da',
  tertiaryColor: '#f6f3ee',
  tertiaryTextColor: '#565754',
  tertiaryBorderColor: '#e7e2da',
  lineColor: '#8a8b88',
  textColor: '#1b1c1a',
  mainBkg: '#ffffff',
  nodeBorder: '#d6d1c9',
  clusterBkg: '#f6f3ee',
  clusterBorder: '#e7e2da',
  titleColor: '#1b1c1a',
  edgeLabelBackground: '#ffffff',
  fontFamily: MERMAID_FONT_FAMILY,
};

/** 纸面深色暖炭 themeVariables：与 html[data-color-mode='dark'] 对齐。 */
const DARK_PAPER_THEME_VARIABLES = {
  background: '#1e1c1a',
  primaryColor: '#252320',
  primaryTextColor: '#eceae6',
  primaryBorderColor: '#48443d',
  secondaryColor: '#1e1c1a',
  secondaryTextColor: '#eceae6',
  secondaryBorderColor: '#36332e',
  tertiaryColor: '#252320',
  tertiaryTextColor: '#b8b4ac',
  tertiaryBorderColor: '#36332e',
  lineColor: '#9b968e',
  textColor: '#eceae6',
  mainBkg: '#1e1c1a',
  nodeBorder: '#524d45',
  clusterBkg: '#252320',
  clusterBorder: '#36332e',
  titleColor: '#eceae6',
  edgeLabelBackground: '#1e1c1a',
  fontFamily: MERMAID_FONT_FAMILY,
};

const getDocumentColorMode = (): ColorMode => {
  if (typeof document === 'undefined') {
    return 'light';
  }
  return document.documentElement.getAttribute('data-color-mode') === 'dark'
    ? 'dark'
    : 'light';
};

/** 模块级单例加载 mermaid，并通过串行队列保护全局 initialize + parse + render。 */
let mermaidModulePromise: Promise<Mermaid> | null = null;
let initializedColorMode: ColorMode | null = null;
let mermaidRenderQueue: Promise<void> = Promise.resolve();

const loadMermaidModule = (): Promise<Mermaid> => {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid')
      .then((module) => module.default)
      .catch((cause) => {
        mermaidModulePromise = null;
        throw cause;
      });
  }
  return mermaidModulePromise;
};

const enqueueMermaidRender = <T,>(task: () => Promise<T>): Promise<T> => {
  const run = mermaidRenderQueue.then(task, task);
  // 保持队列永不滞留在 rejected 态，单次渲染失败不影响后续图表排队执行。
  mermaidRenderQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
};

/** 清理 mermaid.render() 异常或中途卸载后可能残留在 document.body 上的临时/报错节点。 */
const cleanupMermaidTempElements = (renderId: string): void => {
  if (typeof document === 'undefined') {
    return;
  }
  for (const tempId of [`d${renderId}`, `i${renderId}`, renderId]) {
    const element = document.getElementById(tempId);
    if (
      element
      && !element.closest('.aiwb-mermaid__canvas')
      && !element.closest('.aiwb-mermaid__modal-body')
    ) {
      element.remove();
    }
  }
};

/** 模块级递增计数器：每次渲染生成全文档唯一的 svg 元素 id。 */
let mermaidRenderSeq = 0;

/** 为弹窗复制一份独立的 SVG ID 前缀，同时改写引用与内嵌 <style> 中的 #id 作用域选择器，避免重复 DOM id 并保留主题样式。 */
const rewriteSvgIds = (svgMarkup: string, prefix: string): string => {
  const ids = new Set<string>();
  const idPattern = /\bid="([^"]+)"/g;
  let match: RegExpExecArray | null = idPattern.exec(svgMarkup);
  while (match !== null) {
    ids.add(match[1]);
    match = idPattern.exec(svgMarkup);
  }
  if (ids.size === 0) {
    return svgMarkup;
  }
  let next = svgMarkup.replace(/\bid="([^"]+)"/g, (_full, id: string) => `id="${prefix}${id}"`);
  next = next.replace(
    /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
    (full, quote: string, id: string) => (
      ids.has(id) ? `url(${quote}#${prefix}${id}${quote})` : full
    ),
  );
  next = next.replace(
    /(xlink:href|href)="#([^"]+)"/g,
    (full, attr: string, id: string) => (
      ids.has(id) ? `${attr}="#${prefix}${id}"` : full
    ),
  );
  next = next.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_styleFull, openTag: string, cssBody: string, closeTag: string) => {
      const rewrittenCss = cssBody.replace(
        /(?<!\\)#([^\s{},.>~+[\]();:"'/*\\]+)/g,
        (token, id: string) => (
          ids.has(id) ? `#${prefix}${id}` : token
        ),
      );
      return `${openTag}${rewrittenCss}${closeTag}`;
    },
  );
  return next;
};

export const ChatMermaidBlock = ({
  source,
  closed = true,
}: {
  source: string;
  /** 围栏是否闭合：传入 false 时仅展示流式占位，不触发 mermaid 解析与渲染。 */
  closed?: boolean;
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [colorMode, setColorMode] = useState<ColorMode>(getDocumentColorMode);
  const [modalOpen, setModalOpen] = useState(false);

  const zoomButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasModalOpenRef = useRef(false);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setColorMode(getDocumentColorMode());
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-color-mode'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setModalOpen(false);
    if (closed === false) {
      setSvg(null);
      setError(null);
      return;
    }

    let active = true;
    setSvg(null);
    setError(null);
    const renderId = `ai-chat-mermaid-svg-${(mermaidRenderSeq += 1)}`;

    const run = () => enqueueMermaidRender(async () => {
      if (!active) {
        return null;
      }
      const mermaid = await loadMermaidModule();
      if (!active) {
        return null;
      }
      if (initializedColorMode !== colorMode) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          theme: 'base',
          themeVariables:
            colorMode === 'dark' ? DARK_PAPER_THEME_VARIABLES : PAPER_THEME_VARIABLES,
        });
        initializedColorMode = colorMode;
      }
      if (typeof mermaid.parse === 'function') {
        await mermaid.parse(source);
      }
      if (!active) {
        return null;
      }
      try {
        const result = await mermaid.render(renderId, source);
        return result.svg;
      } finally {
        cleanupMermaidTempElements(renderId);
      }
    });

    run()
      .then((renderedSvg) => {
        if (!active || renderedSvg === null) {
          // 卸载或源码已变化的过期结果直接丢弃（代际守卫）。
          return;
        }
        setSvg(renderedSvg);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!active) {
          return;
        }
        setSvg(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      });

    return () => {
      active = false;
      cleanupMermaidTempElements(renderId);
    };
  }, [source, closed, colorMode]);

  useEffect(() => {
    if (modalOpen) {
      wasModalOpenRef.current = true;
      closeButtonRef.current?.focus();
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation?.();
          setModalOpen(false);
        }
      };
      // 捕获阶段先拦截 Esc，避免同时触发外层全局 AI 抽屉关闭。
      window.addEventListener('keydown', handleKeyDown, true);
      return () => window.removeEventListener('keydown', handleKeyDown, true);
    }
    if (wasModalOpenRef.current) {
      wasModalOpenRef.current = false;
      zoomButtonRef.current?.focus();
    }
  }, [modalOpen]);

  const modalSvg = useMemo(
    () => (svg && modalOpen ? rewriteSvgIds(svg, 'aiwb-mermaid-modal-') : null),
    [modalOpen, svg],
  );

  if (closed === false) {
    return (
      <section
        className="aiwb-mermaid aiwb-mermaid--pending"
        data-testid="ai-chat-mermaid"
      >
        <p className="aiwb-mermaid__loading">图表生成中…</p>
      </section>
    );
  }

  if (error !== null) {
    return (
      <section
        className="aiwb-mermaid aiwb-mermaid--error"
        data-testid="ai-chat-mermaid"
      >
        <p className="aiwb-mermaid__error">图表渲染失败</p>
        <p className="aiwb-mermaid__errdetail">
          这张图表的格式有误，暂时无法画出来。你可以让 AI 重新生成一次。
        </p>
        <ChatCodeBlock code={source} language="mermaid" />
      </section>
    );
  }

  if (svg !== null) {
    return (
      <section className="aiwb-mermaid" data-testid="ai-chat-mermaid">
        <div className="aiwb-mermaid__actions">
          <button
            ref={zoomButtonRef}
            type="button"
            className="aiwb-mermaid__zoom"
            aria-label="放大查看图表"
            onClick={() => setModalOpen(true)}
          >
            <FigmaIcon name="expand" size={14} aria-hidden={true} />
            <span>放大查看</span>
          </button>
        </div>
        <div
          className="aiwb-mermaid__canvas aiwb-scroll"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
        {modalOpen && modalSvg && typeof document !== 'undefined'
          ? createPortal(
              <div
                className="aiwb-mermaid__modal"
                role="dialog"
                aria-modal="true"
                aria-label="图表放大预览"
                onClick={(event) => {
                  if (event.target === event.currentTarget) {
                    setModalOpen(false);
                  }
                }}
              >
                <div className="aiwb-mermaid__modal-dialog">
                  <div className="aiwb-mermaid__modal-head">
                    <span className="aiwb-mermaid__modal-title">图表预览</span>
                    <button
                      ref={closeButtonRef}
                      type="button"
                      className="aiwb-mermaid__modal-close"
                      aria-label="关闭预览"
                      onClick={() => setModalOpen(false)}
                    >
                      <CloseIcon size={14} strokeWidth={2} />
                      <span>关闭预览</span>
                    </button>
                  </div>
                  <div
                    className="aiwb-mermaid__modal-body aiwb-scroll"
                    dangerouslySetInnerHTML={{ __html: modalSvg }}
                  />
                </div>
              </div>,
              document.body,
            )
          : null}
      </section>
    );
  }

  return (
    <section className="aiwb-mermaid" data-testid="ai-chat-mermaid">
      <p className="aiwb-mermaid__loading">正在渲染图表…</p>
    </section>
  );
};
