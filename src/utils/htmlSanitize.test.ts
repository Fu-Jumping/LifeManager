import '@testing-library/jest-dom';
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSafeMdxHtmlPlugin,
  isSafeSanitizedHref,
  isSafeSanitizedMediaSrc,
  sanitizeHtmlDomTree,
  sanitizeInlineStyle,
  sanitizeMarkdownHtml,
} from './htmlSanitize';

const mdxSurfaceCapture = vi.hoisted(() => ({
  latestProps: null as null | Record<string, unknown>,
  setMarkdown: vi.fn(),
  insertMarkdown: vi.fn(),
  injectDangerIntoDom: false,
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  const noopPlugin = () => ({});
  const Stub = () => null;

  const MDXEditor = ReactMod.forwardRef((props: Record<string, unknown>, ref: React.ForwardedRef<unknown>) => {
    mdxSurfaceCapture.latestProps = props;
    ReactMod.useImperativeHandle(ref, () => ({
      setMarkdown: mdxSurfaceCapture.setMarkdown,
      insertMarkdown: mdxSurfaceCapture.insertMarkdown,
      focus: vi.fn(),
      getMarkdown: () => String(props.markdown ?? ''),
    }));

    return ReactMod.createElement(
      'div',
      { className: 'mdxeditor', 'data-testid': 'sanitize-mock-mdx' },
      ReactMod.createElement(
        'div',
        { className: 'mdxeditor-toolbar' },
        ReactMod.createElement('button', { type: 'button' }, 'Bold'),
      ),
      ReactMod.createElement('div', {
        className: 'mdxeditor-root-contenteditable',
        ref: (el: HTMLDivElement | null) => {
          if (!el || !mdxSurfaceCapture.injectDangerIntoDom) return;
          el.innerHTML = [
            '<div class="markdown-read-prose">',
            '<input autofocus onfocus="window.__xssFocus = true" />',
            '<details open ontoggle="window.__xssToggle = true"><summary>详情</summary>正文</details>',
            '<audio src="x" onerror="window.__xssAudio = true"></audio>',
            '<img src="x" onerror="window.__xssImg = true" alt="bad" />',
            '<img src="https://example.com/safe.png" alt="safe" />',
            '<a href="javascript:alert(1)">bad link</a>',
            '<a href="https://example.com">safe link</a>',
            '<script>window.__xss = 1</script>',
            '<iframe src="https://evil.example"></iframe>',
            '</div>',
          ].join('');
        },
        children: mdxSurfaceCapture.injectDangerIntoDom ? undefined : String(props.markdown ?? ''),
      }),
    );
  });

  return {
    MDXEditor,
    AdmonitionDirectiveDescriptor: {},
    BoldItalicUnderlineToggles: Stub,
    ChangeCodeMirrorLanguage: Stub,
    codeBlockPlugin: noopPlugin,
    codeMirrorPlugin: noopPlugin,
    CodeToggle: Stub,
    ConditionalContents: Stub,
    CreateLink: Stub,
    directivesPlugin: noopPlugin,
    frontmatterPlugin: noopPlugin,
    headingsPlugin: noopPlugin,
    imagePlugin: noopPlugin,
    InsertAdmonition: Stub,
    InsertCodeBlock: Stub,
    InsertImage: Stub,
    InsertTable: Stub,
    InsertThematicBreak: Stub,
    linkDialogPlugin: noopPlugin,
    linkPlugin: noopPlugin,
    listsPlugin: noopPlugin,
    ListsToggle: Stub,
    markdownShortcutPlugin: noopPlugin,
    quotePlugin: noopPlugin,
    tablePlugin: noopPlugin,
    thematicBreakPlugin: noopPlugin,
    toolbarPlugin: noopPlugin,
  };
});

import MarkdownReadRenderer from '../components/markdown/MarkdownReadRenderer';
import NotesEditableMdxSurface from '../pages/Notes/components/Editor/NotesEditableMdxSurface';

describe('T10-01 htmlSanitize XSS hardening', () => {
  beforeEach(() => {
    mdxSurfaceCapture.latestProps = null;
    mdxSurfaceCapture.setMarkdown.mockReset();
    mdxSurfaceCapture.insertMarkdown.mockReset();
    mdxSurfaceCapture.injectDangerIntoDom = false;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('URL and style validators', () => {
    it('blocks javascript:, vbscript:, data:, file: and entity-obfuscated hrefs while keeping safe links', () => {
      expect(isSafeSanitizedHref('https://example.com/docs')).toBe(true);
      expect(isSafeSanitizedHref('http://example.com')).toBe(true);
      expect(isSafeSanitizedHref('mailto:hi@example.com')).toBe(true);
      expect(isSafeSanitizedHref('#section-1')).toBe(true);

      expect(isSafeSanitizedHref('javascript:alert(1)')).toBe(false);
      expect(isSafeSanitizedHref('JaVaScRiPt:alert(1)')).toBe(false);
      expect(isSafeSanitizedHref('&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(1)')).toBe(false);
      expect(isSafeSanitizedHref('java&#x09;script:alert(1)')).toBe(false);
      expect(isSafeSanitizedHref('vbscript:msgbox(1)')).toBe(false);
      expect(isSafeSanitizedHref('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafeSanitizedHref('file:///C:/Windows/win.ini')).toBe(false);
    });

    it('allows safe local/http/data:image media sources and blocks script/svg data URIs', () => {
      expect(isSafeSanitizedMediaSrc('https://example.com/a.png')).toBe(true);
      expect(isSafeSanitizedMediaSrc('C:\\Users\\alice\\pic.png')).toBe(true);
      expect(isSafeSanitizedMediaSrc('lifemanager-file://C/Users/alice/pic.png')).toBe(true);
      expect(isSafeSanitizedMediaSrc('data:image/png;base64,iVBORw0KGgo=')).toBe(true);

      expect(isSafeSanitizedMediaSrc('x')).toBe(false);
      expect(isSafeSanitizedMediaSrc('javascript:alert(1)')).toBe(false);
      expect(isSafeSanitizedMediaSrc('vbscript:msgbox(1)')).toBe(false);
      expect(isSafeSanitizedMediaSrc('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafeSanitizedMediaSrc('data:image/svg+xml,<svg onload=alert(1)>')).toBe(false);
    });

    it('sanitizes inline CSS and strips url()/expression()/position', () => {
      expect(sanitizeInlineStyle('color: #111; font-weight: bold')).toBe('color: #111; font-weight: bold');
      expect(sanitizeInlineStyle('background: url(javascript:alert(1)); color: red')).toBeNull();
      expect(sanitizeInlineStyle('width: expression(alert(1))')).toBeNull();
      expect(sanitizeInlineStyle('position: fixed; z-index: 9999; color: red')).toBe('color: red');
    });
  });

  describe('sanitizeMarkdownHtml', () => {
    it('strips dangerous interactive and executable tags and inline event handlers', () => {
      const malicious = [
        '<input autofocus onfocus="alert(1)">',
        '<details open ontoggle="alert(1)"><summary>展开</summary>内容</details>',
        '<audio src="x" onerror="alert(1)">',
        '<img src="x" onerror="alert(1)">',
        '<script>window.__xss = true</script>',
        '<iframe src="https://evil.example"></iframe>',
        '<object data="https://evil.example/a.swf"></object>',
        '<embed src="https://evil.example/a.swf">',
        '<applet code="Evil.class"></applet>',
        '<base href="https://evil.example/">',
        '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
        '<link rel="stylesheet" href="https://evil.example/a.css">',
        '<style>body { background: url(javascript:alert(1)); }</style>',
        '<form action="https://evil.example"><textarea>x</textarea><select><option>1</option></select><button formaction="javascript:alert(1)">提交</button></form>',
      ].join('\n');

      const sanitized = sanitizeMarkdownHtml(malicious);

      expect(sanitized).not.toMatch(/<script\b/i);
      expect(sanitized).not.toMatch(/<iframe\b/i);
      expect(sanitized).not.toMatch(/<object\b/i);
      expect(sanitized).not.toMatch(/<embed\b/i);
      expect(sanitized).not.toMatch(/<applet\b/i);
      expect(sanitized).not.toMatch(/<base\b/i);
      expect(sanitized).not.toMatch(/<meta\b/i);
      expect(sanitized).not.toMatch(/<link\b/i);
      expect(sanitized).not.toMatch(/<style\b/i);
      expect(sanitized).not.toMatch(/<form\b/i);
      expect(sanitized).not.toMatch(/<input\b/i);
      expect(sanitized).not.toMatch(/<textarea\b/i);
      expect(sanitized).not.toMatch(/<select\b/i);
      expect(sanitized).not.toMatch(/<button\b/i);
      expect(sanitized).not.toMatch(/\bon(?:error|focus|toggle|load|click)\b/i);
      expect(sanitized).not.toMatch(/\bautofocus\b/i);
      expect(sanitized).not.toMatch(/\bformaction\b/i);
      expect(sanitized).not.toContain('window.__xss');
      expect(sanitized).toContain('<details open><summary>展开</summary>内容</details>');
      expect(sanitized).not.toMatch(/<img\b/i);
    });

    it('neutralizes nested script obfuscation, SVG foreignObject/events, JSX expressions, and unsafe links', () => {
      const payloads = [
        '<scr<script>ipt>alert(1)</scr</script>ipt>',
        '<svg onload="alert(1)"><foreignObject><script>alert(2)</script></foreignObject><animate onbegin="alert(3)" /><circle cx="5" cy="5" r="4" onclick="alert(4)" /></svg>',
        '<div onClick={() => alert(1)} style="background: url(javascript:alert(1))">安全正文</div>',
        '<a href="&#106;avascript:alert(1)" xlink:href="vbscript:msgbox(1)">坏链接</a>',
        '[恶意链接](javascript:alert(1))',
        '[实体链接](&#106;avascript:alert(1))',
        '![恶意图片](data:text/html,<script>alert(1)</script>)',
        '<javascript:alert(1)>',
      ].join('\n');

      const sanitized = sanitizeMarkdownHtml(payloads);

      expect(sanitized).not.toMatch(/<script\b/i);
      expect(sanitized).not.toMatch(/<foreignobject\b/i);
      expect(sanitized).not.toMatch(/<animate\b/i);
      expect(sanitized).not.toMatch(/javascript:/i);
      expect(sanitized).not.toMatch(/vbscript:/i);
      expect(sanitized).not.toMatch(/\bonload\b|\bonclick\b|\bonbegin\b/i);
      expect(sanitized).toContain('安全正文');
      expect(sanitized).toContain('恶意链接');
      expect(sanitized).toContain('实体链接');
    });

    it('preserves code blocks, inline code, safe images, tables, details, and TypeScript generics', () => {
      const safeDoc = [
        '# 笔记标题',
        '',
        '返回值类型为 Array<string>，请填写 <姓名> 后提交。',
        '',
        '```html',
        '<script>alert("code sample")</script>',
        '<input autofocus onfocus="alert(1)">',
        '```',
        '',
        '行内示例：`<img src=x onerror=alert(1)>`',
        '',
        '<img src="https://example.com/photo.png" width="320" alt="示例图" onerror="alert(1)" />',
        '<img src="C:\\Users\\alice\\local.png" alt="本地图" />',
        '<img src="data:image/png;base64,iVBORw0KGgo=" alt="内联图" />',
        '',
        '<table><thead><tr><th>列1</th></tr></thead><tbody><tr><td>值1</td></tr></tbody></table>',
        '<details open><summary>折叠标题</summary>安全详情</details>',
      ].join('\n');

      const sanitized = sanitizeMarkdownHtml(safeDoc);

      expect(sanitized).toContain('Array<string>');
      expect(sanitized).toContain('<姓名>');
      expect(sanitized).toContain('<script>alert("code sample")</script>');
      expect(sanitized).toContain('<input autofocus onfocus="alert(1)">');
      expect(sanitized).toContain('`<img src=x onerror=alert(1)>`');
      expect(sanitized).toContain('<img src="https://example.com/photo.png" width="320" alt="示例图" />');
      expect(sanitized).toContain('<img src="C:\\Users\\alice\\local.png" alt="本地图" />');
      expect(sanitized).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="内联图" />');
      expect(sanitized).not.toMatch(/示例图"[^>]*onerror/i);
      expect(sanitized).toContain('<table><thead><tr><th>列1</th></tr></thead><tbody><tr><td>值1</td></tr></tbody></table>');
      expect(sanitized).toContain('<details open><summary>折叠标题</summary>安全详情</details>');
    });
  });

  describe('sanitizeHtmlDomTree', () => {
    it('strips dangerous DOM tags, on* attributes, autofocus, unsafe URIs, and SVG foreignObject while preserving editor UI & task checkboxes', () => {
      const container = document.createElement('div');
      container.innerHTML = `
        <div class="mdxeditor-toolbar"><button type="button" onclick="alert(1)">Bold</button></div>
        <div class="mdxeditor-root-contenteditable">
          <input autofocus onfocus="alert(1)" />
          <details open ontoggle="alert(1)"><summary>Summary</summary><p>Body</p></details>
          <audio src="x" onerror="alert(1)"></audio>
          <img src="x" onerror="alert(1)" alt="bad" />
          <img src="https://example.com/ok.png" onload="alert(1)" alt="ok" />
          <a href="javascript:alert(1)" onclick="alert(1)">Bad</a>
          <a href="https://example.com">Good</a>
          <form action="https://evil.com"><button formaction="javascript:alert(1)">Send</button></form>
          <script>window.__xss = 1</script>
          <iframe src="https://evil.com"></iframe>
          <object data="https://evil.com"></object>
          <embed src="https://evil.com" />
          <style>body{display:none}</style>
          <svg onload="alert(1)">
            <foreignObject><script>alert(1)</script></foreignObject>
            <use xlink:href="javascript:alert(1)"></use>
            <circle cx="10" cy="10" r="5" onclick="alert(1)"></circle>
          </svg>
          <ul><li class="task-list-item"><input type="checkbox" disabled checked />Done</li></ul>
        </div>
      `;

      const images = sanitizeHtmlDomTree(container, { isExportMode: true });

      expect(container.querySelector('.mdxeditor-toolbar button')).toBeTruthy();
      expect(container.querySelector('.mdxeditor-toolbar button')).not.toHaveAttribute('onclick');
      expect(container.querySelector('li.task-list-item input[type="checkbox"][disabled]')).toBeTruthy();

      const editable = container.querySelector('.mdxeditor-root-contenteditable')!;
      expect(editable.querySelector('script, iframe, object, embed, style, form, button, foreignObject')).toBeNull();
      expect(editable.querySelector('input:not([type="checkbox"])')).toBeNull();

      const details = editable.querySelector('details');
      expect(details).toBeTruthy();
      expect(details).toHaveAttribute('open');
      expect(details).not.toHaveAttribute('ontoggle');

      const audio = editable.querySelector('audio');
      expect(audio).not.toHaveAttribute('onerror');
      expect(audio).not.toHaveAttribute('src');

      const imgs = editable.querySelectorAll('img');
      expect(imgs[0]).not.toHaveAttribute('src');
      expect(imgs[0]).not.toHaveAttribute('onerror');
      expect(imgs[1]).toHaveAttribute('src', 'https://example.com/ok.png');
      expect(imgs[1]).toHaveAttribute('loading', 'eager');
      expect(imgs[1]).not.toHaveAttribute('onload');
      expect(images).toHaveLength(1);

      const links = editable.querySelectorAll('a');
      expect(links[0]).not.toHaveAttribute('href');
      expect(links[0]).not.toHaveAttribute('onclick');
      expect(links[1]).toHaveAttribute('href', 'https://example.com');
      expect(links[1]).toHaveAttribute('target', '_blank');
      expect(links[1]).toHaveAttribute('rel', 'noopener noreferrer');

      const svg = editable.querySelector('svg');
      expect(svg).not.toHaveAttribute('onload');
      expect(svg?.querySelector('use')).not.toHaveAttribute('xlink:href');
      expect(svg?.querySelector('circle')).not.toHaveAttribute('onclick');
    });
  });

  describe('createSafeMdxHtmlPlugin', () => {
    it('returns null gracefully for minimal mocked modules and wires visitor + node transforms', () => {
      expect(createSafeMdxHtmlPlugin({})).toBeNull();

      const addImportVisitor$ = Symbol('addImportVisitor$');
      const rootEditor$ = Symbol('rootEditor$');
      class FakeGenericHTMLNode {}
      class FakeImageNode {}

      const fakeMdxModule = {
        realmPlugin: (spec: { init: (realm: unknown) => void }) => () => spec,
        addImportVisitor$,
        rootEditor$,
        GenericHTMLNode: FakeGenericHTMLNode,
        ImageNode: FakeImageNode,
      };

      const plugin = createSafeMdxHtmlPlugin(fakeMdxModule) as { init?: (realm: unknown) => void } | null;
      expect(plugin).toBeTruthy();
      expect(typeof plugin?.init).toBe('function');

      const published: Array<{ cell: unknown; value: unknown }> = [];
      const registeredTransforms: Array<{ klass: unknown; cb: (node: unknown) => void }> = [];
      const mockEditor = {
        registerNodeTransform: (klass: unknown, cb: (node: unknown) => void) => {
          registeredTransforms.push({ klass, cb });
          return () => undefined;
        },
      };

      const fakeRealm = {
        pub: (cell: unknown, value: unknown) => {
          published.push({ cell, value });
        },
        getValue: (cell: unknown) => (cell === rootEditor$ ? mockEditor : null),
        sub: () => undefined,
      };

      plugin?.init?.(fakeRealm);

      const visitorEntry = published.find((item) => item.cell === addImportVisitor$);
      expect(visitorEntry).toBeTruthy();
      const visitor = visitorEntry!.value as {
        testNode: (node: { type: string }) => boolean;
        visitNode: (ctx: { mdastNode: Record<string, unknown>; actions: { nextVisitor: () => void } }) => void;
      };

      const nextVisitorSpy = vi.fn();
      visitor.visitNode({
        mdastNode: { type: 'mdxJsxFlowElement', name: 'input', attributes: [] },
        actions: { nextVisitor: nextVisitorSpy },
      });
      expect(nextVisitorSpy).not.toHaveBeenCalled();

      const detailsNode: Record<string, unknown> = {
        type: 'mdxJsxFlowElement',
        name: 'details',
        attributes: [
          { type: 'mdxJsxAttribute', name: 'open', value: null },
          { type: 'mdxJsxAttribute', name: 'ontoggle', value: 'alert(1)' },
        ],
      };
      visitor.visitNode({
        mdastNode: detailsNode,
        actions: { nextVisitor: nextVisitorSpy },
      });
      expect(nextVisitorSpy).toHaveBeenCalledTimes(1);
      expect(detailsNode.attributes).toEqual([
        { type: 'mdxJsxAttribute', name: 'open', value: null },
      ]);

      expect(registeredTransforms.length).toBe(2);
      const htmlTransform = registeredTransforms.find((t) => t.klass === FakeGenericHTMLNode)!;
      const removeSpy = vi.fn();
      htmlTransform.cb({ getTag: () => 'input', remove: removeSpy });
      expect(removeSpy).toHaveBeenCalledTimes(1);

      const updateAttrsSpy = vi.fn();
      htmlTransform.cb({
        getTag: () => 'details',
        getAttributes: () => [
          { type: 'mdxJsxAttribute', name: 'open', value: null },
          { type: 'mdxJsxAttribute', name: 'ontoggle', value: 'alert(1)' },
        ],
        updateAttributes: updateAttrsSpy,
      });
      expect(updateAttrsSpy).toHaveBeenCalledWith([
        { type: 'mdxJsxAttribute', name: 'open', value: null },
      ]);

      const imgTransform = registeredTransforms.find((t) => t.klass === FakeImageNode)!;
      const removeImgSpy = vi.fn();
      imgTransform.cb({ getSrc: () => 'javascript:alert(1)', remove: removeImgSpy });
      expect(removeImgSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('NotesEditableMdxSurface and MarkdownReadRenderer integration', () => {
    it('sanitizes markdown before MDXEditor mount, setMarkdown, and paste insertMarkdown in NotesEditableMdxSurface', () => {
      const ref = React.createRef<never>();
      const safeInsertRef: React.MutableRefObject<((md: string) => boolean) | null> = { current: null };
      const xssMarkdown = [
        '# 标题',
        '<input autofocus onfocus="alert(1)">',
        '<details open ontoggle="alert(1)"><summary>点我</summary>正文</details>',
        '<audio src="x" onerror="alert(1)">',
        '<img src="x" onerror="alert(1)">',
        '<script>alert(1)</script>',
        '[点击](javascript:alert(1))',
      ].join('\n');

      const { rerender } = render(
        React.createElement(NotesEditableMdxSurface, {
          markdown: xssMarkdown,
          fileName: 'C:\\notes\\xss.md',
          hidden: false,
          displayMode: 'narrow',
          isDarkMode: false,
          editorRef: ref,
          safeInsertMarkdownRef: safeInsertRef,
          onPasteCapture: vi.fn(),
          onChange: vi.fn(),
        }),
      );

      const passedInitial = String(mdxSurfaceCapture.latestProps?.markdown ?? '');
      expect(passedInitial).not.toMatch(/<input\b|<script\b|ontoggle|onfocus|onerror|autofocus|javascript:/i);
      expect(passedInitial).toContain('<details open><summary>点我</summary>正文</details>');

      act(() => {
        safeInsertRef.current?.('新增 <img src="x" onerror="alert(2)"> 与 <details open ontoggle="alert(3)"><summary>S</summary>D</details>');
      });
      expect(mdxSurfaceCapture.insertMarkdown).toHaveBeenCalledWith(
        '新增  与 <details open><summary>S</summary>D</details>',
      );

      rerender(
        React.createElement(NotesEditableMdxSurface, {
          markdown: '更新正文 <input autofocus onfocus="alert(9)">',
          fileName: 'C:\\notes\\xss.md',
          hidden: false,
          displayMode: 'narrow',
          isDarkMode: false,
          editorRef: ref,
          safeInsertMarkdownRef: safeInsertRef,
          onPasteCapture: vi.fn(),
          onChange: vi.fn(),
        }),
      );
      expect(mdxSurfaceCapture.setMarkdown).toHaveBeenCalledWith('更新正文 ');
    });

    it('strips injected dangerous DOM elements and attributes inside NotesEditableMdxSurface', async () => {
      mdxSurfaceCapture.injectDangerIntoDom = true;
      const ref = React.createRef<never>();

      const { container } = render(
        React.createElement(NotesEditableMdxSurface, {
          markdown: '正文',
          fileName: 'C:\\notes\\dom-guard.md',
          hidden: false,
          displayMode: 'narrow',
          isDarkMode: false,
          editorRef: ref,
          onPasteCapture: vi.fn(),
          onChange: vi.fn(),
        }),
      );

      const editable = container.querySelector('.mdxeditor-root-contenteditable')!;
      expect(editable.querySelector('script, iframe, input')).toBeNull();
      expect(editable.querySelector('details')).not.toHaveAttribute('ontoggle');
      expect(editable.querySelector('audio')).not.toHaveAttribute('onerror');
      expect(editable.querySelector('img[alt="bad"]')).not.toHaveAttribute('src');
      expect(editable.querySelector('img[alt="safe"]')).toHaveAttribute('src', 'https://example.com/safe.png');
      expect(screen.getByText('bad link')).not.toHaveAttribute('href');
      expect(screen.getByText('safe link')).toHaveAttribute('href', 'https://example.com');

      // 模拟运行期动态注入新节点或属性
      act(() => {
        const dynamicBtn = document.createElement('button');
        dynamicBtn.setAttribute('onclick', 'alert(1)');
        dynamicBtn.textContent = 'evil';
        editable.appendChild(dynamicBtn);
      });

      await waitFor(() => {
        expect(editable.querySelector('button')).toBeNull();
      });
    });

    it('sanitizes markdown before MDXEditor mount and strips DOM payloads in MarkdownReadRenderer export mode', () => {
      mdxSurfaceCapture.injectDangerIntoDom = true;
      const xssMarkdown = [
        '<input autofocus onfocus="alert(1)">',
        '<details open ontoggle="alert(1)"><summary>详情</summary>正文</details>',
        '<audio src="x" onerror="alert(1)">',
        '<img src="x" onerror="alert(1)">',
        '<script>window.__xss=1</script>',
      ].join('\n');

      const { container } = render(
        React.createElement(MarkdownReadRenderer, {
          markdown: xssMarkdown,
          variant: 'export',
        }),
      );

      const passedMarkdown = String(mdxSurfaceCapture.latestProps?.markdown ?? '');
      expect(passedMarkdown).not.toMatch(/<input\b|<script\b|ontoggle|onfocus|onerror|autofocus/i);
      expect(passedMarkdown).toContain('<details open><summary>详情</summary>正文</details>');

      const editable = container.querySelector('.mdxeditor-root-contenteditable')!;
      expect(editable.querySelector('script, iframe, input')).toBeNull();
      expect(editable.querySelector('details')).not.toHaveAttribute('ontoggle');
      expect(editable.querySelector('audio')).not.toHaveAttribute('onerror');
      expect(editable.querySelector('img[alt="bad"]')).not.toHaveAttribute('src');
      expect(editable.querySelector('img[alt="safe"]')).toHaveAttribute('loading', 'eager');
    });

    it('tightens index.html CSP without unsafe-eval or inline script-src and loads ./lm-boot.js', async () => {
      const fsSpecifier = ['node', 'fs'].join(':');
      const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
      const html = readFileSync('index.html', 'utf8');

      const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
      expect(cspMatch).toBeTruthy();
      const cspContent = cspMatch![1]!;

      expect(cspContent).toContain("default-src 'self'");
      expect(cspContent).toContain("script-src 'self'");
      expect(cspContent).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(cspContent).toContain("object-src 'none'");
      expect(cspContent).toContain("frame-src 'none'");
      expect(cspContent).toContain("base-uri 'self'");
      expect(cspContent).toContain("form-action 'none'");
      expect(cspContent).not.toContain('unsafe-eval');
      expect(cspContent).not.toContain('ws:');
      expect(cspContent).not.toContain('fonts.googleapis.com');
      expect(cspContent).not.toContain('fonts.gstatic.com');
      expect(cspContent).toMatch(/img-src[^;]*lifemanager-file:/);
      expect(cspContent).toMatch(/img-src[^;]*file:/);
      expect(cspContent).toMatch(/img-src[^;]*data:/);
      expect(cspContent).toMatch(/style-src[^;]*'unsafe-inline'/);
      expect(html).toContain('<script src="./lm-boot.js"></script>');
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    });

    it('Gate 2 regression: public/lm-boot.js retains notes-export/boot prewarm without inline CSP script mutation', async () => {
      const fsSpecifier = ['node', 'fs'].join(':');
      const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
      const bootJs = readFileSync('public/lm-boot.js', 'utf8');

      expect(bootJs).toContain('window.__lmRawDbSnapshotPromise');
      expect(bootJs).toContain("params.get('notes-export') === '1'");
    });

    it('AUD-066: sanitizes ~50,000 genuinely unmatched backticks in linear time (< 100ms) and closes fenced blocks cleanly', () => {
      const decreasingRuns = Array.from({ length: 316 }, (_, idx) => '`'.repeat(316 - idx)).join(' ');
      const payload = `text ${decreasingRuns} ${'`'.repeat(317)} <script>alert(1)</script>`;
      const t0 = performance.now();
      const sanitized = sanitizeMarkdownHtml(payload);
      const t1 = performance.now();
      expect(t1 - t0).toBeLessThan(100);
      expect(sanitized).not.toMatch(/<script\b/i);

      const oddUnmatched = `text ${'`a '.repeat(25_001)}<script>alert(1)</script>`;
      const t2 = performance.now();
      const sanitizedOdd = sanitizeMarkdownHtml(oddUnmatched);
      const t3 = performance.now();
      expect(t3 - t2).toBeLessThan(100);
      expect(sanitizedOdd).not.toMatch(/<script\b/i);

      const fenced = [
        '````md   ',
        '<script>keep-inside-code</script>',
        '````   ',
        '<script>strip-outside</script>',
      ].join('\n');
      const sanitizedFenced = sanitizeMarkdownHtml(fenced);
      expect(sanitizedFenced).toContain('<script>keep-inside-code</script>');
      expect(sanitizedFenced).not.toContain('strip-outside');
    });

    it('AUD-066: enforces linear-time HTML tag/link scanning (< 100ms) and CommonMark §4.5 backtick info-string validation', () => {
      for (const payload of [
        `${'<a href="'.repeat(10_000)}"`,
        `${'<a href="'.repeat(10_000)}">`,
        `${'<'.repeat(50_000)}>`,
        `${'<a href={'.repeat(5_000)}}>`,
      ]) {
        const t0 = performance.now();
        const result = sanitizeMarkdownHtml(payload);
        const t1 = performance.now();
        expect(t1 - t0).toBeLessThan(100);
        expect(typeof result).toBe('string');
      }

      // CommonMark §4.5: backtick code fence info strings cannot contain backticks
      const fakeFence = '``` `` <script>alert(1)</script>';
      const sanitizedFake = sanitizeMarkdownHtml(fakeFence);
      expect(sanitizedFake).not.toMatch(/<script\b/i);

      // Valid backtick fence without backticks in info string preserves code block
      const validBacktickFence = [
        '```js',
        '<script>keep-js</script>',
        '```',
        '<script>strip-after-js</script>',
      ].join('\n');
      const sanitizedJs = sanitizeMarkdownHtml(validBacktickFence);
      expect(sanitizedJs).toContain('<script>keep-js</script>');
      expect(sanitizedJs).not.toContain('strip-after-js');

      // Valid tilde fence MAY contain backticks in info string per CommonMark §4.5
      const validTildeFence = [
        '~~~ ``',
        '<script>keep-tilde</script>',
        '~~~',
        '<script>strip-after-tilde</script>',
      ].join('\n');
      const sanitizedTilde = sanitizeMarkdownHtml(validTildeFence);
      expect(sanitizedTilde).toContain('<script>keep-tilde</script>');
      expect(sanitizedTilde).not.toContain('strip-after-tilde');
    });

    it('LM-091: treats 4-space indented backticks as non-fence text and still sanitizes HTML after them', () => {
      const indented = [
        '    ```',
        '<script>evil-after-indent</script>',
      ].join('\n');
      const sanitized = sanitizeMarkdownHtml(indented);
      expect(sanitized).not.toContain('evil-after-indent');
    });

    it('blocks Round 2 XSS vectors: identifier-prefixed tags, backslash/multiline links, null-byte entities, CSS hex escapes, SVG use/feImage/animateColor, and reserved UI classes', () => {
      // Identifier-prefixed raw HTML tags must still be sanitized while TS generics stay intact
      expect(sanitizeMarkdownHtml('a<img src=x onerror=alert(1)>')).toBe('a');
      expect(sanitizeMarkdownHtml('x<details open ontoggle=alert(1)>hi</details>')).toBe('x<details open>hi</details>');
      expect(sanitizeMarkdownHtml('x<a href="javascript:alert(1)">click</a>')).toBe('x<a>click</a>');
      expect(sanitizeMarkdownHtml('返回值 Array<string> 和 Map<string, number>')).toBe('返回值 Array<string> 和 Map<string, number>');

      // Backslash-escaped protocol colon, multiline link destinations, and null-byte entities
      expect(sanitizeMarkdownHtml('[click](javascript\\:alert(1))')).toBe('click');
      expect(sanitizeMarkdownHtml('[click](\njavascript:alert(1)\n)')).toBe('click');
      expect(sanitizeMarkdownHtml('[click](java&#0;script:alert(1))')).toBe('click');
      expect(sanitizeMarkdownHtml('[ref]:\n  javascript:alert(1)')).toBe('[ref]:\n  #');
      expect(sanitizeMarkdownHtml('[ref]: javascript\\:alert(1)')).toBe('[ref]: #');
      expect(isSafeSanitizedHref('java&#0;script:alert(1)')).toBe(false);

      // CSS hex / double-backslash escapes & image-set()
      expect(sanitizeInlineStyle('color: red; border: \\\\75rl(https://evil.com/x.png)')).toBeNull();
      expect(sanitizeInlineStyle('color: red; width: \\65xpression(alert(1))')).toBeNull();
      expect(sanitizeInlineStyle('color: red; border: \\75 rl(https://evil.com/x.png)')).toBeNull();
      expect(sanitizeInlineStyle('background-color: image-set(url(https://evil.com/a.png) 1x)')).toBeNull();

      // SVG dangerous elements and external <use> hrefs
      expect(sanitizeMarkdownHtml('<feImage href="https://evil.com/x.svg"></feImage>')).not.toContain('evil.com');
      expect(sanitizeMarkdownHtml('<animateColor onbegin="alert(1)" />')).not.toMatch(/animateColor/i);
      const useSanitized = sanitizeMarkdownHtml('<use href="https://evil.com/sprite.svg#x"></use><use href="#local-id"></use>');
      expect(useSanitized).not.toContain('evil.com');
      expect(useSanitized).toContain('href="#local-id"');

      // DOM sanitizer must reject external <use href="https://..."> while keeping local #fragment
      const svgHost = document.createElement('div');
      svgHost.innerHTML = [
        '<svg>',
        '<use href="https://evil.com/sprite.svg#p"></use>',
        '<use xlink:href="https://evil.com/sprite.svg#q"></use>',
        '<use href="#safe-local"></use>',
        '<desc><img src="https://evil.com/track.png" /></desc>',
        '<feImage href="https://evil.com/f.svg"></feImage>',
        '<animateColor onbegin="alert(1)"></animateColor>',
        '</svg>',
      ].join('');
      sanitizeHtmlDomTree(svgHost);
      const uses = svgHost.querySelectorAll('use');
      expect(uses[0]).not.toHaveAttribute('href');
      expect(uses[1]).not.toHaveAttribute('xlink:href');
      expect(uses[2]).toHaveAttribute('href', '#safe-local');
      expect(svgHost.querySelector('desc')).toBeNull();
      expect(svgHost.querySelector('feImage')).toBeNull();
      expect(svgHost.querySelector('animateColor')).toBeNull();

      // Reserved editor UI classes must be stripped from user HTML so they cannot spoof interactive UI containers
      const spoofedUi = sanitizeMarkdownHtml('<div class="cm-search cm-panels codeMirrorToolbar tableEditor safe-cls">ok</div>');
      expect(spoofedUi).not.toContain('cm-search');
      expect(spoofedUi).not.toContain('cm-panels');
      expect(spoofedUi).not.toContain('codeMirrorToolbar');
      expect(spoofedUi).not.toContain('tableEditor');
      expect(spoofedUi).toContain('class="safe-cls"');
    });

    it('blocks Round 3 XSS vectors: backtick attribute smuggling, quoted-title/multiline inline links, angle-bracket ref-link whitespace, and keeps linear-time scanning', () => {
      // Backtick is NOT a valid HTML5 attribute quote delimiter: must not hide trailing event handlers, hrefs, or reserved classes
      const backtickDetails = sanitizeMarkdownHtml('<details open title=` ontoggle=alert(1) x=`>hi</details>');
      expect(backtickDetails).not.toMatch(/\bontoggle\b/i);
      expect(backtickDetails).toContain('hi');

      const backtickLink = sanitizeMarkdownHtml('<a title=` href="javascript:alert(1)">click</a>');
      expect(backtickLink).not.toMatch(/javascript:/i);
      expect(backtickLink).toContain('click');

      const backtickImg = sanitizeMarkdownHtml('<img alt=` src=x onerror=alert(1) x=` />');
      expect(backtickImg).not.toMatch(/\bonerror\b/i);
      expect(backtickImg).not.toMatch(/<img\b/i);

      const backtickUiClass = sanitizeMarkdownHtml('<div title=` class="cm-search" x=`>ok</div>');
      expect(backtickUiClass).not.toContain('cm-search');
      expect(backtickUiClass).toContain('ok');

      // Multiline angle-bracket destinations & unbalanced parens inside CommonMark link titles
      expect(sanitizeMarkdownHtml('[click](<javascript\\:alert(1)>\n)')).toBe('click');
      expect(sanitizeMarkdownHtml('[click](<javascript:alert(1)>\n"title")')).toBe('click');
      expect(sanitizeMarkdownHtml('[click](javascript:alert(1) "(")')).toBe('click');
      expect(sanitizeMarkdownHtml("[click](javascript:alert(1) 'a(b')")).toBe('click');
      expect(sanitizeMarkdownHtml('[click](javascript:alert(1) "a)b")')).toBe('click');
      expect(sanitizeMarkdownHtml('[ok](https://example.com/a "hello (world)")')).toBe(
        '[ok](https://example.com/a "hello (world)")',
      );

      // Reference-link definitions with spaces or tabs inside <...>
      expect(sanitizeMarkdownHtml('[ref]: <javascript:alert( 1 )>')).not.toMatch(/javascript/i);
      expect(sanitizeMarkdownHtml('[ref]: <java\tscript:alert(1)>')).not.toMatch(/java\s*script/i);
      expect(sanitizeMarkdownHtml('[ref]: <javascript\\:alert( 1 )>')).toBe('[ref]: #');
      expect(sanitizeMarkdownHtml('[ref]: <java\tscript\\:alert(1)>')).toBe('[ref]: #');

      // Adversarial link inputs stay strictly linear time (< 100ms)
      for (const payload of [
        `${'[a]('.repeat(10_000)})`,
        `${'[a](x('.repeat(10_000)} )`,
        `${'[a](javascript:x "'.repeat(5_000)})`,
      ]) {
        const t0 = performance.now();
        const result = sanitizeMarkdownHtml(payload);
        const t1 = performance.now();
        expect(t1 - t0).toBeLessThan(100);
        expect(typeof result).toBe('string');
      }
    });

    it('Round 4: blocks inline-code-in-link-label XSS bypasses and escaped-bracket reference definitions while preserving code spans in linear time', () => {
      // Inline code inside link or image label must NOT split link sanitization
      expect(sanitizeMarkdownHtml('[`click`](javascript:alert(1))')).toBe('`click`');
      expect(sanitizeMarkdownHtml('![`alt`](javascript:alert(1))')).toBe('`alt`');
      expect(sanitizeMarkdownHtml('[a `]` b](javascript:alert(1))')).toBe('a `]` b');
      expect(sanitizeMarkdownHtml('[text `code`](data:text/html,<script>alert(1)</script>)')).toBe('text `code`');
      expect(sanitizeMarkdownHtml('[`<script>alert(1)</script>`](javascript:alert(1))')).toBe('`<script>alert(1)</script>`');
      expect(sanitizeMarkdownHtml('[<img src=x onerror=alert(1)>](javascript:alert(1))')).toBe('');

      // Links wrapped completely inside inline code or fenced blocks stay untouched, and safe links with code labels remain intact
      expect(sanitizeMarkdownHtml('`[click](javascript:alert(1))`')).toBe('`[click](javascript:alert(1))`');
      expect(sanitizeMarkdownHtml('`<javascript:alert(1)>`')).toBe('`<javascript:alert(1)>`');
      expect(sanitizeMarkdownHtml('[`safe`](https://example.com)')).toBe('[`safe`](https://example.com)');
      expect(sanitizeMarkdownHtml('```md\n[`click`](javascript:alert(1))\n```')).toBe(
        '```md\n[`click`](javascript:alert(1))\n```',
      );

      // Reference-link definitions containing escaped closing brackets `\]`
      expect(sanitizeMarkdownHtml('[a\\]b]: javascript:alert(1)')).toBe('[a\\]b]: #');
      expect(sanitizeMarkdownHtml('[a\\]b]: <javascript\\:alert( 1 )>')).toBe('[a\\]b]: #');
      expect(sanitizeMarkdownHtml('[a\\]b]: <javascript:alert( 1 )>')).not.toMatch(/javascript/i);

      // Linear-time guard on inline-code + link/ref-link adversarial inputs
      for (const payload of [
        `${'[`a`]('.repeat(10_000)})`,
        `${'[a\\]b]: https://example.com\n'.repeat(5_000)}`,
      ]) {
        const t0 = performance.now();
        const result = sanitizeMarkdownHtml(payload);
        const t1 = performance.now();
        expect(t1 - t0).toBeLessThan(100);
        expect(typeof result).toBe('string');
      }
    });

    it('Final PR fixes: blocks HTML-comment backtick smuggling, cross-blank-line code spans, and blockquote/list/multiline reference-link XSS in linear time', () => {
      // 1. HTML comments containing backticks must NOT open an inline code span that hides HTML or javascript: links
      const commentSmuggle = sanitizeMarkdownHtml(
        '<!-- ` --><img src=x onerror=alert(1)>[click](javascript:alert(1))<!-- ` -->',
      );
      expect(commentSmuggle).not.toMatch(/\bonerror\b/i);
      expect(commentSmuggle).not.toMatch(/javascript:/i);
      expect(commentSmuggle).not.toMatch(/<img\b/i);

      // Multiline HTML comment crossing a blank line before backtick smuggling
      const multilineCommentSmuggle = sanitizeMarkdownHtml(
        '<!-- \n\n ` --><img src=x onerror=alert(1)><!-- ` -->',
      );
      expect(multilineCommentSmuggle).not.toMatch(/\bonerror\b/i);
      expect(multilineCommentSmuggle).not.toMatch(/<img\b/i);

      // 2. Inline code spans MUST NOT cross blank-line paragraph boundaries (CommonMark §6.1)
      const crossParagraph = sanitizeMarkdownHtml(
        '`\n\n<script>alert(1)</script><img src=x onerror=alert(1)>\n[click](javascript:alert(1))\n\n`',
      );
      expect(crossParagraph).not.toMatch(/<script\b/i);
      expect(crossParagraph).not.toMatch(/\bonerror\b/i);
      expect(crossParagraph).not.toMatch(/javascript:/i);

      // Blockquote blank-line boundary also bounds inline code spans
      const blockquoteCrossParagraph = sanitizeMarkdownHtml(
        '> `\n>\n> <img src=x onerror=alert(1)>\n>\n> `',
      );
      expect(blockquoteCrossParagraph).not.toMatch(/\bonerror\b/i);
      expect(blockquoteCrossParagraph).not.toMatch(/<img\b/i);

      // Legitimate same-paragraph multi-line inline code span stays untouched
      const legitimateMultilineCode = '`line 1\n<img src=x onerror=alert(1)>\nline 3`';
      expect(sanitizeMarkdownHtml(legitimateMultilineCode)).toBe(legitimateMultilineCode);

      // 3. Reference-link definitions inside blockquotes, lists, and with multiline labels
      expect(sanitizeMarkdownHtml('> [click][x]\n>\n> [x]: javascript:alert(1)')).toBe(
        '> [click][x]\n>\n> [x]: #',
      );
      expect(sanitizeMarkdownHtml('> > [x]: javascript:alert(1)')).toBe('> > [x]: #');
      expect(sanitizeMarkdownHtml('- [x]: javascript:alert(1)')).toBe('- [x]: #');
      expect(sanitizeMarkdownHtml('* [x]: javascript:alert(1)')).toBe('* [x]: #');
      expect(sanitizeMarkdownHtml('+ [x]: javascript:alert(1)')).toBe('+ [x]: #');
      expect(sanitizeMarkdownHtml('1. [x]: javascript:alert(1)')).toBe('1. [x]: #');
      expect(sanitizeMarkdownHtml('[click][a\nb]\n\n[a\nb]: javascript:alert(1)')).toBe(
        '[click][a\nb]\n\n[a\nb]: #',
      );
      expect(sanitizeMarkdownHtml('> [a\n> b]: javascript:alert(1)')).toBe('> [a\n> b]: #');
      expect(sanitizeMarkdownHtml('> [x]:\n> javascript:alert(1)')).toBe('> [x]:\n> #');
      // Safe https reference definitions remain intact
      expect(sanitizeMarkdownHtml('> [ok]: https://example.com/docs')).toBe(
        '> [ok]: https://example.com/docs',
      );

      // 4. Linear-time performance guard (< 100ms) on adversarial comments, blank lines, and ref-link prefixes
      for (const payload of [
        `${'`\n\n'.repeat(10_000)}`,
        `${'<!-- '.repeat(10_000)}\`<img src=x>\``,
        `${'> '.repeat(10_000)}x\n`,
        `${'> [a\n'.repeat(5_000)}`,
        `${'[a\n'.repeat(5_000)}b`,
      ]) {
        const t0 = performance.now();
        const result = sanitizeMarkdownHtml(payload);
        const t1 = performance.now();
        expect(t1 - t0).toBeLessThan(100);
        expect(typeof result).toBe('string');
      }
    });
  });
});
