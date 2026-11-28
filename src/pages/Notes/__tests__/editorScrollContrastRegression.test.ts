import { describe, expect, it } from 'vitest';
import notesCss from '../notes.css.snapshot.txt?raw';
import themesCss from '../../../styles/themes.css.snapshot.txt?raw';
import markdownReadCss from '../../../components/markdown/MarkdownReadRenderer.css.snapshot.txt?raw';

describe('Notes editor theme and overflow regressions', () => {
  it('binds baseTextContrast to the notes editor foreground token', () => {
    expect(notesCss).toMatch(/--baseTextContrast:\s*var\(--notes-editor-fg\)\s*;/);
  });

  it('binds basePageBg to the notes editor background token for MDX select controls', () => {
    expect(notesCss).toMatch(/--basePageBg:\s*var\(--notes-editor-bg\)\s*;/);
  });

  it('keeps a stable scroll container for the editor body', () => {
    expect(notesCss).toMatch(/\[class\*='rootContentEditableWrapper'\]\s*\{[\s\S]*overflow-y:\s*auto\s*;/);
  });

  it('keeps the MDX popup container fixed so it cannot add document height', () => {
    expect(notesCss).toMatch(
      /\.mdxeditor-popup-container\s*\{[\s\S]*position:\s*fixed\s*!important\s*;/,
    );
    expect(notesCss).toMatch(
      /\.mdxeditor-popup-container\s*\{[\s\S]*height:\s*0\s*!important\s*;/,
    );
    expect(notesCss).toMatch(
      /\.mdxeditor-popup-container\s*\{[\s\S]*overflow:\s*visible\s*!important\s*;/,
    );
  });

  it('keeps the editable surface as the only vertical scroll owner inside the editor card', () => {
    expect(notesCss).toMatch(
      /\.notes-editor-surface-inner\s*\{[\s\S]*overflow:\s*hidden\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*\{[\s\S]*min-height:\s*0\s*;[\s\S]*overflow-y:\s*auto\s*;/,
    );
    // 冻结快照证据断言：notes.css.snapshot.txt 中保留的历史温室类名，非生产 CSS。
    expect(notesCss).toMatch(
      /\.notes-greenhouse \.notes-editor-surface\s*\{[\s\S]*--notes-editor-decor-right-safe:/,
    );
  });

  // 以下 greenhouse 字样是对冻结快照 notes.css.snapshot.txt 的历史证据断言，非生产 CSS。
  it('keeps greenhouse editor decorations behind the interactive editor pane', () => {
    expect(notesCss).toMatch(
      /\.notes-greenhouse \.notes-editor > \.notes-figma-editor__right-plant,[\s\S]*\.notes-greenhouse \.notes-editor > \.notes-figma-editor__terrarium\s*\{[\s\S]*z-index:\s*1\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-greenhouse \.notes-editor \.notes-editor-pane\s*\{[\s\S]*z-index:\s*3\s*;/,
    );
    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-greenhouse \.notes-editor > \.notes-figma-editor__right-plant\s*\{[\s\S]*opacity:\s*0\.42\s*;/,
    );
  });

  it('constrains the language picker with vertical scrolling', () => {
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.mdxeditor-select-content\s*\{[\s\S]*max-height:\s*min\(280px,\s*calc\(100vh - 120px\)\)\s*;/,
    );
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.mdxeditor-select-content\s*\{[\s\S]*overflow-y:\s*auto\s*;/);
  });

  it('styles the code block language trigger with Notes theme tokens', () => {
    expect(notesCss).toMatch(/\.notes-toolbar-select\s+\[data-toolbar-item\]\s*\{/);
    expect(notesCss).toMatch(
      /\.notes-toolbar-select\s+\[data-toolbar-item\]\s*\{[\s\S]*background:\s*var\(--basePageBg\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-toolbar-select\s+\[data-toolbar-item\]\s*\{[\s\S]*border:\s*1px solid var\(--color-border-light\)\s*;/,
    );
  });

  it('turns the embedded code block toolbar into a non-overlapping header strip', () => {
    expect(notesCss).toMatch(/\[class\*='codeMirrorWrapper'\]\s*\{[\s\S]*padding:\s*0\s*;/);
    expect(notesCss).toMatch(/\[class\*='codeMirrorToolbar'\]\s*\{[\s\S]*position:\s*static\s*;/);
    expect(notesCss).toMatch(
      /\[class\*='codeMirrorToolbar'\]\s*\{[\s\S]*border-bottom:\s*1px solid var\(--color-border-light\)\s*;/,
    );
    expect(notesCss).toMatch(/\[class\*='codeMirrorToolbar'\]\s+\[data-toolbar-item\]\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-editor\s*\{[\s\S]*padding:\s*0\s*;/);
    expect(notesCss).toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-editor\s*\{[\s\S]*background:\s*transparent\s*;/);
    expect(notesCss).not.toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-scroller\s*\{[^}]*line-height\s*:/);
    expect(notesCss).not.toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-content\s*\{[^}]*padding\s*:/);
    expect(notesCss).not.toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-gutters\s*\{[^}]*padding\s*:/);
    expect(notesCss).not.toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-gutter\s*\{[^}]*padding\s*:/);
    expect(notesCss).not.toMatch(/\[class\*='codeMirrorWrapper'\]\s+\.cm-gutterElement\s*\{[^}]*padding\s*:/);
  });

  it('prevents the save indicator from wrapping in the title bar', () => {
    expect(notesCss).toMatch(/\.notes-save-indicator\s*\{[\s\S]*white-space:\s*nowrap\s*;/);
  });

  it('adds balanced outer padding around the notes file tree', () => {
    expect(notesCss).toMatch(/\.notes-tree\s*\{[\s\S]*padding:\s*12px 10px 10px\s*;/);
  });

  it('uses stable file-tree row geometry and a dedicated action slot', () => {
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-node-content-wrapper\s*\{[\s\S]*min-height:\s*34px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-node-content-wrapper\s*\{[\s\S]*border-radius:\s*10px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-title\s*\{[\s\S]*display:\s*flex\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-title\s*\{[\s\S]*align-items:\s*center\s*;/);
    expect(notesCss).toMatch(/\.notes-tree-node-row\s*\{[\s\S]*grid-template-columns:\s*18px minmax\(0,\s*1fr\)\s*32px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree-node-row\s*\{[\s\S]*min-height:\s*34px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree-action-slot\s*\{[\s\S]*width:\s*32px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree-action-slot\s*\{[\s\S]*height:\s*100%\s*;/);
    expect(notesCss).toMatch(/\.notes-tree-action-btn\s*\{[\s\S]*width:\s*28px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-iconEle\s*\{[\s\S]*align-self:\s*stretch\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-iconEle\s*\{[\s\S]*align-items:\s*center\s*;/);
  });

  it('centers the tree switcher arrow inside its circular control', () => {
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-switcher\s*\{[\s\S]*padding:\s*0\s*!important\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-switcher\s*\{[\s\S]*line-height:\s*0\s*!important\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-shell\s*\{[\s\S]*display:\s*grid\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-shell\s*\{[\s\S]*place-items:\s*center\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-shell\s*\{[\s\S]*width:\s*20px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-shell\s*\{[\s\S]*height:\s*20px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-icon\s*\{[\s\S]*margin:\s*0\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-glyph\s*\{[\s\S]*width:\s*12px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-glyph\s*\{[\s\S]*height:\s*12px\s*;/);
    expect(notesCss).toMatch(
      /\.notes-tree\s+\.notes-tree-switcher-icon\s+svg\s*\{[\s\S]*width:\s*12px\s*;[\s\S]*height:\s*12px\s*;[\s\S]*margin:\s*0\s*;/,
    );
  });

  it('keeps disabled toolbar buttons visually muted and non-highlighted', () => {
    expect(notesCss).toMatch(/button:disabled/);
    expect(notesCss).toMatch(/\[aria-disabled='true'\]/);
    expect(notesCss).toMatch(/button:disabled[\s\S]*background:\s*transparent\s*;/);
  });

  it('keeps the heading trigger on a dedicated icon wrapper without numeric badges', () => {
    expect(notesCss).toMatch(/\.notes-toolbar-heading-trigger\s*\{[\s\S]*position:\s*relative\s*;/);
    expect(notesCss).toMatch(/\.notes-heading-trigger-icon\s*\{[\s\S]*display:\s*inline-flex\s*;/);
    expect(notesCss).not.toMatch(/\.notes-heading-trigger-badge\s*\{/);
  });

  it('uses a dedicated block type control group for paragraph, quote, and heading actions', () => {
    expect(notesCss).toMatch(/\.notes-toolbar-blocktype-group\s*\{/);
    expect(notesCss).toMatch(/\.notes-toolbar-blocktype-button\s*\{/);
    expect(notesCss).toMatch(/\.notes-toolbar-heading-entry\s*\{[\s\S]*display:\s*inline-flex\s*;/);
  });

  it('allows horizontal scrolling for wide content instead of clipping it', () => {
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.mdxeditor-content-editable\s*\{[\s\S]*overflow-x:\s*auto\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.mdxeditor-content-editable\s+pre\s*\{[\s\S]*overflow-x:\s*auto\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+div\[class\*='codeBlock'\]\s*\{[\s\S]*overflow-x:\s*auto\s*;/);
  });

  it('defines dedicated read renderer prose overflow contracts', () => {
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s+img\s*\{[\s\S]*max-width:\s*100%\s*;/);
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s+img\s*\{[\s\S]*height:\s*auto\s*;/);
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s+table\s*\{[\s\S]*width:\s*max-content\s*;/);
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s+table\s*\{[\s\S]*min-width:\s*100%\s*;/);
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s*\{[\s\S]*overflow-wrap:\s*anywhere\s*;/);
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s+pre,\s*[\s\S]*\[class\*='codeMirrorWrapper'\]\s*\{[\s\S]*overflow-x:\s*auto\s*;/);
    expect(markdownReadCss).toMatch(/\.markdown-read-prose\s+:not\(pre\)\s*>\s*code\s*\{[\s\S]*overflow-wrap:\s*anywhere\s*;/);
  });

  it('defines a distinct inner content panel with background and edge shadow', () => {
    expect(notesCss).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child,\s*\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child\s*\{/,
    );
    expect(notesCss).toMatch(/background:\s*var\(--notes-editor-panel-bg\)\s*!important\s*;/);
    expect(notesCss).toMatch(/border:\s*1px solid var\(--notes-editor-panel-border\)\s*;/);
    expect(notesCss).toMatch(/box-shadow:\s*var\(--notes-editor-panel-shadow\)\s*;/);
    expect(notesCss).toMatch(/box-sizing:\s*border-box\s*;/);
  });

  it('keeps the content panel visually distinct while focused for editing', () => {
    expect(notesCss).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child:focus-within,\s*\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child:focus-within\s*\{/,
    );
    expect(notesCss).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child:focus-within,\s*\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child:focus-within\s*\{[\s\S]*background:\s*var\(--notes-editor-panel-bg\)\s*!important\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child:focus-within,\s*\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child:focus-within\s*\{[\s\S]*border-color:\s*var\(--notes-editor-panel-focus-border\)\s*;/,
    );
  });

  it('switches the content panel width strategy between narrow and wide modes', () => {
    expect(notesCss).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child\s*\{[\s\S]*width:\s*min\(calc\(100% - 40px\),\s*980px\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='rootContentEditableWrapper'\]\s*>\s*div:first-child\s*\{[\s\S]*width:\s*calc\(100% - 24px\)\s*;/,
    );
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body--narrow\s*>\s*\*\s*\{[\s\S]*max-width:\s*780px\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body--wide\s*>\s*\*\s*\{[\s\S]*max-width:\s*none\s*;/);
  });

  it('keeps blockquotes inside the content panel boundary', () => {
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*box-sizing:\s*border-box\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*width:\s*100%\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*padding:\s*12px 16px\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body--narrow\s*>\s*blockquote\s*\{[\s\S]*max-width:\s*780px\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body--narrow\s*>\s*blockquote\s*\{[\s\S]*margin-left:\s*auto\s*;/);
  });

  it('uses dedicated blockquote tokens instead of blending into the panel background', () => {
    expect(notesCss).toMatch(/--notes-blockquote-bg:\s*color-mix\(/);
    expect(notesCss).toMatch(/--notes-blockquote-border:\s*color-mix\(/);
    expect(notesCss).toMatch(/--notes-blockquote-text:\s*color-mix\(/);
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*border-left:\s*4px solid var\(--notes-blockquote-border\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*background:\s*var\(--notes-blockquote-bg\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*color:\s*var\(--notes-blockquote-text\)\s*;/,
    );
    expect(notesCss).not.toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+blockquote\s*\{[\s\S]*background:\s*var\(--color-bg-elevated\)\s*;/,
    );
  });

  it('renders tables with a visible outline, header layer, and cell dividers', () => {
    expect(notesCss).toMatch(/--notes-table-border:\s*color-mix\(/);
    expect(notesCss).toMatch(/--notes-table-header-bg:\s*color-mix\(/);
    expect(notesCss).toMatch(/--notes-table-cell-bg:\s*color-mix\(/);
    expect(notesCss).toMatch(/--notes-table-header-text:\s*color-mix\(/);
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s*>\s*table\s*\{[\s\S]*border:\s*1px solid var\(--notes-table-border\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s*>\s*table\s*\{[\s\S]*border-collapse:\s*separate\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s*>\s*table\s*\{[\s\S]*border-spacing:\s*0\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s*>\s*table\s*\{[\s\S]*border-radius:\s*14px\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s*>\s*table\s*\{[\s\S]*background:\s*var\(--notes-table-cell-bg\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+th,\s*\.notes-mdxeditor\s+\.notes-editor-content-body\s+td\s*\{[\s\S]*padding:\s*10px 14px\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+th,\s*\.notes-mdxeditor\s+\.notes-editor-content-body\s+td\s*\{[\s\S]*border-right:\s*1px solid var\(--notes-table-border\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+th,\s*\.notes-mdxeditor\s+\.notes-editor-content-body\s+td\s*\{[\s\S]*border-bottom:\s*1px solid var\(--notes-table-border\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+th\s*\{[\s\S]*background:\s*var\(--notes-table-header-bg\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+th\s*\{[\s\S]*color:\s*var\(--notes-table-header-text\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+th\s*\{[\s\S]*font-weight:\s*600\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\s+\.notes-editor-content-body\s+tbody\s+td\s*\{[\s\S]*background:\s*var\(--notes-table-cell-bg\)\s*;/,
    );
  });

  it('keeps the editable root transparent and delegates chrome to the wrapper', () => {
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body\s*\{[\s\S]*background:\s*transparent\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body\s*\{[\s\S]*border:\s*0\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\.notes-editor-content-body\s*\{[\s\S]*padding:\s*0\s*;/);
  });

  it('aligns the placeholder to the same content panel geometry', () => {
    expect(notesCss).toMatch(
      /\.notes-editor-surface--narrow\s+\.notes-mdxeditor\s+\[class\*='placeholder'\]\.notes-editor-content-body,\s*\.notes-editor-surface--wide\s+\.notes-mdxeditor\s+\[class\*='placeholder'\]\.notes-editor-content-body\s*\{/,
    );
    expect(notesCss).toMatch(/pointer-events:\s*none\s*;/);
  });

  it('styles toolbar hover tips as rounded greenhouse bubbles instead of native rectangular titles', () => {
    expect(notesCss).toMatch(/\.notes-toolbar-tooltip\s+\.ant-tooltip-container\s*,/);
    expect(notesCss).toMatch(/\.notes-toolbar-tooltip\s+\.ant-tooltip-container\s*,[\s\S]*background:\s*var\(--notes-editor-tooltip-bg\)\s*!important\s*;/);
    expect(notesCss).toMatch(/\.notes-toolbar-tooltip\s+\.ant-tooltip-container\s*,[\s\S]*border:\s*none\s*!important\s*;/);
    expect(notesCss).toMatch(/\.notes-toolbar-tooltip\s+\.ant-tooltip-container\s*,[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-toolbar-tooltip\s+\.ant-tooltip-container\s*,[\s\S]*box-shadow:\s*none\s*!important\s*;/);
    expect(notesCss).toMatch(/\.notes-toolbar-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*display:\s*none\s*!important\s*;/);
  });

  it('never defines --color-text-main as pure white in the theme snapshot', () => {
    expect(themesCss).not.toMatch(/--color-text-main:\s*#fff/i);
  });

  it('provides greenhouse popup tokens on the body-scoped portal class', () => {
    expect(notesCss).toMatch(/--notes-editor-tooltip-bg:\s*var\(--lm-passive-bubble-bg,\s*#e6f4e2\)\s*;/);
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\.dark-theme\s*\{[\s\S]*--notes-editor-tooltip-bg:\s*var\(--lm-passive-bubble-bg,\s*#e6f4e2\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor-dark-mode\s*\{[\s\S]*--color-bg-popup:\s*color-mix\(in srgb,\s*var\(--color-bg-layout\),\s*#000 14%\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor-dark-mode\s*\{[\s\S]*--color-text-popup:\s*var\(--color-text-main,\s*#F3F4F6\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-mdxeditor-dark-mode\s*\{[\s\S]*--notes-editor-tooltip-bg:\s*var\(--lm-passive-bubble-bg,\s*#e6f4e2\)\s*;/,
    );
    expect(notesCss).not.toMatch(/--notes-editor-tooltip-bg:\s*#000\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor-dark-mode\s+\.mdxeditor-popup-container\s+\[role="tooltip"\]/);
  });

  it('keeps inline code on a dedicated token set', () => {
    expect(notesCss).toMatch(
      /--notes-inline-code-bg:\s*color-mix\(in srgb,\s*var\(--color-bg-layout\),\s*var\(--color-bg-container\) 35%\)\s*;/,
    );
    expect(notesCss).toMatch(/\.mdxeditor-content-editable\s+:not\(pre\)\s*>\s*code/);
    expect(notesCss).toMatch(/\[class\*='_code_'\]/);
    expect(notesCss).toMatch(/box-decoration-break:\s*clone\s*;/);
    expect(notesCss).toMatch(
      /:not\(pre\)\s*>\s*code\s+\[class\*='_code_'\]\s*\{[\s\S]*background:\s*transparent\s*;/,
    );
    expect(notesCss).toMatch(/:not\(pre\)\s*>\s*code\s+\[class\*='_code_'\]\s*\{[\s\S]*border:\s*0\s*;/);
    expect(notesCss).not.toMatch(/span\[class\*="code"\]/);
  });

  it('uses lighter code block shadows to avoid over-weighted floating cards', () => {
    expect(notesCss).toMatch(/--notes-code-block-shadow:\s*0 6px 18px color-mix\(in srgb, #000, transparent 96%\)\s*;/);
    expect(notesCss).toMatch(
      /\.notes-mdxeditor\.dark-theme\s*\{[\s\S]*--notes-code-block-shadow:\s*0 10px 24px color-mix\(in srgb, #000, transparent 78%\)\s*;/,
    );
    expect(notesCss).toMatch(/\[class\*='codeMirrorWrapper'\]\s*\{[\s\S]*box-shadow:\s*var\(--notes-code-block-shadow\)\s*;/);
  });

  it('aligns Notes task list rows with a two-column checklist layout', () => {
    expect(notesCss).toMatch(/ul\.contains-task-list\s*\{/);
    expect(notesCss).toMatch(/grid-template-columns:\s*18px minmax\(0,\s*1fr\)\s*;/);
    expect(notesCss).toMatch(/align-items:\s*start\s*;/);
    expect(notesCss).toMatch(/--notes-task-line-box:\s*28px\s*;/);
    expect(notesCss).toMatch(/--notes-task-checkbox-size:\s*16px\s*;/);
    expect(notesCss).toMatch(/--notes-task-checkbox-optical-offset:\s*3px\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*\{[\s\S]*min-height:\s*var\(--notes-task-line-box\)\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*>\s*div\s*\{[\s\S]*min-width:\s*0\s*;/);
    expect(notesCss).toMatch(/input\[type='checkbox'\]\s*\{[\s\S]*width:\s*var\(--notes-task-checkbox-size\)\s*;/);
    expect(notesCss).toMatch(/input\[type='checkbox'\]\s*\{[\s\S]*height:\s*var\(--notes-task-checkbox-size\)\s*;/);
    expect(notesCss).toMatch(/input\[type='checkbox'\]\s*\{[\s\S]*position:\s*relative\s*;/);
    expect(notesCss).toMatch(/input\[type='checkbox'\]\s*\{[\s\S]*align-self:\s*start\s*;/);
    expect(notesCss).toMatch(
      /input\[type='checkbox'\]\s*\{[\s\S]*top:\s*calc\(\(var\(--notes-task-line-box\)\s*-\s*var\(--notes-task-checkbox-size\)\)\s*\/\s*2\s*\+\s*var\(--notes-task-checkbox-optical-offset\)\)\s*;/,
    );
    expect(notesCss).not.toMatch(/input\[type='checkbox'\]\s*\{[\s\S]*margin-top:\s*6px\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*>\s*p,\s*[\s\S]*\.task-list-item\s*>\s*div\s*>\s*p\s*\{[\s\S]*margin:\s*0\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*>\s*p,\s*[\s\S]*\.task-list-item\s*>\s*div\s*>\s*p\s*\{[\s\S]*line-height:\s*inherit\s*;/);
  });

  it('strengthens the folder drop target visuals in the sidebar', () => {
    expect(notesCss).toMatch(
      /\.notes-tree\s+\.ant-tree-treenode\.notes-drop-folder-node\s*>\s*\.ant-tree-node-content-wrapper\s*\{[\s\S]*background:\s*color-mix\(in srgb,\s*var\(--color-primary\),\s*transparent 90%\)\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-tree\s+\.ant-tree-treenode\.notes-drop-folder-node\s*>\s*\.ant-tree-node-content-wrapper\s*\{[\s\S]*box-shadow:\s*inset 0 0 0 1px color-mix\(in srgb,\s*var\(--color-primary\),\s*transparent 42%\)\s*;/,
    );
    expect(notesCss).toMatch(/transition:\s*background-color 180ms ease,\s*box-shadow 180ms ease,\s*color 180ms ease\s*;/);
    expect(notesCss).toMatch(
      /\.notes-tree\s+\.ant-tree-treenode\.notes-drop-folder-node\s*>\s*\.ant-tree-node-content-wrapper\s+\.notes-tree-node-label,/,
    );
    expect(notesCss).toMatch(/color:\s*var\(--color-primary\)\s*;/);
  });

  it('keeps tree action buttons discoverable on focus and touch devices', () => {
    expect(notesCss).toMatch(/\.notes-tree-action-btn:focus-visible\s*\{[\s\S]*box-shadow:\s*0 0 0 2px/);
    expect(notesCss).toMatch(/@media\s*\(hover:\s*none\)\s*\{[\s\S]*\.notes-tree-action-btn\s*\{[\s\S]*opacity:\s*1\s*;/);
  });

  it('uses pill radii for the primary Notes chrome buttons', () => {
    expect(notesCss).toMatch(/\.notes-topbar-btn\.ant-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-topbar-action\.ant-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-rail-btn\.ant-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-sidebar-info-btn\.ant-btn,\s*[\s\S]*\.notes-sidebar-toggle\.ant-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-workspace-panel-actions\s+\.ant-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-sidebar-import-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-statusbtn\.ant-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree-action-btn\s*\{[\s\S]*border-radius:\s*999px\s*;/);
  });

  it('uses pill radii for the Notes search and toolbar buttons', () => {
    expect(notesCss).toMatch(/\.notes-search-result\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-toolbar-blocktype-button\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-toolbar-select\s+\[data-toolbar-item\]\s*\{[\s\S]*border-radius:\s*999px\s*;/);
    expect(notesCss).toMatch(/\.notes-mdxeditor\s+\[class\*='toolbarRoot'\]\s+button\s*\{[\s\S]*border-radius:\s*999px\s*;/);
  });
});
