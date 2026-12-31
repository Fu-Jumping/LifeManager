import { useEffect, useState } from 'react';
import type { HLJSApi } from 'highlight.js';
import { tryCopyTextSafely } from '../../utils/clipboard';
import { CheckIcon, CopyIcon } from './aiWorkbenchIcons';
import './chatRichContent.css';

/**
 * AI 消息内代码块卡片（流式渲染域）：语言徽标 + 复制 + 异步语法高亮。
 * 复制降级策略与 ChatMessageList 的 CopyButton 同款：navigator.clipboard 优先、
 * execCommand 兜底，成功后短暂显示「已复制」。
 */

/** 徽标显示名（保留 html / svg 等准确标签，避免全部显示为 xml）；使用 null 原型避免 __proto__/constructor 命中原型链崩溃。 */
const LANGUAGE_DISPLAY_LABELS: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  javascript: 'javascript',
  js: 'javascript',
  jsx: 'jsx',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'tsx',
  xml: 'xml',
  html: 'html',
  htm: 'html',
  svg: 'svg',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  powershell: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  python: 'python',
  py: 'python',
  sql: 'sql',
  java: 'java',
  kotlin: 'kotlin',
  kt: 'kotlin',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  rs: 'rust',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  csharp: 'csharp',
  cs: 'csharp',
  ruby: 'ruby',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  yaml: 'yaml',
  yml: 'yaml',
  ini: 'ini',
  toml: 'toml',
  markdown: 'markdown',
  md: 'md',
  diff: 'diff',
  dockerfile: 'dockerfile',
  docker: 'dockerfile',
  text: 'text',
  plaintext: 'text',
  txt: 'text',
});

/** 高亮引擎语法别名映射（使用 null 原型避免 __proto__/constructor 命中原型链）。 */
const LANGUAGE_HIGHLIGHT_ALIASES: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  javascript: 'javascript',
  js: 'javascript',
  jsx: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'typescript',
  xml: 'xml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  powershell: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  python: 'python',
  py: 'python',
  sql: 'sql',
  java: 'java',
  kotlin: 'kotlin',
  kt: 'kotlin',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  rs: 'rust',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  csharp: 'csharp',
  cs: 'csharp',
  ruby: 'ruby',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  yaml: 'yaml',
  yml: 'yaml',
  ini: 'ini',
  toml: 'ini',
  markdown: 'markdown',
  md: 'markdown',
  diff: 'diff',
  dockerfile: 'dockerfile',
  docker: 'dockerfile',
  text: 'plaintext',
  plaintext: 'plaintext',
  txt: 'plaintext',
});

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
      import('highlight.js/lib/languages/scss'),
      import('highlight.js/lib/languages/less'),
      import('highlight.js/lib/languages/json'),
      import('highlight.js/lib/languages/bash'),
      import('highlight.js/lib/languages/powershell'),
      import('highlight.js/lib/languages/python'),
      import('highlight.js/lib/languages/sql'),
      import('highlight.js/lib/languages/java'),
      import('highlight.js/lib/languages/kotlin'),
      import('highlight.js/lib/languages/go'),
      import('highlight.js/lib/languages/rust'),
      import('highlight.js/lib/languages/c'),
      import('highlight.js/lib/languages/cpp'),
      import('highlight.js/lib/languages/csharp'),
      import('highlight.js/lib/languages/ruby'),
      import('highlight.js/lib/languages/php'),
      import('highlight.js/lib/languages/swift'),
      import('highlight.js/lib/languages/yaml'),
      import('highlight.js/lib/languages/ini'),
      import('highlight.js/lib/languages/markdown'),
      import('highlight.js/lib/languages/diff'),
      import('highlight.js/lib/languages/dockerfile'),
      import('highlight.js/lib/languages/plaintext'),
    ]).then(([
      core,
      javascript,
      typescript,
      xml,
      css,
      scss,
      less,
      json,
      bash,
      powershell,
      python,
      sql,
      java,
      kotlin,
      go,
      rust,
      c,
      cpp,
      csharp,
      ruby,
      php,
      swift,
      yaml,
      ini,
      markdown,
      diff,
      dockerfile,
      plaintext,
    ]) => {
      core.default.registerLanguage('javascript', javascript.default);
      core.default.registerLanguage('typescript', typescript.default);
      core.default.registerLanguage('xml', xml.default);
      core.default.registerLanguage('css', css.default);
      core.default.registerLanguage('scss', scss.default);
      core.default.registerLanguage('less', less.default);
      core.default.registerLanguage('json', json.default);
      core.default.registerLanguage('bash', bash.default);
      core.default.registerLanguage('powershell', powershell.default);
      core.default.registerLanguage('python', python.default);
      core.default.registerLanguage('sql', sql.default);
      core.default.registerLanguage('java', java.default);
      core.default.registerLanguage('kotlin', kotlin.default);
      core.default.registerLanguage('go', go.default);
      core.default.registerLanguage('rust', rust.default);
      core.default.registerLanguage('c', c.default);
      core.default.registerLanguage('cpp', cpp.default);
      core.default.registerLanguage('csharp', csharp.default);
      core.default.registerLanguage('ruby', ruby.default);
      core.default.registerLanguage('php', php.default);
      core.default.registerLanguage('swift', swift.default);
      core.default.registerLanguage('yaml', yaml.default);
      core.default.registerLanguage('ini', ini.default);
      core.default.registerLanguage('markdown', markdown.default);
      core.default.registerLanguage('diff', diff.default);
      core.default.registerLanguage('dockerfile', dockerfile.default);
      core.default.registerLanguage('plaintext', plaintext.default);
      return core.default;
    }).catch((cause) => {
      hljsPromise = null;
      throw cause;
    });
    hljsPromise = loaded;
    return loaded;
  }
  return hljsPromise;
};

const MAX_AUTO_HIGHLIGHT_CHARS = 20_000;
const MAX_AUTO_HIGHLIGHT_LINE_CHARS = 2_000;

const exceedsAutoHighlightThreshold = (code: string): boolean => {
  if (code.length > MAX_AUTO_HIGHLIGHT_CHARS) {
    return true;
  }
  let lineStart = 0;
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 10) {
      if (i - lineStart > MAX_AUTO_HIGHLIGHT_LINE_CHARS) {
        return true;
      }
      lineStart = i + 1;
    }
  }
  return code.length - lineStart > MAX_AUTO_HIGHLIGHT_LINE_CHARS;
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
  const [forceHighlight, setForceHighlight] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copied = copyStatus === 'copied';
  const isOverHighlightLimit = exceedsAutoHighlightThreshold(code);

  useEffect(() => {
    setForceHighlight(false);
  }, [code, language]);

  useEffect(() => {
    if (copyStatus === 'idle') {
      return;
    }
    const timer = window.setTimeout(() => setCopyStatus('idle'), 1600);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  useEffect(() => {
    if (!language || closed === false || (isOverHighlightLimit && !forceHighlight)) {
      setHighlightedHtml(null);
      return;
    }
    const normalizedLang = language.trim().toLowerCase();
    const resolvedLang = LANGUAGE_HIGHLIGHT_ALIASES[normalizedLang] ?? normalizedLang;
    if (!resolvedLang || resolvedLang === 'plaintext') {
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
        if (!hljs.getLanguage(resolvedLang)) {
          setHighlightedHtml(null);
          return;
        }
        setHighlightedHtml(hljs.highlight(code, { language: resolvedLang }).value);
      })
      .catch(() => {
        // 高亮加载/执行失败保持纯文本渲染，不阻塞、不报错。
        if (!cancelled) {
          setHighlightedHtml(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, forceHighlight, isOverHighlightLimit, language, closed]);

  const handleCopy = async () => {
    if (!code) {
      return;
    }
    const ok = await tryCopyTextSafely(code);
    setCopyStatus(ok ? 'copied' : 'failed');
  };

  const normalizedBadgeLang = language?.trim().toLowerCase();
  const badgeLabel = normalizedBadgeLang
    ? (LANGUAGE_DISPLAY_LABELS[normalizedBadgeLang] ?? language?.trim() ?? '代码')
    : '代码';

  return (
    <figure className="aiwb-codeblock">
      <div className="aiwb-codeblock__head">
        <span className="aiwb-codeblock__lang">{badgeLabel}</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {language && closed !== false && isOverHighlightLimit && !forceHighlight ? (
            <button
              type="button"
              className="aiwb-codeblock__copy"
              aria-label="启用语法高亮"
              data-testid="ai-codeblock-enable-highlight"
              onClick={() => setForceHighlight(true)}
            >
              <span>启用高亮</span>
            </button>
          ) : null}
          <button
            type="button"
            className="aiwb-codeblock__copy"
            aria-label="复制代码"
            data-copied={copied || undefined}
            onClick={() => void handleCopy()}
          >
            {copied ? <CheckIcon size={12} strokeWidth={2.2} /> : <CopyIcon size={12} strokeWidth={2.1} />}
            <span>{copyStatus === 'copied' ? '已复制' : copyStatus === 'failed' ? '复制失败' : '复制'}</span>
          </button>
        </div>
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
