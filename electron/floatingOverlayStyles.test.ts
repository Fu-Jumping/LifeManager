import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const indexCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const notesCss = readFileSync(new URL('../src/pages/Notes/notes.css', import.meta.url), 'utf8');

describe('global floating overlay styles', () => {
  it('styles tooltip and explanatory popover overlays as rounded bubbles', () => {
    expect(indexCss).toMatch(/--lm-passive-bubble-bg:\s*var\(--lm-paper-accent-soft\)\s*;/);
    expect(indexCss).toMatch(/--lm-passive-bubble-text:\s*var\(--lm-paper-accent-strong\)\s*;/);
    expect(indexCss).toMatch(/--lm-passive-bubble-radius:\s*14px\s*;/);
    expect(indexCss).toMatch(
      /\.ant-tooltip,\s*\.ant-popover:not\(\.ant-popconfirm\)\s*\{[\s\S]*--antd-arrow-background-color:\s*var\(--lm-passive-bubble-bg\)\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-container\s*\{[\s\S]*border-radius:\s*var\(--lm-passive-bubble-radius\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-inner\s*\{[\s\S]*background:\s*var\(--lm-passive-bubble-surface\)\s*!important\s*;[\s\S]*border-radius:\s*var\(--lm-passive-bubble-radius\)\s*!important\s*;[\s\S]*box-shadow:\s*var\(--lm-passive-bubble-shadow\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-message\s+\.ant-message-notice-content\s*\{[\s\S]*background:\s*var\(--lm-passive-bubble-bg\)\s*!important\s*;/,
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
      /--lm-floating-panel-outline-shadow:\s*inset 0 0 0 1px var\(--lm-floating-panel-border\)\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*display:\s*none\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-tooltip::after\s*\{[\s\S]*background:\s*var\(--lm-passive-bubble-bg\)\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-passive-bubble-surface\)\s*!important\s*;/,
    );
    expect(indexCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-floating-panel-bg\)\s*!important\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-toolbar-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*filter:\s*none\s*!important\s*;/,
    );
  });
});
