import { render } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { renderChatMarkdown } from './chatMarkdown';

const renderBlocks = (source: string): HTMLElement => {
  const { container } = render(<div data-testid="md-host">{renderChatMarkdown(source)}</div>);
  return screenGetHost(container);
};

const screenGetHost = (container: HTMLElement): HTMLElement => {
  const host = container.querySelector('[data-testid="md-host"]');
  if (!host) {
    throw new Error('md host not found');
  }
  return host as HTMLElement;
};

describe('renderChatMarkdown', () => {
  it('renders plain text as a single paragraph without extra markup', () => {
    const host = renderBlocks('纯文本回复');

    expect(host.querySelectorAll('p')).toHaveLength(1);
    expect(host.querySelector('p')?.className).toContain('aiwb-msg__text');
    expect(host).toHaveTextContent('纯文本回复');
  });

  it('renders headings, bullet and ordered lists as block elements', () => {
    const host = renderBlocks('## 标题\n- 甲\n- 乙\n\n1. 第一\n2. 第二');

    const heading = host.querySelector('.aiwb-md__h2');
    expect(heading).toHaveTextContent('标题');

    const bullet = host.querySelector('ul');
    expect(bullet?.querySelectorAll('li')).toHaveLength(2);
    expect(bullet).toHaveTextContent('甲乙');

    const ordered = host.querySelector('ol');
    expect(ordered?.querySelectorAll('li')).toHaveLength(2);
    expect(ordered).toHaveTextContent('第一第二');
  });

  it('renders inline bold, code and links and keeps raw text as-is otherwise', () => {
    const host = renderBlocks('这是 **加粗** 与 `代码`，再看 [文档](https://example.com/docs)。');

    expect(host.querySelector('strong')).toHaveTextContent('加粗');
    expect(host.querySelector('code')?.className).toContain('aiwb-md__icode');
    expect(host.querySelector('code')).toHaveTextContent('代码');
    const link = host.querySelector('a');
    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('文档');
    expect(host).toHaveTextContent('这是');
    expect(host).toHaveTextContent('。');
  });

  it('renders fenced code blocks and keeps paragraph line breaks', () => {
    const host = renderBlocks('第一行\n第二行\n\n```\nconst a = 1;\nconst b = 2;\n```');

    const paragraph = host.querySelector('.aiwb-md__p');
    expect(paragraph?.querySelectorAll('br')).toHaveLength(1);
    expect(paragraph).toHaveTextContent('第一行第二行');

    const code = host.querySelector('pre');
    expect(code?.textContent).toContain('const a = 1;');
    expect(code?.textContent).toContain('const b = 2;');
  });

  it('never injects raw html from message content', () => {
    const host = renderBlocks('<img src=x onerror=alert(1)> **加粗**');

    expect(host.querySelector('img')).toBeNull();
    expect(host).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(host.querySelector('strong')).toHaveTextContent('加粗');
  });
});
