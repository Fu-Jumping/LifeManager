import type {
  MarkdownPasteClipboardSnapshot,
  MarkdownPasteDecision,
} from './markdownPastePolicy';

export interface MarkdownPasteFixture {
  id: string;
  title: string;
  input: MarkdownPasteClipboardSnapshot;
  expected: MarkdownPasteDecision;
}

export const markdownPasteFixtures: MarkdownPasteFixture[] = [
  {
    id: 'explicit-markdown-wins',
    title: 'text/markdown 优先于 HTML',
    input: {
      markdownText: '# 标题\n\n- [ ] 待办\n- [x] 完成',
      plainText: '# 标题\n\n- [ ] 待办\n- [x] 完成',
      htmlText: '<h1>标题</h1>',
    },
    expected: {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: '# 标题\n\n- [ ] 待办\n- [x] 完成',
      source: 'text/markdown',
      reason: 'explicit-markdown',
    },
  },
  {
    id: 'plain-markdown-lists-and-code',
    title: 'Markdown-like plain text 列表、任务和代码块',
    input: {
      plainText: ['# 标题', '', '- 项目一', '- [x] 已完成', '', '```ts', 'const value = 1;', '```'].join('\n'),
    },
    expected: {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: ['# 标题', '', '- 项目一', '- [x] 已完成', '', '```ts', 'const value = 1;', '```'].join('\n'),
      source: 'text/plain',
      reason: 'markdown-like-plain-text',
    },
  },
  {
    id: 'plain-markdown-obsidian-samples',
    title: 'Markdown-like plain text Obsidian 样例',
    input: {
      plainText: '> [!NOTE]\n> callout 内容\n\n[[wikilink]]\n\n![[embed.png]]',
    },
    expected: {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: '> [!NOTE]\n> callout 内容\n\n[[wikilink]]\n\n![[embed.png]]',
      source: 'text/plain',
      reason: 'markdown-like-plain-text',
    },
  },
  {
    id: 'markdown-plain-wins-over-html',
    title: 'Markdown-like plain text 优先于 IDE 富文本 HTML（MD-11）',
    input: {
      plainText: '# 标题\n\n- 列表项',
      htmlText: '<div><h1>标题</h1><ul><li>列表项</li></ul></div>',
    },
    expected: {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: '# 标题\n\n- 列表项',
      source: 'text/plain',
      reason: 'markdown-like-plain-text',
    },
  },
  {
    id: 'plain-prose-defaults-to-browser-behavior',
    title: '普通纯文本默认放行',
    input: {
      plainText: '这是一段普通文字，没有明显 Markdown 结构。',
    },
    expected: {
      shouldIntercept: false,
      shouldAllowDefault: true,
      insertMarkdown: null,
      source: null,
      reason: 'plain-text-not-markdown-like',
    },
  },
  {
    id: 'empty-clipboard-defaults-to-browser-behavior',
    title: '空剪贴板默认放行',
    input: {},
    expected: {
      shouldIntercept: false,
      shouldAllowDefault: true,
      insertMarkdown: null,
      source: null,
      reason: 'empty-clipboard',
    },
  },
];
