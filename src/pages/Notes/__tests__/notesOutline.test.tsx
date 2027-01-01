import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import NotesOutlineRail from '../components/Outline/NotesOutlineRail';
import {
  countNotesCharacters,
  parseNotesOutline,
  scrollToOutlineHeading,
} from '../utils/outline';

describe('notes outline parser', () => {
  it('parses heading levels while skipping frontmatter and fenced code blocks', () => {
    const markdown = [
      '---',
      'title: 我的笔记',
      'tags: [outline]',
      '---',
      '# 总览',
      '',
      '正文',
      '',
      '```md',
      '## 代码块里的标题不是大纲',
      '```',
      '',
      '## 第二章 **重点**',
      '',
      '### 细节 [链接](https://example.com)',
      '#### 第四级',
      '##### 第五级不纳入',
    ].join('\n');

    expect(parseNotesOutline(markdown)).toEqual([
      { level: 1, text: '总览', occurrenceIndex: 0 },
      { level: 2, text: '第二章 重点', occurrenceIndex: 0 },
      { level: 3, text: '细节 链接', occurrenceIndex: 0 },
      { level: 4, text: '第四级', occurrenceIndex: 0 },
      { level: 4, text: '第五级不纳入', occurrenceIndex: 0 },
    ]);
  });

  it('returns an empty outline for empty or heading-free markdown', () => {
    expect(parseNotesOutline('')).toEqual([]);
    expect(parseNotesOutline('普通正文\n\n- 列表')).toEqual([]);
  });

  it('T10-12: preserves trailing # in heading titles like ## C# while stripping closing ATX # sequences', () => {
    const markdown = [
      '# F#',
      '## C#',
      '### C# 语法 ###',
      '#### 标题###',
    ].join('\n');

    expect(parseNotesOutline(markdown)).toEqual([
      { level: 1, text: 'F#', occurrenceIndex: 0 },
      { level: 2, text: 'C#', occurrenceIndex: 0 },
      { level: 3, text: 'C# 语法', occurrenceIndex: 0 },
      { level: 4, text: '标题###', occurrenceIndex: 0 },
    ]);
  });

  it('counts visible characters without whitespace', () => {
    expect(countNotesCharacters('你好 世界\n第二行')).toBe(7);
    expect(countNotesCharacters('')).toBe(0);
  });
});

describe('NotesOutlineRail', () => {
  it('renders real headings and forwards heading selection without changing content', () => {
    const onSelectHeading = vi.fn();
    const markdown = '# 总览\n\n正文\n\n## 第二章\n\n### 细节';

    render(<NotesOutlineRail markdown={markdown} onSelectHeading={onSelectHeading} />);

    const rail = screen.getByTestId('notes-outline-rail');
    expect(rail).toBeInTheDocument();
    expect(rail).toHaveAttribute('id', 'notes-right-rail');
    expect(screen.getByText('文档大纲')).toBeInTheDocument();
    expect(screen.getAllByTestId('notes-outline-link')).toHaveLength(3);
    expect(screen.getByText('总览')).toBeInTheDocument();
    expect(screen.getByText('第二章')).toBeInTheDocument();
    expect(screen.getByText('细节')).toBeInTheDocument();

    fireEvent.click(screen.getByText('第二章'));
    expect(onSelectHeading).toHaveBeenCalledWith({ level: 2, text: '第二章', occurrenceIndex: 0 });
    expect(markdown).toBe('# 总览\n\n正文\n\n## 第二章\n\n### 细节');
  });

  it('scrolls the real editor heading into view', () => {
    const root = document.createElement('div');
    root.className = 'notes-editor-pane';
    const heading = document.createElement('h2');
    heading.textContent = '第二章';
    const scrollIntoView = vi.fn();
    heading.scrollIntoView = scrollIntoView;
    root.appendChild(heading);
    document.body.appendChild(root);

    expect(scrollToOutlineHeading(root, { level: 2, text: '第二章' })).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    root.remove();
  });

  it('shows an empty outline message when there is no heading', () => {
    render(<NotesOutlineRail markdown="没有标题" onSelectHeading={vi.fn()} />);
    expect(screen.getByText('添加标题后，大纲将自动出现在这里。')).toBeInTheDocument();
  });

  it('scrolls and selects the matching heading line in source mode textarea', () => {
    const root = document.createElement('div');
    root.className = 'notes-editor-pane';
    const textarea = document.createElement('textarea');
    textarea.className = 'notes-editor-source';
    textarea.value = '# 第一章\n\n普通内容\n\n## 第二章 源码定位\n\n结尾';
    Object.defineProperty(textarea, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(textarea, 'clientHeight', { value: 300, configurable: true });
    const setSelectionRange = vi.spyOn(textarea, 'setSelectionRange');
    root.appendChild(textarea);
    document.body.appendChild(root);

    expect(scrollToOutlineHeading(root, { level: 2, text: '第二章 源码定位' })).toBe(true);
    expect(textarea.scrollTop).toBeGreaterThan(0);
    const start = textarea.value.indexOf('## 第二章 源码定位');
    expect(setSelectionRange).toHaveBeenCalledWith(start, start + '## 第二章 源码定位'.length);
    root.remove();
  });

  it('does not swallow headings when leading --- has no closing frontmatter delimiter', () => {
    const markdown = ['---', '# 第一节', '正文', '## 第二节'].join('\n');
    expect(parseNotesOutline(markdown)).toEqual([
      { level: 1, text: '第一节', occurrenceIndex: 0 },
      { level: 2, text: '第二节', occurrenceIndex: 0 },
    ]);

    const root = document.createElement('div');
    const textarea = document.createElement('textarea');
    textarea.className = 'notes-editor-source';
    textarea.value = markdown;
    const setSelectionRange = vi.spyOn(textarea, 'setSelectionRange');
    root.appendChild(textarea);
    document.body.appendChild(root);

    expect(scrollToOutlineHeading(root, { level: 2, text: '第二节', occurrenceIndex: 0 })).toBe(true);
    const start = markdown.indexOf('## 第二节');
    expect(setSelectionRange).toHaveBeenCalledWith(start, start + '## 第二节'.length);
    root.remove();
  });

  it('locates duplicate headings accurately by level and occurrenceIndex in DOM and source mode while skipping hidden surfaces', () => {
    const markdown = [
      '# 小结',
      '## 小结',
      '第一段',
      '## 小结',
      '第二段',
    ].join('\n');

    expect(parseNotesOutline(markdown)).toEqual([
      { level: 1, text: '小结', occurrenceIndex: 0 },
      { level: 2, text: '小结', occurrenceIndex: 0 },
      { level: 2, text: '小结', occurrenceIndex: 1 },
    ]);

    // DOM mode: hidden surface headings are skipped, second h2 is targeted
    const root = document.createElement('div');
    const hiddenSurface = document.createElement('div');
    hiddenSurface.setAttribute('hidden', '');
    const hiddenH2 = document.createElement('h2');
    hiddenH2.textContent = '小结';
    hiddenH2.scrollIntoView = vi.fn();
    hiddenSurface.appendChild(hiddenH2);

    const visibleSurface = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.textContent = '小结';
    h1.scrollIntoView = vi.fn();
    const h2First = document.createElement('h2');
    h2First.textContent = '小结';
    h2First.scrollIntoView = vi.fn();
    const h2Second = document.createElement('h2');
    h2Second.textContent = '小结';
    h2Second.scrollIntoView = vi.fn();
    visibleSurface.append(h1, h2First, h2Second);
    root.append(hiddenSurface, visibleSurface);
    document.body.appendChild(root);

    expect(scrollToOutlineHeading(root, { level: 2, text: '小结', occurrenceIndex: 1 })).toBe(true);
    expect(hiddenH2.scrollIntoView).not.toHaveBeenCalled();
    expect(h1.scrollIntoView).not.toHaveBeenCalled();
    expect(h2First.scrollIntoView).not.toHaveBeenCalled();
    expect(h2Second.scrollIntoView).toHaveBeenCalledTimes(1);
    root.remove();

    // Source mode: selects second ## 小结 rather than # 小结 or first ## 小结
    const sourceRoot = document.createElement('div');
    const textarea = document.createElement('textarea');
    textarea.className = 'notes-editor-source';
    textarea.value = markdown;
    const setSelectionRange = vi.spyOn(textarea, 'setSelectionRange');
    sourceRoot.appendChild(textarea);
    document.body.appendChild(sourceRoot);

    expect(scrollToOutlineHeading(sourceRoot, { level: 2, text: '小结', occurrenceIndex: 1 })).toBe(true);
    const secondStart = markdown.lastIndexOf('## 小结');
    expect(setSelectionRange).toHaveBeenCalledWith(secondStart, secondStart + '## 小结'.length);
    sourceRoot.remove();
  });

  it('resets activeIndex when documentKey changes', () => {
    const { rerender } = render(
      <NotesOutlineRail
        markdown={'# 第一节\n\n## 第二节'}
        documentKey="doc-a"
        onSelectHeading={vi.fn()}
      />,
    );

    const secondLink = screen.getByText('第二节');
    fireEvent.click(secondLink);
    expect(secondLink).toHaveClass('is-active');

    rerender(
      <NotesOutlineRail
        markdown={'# 第一节\n\n## 第二节'}
        documentKey="doc-b"
        onSelectHeading={vi.fn()}
      />,
    );

    expect(screen.getByText('第二节')).not.toHaveClass('is-active');
  });

  it('prefers exact heading matches over earlier prefix-matching headings', () => {
    const surfaceRoot = document.createElement('div');
    const prefixHeading = document.createElement('h2');
    prefixHeading.textContent = '总结报告';
    const prefixScrollSpy = vi.fn();
    prefixHeading.scrollIntoView = prefixScrollSpy;

    const exactHeading = document.createElement('h2');
    exactHeading.textContent = '总结';
    const exactScrollSpy = vi.fn();
    exactHeading.scrollIntoView = exactScrollSpy;

    surfaceRoot.append(prefixHeading, exactHeading);
    document.body.appendChild(surfaceRoot);

    expect(scrollToOutlineHeading(surfaceRoot, { level: 2, text: '总结', occurrenceIndex: 0 })).toBe(true);
    expect(exactScrollSpy).toHaveBeenCalledTimes(1);
    expect(prefixScrollSpy).not.toHaveBeenCalled();

    surfaceRoot.remove();
  });
});
