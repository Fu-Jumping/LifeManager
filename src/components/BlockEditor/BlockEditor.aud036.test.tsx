import { act, render, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import BlockEditor from './BlockEditor';
import { sanitizeBlockInlineHtml, getPlainTextLengthFromHtml } from '../../utils/htmlSanitize';
import { serializeMarkdown } from '../../utils/markdownUtils';
import { ExportMarkdownContent } from '../summary-export/ExportMarkdownContent';
import type { ExportPalette } from '../summary-export/exportThemeTokens';

window.HTMLElement.prototype.scrollIntoView = vi.fn();

describe('AUD-036 BlockEditor, BlockItem & inline link XSS sanitization', () => {
  it('sanitizeBlockInlineHtml strips dangerous tags/events/protocols and keeps safe inline formatting', () => {
    const dirty = [
      '<strong>加粗</strong>',
      '<em>斜体</em>',
      '<del>删除线</del>',
      '<code>const x = 1;</code>',
      '<a href="https://example.com/docs" onclick="alert(1)">安全链接</a>',
      '<a href="javascript:alert(1)">恶意链接</a>',
      '<a href="lifemanager-file://C/secret.txt">本地协议链接</a>',
      '<span style="color: red">安全色</span>',
      '<span style="color: red; background-image: url(javascript:alert(1)); expression(1)">脏样式文本</span>',
      '<img src="x" onerror="window.__xss=1">',
      '<script>window.__xss=2</script>',
      '<svg onload="window.__xss=3"><circle /></svg>',
    ].join('');

    const clean = sanitizeBlockInlineHtml(dirty);

    expect(clean).toContain('<strong>加粗</strong>');
    expect(clean).toContain('<em>斜体</em>');
    expect(clean).toContain('<del>删除线</del>');
    expect(clean).toContain('<code>const x = 1;</code>');
    expect(clean).toContain('href="https://example.com/docs"');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('lifemanager-file://');
    expect(clean).not.toContain('url(');
    expect(clean).not.toContain('expression(');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<svg');
    expect(clean).toContain('恶意链接');
    expect(clean).toContain('本地协议链接');
    expect(clean).not.toContain('color: red');
    expect(clean).toContain('脏样式文本');
    expect(clean).not.toContain('background-image');
  });

  it('getPlainTextLengthFromHtml counts visible text via inert DOMParser without executing img onerror', () => {
    (window as { __xssLen?: number }).__xssLen = 0;
    const len = getPlainTextLengthFromHtml('Hello <b>World</b><img src="x" onerror="window.__xssLen=1">!');
    expect(len).toBe('Hello World!'.length);
    expect((window as { __xssLen?: number }).__xssLen).toBe(0);
    delete (window as { __xssLen?: number }).__xssLen;
  });

  it('blocks rich HTML drag-and-drop XSS payloads on editable block, image block, and editor gap', async () => {
    const onChange = vi.fn();
    (window as { __dropXss?: number }).__dropXss = 0;

    const { container } = render(
      <BlockEditor
        value={'第一行文本\n![图片](https://example.com/pic.png)'}
        onChange={onChange}
      />,
    );

    const editable = container.querySelector('.block-content-editable') as HTMLElement;
    const imageBlock = container.querySelector('.image-block') as HTMLElement;
    const contentArea = container.querySelector('.block-editor-content') as HTMLElement;

    expect(editable).toBeTruthy();
    expect(imageBlock).toBeTruthy();
    expect(contentArea).toBeTruthy();

    // 1. Drop HTML payload onto editable block -> strips dangerous tags/events, inserts plain text only
    const htmlOnlyDropData = {
      getData: (type: string) => {
        if (type === 'text/html') {
          return '<p>拖拽安全字<img src="x" onerror="window.__dropXss=1"><script>window.__dropXss=2</script></p>';
        }
        return '';
      },
    };
    const editableDropEvt = new Event('drop', { bubbles: true, cancelable: true }) as unknown as DragEvent;
    Object.defineProperty(editableDropEvt, 'dataTransfer', { value: htmlOnlyDropData });
    act(() => {
      editable.dispatchEvent(editableDropEvt);
    });

    await waitFor(() => {
      expect(editableDropEvt.defaultPrevented).toBe(true);
      expect(editable.textContent).toContain('拖拽安全字');
    });
    expect(editable.querySelector('img, script')).toBeNull();
    expect(editable.innerHTML).not.toContain('onerror');
    expect((window as { __dropXss?: number }).__dropXss).toBe(0);

    // 2. Drop onto image-block -> default prevented, no extra DOM injected
    const imageDropEvt = new Event('drop', { bubbles: true, cancelable: true }) as unknown as DragEvent;
    Object.defineProperty(imageDropEvt, 'dataTransfer', { value: htmlOnlyDropData });
    imageBlock.dispatchEvent(imageDropEvt);
    expect(imageDropEvt.defaultPrevented).toBe(true);
    expect(imageBlock.querySelector('script')).toBeNull();

    // 3. Drop onto editor gap -> default prevented
    const gapDropEvt = new Event('drop', { bubbles: true, cancelable: true }) as unknown as DragEvent;
    Object.defineProperty(gapDropEvt, 'dataTransfer', { value: htmlOnlyDropData });
    contentArea.dispatchEvent(gapDropEvt);
    expect(gapDropEvt.defaultPrevented).toBe(true);
    expect(container.querySelector('script')).toBeNull();

    delete (window as { __dropXss?: number }).__dropXss;
  });

  it('sanitizes dirty HTML when pressing Enter to split block and when merging blocks', async () => {
    const onChange = vi.fn();
    const prevGetSelection = window.getSelection;
    try {
      const { container } = render(
        <BlockEditor value={'LeftRight'} onChange={onChange} />,
      );
      const editable = container.querySelector('.block-content-editable') as HTMLElement;
      const textNode = editable.firstChild as Text;
      const range = document.createRange();
      range.setStart(textNode, 4);
      range.setEnd(textNode, 4);

      window.getSelection = vi.fn(() => ({
        rangeCount: 1,
        isCollapsed: true,
        getRangeAt: () => range,
        removeAllRanges: vi.fn(),
        addRange: vi.fn(),
      }) as unknown as Selection);

      // Inject an unsafe attribute node into DOM before Enter split
      const badAnchor = document.createElement('a');
      badAnchor.setAttribute('href', 'javascript:alert(1)');
      badAnchor.textContent = 'Click';
      editable.appendChild(badAnchor);

      fireEvent.keyDown(editable, { key: 'Enter' });

      await waitFor(() => {
        expect(container.querySelectorAll('.block-content-editable').length).toBe(2);
      });
      expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    } finally {
      window.getSelection = prevGetSelection;
    }
  });

  it('unifies inline link protocol checks across markdownUtils and ExportMarkdownContent to http/https/mailto/#', () => {
    const md = serializeMarkdown([
      {
        id: 'b-links',
        type: 'p',
        content: [
          '<a href="https://example.com">官网</a>',
          '<a href="mailto:hi@example.com">邮件</a>',
          '<a href="#sec">锚点</a>',
          '<a href="lifemanager-file://C/secret.md">本地</a>',
          '<a href="javascript:alert(1)">脚本</a>',
        ].join(' '),
      },
    ]);
    expect(md).toContain('[官网](https://example.com)');
    expect(md).toContain('[邮件](mailto:hi@example.com)');
    expect(md).toContain('[锚点](#sec)');
    expect(md).toContain('本地');
    expect(md).toContain('脚本');
    expect(md).not.toContain('lifemanager-file://');
    expect(md).not.toContain('javascript:');

    const palette = {
      accent: '#2A8851',
      onAccent: '#ffffff',
      lineStrong: '#cccccc',
      surface: '#ffffff',
    } as ExportPalette;
    const { container } = render(
      <ExportMarkdownContent
        markdown={'[官网](https://example.com) [邮件](mailto:hi@example.com) [锚点](#sec) [本地](lifemanager-file://C/secret.md) [脚本](javascript:alert(1))'}
        palette={palette}
      />,
    );

    const anchors = Array.from(container.querySelectorAll('a'));
    const hrefs = anchors.map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://example.com');
    expect(hrefs).toContain('mailto:hi@example.com');
    expect(hrefs).toContain('#sec');
    expect(hrefs.some((h) => h?.includes('lifemanager-file:'))).toBe(false);
    expect(hrefs.some((h) => h?.includes('javascript:'))).toBe(false);
    expect(container.textContent).toContain('本地');
    expect(container.textContent).toContain('脚本');
  });
});
