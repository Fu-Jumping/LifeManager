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
      { level: 1, text: '总览' },
      { level: 2, text: '第二章 重点' },
      { level: 3, text: '细节 链接' },
      { level: 4, text: '第四级' },
      { level: 4, text: '第五级不纳入' },
    ]);
  });

  it('returns an empty outline for empty or heading-free markdown', () => {
    expect(parseNotesOutline('')).toEqual([]);
    expect(parseNotesOutline('普通正文\n\n- 列表')).toEqual([]);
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

    expect(screen.getByTestId('notes-outline-rail')).toBeInTheDocument();
    expect(screen.getByText('文档大纲')).toBeInTheDocument();
    expect(screen.getAllByTestId('notes-outline-link')).toHaveLength(3);
    expect(screen.getByText('总览')).toBeInTheDocument();
    expect(screen.getByText('第二章')).toBeInTheDocument();
    expect(screen.getByText('细节')).toBeInTheDocument();

    fireEvent.click(screen.getByText('第二章'));
    expect(onSelectHeading).toHaveBeenCalledWith({ level: 2, text: '第二章' });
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
});
