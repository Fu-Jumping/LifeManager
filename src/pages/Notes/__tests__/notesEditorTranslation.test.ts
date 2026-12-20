import { describe, expect, it } from 'vitest';
import { notesEditorTranslation } from '../components/Editor/notesEditorTranslation';

describe('notesEditorTranslation', () => {
  it('covers the Notes toolbar and code block strings in Chinese', () => {
    expect(notesEditorTranslation('toolbar.bold', 'Bold')).toBe('加粗');
    expect(notesEditorTranslation('toolbar.removeBold', 'Remove bold')).toBe('取消加粗');
    expect(notesEditorTranslation('toolbar.italic', 'Italic')).toBe('斜体');
    expect(notesEditorTranslation('toolbar.removeItalic', 'Remove italic')).toBe('取消斜体');
    expect(notesEditorTranslation('toolbar.underline', 'Underline')).toBe('下划线');
    expect(notesEditorTranslation('toolbar.removeUnderline', 'Remove underline')).toBe('取消下划线');
    expect(notesEditorTranslation('toolbar.blockTypeSelect.selectBlockTypeTooltip', 'Select block type')).toBe('段落样式');
    expect(notesEditorTranslation('toolbar.blockTypeSelect.placeholder', 'Block type')).toBe('段落样式');
    expect(notesEditorTranslation('toolbar.blockTypeSelect.headingLevel', 'Heading level')).toBe('标题级别');
    expect(notesEditorTranslation('toolbar.blockTypes.paragraph', 'Paragraph')).toBe('段落');
    expect(notesEditorTranslation('toolbar.blockTypes.quote', 'Quote')).toBe('引用');
    expect(notesEditorTranslation('toolbar.bulletedList', 'Bulleted list')).toBe('无序列表');
    expect(notesEditorTranslation('toolbar.numberedList', 'Numbered list')).toBe('有序列表');
    expect(notesEditorTranslation('toolbar.checkList', 'Check list')).toBe('任务列表');
    expect(notesEditorTranslation('toolbar.link', 'Create link')).toBe('插入链接');
    expect(notesEditorTranslation('toolbar.image', 'Insert image')).toBe('插入图片');
    expect(notesEditorTranslation('toolbar.table', 'Insert Table')).toBe('插入表格');
    expect(notesEditorTranslation('toolbar.codeBlock', 'Insert Code Block')).toBe('插入代码块');
    expect(notesEditorTranslation('toolbar.admonition', 'Insert Admonition')).toBe('插入提示块');
    expect(notesEditorTranslation('toolbar.inlineCode', 'Inline code format')).toBe('行内代码');
    expect(notesEditorTranslation('toolbar.removeInlineCode', 'Remove code format')).toBe('取消行内代码');
    expect(notesEditorTranslation('toolbar.thematicBreak', 'Insert thematic break')).toBe('插入分割线');
    expect(notesEditorTranslation('codeBlock.selectLanguage', 'Select code block language')).toBe('选择代码块语言');
    expect(notesEditorTranslation('codeBlock.inlineLanguage', 'Language')).toBe('语言');
    expect(notesEditorTranslation('codeblock.delete', 'Delete code block')).toBe('删除代码块');
  });

  it('interpolates heading levels and shortcuts', () => {
    expect(notesEditorTranslation('toolbar.blockTypes.heading', 'Heading {{level}}', { level: 3 })).toBe('标题 3');
    expect(
      notesEditorTranslation('toolbar.blockTypeSelect.headingLevelWithValue', 'Heading level: Heading {{level}}', {
        level: 3,
      }),
    ).toBe('标题级别：标题 3');
    expect(notesEditorTranslation('toolbar.undo', 'Undo {{shortcut}}', { shortcut: 'Ctrl+Z' })).toBe('撤回 Ctrl+Z');
    expect(notesEditorTranslation('toolbar.redo', 'Redo {{shortcut}}', { shortcut: 'Ctrl+Y' })).toBe('重做 Ctrl+Y');
  });

  it('covers admonitions, link, image, dialog, table, and frontmatter strings in Chinese', () => {
    expect(notesEditorTranslation('admonitions.note', 'Note')).toBe('备注');
    expect(notesEditorTranslation('admonitions.tip', 'Tip')).toBe('提示');
    expect(notesEditorTranslation('admonitions.info', 'Info')).toBe('信息');
    expect(notesEditorTranslation('admonitions.caution', 'Caution')).toBe('注意');
    expect(notesEditorTranslation('admonitions.danger', 'Danger')).toBe('危险');
    expect(notesEditorTranslation('createLink.url', 'URL')).toBe('链接地址');
    expect(notesEditorTranslation('linkPreview.open', 'Open {{url}}', { url: 'https://a.com' })).toBe('在新窗口中打开 https://a.com');
    expect(notesEditorTranslation('uploadImage.dialogTitle', 'Insert image')).toBe('插入图片');
    expect(notesEditorTranslation('imageEditor.editImage', 'Edit image')).toBe('编辑图片');
    expect(notesEditorTranslation('dialogControls.save', 'Save')).toBe('保存');
    expect(notesEditorTranslation('table.deleteTable', 'Delete table')).toBe('删除表格');
    expect(notesEditorTranslation('frontmatterEditor.title', 'Frontmatter')).toBe('编辑文档前置属性');
  });

  it('falls back to interpolated default strings for unknown keys', () => {
    expect(notesEditorTranslation('unknown.key', 'Default {{name}}', { name: 'value' })).toBe('Default value');
  });
});
