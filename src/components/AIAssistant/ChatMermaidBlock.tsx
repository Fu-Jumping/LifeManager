import { useEffect, useState } from 'react';
import type { Mermaid } from 'mermaid';
import { ChatCodeBlock } from './ChatCodeBlock';
import './chatRichContent.css';

/**
 * AI 消息内 mermaid 图表块（流式渲染域）：动态加载 mermaid 并渲染为 SVG。
 * mermaid 在 strict 安全模式下自带输出净化，成功结果经容器 innerHTML 注入；
 * 语法错误等失败场景降级为提示行 + 源码代码块，不阻塞消息流渲染。
 */

/** 温室浅色系 themeVariables：与 AI 页 --awb-* 令牌观感一致。 */
const GREENHOUSE_THEME_VARIABLES = {
  background: '#ffffff',
  primaryColor: '#eaf2e6',
  primaryTextColor: '#3d5339',
  primaryBorderColor: '#8aa981',
  secondaryColor: '#f4f8f2',
  secondaryTextColor: '#3a4e36',
  secondaryBorderColor: '#b7d4ae',
  tertiaryColor: '#f7faf5',
  tertiaryTextColor: '#698267',
  tertiaryBorderColor: '#deeade',
  lineColor: '#8aa981',
  textColor: '#3d5339',
  mainBkg: '#ffffff',
  nodeBorder: '#8aa981',
  clusterBkg: '#f7faf5',
  clusterBorder: '#deeade',
  titleColor: '#3d5339',
  edgeLabelBackground: '#ffffff',
  fontFamily: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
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
        themeVariables: GREENHOUSE_THEME_VARIABLES,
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
