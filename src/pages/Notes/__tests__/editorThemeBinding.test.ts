import { describe, expect, it } from 'vitest';
import notesCss from '../notes.css.snapshot.txt?raw';

describe('Task2: Notes 编辑器主题变量绑定', () => {
  it('移除默认浅/深色硬编码覆盖，改为主题变量 + 兜底安全网', () => {
    const css = notesCss;

    expect(css).not.toMatch(/\.notes-mdxeditor:not\(\.dark-theme\)\s*\{/);
    expect(css).not.toMatch(/--baseText:\s*#1F2937\s*;/);
    expect(css).not.toMatch(/--baseBg:\s*#FFFFFF\s*;/);

    expect(css).toMatch(/--notes-editor-fg:\s*var\(--color-text-main,\s*#1F2937\)\s*;/);
    expect(css).toMatch(/--notes-editor-bg:\s*var\(--color-bg-container,\s*#FFFFFF\)\s*;/);
    expect(css).toMatch(/\.notes-mdxeditor\.dark-theme\s*\{[\s\S]*--notes-editor-fg:\s*var\(--color-text-main,\s*#F3F4F6\)\s*;/);
    expect(css).toMatch(/\.notes-mdxeditor\.dark-theme\s*\{[\s\S]*--notes-editor-bg:\s*var\(--color-bg-container,\s*#1F2937\)\s*;/);
  });

  it('root/content 的文本色与面板背景统一使用主题变量令牌', () => {
    const css = notesCss;
    expect(css).toMatch(/\.notes-mdxeditor\s*\{[\s\S]*background-color:\s*var\(--notes-editor-bg\)\s*;/);
    expect(css).toMatch(/\.notes-mdxeditor\s*\{[\s\S]*color:\s*var\(--notes-editor-fg\)\s*;/);
    expect(css).toMatch(/\.notes-mdxeditor\s+\.mdxeditor-content-editable\s*\{[\s\S]*color:\s*var\(--notes-editor-fg\)\s*;/);
    expect(css).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child,\s*\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child\s*\{[\s\S]*background:\s*var\(--notes-editor-panel-bg\)\s*!important\s*;/,
    );
  });
});
