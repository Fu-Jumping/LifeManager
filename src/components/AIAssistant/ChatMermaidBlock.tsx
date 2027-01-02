import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Mermaid } from 'mermaid';
import { FigmaIcon } from '../design-system';
import { SectionErrorBoundary } from '../ErrorBoundary';
import {
  DANGEROUS_DROP_ELEMENT_TAGS,
  DANGEROUS_STRIP_TAG_ONLY,
  isSafeSanitizedHref,
} from '../../utils/htmlSanitize';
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

interface ThemeSnapshot {
  colorMode: ColorMode;
  themeName: string;
}

const getThemeSnapshotKey = (snapshot: ThemeSnapshot): string =>
  `${snapshot.colorMode}:${snapshot.themeName || 'default'}`;

const MERMAID_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

/** 纸面浅色 themeVariables：与 --lm-paper-* 观感一致。 */
const PAPER_THEME_VARIABLES = {
  darkMode: false,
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
  labelTextColor: '#1b1c1a',
  mainBkg: '#ffffff',
  nodeBorder: '#d6d1c9',
  clusterBkg: '#f6f3ee',
  clusterBorder: '#e7e2da',
  titleColor: '#1b1c1a',
  edgeLabelBackground: '#ffffff',
  noteBkgColor: '#faf6ec',
  noteTextColor: '#1b1c1a',
  noteBorderColor: '#d9ceb2',
  fontFamily: MERMAID_FONT_FAMILY,
};

/** 纸面深色暖炭 themeVariables：与 html[data-color-mode='dark'] 对齐。 */
const DARK_PAPER_THEME_VARIABLES = {
  darkMode: true,
  background: '#1e1c1a',
  primaryColor: '#252320',
  primaryTextColor: '#eceae6',
  primaryBorderColor: '#48443d',
  secondaryColor: '#1e1c1a',
  secondaryTextColor: '#eceae6',
  secondaryBorderColor: '#36332e',
  tertiaryColor: '#252320',
  tertiaryTextColor: '#c9c4bc',
  tertiaryBorderColor: '#36332e',
  lineColor: '#a6a098',
  textColor: '#eceae6',
  labelTextColor: '#eceae6',
  mainBkg: '#252320',
  nodeBorder: '#5a544b',
  clusterBkg: '#282521',
  clusterBorder: '#454039',
  titleColor: '#eceae6',
  edgeLabelBackground: '#1e1c1a',
  noteBkgColor: '#332e27',
  noteTextColor: '#eceae6',
  noteBorderColor: '#635b4f',
  altSectionBkgColor: '#2c2824',
  sectionBkgColor: '#23201d',
  doneTaskBkgColor: '#2f4b3b',
  doneTaskBorderColor: '#609174',
  activeTaskBkgColor: '#303f52',
  activeTaskBorderColor: '#6f8ab0',
  critBkgColor: '#522e2b',
  critBorderColor: '#a86059',
  excludeBkgColor: '#3a3630',
  taskTextColor: '#eceae6',
  taskTextOutsideColor: '#eceae6',
  taskTextLightColor: '#eceae6',
  taskTextDarkColor: '#eceae6',
  attributeBackgroundColorOdd: '#272420',
  attributeBackgroundColorEven: '#1e1c1a',
  fontFamily: MERMAID_FONT_FAMILY,
};

const getDocumentThemeSnapshot = (): ThemeSnapshot => {
  if (typeof document === 'undefined') {
    return { colorMode: 'light', themeName: 'default' };
  }
  const root = document.documentElement;
  const colorMode: ColorMode = root.getAttribute('data-color-mode') === 'dark' ? 'dark' : 'light';
  const themeName = (root.getAttribute('data-theme') ?? '').trim() || 'default';
  return { colorMode, themeName };
};

const readRuntimeCssVar = (styles: CSSStyleDeclaration | null, name: string, fallback: string): string => {
  const value = styles?.getPropertyValue(name)?.trim();
  return value || fallback;
};

/** 浅/深色与 6 套节律主题配色统一从运行时 CSS 变量读取，仅在无样式表测试环境回退基准色。 */
const resolveMermaidThemeVariables = (snapshot: ThemeSnapshot) => {
  const base = snapshot.colorMode === 'dark'
    ? DARK_PAPER_THEME_VARIABLES
    : PAPER_THEME_VARIABLES;
  const styles =
    typeof window !== 'undefined'
    && typeof document !== 'undefined'
    && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(document.documentElement)
      : null;

  const surface = readRuntimeCssVar(styles, '--lm-paper-surface', base.background);
  const surfaceSubtle = readRuntimeCssVar(styles, '--lm-paper-surface-subtle', base.primaryColor);
  const surfaceElevated = readRuntimeCssVar(styles, '--lm-paper-surface-elevated', surface);
  const text = readRuntimeCssVar(styles, '--lm-paper-text', base.textColor);
  const textSecondary = readRuntimeCssVar(styles, '--lm-paper-text-secondary', base.tertiaryTextColor);
  const textTertiary = readRuntimeCssVar(styles, '--lm-paper-text-tertiary', base.lineColor);
  const line = readRuntimeCssVar(styles, '--lm-paper-line', base.secondaryBorderColor);
  const lineStrong = readRuntimeCssVar(styles, '--lm-paper-line-strong', base.nodeBorder);
  const accent = readRuntimeCssVar(styles, '--lm-paper-accent', base.nodeBorder);
  const accentSoft = readRuntimeCssVar(styles, '--lm-paper-accent-soft', base.primaryColor);
  const accentLine = readRuntimeCssVar(styles, '--lm-paper-accent-line', base.clusterBorder);
  const warn = readRuntimeCssVar(styles, '--lm-paper-warn', base.noteBorderColor);
  const warnSoft = readRuntimeCssVar(styles, '--lm-paper-warn-soft', base.noteBkgColor);
  const danger = readRuntimeCssVar(styles, '--lm-paper-danger', base.noteBorderColor);
  const dangerSoft = readRuntimeCssVar(styles, '--lm-paper-danger-soft', base.noteBkgColor);

  return {
    ...base,
    darkMode: snapshot.colorMode === 'dark',
    background: surface,
    primaryColor: surfaceSubtle,
    primaryTextColor: text,
    primaryBorderColor: lineStrong,
    secondaryColor: surface,
    secondaryTextColor: text,
    secondaryBorderColor: line,
    tertiaryColor: surfaceSubtle,
    tertiaryTextColor: textSecondary,
    tertiaryBorderColor: line,
    lineColor: textTertiary,
    textColor: text,
    labelTextColor: text,
    mainBkg: snapshot.colorMode === 'dark' ? surfaceSubtle : surface,
    nodeBorder: lineStrong,
    clusterBkg: surfaceSubtle,
    clusterBorder: accentLine,
    titleColor: text,
    edgeLabelBackground: surface,
    noteBkgColor: warnSoft,
    noteTextColor: text,
    noteBorderColor: warn,
    ...(snapshot.colorMode === 'dark'
      ? {
          altSectionBkgColor: surfaceElevated,
          sectionBkgColor: surfaceSubtle,
          doneTaskBkgColor: accentSoft,
          doneTaskBorderColor: accentLine,
          activeTaskBkgColor: surfaceElevated,
          activeTaskBorderColor: accent,
          critBkgColor: dangerSoft,
          critBorderColor: danger,
          excludeBkgColor: surfaceElevated,
          taskTextColor: text,
          taskTextOutsideColor: text,
          taskTextLightColor: text,
          taskTextDarkColor: text,
          attributeBackgroundColorOdd: surfaceSubtle,
          attributeBackgroundColorEven: surface,
        }
      : {
          doneTaskBkgColor: accentSoft,
          doneTaskBorderColor: accentLine,
          activeTaskBkgColor: surfaceElevated,
          activeTaskBorderColor: accent,
          critBkgColor: dangerSoft,
          critBorderColor: danger,
        }),
  };
};

/** 模块级共享 data-color-mode / data-theme 监听：无论同时渲染多少张图表，仅维持单一 MutationObserver。 */
const themeListeners = new Set<(snapshot: ThemeSnapshot) => void>();
let sharedThemeObserver: MutationObserver | null = null;

const subscribeThemeSnapshot = (listener: (snapshot: ThemeSnapshot) => void): (() => void) => {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  themeListeners.add(listener);
  if (!sharedThemeObserver) {
    sharedThemeObserver = new MutationObserver(() => {
      const next = getDocumentThemeSnapshot();
      for (const callback of themeListeners) {
        callback(next);
      }
    });
    sharedThemeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-color-mode', 'data-theme'],
    });
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0 && sharedThemeObserver) {
      sharedThemeObserver.disconnect();
      sharedThemeObserver = null;
    }
  };
};

/** 模块级单例加载 mermaid，并通过串行队列保护全局 initialize + parse + render。 */
let mermaidModulePromise: Promise<Mermaid> | null = null;
let initializedThemeKey: string | null = null;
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

const MAX_MERMAID_SOURCE_CHARS = 20_000;
const MAX_MERMAID_SOURCE_LINES = 500;
const MERMAID_RENDER_TIMEOUT_MS = 12_000;

const SVG_PAINT_URL_ATTRS = [
  'fill',
  'stroke',
  'filter',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'cursor',
] as const;

const enqueueMermaidRender = <T,>(task: () => Promise<T>): Promise<T> => {
  const runWithTimeout = async (): Promise<T> => {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        task(),
        new Promise<never>((_resolve, reject) => {
          timerId = setTimeout(() => {
            reject(new Error('图表渲染超时，已跳过以免阻塞其他图表'));
          }, MERMAID_RENDER_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    }
  };
  const run = mermaidRenderQueue.then(runWithTimeout, runWithTimeout);
  // 保持队列永不滞留在 rejected 态，单次渲染失败或超时不影响后续图表排队执行。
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

const RULE_LIST_AT_RULE_RE = /^@(?:media|supports|layer|container|scope|document|-moz-document)\b/i;

const readCssQuotedString = (css: string, startIndex: number): number => {
  const quote = css[startIndex];
  let i = startIndex + 1;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '\\' && i + 1 < css.length) {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return css.length;
};

const extractLeadingAtKeyword = (prelude: string): string | null => {
  let i = 0;
  while (i < prelude.length) {
    const ch = prelude[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && prelude[i + 1] === '*') {
      const endComment = prelude.indexOf('*/', i + 2);
      i = endComment >= 0 ? endComment + 2 : prelude.length;
      continue;
    }
    break;
  }
  if (prelude[i] !== '@') {
    return null;
  }
  const rest = prelude.slice(i);
  const match = /^@[a-zA-Z_-]+/.exec(rest);
  return match ? match[0] : '@';
};

const rewriteSelectorSegmentIds = (selectorHeader: string, ids: Set<string>, prefix: string): string => {
  let out = '';
  let i = 0;
  let chunkStart = 0;

  const flushChunk = (end: number) => {
    if (end <= chunkStart) {
      return;
    }
    const chunk = selectorHeader.slice(chunkStart, end);
    out += chunk.replace(
      /(?<!\\)#([^\s{},.>~+[\]();:"'/*\\:]+)/g,
      (token, id: string) => (ids.has(id) ? `#${prefix}${id}` : token),
    );
  };

  while (i < selectorHeader.length) {
    const ch = selectorHeader[i];
    if (ch === '/' && selectorHeader[i + 1] === '*') {
      flushChunk(i);
      const endComment = selectorHeader.indexOf('*/', i + 2);
      const commentEnd = endComment >= 0 ? endComment + 2 : selectorHeader.length;
      out += selectorHeader.slice(i, commentEnd);
      i = commentEnd;
      chunkStart = i;
      continue;
    }
    if (ch === '"' || ch === "'") {
      flushChunk(i);
      const stringEnd = readCssQuotedString(selectorHeader, i);
      out += selectorHeader.slice(i, stringEnd);
      i = stringEnd;
      chunkStart = i;
      continue;
    }
    i += 1;
  }

  flushChunk(selectorHeader.length);
  return out;
};

/** 仅改写实际 CSS 选择器头部中的 #id（支持 @media/@supports 等嵌套规则块，跳过 @ 规则前导与全部 { ... } 声明体）。 */
const rewriteCssSelectorIds = (cssBody: string, ids: Set<string>, prefix: string): string => {
  type BlockMode = 'rules' | 'declarations';
  const blockStack: BlockMode[] = [];
  let out = '';
  let bufferStart = 0;
  let i = 0;

  const currentMode = (): 'top' | BlockMode => (
    blockStack.length > 0 ? blockStack[blockStack.length - 1] : 'top'
  );

  while (i < cssBody.length) {
    const ch = cssBody[i];
    if (ch === '/' && cssBody[i + 1] === '*') {
      const endComment = cssBody.indexOf('*/', i + 2);
      i = endComment >= 0 ? endComment + 2 : cssBody.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = readCssQuotedString(cssBody, i);
      continue;
    }
    if (ch === '\\' && i + 1 < cssBody.length) {
      i += 2;
      continue;
    }

    if (ch === '{') {
      const prelude = cssBody.slice(bufferStart, i);
      const mode = currentMode();
      const atKeyword = extractLeadingAtKeyword(prelude);
      if (mode === 'declarations') {
        out += prelude;
        blockStack.push('declarations');
      } else if (atKeyword !== null) {
        // 跳过 at-rule 前导自身中的 #token，仅允许条件规则组继续进入规则上下文。
        out += prelude;
        blockStack.push(RULE_LIST_AT_RULE_RE.test(atKeyword) ? 'rules' : 'declarations');
      } else {
        out += rewriteSelectorSegmentIds(prelude, ids, prefix);
        blockStack.push('declarations');
      }
      out += '{';
      i += 1;
      bufferStart = i;
      continue;
    }

    if (ch === ';' && currentMode() !== 'declarations') {
      out += cssBody.slice(bufferStart, i + 1);
      i += 1;
      bufferStart = i;
      continue;
    }

    if (ch === '}') {
      out += cssBody.slice(bufferStart, i + 1);
      if (blockStack.length > 0) {
        blockStack.pop();
      }
      i += 1;
      bufferStart = i;
      continue;
    }

    i += 1;
  }

  if (bufferStart < cssBody.length) {
    out += cssBody.slice(bufferStart);
  }
  return out;
};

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
    /url\(\s*(&quot;|&#39;|['"]?)#((?:(?!&quot;|&#39;|[)'"\s]).)+)\1\s*\)/g,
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
      const rewrittenCss = rewriteCssSelectorIds(cssBody, ids, prefix);
      return `${openTag}${rewrittenCss}${closeTag}`;
    },
  );
  return next;
};

const DANGEROUS_SVG_ATTR_NAMES = new Set<string>([
  'autofocus',
  'formaction',
  'action',
  'src',
  'srcset',
  'poster',
  'srcdoc',
  'ping',
  'dynsrc',
  'lowsrc',
  'background',
  'fscommand',
  'seeksegmenttime',
]);

/** HTML5 中可切换回 HTML/MathML 解析器的 SVG 集成点与媒体标签，在 Mermaid SVG 中一律剥离。 */
const EXTRA_MERMAID_DROP_ELEMENT_TAGS = new Set<string>([
  'desc',
  'math',
  'img',
  'video',
  'audio',
  'source',
  'picture',
  'track',
]);

const DANGEROUS_CSS_PATTERN = /@import|expression\s*\(|(?:-webkit-)?image-set\s*\(|-moz-binding|behavior\s*:|javascript\s*:|vbscript\s*:/i;
const DISALLOWED_CSS_DECL_RE = /^\s*position\s*:\s*(?:fixed|absolute|sticky)(?:\s*!\s*important)?\s*$/i;
const GLOBAL_ROOT_SELECTOR_RE = /^(?:html|body|:root|:host)(?=$|[\s>+~.:#[])/i;
const UNSAFE_STYLE_TAG_CONTENT_RE = /<|<\/style/i;
const SAFE_SVG_COLOR_RE = /^[#a-zA-Z0-9(),.\s%-]+$/;

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const splitTopLevelCssSelectors = (selectorList: string): string[] => {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;

  while (i < selectorList.length) {
    const ch = selectorList[i];
    if (ch === '/' && selectorList[i + 1] === '*') {
      const endComment = selectorList.indexOf('*/', i + 2);
      i = endComment >= 0 ? endComment + 2 : selectorList.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = readCssQuotedString(selectorList, i);
      continue;
    }
    if (ch === '\\' && i + 1 < selectorList.length) {
      i += 2;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(selectorList.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }
  parts.push(selectorList.slice(start));
  return parts;
};

const hasRootSiblingEscapeCombinator = (selector: string, scopeId: string): boolean => {
  const prefixRe = new RegExp(`^(?:svg)?#${escapeRegExp(scopeId)}(?=$|[\\s>+~.:#\\[])`, 'i');
  const match = prefixRe.exec(selector);
  if (!match) {
    return false;
  }
  let i = match[0].length;
  let parenDepth = 0;
  let bracketDepth = 0;
  while (i < selector.length) {
    const ch = selector[i];
    if (ch === '/' && selector[i + 1] === '*') {
      const endComment = selector.indexOf('*/', i + 2);
      i = endComment >= 0 ? endComment + 2 : selector.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = readCssQuotedString(selector, i);
      continue;
    }
    if (ch === '\\' && i + 1 < selector.length) {
      i += 2;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
      continue;
    }
    if (parenDepth === 0 && bracketDepth === 0) {
      if (ch === '+' || ch === '~') {
        return true;
      }
      if (ch === '>') {
        return false;
      }
      if (/\s/.test(ch)) {
        while (i < selector.length) {
          if (/\s/.test(selector[i])) {
            i += 1;
          } else if (selector[i] === '/' && selector[i + 1] === '*') {
            const endComment = selector.indexOf('*/', i + 2);
            i = endComment >= 0 ? endComment + 2 : selector.length;
          } else {
            break;
          }
        }
        return selector[i] === '+' || selector[i] === '~';
      }
    }
    i += 1;
  }
  return false;
};

const stripCssComments = (cssText: string): string =>
  cssText.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');

const scopeSelectorPrelude = (prelude: string, scopeId: string): string => {
  const trimmedPrelude = prelude.trim();
  if (!trimmedPrelude) {
    return '';
  }
  const alreadyScopedRe = new RegExp(`^(?:svg)?#${escapeRegExp(scopeId)}(?=$|[\\s>.:#\\[])`, 'i');
  const scopedSelectors: string[] = [];
  for (const rawSelector of splitTopLevelCssSelectors(prelude)) {
    const sel = stripCssComments(rawSelector).trim();
    const decodedSel = stripCssComments(decodeCssBackslashEscapes(sel)).trim();
    if (
      !sel
      || !decodedSel
      || /^[+~]/.test(sel)
      || /^[+~]/.test(decodedSel)
      || GLOBAL_ROOT_SELECTOR_RE.test(sel)
      || GLOBAL_ROOT_SELECTOR_RE.test(decodedSel)
      || sel === '*'
      || decodedSel === '*'
      || hasRootSiblingEscapeCombinator(sel, scopeId)
      || hasRootSiblingEscapeCombinator(decodedSel, scopeId)
    ) {
      continue;
    }
    if (alreadyScopedRe.test(sel)) {
      scopedSelectors.push(sel);
    } else {
      scopedSelectors.push(`#${scopeId} ${sel}`);
    }
  }
  return scopedSelectors.join(', ');
};

const findLastTopLevelSemicolon = (text: string): number => {
  let lastSemi = -1;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '*') {
      const endComment = text.indexOf('*/', i + 2);
      i = endComment >= 0 ? endComment + 2 : text.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = readCssQuotedString(text, i);
      continue;
    }
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === ';' && parenDepth === 0 && bracketDepth === 0) {
      lastSemi = i;
    }
    i += 1;
  }
  return lastSemi;
};

const stripDisallowedCssDeclarations = (declText: string): string => {
  const kept: string[] = [];
  for (const part of declText.split(';')) {
    const decodedPart = decodeCssBackslashEscapes(part);
    if (!part.trim() || DISALLOWED_CSS_DECL_RE.test(decodedPart)) {
      continue;
    }
    kept.push(part);
  }
  if (kept.length === 0) {
    return '';
  }
  const endsWithSemicolon = declText.trimEnd().endsWith(';');
  return endsWithSemicolon ? `${kept.join(';')};` : kept.join(';');
};

/** 强制为 Mermaid <style> 规则添加 #scopeId 作用域前缀，并剔除全局根选择器与 position: fixed 声明。 */
const scopeMermaidCssToRoot = (cssBody: string, scopeId: string): string => {
  type BlockFrame = { mode: 'rules' | 'declarations' | 'keyframes'; drop?: boolean };
  const blockStack: BlockFrame[] = [];
  let out = '';
  let bufferStart = 0;
  let i = 0;

  const currentFrame = (): BlockFrame | null =>
    (blockStack.length > 0 ? blockStack[blockStack.length - 1] : null);
  const isDropping = (): boolean => blockStack.some((frame) => frame.drop);

  while (i < cssBody.length) {
    const ch = cssBody[i];
    if (ch === '/' && cssBody[i + 1] === '*') {
      const endComment = cssBody.indexOf('*/', i + 2);
      i = endComment >= 0 ? endComment + 2 : cssBody.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = readCssQuotedString(cssBody, i);
      continue;
    }
    if (ch === '\\' && i + 1 < cssBody.length) {
      i += 2;
      continue;
    }

    if (ch === '{') {
      const prelude = cssBody.slice(bufferStart, i);
      const frame = currentFrame();
      const atKeyword = extractLeadingAtKeyword(prelude);
      if (isDropping()) {
        blockStack.push({ mode: 'declarations', drop: true });
      } else if (frame?.mode === 'declarations') {
        // 禁止声明块内原生 CSS 嵌套规则（如 `& + div`、`body:has(&)`），仅保留嵌套前已分号结束的声明并丢弃嵌套块。
        const lastSemiIdx = findLastTopLevelSemicolon(prelude);
        if (lastSemiIdx >= 0) {
          out += stripDisallowedCssDeclarations(prelude.slice(0, lastSemiIdx + 1));
        }
        blockStack.push({ mode: 'declarations', drop: true });
      } else if (frame?.mode === 'keyframes') {
        out += `${prelude}{`;
        blockStack.push({ mode: 'declarations' });
      } else if (atKeyword !== null) {
        if (/^@(?:-webkit-)?keyframes$/i.test(atKeyword)) {
          out += `${prelude}{`;
          blockStack.push({ mode: 'keyframes' });
        } else if (RULE_LIST_AT_RULE_RE.test(atKeyword)) {
          out += `${prelude}{`;
          blockStack.push({ mode: 'rules' });
        } else {
          // 其余未白名单 at-rule（如 @font-face / @page）直接丢弃，避免污染全局。
          blockStack.push({ mode: 'declarations', drop: true });
        }
      } else {
        const scopedPrelude = scopeSelectorPrelude(prelude, scopeId);
        if (!scopedPrelude) {
          blockStack.push({ mode: 'declarations', drop: true });
        } else {
          out += `${scopedPrelude}{`;
          blockStack.push({ mode: 'declarations' });
        }
      }
      i += 1;
      bufferStart = i;
      continue;
    }

    if (ch === ';' && currentFrame()?.mode !== 'declarations') {
      if (!isDropping()) {
        const segment = cssBody.slice(bufferStart, i + 1);
        const atKeyword = extractLeadingAtKeyword(segment);
        if (!atKeyword || !/^@(?:import|namespace|charset)$/i.test(atKeyword)) {
          out += segment;
        }
      }
      i += 1;
      bufferStart = i;
      continue;
    }

    if (ch === '}') {
      const closingFrame = blockStack.pop();
      if (closingFrame && !closingFrame.drop && !isDropping()) {
        const inner = cssBody.slice(bufferStart, i);
        out += closingFrame.mode === 'declarations'
          ? stripDisallowedCssDeclarations(inner)
          : inner;
        out += '}';
      }
      i += 1;
      bufferStart = i;
      continue;
    }

    i += 1;
  }

  if (bufferStart < cssBody.length && !isDropping()) {
    const tail = cssBody.slice(bufferStart);
    out += currentFrame()?.mode === 'declarations'
      ? stripDisallowedCssDeclarations(tail)
      : tail;
  }
  return out;
};

const decodeCssBackslashEscapes = (cssText: string): string =>
  cssText.replace(
    /\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|([\s\S]))/g,
    (_full, hex: string | undefined, escapedChar: string | undefined) => {
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        if (
          !Number.isFinite(codePoint)
          || codePoint <= 0
          || codePoint > 0x10ffff
          || (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          return '\uFFFD';
        }
        return String.fromCodePoint(codePoint);
      }
      if (escapedChar === '\n' || escapedChar === '\r' || escapedChar === '\f') {
        return '';
      }
      return escapedChar ?? '';
    },
  );

const isSafeCssFragmentUrl = (rawInner: string): boolean => {
  const trimmed = rawInner.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  return /^#[^\s"'()\\]+$/.test(trimmed);
};

const sanitizeCssUrlCalls = (cssText: string): string =>
  cssText.replace(/url\s*\(([^)]*)\)/gi, (full, rawInner: string) => {
    if (isSafeCssFragmentUrl(rawInner)) {
      return full;
    }
    return 'none';
  });

const sanitizeCssPartAfterDecode = (part: string): string | null => {
  const decodedPart = decodeCssBackslashEscapes(part);
  if (DANGEROUS_CSS_PATTERN.test(decodedPart)) {
    const braceIdx = decodedPart.lastIndexOf('{');
    if (braceIdx >= 0) {
      const header = decodedPart.slice(0, braceIdx + 1);
      return DANGEROUS_CSS_PATTERN.test(header) ? null : header;
    }
    return null;
  }
  const hasUrlCall = /url\s*\(/i.test(decodedPart);
  if (!hasUrlCall) {
    return part;
  }
  const sanitizedDecoded = sanitizeCssUrlCalls(decodedPart);
  if (/url\s*\(/i.test(sanitizedDecoded)) {
    // 保留仅包含安全片段引用 url(#...) 的声明，其余未闭合或外部 url(...) 剥离整条声明。
    const strippedSafeUrls = sanitizedDecoded.replace(/url\s*\(([^)]*)\)/gi, (full, rawInner: string) => (
      isSafeCssFragmentUrl(rawInner) ? full : ''
    ));
    const remainingWithoutSafe = strippedSafeUrls.replace(/url\s*\([^)]*\)/gi, '');
    if (/url\s*\(/i.test(remainingWithoutSafe)) {
      const braceIdx = decodedPart.lastIndexOf('{');
      if (braceIdx >= 0) {
        return decodedPart.slice(0, braceIdx + 1);
      }
      return null;
    }
  }
  return sanitizedDecoded;
};

const sanitizeMermaidCssText = (cssText: string): string => {
  const withoutComments = stripCssComments(cssText);
  const decoded = decodeCssBackslashEscapes(withoutComments);
  if (!/@import|url\s*\(/i.test(decoded) && !DANGEROUS_CSS_PATTERN.test(decoded)) {
    return withoutComments;
  }

  const sanitizedParts: string[] = [];
  for (const part of withoutComments.split(';')) {
    const decodedPart = stripCssComments(decodeCssBackslashEscapes(part));
    if (/@import/i.test(decodedPart)) {
      const strippedImport = decodedPart.replace(/@import[\s\S]*/i, '').trim();
      if (!strippedImport) {
        continue;
      }
      const nextPart = sanitizeCssPartAfterDecode(strippedImport);
      if (nextPart !== null) {
        sanitizedParts.push(stripCssComments(nextPart));
      }
      continue;
    }
    const nextPart = sanitizeCssPartAfterDecode(part);
    if (nextPart !== null) {
      sanitizedParts.push(stripCssComments(nextPart));
    }
  }
  return sanitizedParts.join(';');
};

/**
 * 在注入 DOM 前对 Mermaid 生成的 SVG 做二次 DOM 白名单清洗，
 * 拦截 script / foreignObject / SMIL 动画脚本 / 事件属性 / 危险协议与外部 url(...)。
 */
const sanitizeMermaidSvgMarkup = (rawSvg: string, fallbackScopeId: string): string => {
  if (typeof rawSvg !== 'string' || !rawSvg.trim()) {
    return '';
  }
  if (typeof DOMParser === 'undefined' || typeof document === 'undefined') {
    return '';
  }

  const parsedDoc = new DOMParser().parseFromString(rawSvg, 'text/html');
  const rootSvgs = Array.from(parsedDoc.body.children).filter(
    (child) => child.tagName.toLowerCase() === 'svg',
  );
  if (rootSvgs.length === 0) {
    return '';
  }

  rootSvgs.forEach((svgRoot, svgIdx) => {
    const existingId = svgRoot.getAttribute('id')?.trim() ?? '';
    const scopeId = existingId || (svgIdx === 0 ? fallbackScopeId : `${fallbackScopeId}-${svgIdx}`);
    const hasStyleChild = svgRoot.querySelector('style') !== null;
    if (!existingId && hasStyleChild && scopeId) {
      svgRoot.setAttribute('id', scopeId);
    }

    const descendants = [svgRoot, ...Array.from(svgRoot.querySelectorAll('*'))];
    for (const element of descendants) {
      if (!element.parentNode) {
        continue;
      }
      const tagLower = element.tagName.toLowerCase();
      if (tagLower === 'style') {
        const rawCss = element.textContent ?? '';
        if (UNSAFE_STYLE_TAG_CONTENT_RE.test(rawCss)) {
          element.remove();
          continue;
        }
        const cleanedCss = sanitizeMermaidCssText(rawCss);
        if (UNSAFE_STYLE_TAG_CONTENT_RE.test(cleanedCss)) {
          element.remove();
          continue;
        }
        const scopedCss = scopeId ? scopeMermaidCssToRoot(cleanedCss, scopeId) : cleanedCss;
        if (UNSAFE_STYLE_TAG_CONTENT_RE.test(scopedCss) || !scopedCss.trim()) {
          element.remove();
          continue;
        }
        element.textContent = scopedCss;
        for (const attrName of Array.from(element.getAttributeNames())) {
          const lower = attrName.toLowerCase();
          if (lower.startsWith('on') || DANGEROUS_SVG_ATTR_NAMES.has(lower)) {
            element.removeAttribute(attrName);
          }
        }
        continue;
      }

      if (tagLower === 'foreignobject' && element.classList.contains('venn-text-node-fo')) {
        const labelText = (element.textContent ?? '').trim();
        if (labelText) {
          const x = Number.parseFloat(element.getAttribute('x') ?? '0');
          const y = Number.parseFloat(element.getAttribute('y') ?? '0');
          const width = Number.parseFloat(element.getAttribute('width') ?? '0');
          const height = Number.parseFloat(element.getAttribute('height') ?? '0');
          const cx = (Number.isFinite(x) ? x : 0) + (Number.isFinite(width) ? width : 0) / 2;
          const cy = (Number.isFinite(y) ? y : 0) + (Number.isFinite(height) ? height : 0) / 2;
          const textEl = parsedDoc.createElementNS('http://www.w3.org/2000/svg', 'text');
          textEl.setAttribute('x', String(cx));
          textEl.setAttribute('y', String(cy));
          textEl.setAttribute('text-anchor', 'middle');
          textEl.setAttribute('dominant-baseline', 'central');
          textEl.setAttribute('class', 'venn-text-node-fallback');
          const spanEl = element.querySelector('.venn-text-node');
          const rawColor = spanEl instanceof HTMLElement ? spanEl.style.color.trim() : '';
          textEl.setAttribute(
            'fill',
            rawColor && SAFE_SVG_COLOR_RE.test(rawColor) ? rawColor : 'currentColor',
          );
          textEl.textContent = labelText;
          element.replaceWith(textEl);
          continue;
        }
        element.remove();
        continue;
      }

      if (
        DANGEROUS_DROP_ELEMENT_TAGS.has(tagLower)
        || DANGEROUS_STRIP_TAG_ONLY.has(tagLower)
        || EXTRA_MERMAID_DROP_ELEMENT_TAGS.has(tagLower)
      ) {
        element.remove();
        continue;
      }

      for (const attrName of Array.from(element.getAttributeNames())) {
        const lower = attrName.toLowerCase();
        if (lower.startsWith('on') || DANGEROUS_SVG_ATTR_NAMES.has(lower)) {
          element.removeAttribute(attrName);
        }
      }

      const isAnchorTag = tagLower === 'a';
      if (element.hasAttribute('href')) {
        const href = (element.getAttribute('href') ?? '').trim();
        const allowedHref = isAnchorTag
          ? isSafeSanitizedHref(href)
          : href.startsWith('#');
        if (!allowedHref) {
          element.removeAttribute('href');
        } else if (isAnchorTag && !href.startsWith('#')) {
          element.setAttribute('target', '_blank');
          element.setAttribute('rel', 'noopener noreferrer');
        }
      }

      if (element.hasAttribute('xlink:href')) {
        const xlinkHref = (element.getAttribute('xlink:href') ?? '').trim();
        const allowedXlinkHref = isAnchorTag
          ? isSafeSanitizedHref(xlinkHref)
          : xlinkHref.startsWith('#');
        if (!allowedXlinkHref) {
          element.removeAttribute('xlink:href');
        } else if (isAnchorTag && !xlinkHref.startsWith('#')) {
          element.setAttribute('target', '_blank');
          element.setAttribute('rel', 'noopener noreferrer');
        }
      }

      for (const paintAttr of SVG_PAINT_URL_ATTRS) {
        if (!element.hasAttribute(paintAttr)) continue;
        const rawVal = element.getAttribute(paintAttr) ?? '';
        const decodedVal = decodeCssBackslashEscapes(rawVal.replace(/\/\*[\s\S]*?\*\//g, ''));
        if (/(?:-webkit-)?image-set\s*\(/i.test(decodedVal)) {
          element.removeAttribute(paintAttr);
          continue;
        }
        if (/url\s*\(/i.test(decodedVal)) {
          const cleaned = sanitizeCssUrlCalls(decodedVal);
          const remainingWithoutSafe = cleaned
            .replace(/url\s*\(([^)]*)\)/gi, (full, rawInner: string) => (isSafeCssFragmentUrl(rawInner) ? '' : full));
          if (cleaned === 'none' || /url\s*\(/i.test(remainingWithoutSafe)) {
            element.removeAttribute(paintAttr);
          } else if (cleaned !== rawVal) {
            element.setAttribute(paintAttr, cleaned);
          }
        }
      }

      if (element.hasAttribute('style')) {
        const rawStyle = element.getAttribute('style') ?? '';
        const cleanedStyle = stripDisallowedCssDeclarations(sanitizeMermaidCssText(rawStyle)).trim();
        if (!cleanedStyle) {
          element.removeAttribute('style');
        } else if (cleanedStyle !== rawStyle) {
          element.setAttribute('style', cleanedStyle);
        }
      }
    }
  });

  return rootSvgs.map((el) => el.outerHTML).join('');
};

const findHiddenAncestor = (element: HTMLElement): HTMLElement | null => {
  if (
    element.hasAttribute('hidden')
    || element.getAttribute('aria-hidden') === 'true'
    || element.style.display === 'none'
    || element.style.visibility === 'hidden'
  ) {
    return element;
  }
  const hiddenAncestor = element.closest<HTMLElement>(
    '[hidden], [aria-hidden="true"], .ant-drawer-content-wrapper-hidden',
  );
  if (hiddenAncestor) {
    return hiddenAncestor;
  }
  const drawerRoot = element.closest<HTMLElement>('.ant-drawer');
  if (drawerRoot && !drawerRoot.classList.contains('ant-drawer-open')) {
    return drawerRoot;
  }
  let curr: HTMLElement | null = element.parentElement;
  while (curr) {
    if (curr.style.display === 'none' || curr.style.visibility === 'hidden') {
      return curr;
    }
    curr = curr.parentElement;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(element);
    if (computed.display === 'none' || computed.visibility === 'hidden') {
      return element;
    }
  }
  return null;
};

const DIALOG_FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  'summary',
].join(', ');

const getDialogFocusableElements = (container: HTMLElement | null): HTMLElement[] => {
  if (!container) {
    return [];
  }
  return Array.from(container.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)).filter((el) => {
    if (!el.isConnected || el.hasAttribute('disabled') || el.tabIndex < 0) {
      return false;
    }
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) {
      return false;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    }
    return true;
  });
};

const parsePositivePx = (raw: string | null | undefined): number | null => {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('%')) {
    return null;
  }
  const match = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const readSvgNaturalDimensions = (
  svgEl: SVGElement,
): { width: number; height: number } | null => {
  const rect = svgEl.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return { width: rect.width, height: rect.height };
  }
  const attrW = parsePositivePx(svgEl.getAttribute('width'));
  const attrH = parsePositivePx(svgEl.getAttribute('height'));
  if (attrW && attrH) {
    return { width: attrW, height: attrH };
  }
  const viewBox = svgEl.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map((item) => Number.parseFloat(item));
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      const styleMaxW = parsePositivePx(svgEl.style.maxWidth);
      if (styleMaxW && styleMaxW < parts[2]) {
        const ratio = parts[3] / parts[2];
        return { width: styleMaxW, height: styleMaxW * ratio };
      }
      return { width: parts[2], height: parts[3] };
    }
  }
  return null;
};

const ChatMermaidBlockInner = ({
  source,
  closed = true,
}: {
  source: string;
  /** 围栏是否闭合：传入 false 时仅展示流式占位，不触发 mermaid 解析与渲染。 */
  closed?: boolean;
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [themeSnapshot, setThemeSnapshot] = useState<ThemeSnapshot>(getDocumentThemeSnapshot);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalZoom, setModalZoom] = useState(1);
  const [containerVisible, setContainerVisible] = useState(true);
  const [allowOversizedRender, setAllowOversizedRender] = useState(false);

  const themeKey = getThemeSnapshotKey(themeSnapshot);

  const isOversizedSource = useMemo(() => (
    source.length > MAX_MERMAID_SOURCE_CHARS
    || source.split('\n').length > MAX_MERMAID_SOURCE_LINES
  ), [source]);

  useEffect(() => {
    setAllowOversizedRender(false);
  }, [source]);

  const modalTitleId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogContainerRef = useRef<HTMLDivElement>(null);
  const modalCanvasRef = useRef<HTMLDivElement>(null);
  const modalBaseSizeRef = useRef<{ width: number; height: number } | null>(null);
  const modalOrigSvgStyleRef = useRef<{
    width: string;
    height: string;
    maxWidth: string;
  } | null>(null);
  const zoomButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasModalOpenRef = useRef(false);
  const prevSourceRef = useRef(source);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) {
      return undefined;
    }
    let ancestorObserver: MutationObserver | null = null;
    let observedAncestor: HTMLElement | null = null;

    const syncAncestorObserver = (target: HTMLElement | null) => {
      if (target === observedAncestor) {
        return;
      }
      if (ancestorObserver) {
        ancestorObserver.disconnect();
        ancestorObserver = null;
      }
      observedAncestor = target;
      if (!target || typeof MutationObserver === 'undefined') {
        return;
      }
      ancestorObserver = new MutationObserver(() => {
        syncVisibility();
      });
      ancestorObserver.observe(target, {
        attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'style'],
      });
    };

    const syncVisibility = () => {
      const hiddenAncestor = findHiddenAncestor(element);
      if (hiddenAncestor) {
        syncAncestorObserver(hiddenAncestor);
        setContainerVisible(false);
        return;
      }
      syncAncestorObserver(null);
      const rect = element.getBoundingClientRect();
      if (rect.width > 0) {
        setContainerVisible(true);
        return;
      }
      const isHeadlessLayout = typeof document !== 'undefined' && document.body.getBoundingClientRect().width === 0;
      setContainerVisible(isHeadlessLayout);
    };
    syncVisibility();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }
        const hiddenAncestor = findHiddenAncestor(element);
        if (hiddenAncestor) {
          syncAncestorObserver(hiddenAncestor);
          setContainerVisible(false);
          return;
        }
        syncAncestorObserver(null);
        setContainerVisible(entry.contentRect.width > 0);
      });
      resizeObserver.observe(element);
    }

    return () => {
      syncAncestorObserver(null);
      resizeObserver?.disconnect();
    };
  }, []);

  useEffect(() => subscribeThemeSnapshot((next) => {
    setThemeSnapshot((prev) => (
      prev.colorMode === next.colorMode && prev.themeName === next.themeName ? prev : next
    ));
  }), []);

  useEffect(() => {
    setModalOpen(false);
    setModalZoom(1);
  }, [source, closed]);

  useEffect(() => {
    const sourceChanged = prevSourceRef.current !== source;
    prevSourceRef.current = source;

    if (closed === false) {
      setSvg(null);
      setError(null);
      return;
    }
    if (!containerVisible || (isOversizedSource && !allowOversizedRender)) {
      return;
    }

    let active = true;
    if (sourceChanged) {
      setSvg(null);
    }
    setError(null);
    const renderId = `ai-chat-mermaid-svg-${(mermaidRenderSeq += 1)}`;

    const run = () => enqueueMermaidRender(async () => {
      if (!active) {
        return null;
      }
      try {
        const mermaid = await loadMermaidModule();
        if (!active) {
          return null;
        }
        if (initializedThemeKey !== themeKey) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            suppressErrorRendering: true,
            darkMode: themeSnapshot.colorMode === 'dark',
            theme: 'base',
            htmlLabels: false,
            flowchart: { htmlLabels: false },
            class: { htmlLabels: false },
            state: { htmlLabels: false } as Record<string, unknown>,
            mindmap: { htmlLabels: false } as Record<string, unknown>,
            themeVariables: resolveMermaidThemeVariables(themeSnapshot),
          });
          initializedThemeKey = themeKey;
        }
        if (typeof mermaid.parse === 'function') {
          await mermaid.parse(source);
        }
        if (!active) {
          return null;
        }
        const result = await mermaid.render(renderId, source);
        return sanitizeMermaidSvgMarkup(result.svg, renderId);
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
        if (!renderedSvg) {
          setSvg(null);
          setError('图表内容不可显示');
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
  }, [source, closed, themeKey, themeSnapshot, containerVisible, isOversizedSource, allowOversizedRender]);

  const modalSvg = useMemo(
    () => (svg && modalOpen ? rewriteSvgIds(svg, 'aiwb-mermaid-modal-') : null),
    [modalOpen, svg],
  );
  const inlineSvgHtml = useMemo(
    () => (svg ? { __html: svg } : undefined),
    [svg],
  );
  const modalSvgHtml = useMemo(
    () => (modalSvg ? { __html: modalSvg } : undefined),
    [modalSvg],
  );

  // 每次重开弹窗或 SVG 内容更新时清空基准尺寸缓存，再按真实排版宽高执行缩放（AI-UX-003）。
  useLayoutEffect(() => {
    modalBaseSizeRef.current = null;
    modalOrigSvgStyleRef.current = null;
  }, [modalOpen, modalSvg]);

  useLayoutEffect(() => {
    if (!modalOpen || !modalSvg) {
      return;
    }
    const svgEl = modalCanvasRef.current?.querySelector('svg');
    if (!svgEl) {
      return;
    }
    if (!modalOrigSvgStyleRef.current) {
      modalOrigSvgStyleRef.current = {
        width: svgEl.style.width,
        height: svgEl.style.height,
        maxWidth: svgEl.style.maxWidth,
      };
    }
    if (modalZoom === 1) {
      const orig = modalOrigSvgStyleRef.current;
      svgEl.style.width = orig.width;
      svgEl.style.height = orig.height;
      svgEl.style.maxWidth = orig.maxWidth;
      modalBaseSizeRef.current = readSvgNaturalDimensions(svgEl);
      return;
    }
    if (!modalBaseSizeRef.current) {
      modalBaseSizeRef.current = readSvgNaturalDimensions(svgEl);
    }
    const baseSize = modalBaseSizeRef.current;
    if (baseSize) {
      svgEl.style.width = `${Math.max(1, Math.round(baseSize.width * modalZoom))}px`;
      svgEl.style.height = `${Math.max(1, Math.round(baseSize.height * modalZoom))}px`;
      svgEl.style.maxWidth = 'none';
    } else {
      svgEl.style.width = `${Math.round(modalZoom * 100)}%`;
      svgEl.style.height = 'auto';
      svgEl.style.maxWidth = 'none';
    }
  }, [modalOpen, modalSvg, modalZoom]);

  useEffect(() => {
    if (modalOpen && modalSvg) {
      wasModalOpenRef.current = true;
      const dialog = dialogRef.current;
      if (dialog && dialog.isConnected && !dialog.open) {
        if (typeof dialog.showModal === 'function') {
          try {
            dialog.showModal();
          } catch {
            dialog.setAttribute('open', '');
          }
        } else {
          dialog.setAttribute('open', '');
        }
        if (!dialog.open) {
          dialog.setAttribute('open', '');
        }
      }
      closeButtonRef.current?.focus();

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation?.();
          setModalOpen(false);
          return;
        }
        if (event.key === 'Tab') {
          const focusRoot = dialogContainerRef.current ?? dialog;
          const focusables = getDialogFocusableElements(focusRoot);
          if (focusables.length === 0) {
            if (closeButtonRef.current) {
              event.preventDefault();
              closeButtonRef.current.focus();
            }
            return;
          }
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
          if (focusables.length === 1) {
            event.preventDefault();
            first.focus();
            return;
          }
          if (event.shiftKey) {
            if (!active || !focusRoot?.contains(active) || active === first) {
              event.preventDefault();
              last.focus();
            }
            return;
          }
          if (!active || !focusRoot?.contains(active) || active === last) {
            event.preventDefault();
            first.focus();
          }
        }
      };

      // 捕获阶段先拦截 Esc 与 Tab 焦点循环，避免同时触发外层全局 AI 抽屉关闭。
      window.addEventListener('keydown', handleKeyDown, true);
      return () => {
        window.removeEventListener('keydown', handleKeyDown, true);
        if (dialog && dialog.open) {
          if (typeof dialog.close === 'function') {
            try {
              dialog.close();
            } catch {
              dialog.removeAttribute('open');
            }
          } else {
            dialog.removeAttribute('open');
          }
        }
      };
    }
    if (!modalOpen && wasModalOpenRef.current) {
      wasModalOpenRef.current = false;
      zoomButtonRef.current?.focus();
    }
  }, [modalOpen, modalSvg]);

  if (closed === false) {
    return (
      <section
        ref={rootRef}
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
        ref={rootRef}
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

  if (isOversizedSource && !allowOversizedRender) {
    return (
      <section ref={rootRef} className="aiwb-mermaid is-fallback" data-testid="ai-chat-mermaid-oversized">
        <div className="aiwb-mermaid__actions">
          <button
            type="button"
            className="aiwb-mermaid__zoom"
            onClick={() => setAllowOversizedRender(true)}
          >
            仍然渲染
          </button>
        </div>
        <p className="aiwb-mermaid__fallback-note" role="note">
          图表源码较大（超过 {MAX_MERMAID_SOURCE_CHARS} 字符或 {MAX_MERMAID_SOURCE_LINES} 行），暂未自动渲染，已展示源码。
        </p>
        <ChatCodeBlock code={source} language="mermaid" />
      </section>
    );
  }

  if (svg !== null) {
    return (
      <section ref={rootRef} className="aiwb-mermaid" data-testid="ai-chat-mermaid">
        <div className="aiwb-mermaid__actions">
          <button
            ref={zoomButtonRef}
            type="button"
            className="aiwb-mermaid__zoom"
            aria-label="放大查看图表"
            onClick={() => {
              setModalZoom(1);
              setModalOpen(true);
            }}
          >
            <FigmaIcon name="expand" size={14} aria-hidden={true} />
            <span>放大查看</span>
          </button>
        </div>
        {inlineSvgHtml ? (
          <div
            className="aiwb-mermaid__canvas aiwb-scroll"
            dangerouslySetInnerHTML={inlineSvgHtml}
          />
        ) : null}
        {modalOpen && modalSvgHtml && typeof document !== 'undefined' && document.body
          ? createPortal(
              <dialog
                ref={dialogRef}
                className="aiwb-mermaid__modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby={modalTitleId}
                onCancel={(event) => {
                  event.preventDefault();
                  setModalOpen(false);
                }}
                onClick={(event) => {
                  if (event.target === event.currentTarget) {
                    setModalOpen(false);
                  }
                }}
              >
                <div ref={dialogContainerRef} className="aiwb-mermaid__modal-dialog">
                  <div className="aiwb-mermaid__modal-head">
                    <h2 id={modalTitleId} className="aiwb-mermaid__modal-title">图表预览</h2>
                    <div className="aiwb-mermaid__modal-controls">
                      <button
                        type="button"
                        className="aiwb-mermaid__modal-ctrl"
                        aria-label="缩小图表"
                        disabled={modalZoom <= 0.5}
                        onClick={() => setModalZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      >
                        缩小
                      </button>
                      <span className="aiwb-mermaid__modal-zoom-val" aria-live="polite">
                        {Math.round(modalZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        className="aiwb-mermaid__modal-ctrl"
                        aria-label="放大图表"
                        disabled={modalZoom >= 3}
                        onClick={() => setModalZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                      >
                        放大
                      </button>
                      <button
                        type="button"
                        className="aiwb-mermaid__modal-ctrl"
                        aria-label="重置缩放"
                        disabled={modalZoom === 1}
                        onClick={() => setModalZoom(1)}
                      >
                        重置
                      </button>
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
                  </div>
                  <div className="aiwb-mermaid__modal-body aiwb-scroll">
                    <div
                      ref={modalCanvasRef}
                      className="aiwb-mermaid__modal-canvas"
                      data-zoom-percent={String(Math.round(modalZoom * 100))}
                      dangerouslySetInnerHTML={modalSvgHtml}
                    />
                  </div>
                </div>
              </dialog>,
              document.body,
            )
          : null}
      </section>
    );
  }

  return (
    <section ref={rootRef} className="aiwb-mermaid" data-testid="ai-chat-mermaid">
      <p className="aiwb-mermaid__loading">正在渲染图表…</p>
    </section>
  );
};

export const ChatMermaidBlock = ({
  source,
  closed = true,
}: {
  source: string;
  closed?: boolean;
}) => (
  <SectionErrorBoundary
    resetKeys={[source, closed]}
    fallback={(
      <section className="aiwb-mermaid aiwb-mermaid--error" data-testid="ai-chat-mermaid">
        <p className="aiwb-mermaid__error">图表渲染失败</p>
        <p className="aiwb-mermaid__errdetail">
          这张图表的格式有误，暂时无法画出来。你可以让 AI 重新生成一次。
        </p>
        <ChatCodeBlock code={source} language="mermaid" />
      </section>
    )}
  >
    <ChatMermaidBlockInner source={source} closed={closed} />
  </SectionErrorBoundary>
);
