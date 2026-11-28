import { useEffect, useState } from 'react';
import type { Mermaid } from 'mermaid';
import { ChatCodeBlock } from './ChatCodeBlock';
import './chatRichContent.css';

/**
 * AI 消息内 mermaid 图表块（流式渲染域）：动态加载 mermaid 并渲染为 SVG。
 * mermaid 在 strict 安全模式下自带输出净化，成功结果经容器 innerHTML 注入；
 * 语法错误等失败场景降级为提示行 + 源码代码块，不阻塞消息流渲染。
 */

/** 纸面 themeVariables：与 --lm-paper-* 观感一致，图表不再带温室绿底。 */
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
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
};

/** 模块级单例：mermaid 全局只需 initialize 一次，重复调用会重置内部状态。 */
let mermaidPromise: Promise<Mermaid> | null = null;

const loadMermaid = (): Promise<Mermaid> => {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((module) => {
      const instance = module.default;
      instance.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: PAPER_THEME_VARIABLES,
      });
      return instance;
    });
  }
  return mermaidPromise;
};

/** 模块级递增计数器：每次渲染生成全文档唯一的 svg 元素 id。 */
let mermaidRenderSeq = 0;

export const ChatMermaidBlock = ({ source }: { source: string }) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSvg(null);
    setError(null);
    const renderId = `ai-chat-mermaid-svg-${(mermaidRenderSeq += 1)}`;
    loadMermaid()
      .then((mermaid) => mermaid.render(renderId, source))
      .then((result) => {
        if (!active) {
          // 卸载或源码已变化的过期结果直接丢弃（代际守卫）。
          return;
        }
        setSvg(result.svg);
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
    };
  }, [source]);

  if (error !== null) {
    return (
      <section
        className="aiwb-mermaid aiwb-mermaid--error"
        data-testid="ai-chat-mermaid"
      >
        <p className="aiwb-mermaid__error">图表渲染失败</p>
        <p className="aiwb-mermaid__errdetail">{error}</p>
        <ChatCodeBlock code={source} language="mermaid" />
      </section>
    );
  }

  if (svg !== null) {
    return (
      <section
        className="aiwb-mermaid"
        data-testid="ai-chat-mermaid"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }

  return (
    <section className="aiwb-mermaid" data-testid="ai-chat-mermaid">
      <p className="aiwb-mermaid__loading">正在渲染图表…</p>
    </section>
  );
};
