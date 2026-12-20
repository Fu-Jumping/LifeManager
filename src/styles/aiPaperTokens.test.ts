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
    expect(paperCss).toContain('--lm-paper-accent: #2A8851');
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
    expect(overlaysCss).toContain('.ant-drawer .ant-drawer-content');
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

  it('AI 三段纸面工作台包含对称顶栏、去多余竖线、3px 左栏选中条与深色暖炭适配', () => {
    expect(tokenCss).toContain("html[data-color-mode='dark'] .aiwb-root");
    expect(readDeclaration(tokenCss, '--awb-panel-width')).toBe('340px');
    expect(readDeclaration(tokenCss, '--awb-composer-bg')).toBe('var(--lm-paper-surface-subtle)');
    expect(tokenCss).toMatch(/html\[data-color-mode='dark'\] \.aiwb-root\s*\{[\s\S]*?--awb-composer-bg:\s*var\(--lm-paper-surface-elevated\);/);
    expect(aiPageCss).toContain('padding: 10px 20px;');
    expect(aiPageCss).not.toContain('134px');
    expect(aiPageCss).not.toContain('-webkit-app-region: drag;');
    expect(aiPageCss).not.toContain('.aiwb-header__win-inset');
    expect(aiPageCss).toMatch(/\.aiwb-sidebar\s*\{[\s\S]*?border-right:\s*0;/);
    expect(aiPageCss).toMatch(/\.aiwb-workspace__main\s*\{[\s\S]*?border-right:\s*0;/);
    expect(aiPageCss).toMatch(/\.aiwb-sidebar__item::before\s*\{[\s\S]*?width:\s*3px;/);
    expect(aiPageCss).toMatch(/\.aiwb-composer\s*\{[\s\S]*?background:\s*var\(--awb-composer-bg\);/);
    expect(aiPageCss).toContain('.aiwb-resizer');
    expect(aiPageCss).toContain('.aiwb-panel__toggle');
    expect(aiPageCss).toContain('.aiwb-panel__expand');
    expect(aiPageCss).not.toMatch(/\.aiwb-aside\s*\{[\s\S]*?border-left:\s*1px/);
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
    expect(overlaysCss).toContain('.paper-modal-drawer .ant-drawer-section');
    expect(overlaysCss).toContain('--lm-paper-tooltip-drop-shadow:');
    expect(overlaysCss).toContain('.paper-modal-compat--confirm .ant-modal-confirm-body > .lm-ds-icon');
  });
});
