import { describe, expect, it } from 'vitest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const tokenCss = nodeFs.readFileSync('src/styles/ai-workbench-tokens.css', 'utf8');
const paperCss = nodeFs.readFileSync('src/styles/paper.css', 'utf8');
const aiPageCss = nodeFs.readFileSync('src/pages/AIAssistant/index.css', 'utf8');
const dockCss = nodeFs.readFileSync('src/components/AIAssistant/aiAssistantClarificationDock.css', 'utf8');
const richCss = nodeFs.readFileSync('src/components/AIAssistant/chatRichContent.css', 'utf8');
const overlaysCss = nodeFs.readFileSync('src/styles/paper-overlays.css', 'utf8');

const readDeclaration = (source: string, name: string): string => {
  const match = source.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  expect(match, `${name} 必须存在`).not.toBeNull();
  return match?.[1]?.trim() ?? '';
};

describe('AI 工作台纸面令牌合同', () => {
  it('色值全部别名到 --lm-paper-*，不复制颜色字面量', () => {
    const colorTokens = [
      '--awb-bg',
      '--awb-surface',
      '--awb-surface-soft',
      '--awb-composer-bg',
      '--awb-field',
      '--awb-card-soft',
      '--awb-primary',
      '--awb-primary-deep',
      '--awb-primary-strong',
      '--awb-text',
      '--awb-text-body',
      '--awb-text-title',
      '--awb-text-label',
      '--awb-text-muted',
      '--awb-text-faint',
      '--awb-border',
      '--awb-border-strong',
      '--awb-divider',
      '--awb-rail-divider',
      '--awb-danger',
      '--awb-font',
      '--awb-shadow-1',
      '--awb-shadow-2',
      '--awb-radius-workspace',
      '--awb-radius-card',
      '--awb-radius-panel',
      '--awb-radius-btn',
    ];
    for (const token of colorTokens) {
      expect(readDeclaration(tokenCss, token)).toContain('var(--lm-paper-');
    }
    expect(tokenCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('暖白底、白卡、近黑文字与强调色取自纸面真源', () => {
    expect(paperCss).toContain('--lm-paper-bg: #FBF9F6');
    expect(paperCss).toContain('--lm-paper-surface: #FFFFFF');
    expect(paperCss).toContain('--lm-paper-text: #1B1C1A');
    expect(paperCss).toContain('--lm-paper-accent: #247D4A');
    expect(readDeclaration(tokenCss, '--awb-bg')).toBe('var(--lm-paper-bg)');
    expect(readDeclaration(tokenCss, '--awb-surface')).toBe('var(--lm-paper-surface)');
    expect(readDeclaration(tokenCss, '--awb-text')).toBe('var(--lm-paper-text)');
    expect(readDeclaration(tokenCss, '--awb-primary')).toBe('var(--lm-paper-accent)');
  });

  it('圆角、阴影与字体收敛到纸面规格', () => {
    expect(readDeclaration(tokenCss, '--awb-radius-workspace')).toBe('var(--lm-paper-radius-lg)');
    expect(readDeclaration(tokenCss, '--awb-radius-card')).toBe('var(--lm-paper-radius-md)');
    expect(readDeclaration(tokenCss, '--awb-radius-panel')).toBe('var(--lm-paper-radius-md)');
    expect(readDeclaration(tokenCss, '--awb-radius-btn')).toBe('var(--lm-paper-radius-sm)');
    expect(readDeclaration(tokenCss, '--awb-radius-pill')).toBe('9999px');
    expect(readDeclaration(tokenCss, '--awb-shadow-1')).toBe('var(--lm-paper-shadow-card)');
    expect(readDeclaration(tokenCss, '--awb-shadow-2')).toBe('var(--lm-paper-shadow-float)');
    expect(readDeclaration(tokenCss, '--awb-font')).toBe('var(--lm-paper-font)');
  });

  it('纸面浮层兼容层覆盖周复盘同意弹窗与候选卡浮层，且使用 paper-modal 兼容类名', () => {
    expect(overlaysCss).toContain('.paper-modal-root .paper-modal__shell');
    expect(overlaysCss).toContain('.paper-modal-compat.ant-modal .ant-modal-content');
    expect(overlaysCss).toContain('.ant-modal .ant-modal-content');
    expect(overlaysCss).toContain('.ant-drawer .ant-drawer-section');
    expect(overlaysCss).toContain('.paper-modal-drawer.ant-drawer-right .ant-drawer-section');
    // 负向守卫：确认已删除的温室弹窗旧类名不再出现在纸面覆盖层样式中。
    expect(overlaysCss).not.toContain('.greenhouse-modal-root');
    expect(overlaysCss).not.toContain('.greenhouse-modal-compat');
    expect(overlaysCss).not.toContain('.greenhouse-modal-floating-panel');
  });

  it('AI 样式不再保留绿色基底、玻璃和纹理', () => {
    for (const css of [aiPageCss, dockCss, richCss]) {
      expect(css).not.toMatch(/#(?:eaf2e5|f0f6ed|f2f7ef|f7faf5|eef6ec|e8f1e4|d9ebd4|4f7047|527949|9dc08d|5b9745)\b/i);
      expect(css).not.toMatch(/backdrop-filter\s*:/i);
      expect(css).not.toMatch(/url\([^)]*(?:vine|plant|leaf|texture|mist|condensation)/i);
    }
  });

  it('AI 三段纸面工作台包含对称顶栏、去框线层次、3px 左栏选中条与深色暖炭适配', () => {
    expect(tokenCss).toContain("html[data-color-mode='dark'] .aiwb-root");
    expect(readDeclaration(tokenCss, '--awb-panel-width')).toBe('400px');
    expect(readDeclaration(tokenCss, '--awb-composer-bg')).toBe('var(--lm-paper-surface-elevated)');
    expect(tokenCss).toMatch(/html\[data-color-mode='dark'\] \.aiwb-root\s*\{[\s\S]*?--awb-composer-bg:\s*var\(--lm-paper-surface-subtle\);/);
    expect(aiPageCss).toContain('padding: 10px 20px;');
    expect(aiPageCss).not.toContain('134px');
    expect(aiPageCss).not.toContain('-webkit-app-region: drag;');
    expect(aiPageCss).not.toContain('.aiwb-header__win-inset');
    expect(aiPageCss).toMatch(/\.aiwb-sidebar\s*\{[\s\S]*?background:\s*var\(--awb-bg\);[\s\S]*?border-right:\s*0;/);
    expect(aiPageCss).toMatch(/\.aiwb-panel\s*\{[\s\S]*?background:\s*var\(--awb-bg\);/);
    expect(aiPageCss).toMatch(/\.aiwb-workspace__main\s*\{[\s\S]*?border-right:\s*0;/);
    expect(aiPageCss).toMatch(/\.aiwb-sidebar__item\s*\{[\s\S]*?flex-direction:\s*row;/);
    expect(aiPageCss).not.toContain('.aiwb-sidebar__item::before');
    expect(aiPageCss).toMatch(/\.aiwb-composer__menu-anchor\s*\{[\s\S]*?position:\s*relative;/);
    expect(aiPageCss).toMatch(/\.aiwb-effort-slider__control\s*\{[\s\S]*?margin-inline:\s*12\.5%;/);
    expect(aiPageCss).toMatch(/\.aiwb-composer\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*var\(--awb-composer-bg\);/);
    expect(aiPageCss).not.toMatch(/\.aiwb-composer\s+\.aiwb-model-select\s*\{[\s\S]*?position:\s*static;/);
    expect(aiPageCss).toMatch(/\.aiwb-header\s*\{[\s\S]*?border-bottom:\s*1px solid var\(--awb-divider\);/);
    expect(aiPageCss).toMatch(/\.aiwb-top-action\s*\{[\s\S]*?border:\s*0;/);
    expect(aiPageCss).toMatch(/\.aiwb-round-tool\s*\{[\s\S]*?border:\s*0;/);
    expect(aiPageCss).toMatch(/\.aiwb-chip-model\s*\{[\s\S]*?border:\s*0;/);
    expect(aiPageCss).toContain('.aiwb-effort-slider');
    expect(aiPageCss).toContain('.aiwb-seg-indicator');
    expect(aiPageCss).toContain('.aiwb-resizer');
    expect(aiPageCss).toContain('.aiwb-dot-matrix');
    expect(aiPageCss).toContain('.aiwb-mode-chip');
    expect(aiPageCss).toContain('.aiwb-msg__mode-badge');
    expect(aiPageCss).toContain('.aiwb-composer-menu--slash');
    expect(aiPageCss).not.toContain('.aiwb-panel__toggle');
    expect(aiPageCss).not.toContain('.aiwb-panel__back');
    expect(aiPageCss).not.toContain('.aiwb-avatar--assistant');
    expect(aiPageCss).not.toContain('awb-avatar-breathe');
    expect(aiPageCss).not.toContain('.aiwb-sidebar-toggle[aria-expanded="true"]');
    expect(aiPageCss).not.toContain('.aiwb-top-action[aria-expanded="true"]');
    expect(aiPageCss).toMatch(/\.aiwb-memory-panel[\s\S]*?box-sizing:\s*border-box;/);
    expect(aiPageCss).toContain('.aiwb-mem-tabs');
    expect(aiPageCss).toContain('.aiwb-mem-select-chevron');
    expect(aiPageCss).toContain('.aiwb-mem-seg');
    expect(aiPageCss).not.toMatch(/\.aiwb-aside\s*\{[^}]*?border-left:\s*1px/);
    expect(aiPageCss).toContain('var(--awb-rail-selected-bg)');
    expect(aiPageCss).toContain("html[data-color-mode='dark']");
  });

  it('Wave 1 令牌与浮层合同：暗色 html/body/后代主题选择器、非 inset 气泡投影、AntD 6 drawer section 与纸面全局加载', () => {
    const figmaTokensCss = nodeFs.readFileSync('src/styles/figma-tokens.css', 'utf8');
    const indexCss = nodeFs.readFileSync('src/index.css', 'utf8');

    expect(paperCss).toMatch(/html\[data-color-mode='dark'\],\s*body\[data-color-mode='dark'\]/);
    for (const themeName of ['sunrise', 'sunset', 'mist', 'sky', 'soil']) {
      expect(paperCss).toContain(`html[data-color-mode='dark'][data-theme='${themeName}'],`);
      expect(paperCss).toContain(`body[data-color-mode='dark'][data-theme='${themeName}'],`);
      expect(paperCss).toContain(`html[data-color-mode='dark'] [data-theme='${themeName}']`);
    }
    expect(figmaTokensCss).toMatch(/html\[data-color-mode='dark'\],\s*body\[data-color-mode='dark'\]/);
    expect(figmaTokensCss).toContain('--lm-ds-warning-on-base:');
    expect(figmaTokensCss).toContain('--lm-ds-error-on-base:');
    expect(indexCss).toContain("@import './styles/paper-prototype-shared.css';");
    const sharedProtoCss = nodeFs.readFileSync('src/styles/paper-prototype-shared.css', 'utf8');
    const shellCss = nodeFs.readFileSync('src/styles/shell.css', 'utf8');
    const taskManagerCss = nodeFs.readFileSync('src/pages/task-manager/TaskManagerScene.css', 'utf8');
    const pcProtoCss = nodeFs.readFileSync('src/pages/ProjectCompanion/pc-prototype.css', 'utf8');
    const focusProtoCss = nodeFs.readFileSync('src/pages/focus-timer/focus-prototype.css', 'utf8');
    const notesProtoCss = nodeFs.readFileSync('src/pages/Notes/notes-prototype.css', 'utf8');
    const calendarProtoCss = nodeFs.readFileSync('src/pages/Calendar/calendar-prototype.css', 'utf8');
    expect(sharedProtoCss).not.toContain('.sidebar-toggle[data-side="left"] .i');
    expect(sharedProtoCss).toMatch(/\.sidebar-toggle\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(shellCss).toMatch(/\.lm-sidebar-collapse-button\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(taskManagerCss).not.toContain('.task-manager-toolbar__rail-toggle--active');
    expect(taskManagerCss).toMatch(/\.task-manager-toolbar__rail-toggle\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(taskManagerCss).toMatch(/\.task-manager-inspector__close-btn\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(pcProtoCss).toMatch(/\.pc-shell \.pc-topbar__toggle\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(focusProtoCss).toMatch(/\.focus-topbar__toggle\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(notesProtoCss).not.toContain('#page-notes .notes-rail-toggle[aria-expanded="true"]');
    expect(notesProtoCss).toMatch(/#page-notes \.notes-head-icon-btn\s*\{[\s\S]*?border:\s*0;/);
    expect(calendarProtoCss).toMatch(/#page-calendar \.cal-icon-btn\s*\{[\s\S]*?border:\s*0;/);
    expect(overlaysCss).toContain('.paper-modal-drawer .ant-drawer-section');
    expect(overlaysCss).toContain('--lm-paper-tooltip-drop-shadow:');
    expect(overlaysCss).toContain('.paper-modal-compat--confirm .ant-modal-confirm-body > .lm-ds-icon');
  });

  it('2027-01-02 AI 前端打磨合同：输入框底部微弱发光、顶栏三列居中 Grid、折叠过程零余隙、移除常驻角标与顶栏查阅弹窗样式', () => {
    expect(tokenCss).toContain('--awb-composer-focus-glow:');
    expect(aiPageCss).toMatch(/\.aiwb-composer:focus-within\s*\{[^}]*var\(--awb-composer-focus-glow\)/s);
    expect(aiPageCss).not.toMatch(/\.aiwb-composer:focus-within\s*\{[^}]*var\(--awb-focus-ring\)/s);
    expect(aiPageCss).toMatch(
      /\.aiwb-header\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(max-content,\s*1fr\)\s+minmax\(0,\s*auto\)\s+minmax\(max-content,\s*1fr\);/s,
    );
    expect(aiPageCss).toMatch(
      /\.aiwb-header__title\s*\{[^}]*grid-column:\s*2;[^}]*justify-self:\s*center;/s,
    );
    expect(aiPageCss).toMatch(/\.aiwb-trace\s*\{[^}]*row-gap:\s*0;/s);
    expect(aiPageCss).toMatch(/\.aiwb-trace__reveal:not\(\[data-open\]\)\s+\.aiwb-trace__steps\s*\{[^}]*padding-top:\s*0;[^}]*padding-bottom:\s*0;/s);
    expect(aiPageCss).not.toContain('.aiwb-sidebar__kbd');
    expect(aiPageCss).not.toContain('.aiwb-ctx-pop');
    expect(aiPageCss).toContain('.aiwb-inspector-ctx-list');
  });

  it('2027-01-02 第二轮打磨合同：发光层置顶、圆形悬浮按钮、细线置顶图标、搜索去硬描边与原生叉号及全站输入框聚焦清理', () => {
    const dsCss = nodeFs.readFileSync('src/components/design-system/design-system.css', 'utf8');
    const healthCss = nodeFs.readFileSync('src/pages/HealthRecord/health-prototype.css', 'utf8');
    const pcCss = nodeFs.readFileSync('src/pages/ProjectCompanion/pc-prototype.css', 'utf8');
    const weeklyCss = nodeFs.readFileSync('src/components/reflection-letter/WeeklyReflectionScene.css', 'utf8');
    const iconsSource = nodeFs.readFileSync('src/components/AIAssistant/aiWorkbenchIcons.tsx', 'utf8');
    const sidebarSource = nodeFs.readFileSync('src/components/AIAssistant/ConversationSidebar.tsx', 'utf8');

    // 发光层排在投影首位（避免深色模式黑影盖住底部发光）
    expect(aiPageCss).toMatch(/\.aiwb-composer:focus-within\s*\{\s*box-shadow:\s*var\(--awb-composer-focus-glow\),/s);
    expect(aiPageCss).toMatch(/html\[data-color-mode='dark'\]\s+\.aiwb-composer:focus-within\s*\{\s*box-shadow:\s*var\(--awb-composer-focus-glow\),/s);

    // 会话列表悬浮操作钮：圆形底色 + 非透明 hover（浅/深双态）
    expect(aiPageCss).toMatch(/\.aiwb-sidebar__action-btn\s*\{[^}]*border-radius:\s*9999px;/s);
    expect(aiPageCss).toMatch(/\.aiwb-sidebar__action-btn--pin\[data-pinned="true"\]:not\(:disabled\):hover\s*\{[^}]*background:\s*color-mix\(/s);
    expect(aiPageCss).toMatch(/\.aiwb-sidebar__action-btn--delete:not\(:disabled\):hover\s*\{[^}]*background:\s*color-mix\(/s);
    expect(aiPageCss).toMatch(/html\[data-color-mode='dark'\]\s+\.aiwb-sidebar__action-btn--delete:not\(:disabled\):hover\s*\{[^}]*background:\s*color-mix\(/s);

    // 搜索框去硬描边与原生搜索清空 ×（含 DSInput 公共保护）
    expect(aiPageCss).toMatch(/\.aiwb-sidebar__search input:focus,\s*\.aiwb-sidebar__search input:focus-visible\s*\{\s*outline:\s*none;\s*\}/s);
    expect(aiPageCss).toContain('.aiwb-sidebar__search input::-webkit-search-cancel-button');
    expect(dsCss).toContain('.lm-ds-input-el::-webkit-search-cancel-button');

    // 全站输入框硬聚焦框清理
    expect(dockCss).not.toMatch(/\.aiwb-dock\s+(?:input|textarea):focus-visible/);
    expect(healthCss).toContain(".health-shell input:where([type='checkbox'], [type='radio'], [type='range']):focus-visible");
    expect(healthCss).not.toMatch(/\.health-shell input:focus-visible\s*\{/);
    expect(pcCss).not.toMatch(/\.pc-shell\s+\.pc-note-bar__field:focus-within[^{]*\{[^}]*outline:\s*2px solid/s);
    expect(weeklyCss).not.toMatch(/\.weekly-reflection-action-input:focus\s*\{[^}]*outline:\s*2px solid/s);

    // PinIcon / PinOffIcon 线条收细至与 Figma 6/96 对齐，且调用方不再覆写粗线
    const pinDefaultMatch = iconsSource.match(/export const PinIcon[\s\S]*?strokeWidth\s*=\s*([0-9.]+)/);
    const pinOffDefaultMatch = iconsSource.match(/export const PinOffIcon[\s\S]*?strokeWidth\s*=\s*([0-9.]+)/);
    expect(Number(pinDefaultMatch?.[1] ?? 99)).toBeLessThanOrEqual(1.2);
    expect(Number(pinOffDefaultMatch?.[1] ?? 99)).toBeLessThanOrEqual(1.2);
    expect(sidebarSource).not.toMatch(/<Pin(?:Off)?Icon[^>]*strokeWidth=\{(?:1\.9|2)\}/);
  });
});
