import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const indexCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const notesCss = readFileSync(new URL('../src/pages/Notes/notes.css', import.meta.url), 'utf8');

describe('global floating overlay styles', () => {
  it('styles tooltip and explanatory popover overlays as rounded bubbles', () => {
    expect(indexCss).toMatch(/--lm-floating-bubble-bg:\s*color-mix\(/);
    expect(indexCss).toMatch(/--lm-floating-bubble-radius:\s*18px\s*;/);
    expect(indexCss).toMatch(
      /\.ant-tooltip,\s*\.ant-popover:not\(\.ant-popconfirm\)\s*\{[\s\S]*--antd-arrow-background-color:\s*var\(--lm-floating-bubble-bg\)\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-inner,\s*\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-inner\s*\{[\s\S]*border-radius:\s*var\(--lm-floating-bubble-radius\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-inner,\s*\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-inner\s*\{[\s\S]*box-shadow:\s*var\(--lm-floating-bubble-shadow\),\s*var\(--lm-floating-bubble-outline-shadow\)\s*!important\s*;/,
    );
  });

  it('keeps popconfirm on a structured panel style while matching the shared overlay tokens', () => {
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s*\{[\s\S]*--antd-arrow-background-color:\s*var\(--lm-floating-panel-bg\)\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-inner\s*\{[\s\S]*border:\s*1px solid var\(--lm-floating-panel-border\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-inner\s*\{[\s\S]*border-radius:\s*var\(--lm-floating-panel-radius\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-inner\s*\{[\s\S]*box-shadow:\s*var\(--lm-floating-panel-shadow\),\s*var\(--lm-floating-panel-outline-shadow\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-inner-content\s*\{[\s\S]*padding:\s*14px 16px 16px\s*!important\s*;/,
    );
  });

  it('uses shared arrow backgrounds and inset outline shadows to avoid seam lines', () => {
    expect(indexCss).toMatch(
      /--lm-floating-bubble-outline-shadow:\s*inset 0 0 0 1px var\(--lm-floating-bubble-border\)\s*;/,
    );
    expect(indexCss).toMatch(
      /--lm-floating-panel-outline-shadow:\s*inset 0 0 0 1px var\(--lm-floating-panel-border\)\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-arrow::before,\s*\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-floating-bubble-bg\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-floating-panel-bg\)\s*!important\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-toolbar-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*filter:\s*drop-shadow\(0 0 0 var\(--notes-editor-tooltip-border\)\)\s*;/,
    );
  });
});
