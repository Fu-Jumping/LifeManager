import type { Translation } from '@mdxeditor/editor';

const NOTES_EDITOR_TRANSLATIONS: Record<string, string> = {
  'toolbar.bold': '加粗',
  'toolbar.removeBold': '取消加粗',
  'toolbar.italic': '斜体',
  'toolbar.removeItalic': '取消斜体',
  'toolbar.underline': '下划线',
  'toolbar.removeUnderline': '取消下划线',
  'toolbar.blockTypeSelect.selectBlockTypeTooltip': '段落样式',
  'toolbar.blockTypeSelect.placeholder': '段落样式',
  'toolbar.blockTypeSelect.headingLevel': '标题级别',
  'toolbar.blockTypeSelect.headingLevelWithValue': '标题级别：标题 {{level}}',
  'toolbar.blockTypes.paragraph': '段落',
  'toolbar.blockTypes.quote': '引用',
  'toolbar.blockTypes.heading': '标题 {{level}}',
  'toolbar.bulletedList': '无序列表',
  'toolbar.numberedList': '有序列表',
  'toolbar.checkList': '任务列表',
  'toolbar.link': '插入链接',
  'toolbar.image': '插入图片',
  'toolbar.table': '插入表格',
  'toolbar.codeBlock': '插入代码块',
  'toolbar.admonition': '插入提示块',
  'toolbar.inlineCode': '行内代码',
  'toolbar.removeInlineCode': '取消行内代码',
  'toolbar.thematicBreak': '插入分割线',
  'toolbar.undo': '撤回 {{shortcut}}',
  'toolbar.redo': '重做 {{shortcut}}',
  'toolbar.toggleGroup': '格式切换组',
  'codeBlock.language': '代码块语言',
  'codeBlock.selectLanguage': '选择代码块语言',
  'codeBlock.inlineLanguage': '语言',
  'codeblock.delete': '删除代码块',
};

const interpolate = (template: string, interpolations?: Record<string, unknown>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(interpolations?.[key] ?? ''));

export const notesEditorTranslation: Translation = (key, defaultValue, interpolations) => {
  const template = NOTES_EDITOR_TRANSLATIONS[key] ?? defaultValue;
  return interpolate(template, interpolations);
};
