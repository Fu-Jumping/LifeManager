export type MarkdownFixtureStatus = 'supported' | 'boundary' | 'unsupported';

export interface MarkdownCompatibilityFixture {
  id: string;
  title: string;
  status: MarkdownFixtureStatus;
  markdown: string;
  expectations: string[];
}

export const markdownCompatibilityFixtures: MarkdownCompatibilityFixture[] = [
  {
    id: 'headings-and-paragraphs',
    title: '标题、段落、软换行与硬换行',
    status: 'supported',
    markdown:
      '# 一级标题\n\n这是一段中文长段落，包含 English words。\n软换行保留为 Markdown 原文中的单换行。\n硬换行使用两个空格。  \n下一行。',
    expectations: ['h1', 'paragraph', 'soft-break-boundary', 'hard-break'],
  },
  {
    id: 'lists-and-tasks',
    title: '列表、多级列表与任务列表',
    status: 'supported',
    markdown: '- 一级项目\n  - 二级项目\n    1. 有序子项\n- [ ] 未完成任务\n- [x] 已完成任务',
    expectations: ['unordered-list', 'ordered-list', 'task-list'],
  },
  {
    id: 'table-code-and-quote',
    title: '表格、代码块、行内代码、引用与分隔线',
    status: 'supported',
    markdown:
      '> 引用内容\n\n| 名称 | 说明 |\n| --- | --- |\n| renderer | 统一只读渲染 |\n\n`inline code`\n\n```ts\nconst value: string = "LifeManager";\n```\n\n---',
    expectations: ['blockquote', 'table', 'inline-code', 'code-block', 'thematic-break'],
  },
  {
    id: 'links-images-and-long-text',
    title: '链接、图片、中文长段落、英文长单词与长 URL',
    status: 'supported',
    markdown:
      '[LifeManager](https://example.com/lifemanager)\n\n![示例图片](https://example.com/image.png)\n\n这是一段用于验证中文长段落换行的文字，阅读态不能把正文撑破，也不能让装饰素材遮挡正文。\n\nSupercalifragilisticexpialidociousSupercalifragilisticexpialidocious\n\nhttps://example.com/a/very/long/path/that/should/wrap/or-scroll/without-breaking-the-reader-layout?query=LifeManagerMarkdownRenderer',
    expectations: ['link', 'image', 'long-cjk', 'long-word', 'long-url'],
  },
  {
    id: 'nested-markdown',
    title: '嵌套 Markdown',
    status: 'supported',
    markdown: '- 列表项\n  > 列表内引用\n\n  ```json\n  { "nested": true }\n  ```\n\n  - [ ] 列表内任务',
    expectations: ['nested-blockquote', 'nested-code', 'nested-task'],
  },
  {
    id: 'obsidian-typora-vscode-ai-samples',
    title: 'Obsidian / Typora / VS Code / ChatGPT / Claude 常见样例边界',
    status: 'boundary',
    markdown:
      '> [!NOTE]\n> Obsidian callout 当前按普通引用边界处理。\n\n[[未正式支持的 Wikilink]]\n\n1. ChatGPT 输出步骤\n2. Claude 输出步骤\n\n```bash\nnpm run build\n```',
    expectations: ['callout-as-quote-boundary', 'wikilink-raw-text-boundary', 'ai-list-output'],
  },
  {
    id: 'math-boundary',
    title: '数学公式边界',
    status: 'unsupported',
    markdown:
      '行内公式 $a^2 + b^2 = c^2$ 和块级公式：\n\n$$\nE = mc^2\n$$\n\n本阶段只验证不会误报为正式支持。',
    expectations: ['math-not-formally-supported'],
  },
];

export const markdownCompatibilityFixtureText = markdownCompatibilityFixtures
  .map((fixture) => `<!-- fixture:${fixture.id} status:${fixture.status} -->\n${fixture.markdown}`)
  .join('\n\n');
