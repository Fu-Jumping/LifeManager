import { useEffect, useState } from 'react';
import type { HLJSApi } from 'highlight.js';
import { CheckIcon, CopyIcon } from './aiWorkbenchIcons';
import './chatRichContent.css';

/**
 * AI 消息内代码块卡片（流式渲染域）：语言徽标 + 复制 + 异步语法高亮。
 * 复制降级策略与 ChatMessageList 的 CopyButton 同款：navigator.clipboard 优先、
 * execCommand 兜底，成功后短暂显示「已复制」。
 */

/** 徽标显示用语言归一化（fence 信息串里的常见别名映射到规范名）。 */
const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'javascript',
  js: 'javascript',
  jsx: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'typescript',
  xml: 'xml',
  html: 'xml',
  svg: 'xml',
  css: 'css',
  json: 'json',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  python: 'python',
  py: 'python',
  sql: 'sql',
  java: 'java',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  yaml: 'yaml',
  yml: 'yaml',
};

type HljsCore = HLJSApi;

/** 模块级缓存已加载的 hljs 实例：整个应用生命周期只加载注册一次。 */
let hljsPromise: Promise<HljsCore> | null = null;

const loadHljs = (): Promise<HljsCore> => {
  if (!hljsPromise) {
    // core 与常用语言包一起动态 import（静态 import 语言包路径），避免拖累首屏。
    const loaded = Promise.all([
      import('highlight.js/lib/core'),
      import('highlight.js/lib/languages/javascript'),
      import('highlight.js/lib/languages/typescript'),
      import('highlight.js/lib/languages/xml'),
      import('highlight.js/lib/languages/css'),
      import('highlight.js/lib/languages/json'),
      import('highlight.js/lib/languages/bash'),
      import('highlight.js/lib/languages/python'),
      import('highlight.js/lib/languages/sql'),
      import('highlight.js/lib/languages/java'),
      import('highlight.js/lib/languages/go'),
      import('highlight.js/lib/languages/rust'),
      import('highlight.js/lib/languages/yaml'),
    ]).then(([
      core,
      javascript,
      typescript,
      xml,
      css,
      json,
      bash,
      python,
      sql,
      java,
      go,
      rust,
      yaml,
    ]) => {
      core.default.registerLanguage('javascript', javascript.default);
      core.default.registerLanguage('typescript', typescript.default);
      core.default.registerLanguage('xml', xml.default);
      core.default.registerLanguage('css', css.default);
      core.default.registerLanguage('json', json.default);
      core.default.registerLanguage('bash', bash.default);
      core.default.registerLanguage('python', python.default);
      core.default.registerLanguage('sql', sql.default);
      core.default.registerLanguage('java', java.default);
      core.default.registerLanguage('go', go.default);
      core.default.registerLanguage('rust', rust.default);
      core.default.registerLanguage('yaml', yaml.default);
      return core.default;
    });
    hljsPromise = loaded;
    return loaded;
  }
  return hljsPromise;
};

/**
 * 高亮注入的安全论证：hljs.highlight 的输出里所有文本 token 均经其内部
 * HTML 转义，输入仅为代码文本（不含调用方可控的富语义），因此这里是
 * 代码块封闭域内唯一且受控的 innerHTML 使用点。
 */
export const ChatCodeBlock = ({
  code,
  language,
  closed = true,
}: {
  code: string;
  language?: string;
  /** 围栏是否闭合：流式未闭合（false）时内容持续变化，不做高亮只渲染纯文本。 */
  closed?: boolean;
}) => {
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!language || closed === false) {
      setHighlightedHtml(null);
      return;
    }
    let cancelled = false;
    setHighlightedHtml(null);
    loadHljs()
      .then((hljs) => {
        if (cancelled) {
          return;
        }
        // 未注册语言退回纯文本，不使用自动检测（避免整段高亮噪音）。
        if (!hljs.getLanguage(language)) {
          return;
        }
        setHighlightedHtml(hljs.highlight(code, { language }).value);
      })
      .catch(() => {
        // 高亮加载/执行失败保持纯文本渲染，不阻塞、不报错。
      });
    return () => {
      cancelled = true;
    };
  }, [code, language, closed]);

  const handleCopy = async () => {
    if (!code) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const area = document.createElement('textarea');
        area.value = code;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
    } catch {
      // 剪贴板不可用时静默失败，不打断对话。
    }
  };

  const badgeLabel = language ? (LANGUAGE_LABELS[language] ?? language) : '代码';

  return (
    <figure className="aiwb-codeblock">
      <div className="aiwb-codeblock__head">
        <span className="aiwb-codeblock__lang">{badgeLabel}</span>
        <button
          type="button"
          className="aiwb-codeblock__copy"
          aria-label="复制代码"
          data-copied={copied || undefined}
          onClick={() => void handleCopy()}
        >
          {copied ? <CheckIcon size={12} strokeWidth={2.2} /> : <CopyIcon size={12} strokeWidth={2.1} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="aiwb-codeblock__pre aiwb-scroll">
        {highlightedHtml ? (
          <code
            className="aiwb-codeblock__code"
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <code className="aiwb-codeblock__code">{code}</code>
        )}
      </pre>
    </figure>
  );
};
