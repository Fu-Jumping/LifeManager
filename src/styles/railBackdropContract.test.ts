import { describe, expect, it } from 'vitest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const readCss = (filePath: string): string => nodeFs.readFileSync(filePath, 'utf8');

const getCssRuleBlock = (cssText: string, selectorRegex: RegExp, label: string): string => {
  const match = cssText.match(selectorRegex);
  expect(match, `${label} 样式规则必须存在`).not.toBeNull();
  return match?.[1] ?? '';
};

describe('全站侧边栏浮层遮罩令牌与无虚化合同', () => {
  it('paper.css 定义浅色与深色调浅后的 --lm-rail-backdrop，且保持 --lm-dialog-backdrop 独立更深', () => {
    const paperCss = readCss('src/styles/paper.css');

    const rootBlock = getCssRuleBlock(paperCss, /:root\s*\{([\s\S]*?)\n\}/, ':root');
    const darkBlock = getCssRuleBlock(
      paperCss,
      /html\[data-color-mode='dark'\],\s*body\[data-color-mode='dark'\]\s*\{([\s\S]*?)\n\}/,
      'dark theme block',
    );

    expect(rootBlock).toContain('--lm-rail-backdrop: rgba(27, 28, 26, 0.12);');
    expect(rootBlock).toContain('--lm-dialog-backdrop: rgba(27, 28, 26, 0.28);');
    expect(darkBlock).toContain('--lm-rail-backdrop: rgba(6, 5, 4, 0.28);');
    expect(darkBlock).toContain('--lm-dialog-backdrop: rgba(6, 5, 4, 0.64);');
  });

  it('7 个页面的侧边栏遮罩统一引用 var(--lm-rail-backdrop)，且不带 backdrop-filter 虚化', () => {
    const rules: Array<{ file: string; label: string; pattern: RegExp }> = [
      {
        file: 'src/pages/AIAssistant/index.css',
        label: '.aiwb-pane-backdrop',
        pattern: /\.aiwb-pane-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/Notes/notes-prototype.css',
        label: '#page-notes .notes-rail-backdrop',
        pattern: /#page-notes\s+\.notes-rail-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/task-manager/TaskManagerScene.css',
        label: '.task-manager-rail-backdrop',
        pattern: /\.task-manager-rail-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/task-manager/TaskManagerScene.css',
        label: '.task-manager-inspector-backdrop (narrow container)',
        pattern: /@container\s+tm-stage\s*\(inline-size\s*<\s*1340px\)[\s\S]*?\.task-manager-inspector-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/Calendar/calendar-prototype.css',
        label: '#page-calendar .cal-rail-backdrop',
        pattern: /#page-calendar\s+\.cal-rail-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/Calendar/calendar-prototype.css',
        label: '#page-calendar .cal-scrim',
        pattern: /#page-calendar\s+\.cal-scrim\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/ProjectCompanion/pc-prototype.css',
        label: '.pc-shell .pc-rail-backdrop',
        pattern: /\.pc-shell\s+\.pc-rail-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/Statistics/stat-prototype.css',
        label: '.stat-shell .stat-rail-backdrop',
        pattern: /\.stat-shell\s+\.stat-rail-backdrop\s*\{([^}]*)\}/,
      },
      {
        file: 'src/pages/focus-timer/focus-prototype.css',
        label: '.focus-rail-backdrop',
        pattern: /\.focus-rail-backdrop\s*\{([^}]*)\}/,
      },
    ];

    for (const rule of rules) {
      const css = readCss(rule.file);
      const block = getCssRuleBlock(css, rule.pattern, rule.label);
      expect(block, `${rule.label} 必须引用 var(--lm-rail-backdrop)`).toContain('var(--lm-rail-backdrop)');
      expect(block, `${rule.label} 禁止使用 backdrop-filter`).not.toMatch(/backdrop-filter/i);
    }

    // 任务管理不应再残留硬编码深色覆写块
    const tmCss = readCss('src/pages/task-manager/TaskManagerScene.css');
    expect(tmCss).not.toContain("html[data-color-mode='dark'] .task-manager-rail-backdrop");
    expect(tmCss).not.toContain("html[data-color-mode='dark'] .task-manager-inspector-backdrop");
  });
});
