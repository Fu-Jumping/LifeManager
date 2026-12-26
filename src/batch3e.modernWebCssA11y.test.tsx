import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');
const repoRoot = process.cwd();

function collectCssFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectCssFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractCssRuleBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
}

describe('Batch 3E Modern Web, CSS & A11y Regressions (AUD-229, AUD-292, AUD-293, AUD-294, AUD-295, AUD-296)', () => {
  const originalCSS = globalThis.CSS;
  const origScrollHeight = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'scrollHeight',
  );

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    if (originalCSS === undefined) {
      delete (globalThis as { CSS?: typeof CSS }).CSS;
    } else {
      globalThis.CSS = originalCSS;
    }
    if (origScrollHeight) {
      Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', origScrollHeight);
    } else {
      delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).scrollHeight;
    }
  });

  describe('AUD-294: Early color-scheme declaration in index.html & paper.css', () => {
    it('declares <meta name="color-scheme" content="light dark"> in index.html while preserving startup invariants', () => {
      const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
      const headMatch = html.match(/<head>([\s\S]*?)<\/head>/);
      expect(headMatch).not.toBeNull();
      const head = headMatch?.[1] ?? '';

      expect(head).toMatch(/<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/);
      expect(html).toContain('<html lang="zh-CN">');
      expect(html).toContain('<title>LifeManager</title>');
      expect(html).toContain('id="lm-boot-splash"');
      expect(html).toContain('./lm-boot.js');
      expect(head).toContain('http-equiv="Content-Security-Policy"');
    });

    it('declares color-scheme: light in :root and color-scheme: dark in dark mode in paper.css', () => {
      const paperCss = fs.readFileSync(path.join(repoRoot, 'src/styles/paper.css'), 'utf8');
      const rootBlock = extractCssRuleBlock(paperCss, ':root');
      expect(rootBlock).toMatch(/color-scheme:\s*light\s*;/);
      expect(paperCss).toMatch(/html\[data-color-mode='dark'\][\s\S]*?color-scheme:\s*dark\s*;/);
    });
  });

  describe('AUD-229: GPU-composited scaleX for .aiwb-effort-slider__fill', () => {
    it('uses transform: scaleX(...) instead of transitioning layout width and avoids rail overflow clipping', () => {
      const aiCss = fs.readFileSync(
        path.join(repoRoot, 'src/pages/AIAssistant/index.css'),
        'utf8',
      );
      const fillBlock = extractCssRuleBlock(aiCss, '.aiwb-effort-slider__fill');
      const railBlock = extractCssRuleBlock(aiCss, '.aiwb-effort-slider__rail');

      expect(fillBlock).toMatch(/width:\s*100%\s*;/);
      expect(fillBlock).toMatch(/transform-origin:\s*left center\s*;/);
      expect(fillBlock).toMatch(/transform:\s*scaleX\(var\(--effort-progress,\s*0\)\)\s*;/);
      expect(fillBlock).toMatch(/transition:\s*transform\b/);
      expect(fillBlock).not.toMatch(/transition:\s*width\b/);
      expect(railBlock).not.toMatch(/overflow:\s*hidden/);
    });
  });

  describe('AUD-292: Dynamic viewport units (100dvh/100dvw) in interactive views vs intact export hosts', () => {
    it('uses zero 100vh/100vw across interactive CSS files while preserving SummaryExport.css', () => {
      const srcDir = path.join(repoRoot, 'src');
      const exportCssPath = path.normalize(
        path.join(repoRoot, 'src/components/summary-export/SummaryExport.css'),
      );
      const cssFiles = collectCssFiles(srcDir);
      const violations: Array<{ file: string; match: string }> = [];

      for (const file of cssFiles) {
        if (path.normalize(file) === exportCssPath) {
          continue;
        }
        const raw = stripCssComments(fs.readFileSync(file, 'utf8'));
        const matches = raw.match(/\b100v[hw]\b/g);
        if (matches) {
          violations.push({
            file: path.relative(repoRoot, file),
            match: matches.join(', '),
          });
        }
      }

      expect(violations).toEqual([]);

      const notesCss = fs.readFileSync(path.join(repoRoot, 'src/pages/Notes/notes.css'), 'utf8');
      const mdxPopupBlock = extractCssRuleBlock(notesCss, '.mdxeditor-popup-container');
      expect(mdxPopupBlock).toMatch(/width:\s*100dvw\s*!important/);
      expect(mdxPopupBlock).toMatch(/height:\s*0\s*!important/);
    });

    it('uses 100dvh in interactive TSX files and keeps 100vh on export-only hosts', () => {
      const userOptionsContent = fs.readFileSync(
        path.join(repoRoot, 'src/components/UserOptionsModalContent.tsx'),
        'utf8',
      );
      const notesIndex = fs.readFileSync(
        path.join(repoRoot, 'src/pages/Notes/index.tsx'),
        'utf8',
      );
      expect(userOptionsContent).not.toMatch(/\b100v[hw]\b/);
      expect(notesIndex).not.toMatch(/\b100v[hw]\b/);

      const appTsx = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
      expect(appTsx).toContain("height: '100dvh'");
      expect(appTsx).toMatch(/data-export-capture-host="true"[\s\S]*?minHeight:\s*'100vh'/);
      const app100vMatches = appTsx.match(/\b100v[hw]\b/g) ?? [];
      expect(app100vMatches).toEqual(['100vh']);

      const notesExportApp = fs.readFileSync(
        path.join(repoRoot, 'src/pages/Notes/NotesExportApp.tsx'),
        'utf8',
      );
      expect(notesExportApp).toMatch(/className="notes-export-root"[\s\S]*?minHeight:\s*'100vh'/);
    });
  });

  describe('AUD-293: Single scrollbar-hiding source in overlay-scrollbars.css', () => {
    it('contains zero ::-webkit-scrollbar rules outside overlay-scrollbars.css', () => {
      const srcDir = path.join(repoRoot, 'src');
      const overlayCssPath = path.normalize(
        path.join(repoRoot, 'src/styles/overlay-scrollbars.css'),
      );
      const cssFiles = collectCssFiles(srcDir);
      const offendingFiles: string[] = [];

      for (const file of cssFiles) {
        if (path.normalize(file) === overlayCssPath) {
          continue;
        }
        const stripped = stripCssComments(fs.readFileSync(file, 'utf8'));
        if (/::-webkit-scrollbar/.test(stripped)) {
          offendingFiles.push(path.relative(repoRoot, file));
        }
      }

      expect(offendingFiles).toEqual([]);

      const overlayCss = fs.readFileSync(overlayCssPath, 'utf8');
      expect(overlayCss).toContain('@media (forced-colors: none)');
      expect(overlayCss).toContain('@media (forced-colors: active)');
    });
  });

  describe('AUD-295: Minimum 10px font-size floor across src/**/*.css', () => {
    it('has zero font-size declarations smaller than 10px across all CSS files', () => {
      const srcDir = path.join(repoRoot, 'src');
      const cssFiles = collectCssFiles(srcDir);
      const subTenMatches: Array<{ file: string; declaration: string }> = [];

      for (const file of cssFiles) {
        const stripped = stripCssComments(fs.readFileSync(file, 'utf8'));
        const regex = /font-size\s*:\s*([0-9]+(?:\.[0-9]+)?)px/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(stripped)) !== null) {
          const sizePx = Number(match[1]);
          if (sizePx < 10) {
            subTenMatches.push({
              file: path.relative(repoRoot, file),
              declaration: match[0],
            });
          }
        }
      }

      expect(subTenMatches).toEqual([]);
    });
  });

  describe('AUD-296: ComposerBar field-sizing: content & JS fallback branch', () => {
    it('declares field-sizing: content on .aiwb-composer__input', () => {
      const aiCss = fs.readFileSync(
        path.join(repoRoot, 'src/pages/AIAssistant/index.css'),
        'utf8',
      );
      const composerInputBlock = extractCssRuleBlock(aiCss, '.aiwb-composer__input');
      expect(composerInputBlock).toMatch(/field-sizing:\s*content\s*;/);
    });

    it.each([
      { supportsFieldSizing: true, expectedHeight: '', expectScrollHeightRead: false },
      { supportsFieldSizing: false, expectedHeight: '96px', expectScrollHeightRead: true },
    ])(
      'handles CSS.supports("field-sizing", "content") === $supportsFieldSizing',
      async ({ supportsFieldSizing, expectedHeight, expectScrollHeightRead }) => {
        vi.resetModules();
        vi.stubGlobal('CSS', {
          supports: (prop: string, val?: string) =>
            prop === 'field-sizing' && val === 'content' ? supportsFieldSizing : false,
        });

        const scrollHeightSpy = vi.fn(() => 96);
        Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
          configurable: true,
          get: scrollHeightSpy,
        });

        const { ComposerBar } = await import('./components/AIAssistant/ComposerBar');

        render(
          <ComposerBar
            value="测试输入高度"
            model="deepseek-chat"
            modelOptions={[]}
            modelOptionsLoading={false}
            modelOptionsError={null}
            modelOptionsNotConfigured={false}
            reasoningEffort="default"
            toolState={{
              localRecords: true,
              webSearch: false,
              knowledgeBase: false,
              mcp: false,
            }}
            quickPhrases={[]}
            busy={false}
            onChange={() => {}}
            onSend={() => {}}
            onModelChange={() => {}}
            onModelOptionsRefresh={() => {}}
            onReasoningEffortChange={() => {}}
            onToolStateChange={() => {}}
            onQuickPhrase={() => {}}
            onClearContext={() => {}}
          />,
        );

        const textarea = screen.getByLabelText('AI 输入') as HTMLTextAreaElement;
        expect(textarea.style.height).toBe(expectedHeight);
        if (expectScrollHeightRead) {
          expect(scrollHeightSpy).toHaveBeenCalled();
        } else {
          expect(scrollHeightSpy).not.toHaveBeenCalled();
        }
      },
    );
  });
});
