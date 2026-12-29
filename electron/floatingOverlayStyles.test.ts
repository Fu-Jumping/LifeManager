import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const indexCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const paperOverlaysCss = readFileSync(new URL('../src/styles/paper-overlays.css', import.meta.url), 'utf8');
const notesCss = readFileSync(new URL('../src/pages/Notes/notes.css', import.meta.url), 'utf8');

describe('global floating overlay styles', () => {
  it('styles tooltip and explanatory popover overlays with unified paper overlay tokens', () => {
    expect(indexCss).toMatch(/@import\s+['"]\.\/styles\/paper-overlays\.css['"];/);
    expect(paperOverlaysCss).toMatch(/--lm-passive-bubble-bg:\s*var\(--lm-paper-surface\)\s*;/);
    expect(paperOverlaysCss).toMatch(/--lm-passive-bubble-text:\s*var\(--lm-paper-text\)\s*;/);
    expect(paperOverlaysCss).toMatch(/--lm-passive-bubble-radius:\s*var\(--lm-paper-radius-md\)\s*;/);
    expect(paperOverlaysCss).toMatch(
      /\.ant-tooltip\s*\{[\s\S]*--antd-arrow-background-color:\s*var\(--lm-passive-bubble-bg\)\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-tooltip\s*\{[\s\S]*filter:\s*drop-shadow\(var\(--lm-paper-tooltip-drop-shadow\)\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-popover\s+\.ant-popover-container[\s\S]*border-radius:\s*var\(--lm-paper-radius-md\)\s*!important\s*;[\s\S]*background:\s*var\(--lm-paper-surface\)\s*!important\s*;[\s\S]*box-shadow:\s*var\(--lm-paper-shadow-float\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-message\s+\.ant-message-notice-content\s*\{[\s\S]*background:\s*var\(--lm-paper-surface\)\s*!important\s*;/,
    );
  });

  it('keeps popconfirm on a structured paper panel style in both light and dark modes', () => {
    expect(paperOverlaysCss).toMatch(
      /\.ant-popconfirm\s*\{[\s\S]*--antd-arrow-background-color:\s*var\(--lm-paper-surface\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-container\s*\{[\s\S]*border:\s*1px solid var\(--lm-paper-line\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-container\s*\{[\s\S]*border-radius:\s*var\(--lm-paper-radius-md\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-popconfirm\s+\.ant-popover-container\s*\{[\s\S]*box-shadow:\s*var\(--lm-paper-shadow-float\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /html\[data-color-mode='dark'\]\s+\.ant-popconfirm[\s\S]*--antd-arrow-background-color:\s*var\(--lm-paper-surface-elevated\)\s*!important\s*;/,
    );
  });

  it('uses shared arrow backgrounds and inset outline shadows to avoid seam lines', () => {
    expect(paperOverlaysCss).toMatch(
      /--lm-floating-panel-outline-shadow:\s*inset 0 0 0 1px var\(--lm-paper-line\)\s*;/,
    );
    expect(paperOverlaysCss).not.toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-arrow\s*\{[^}]*display:\s*none/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-paper-surface\)\s*!important\s*;[\s\S]*box-shadow:\s*none\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-tooltip\s+\.ant-tooltip-arrow::after\s*\{[\s\S]*box-shadow:\s*none\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /html\[data-color-mode='dark'\]\s+\.ant-tooltip\s*\{[\s\S]*--antd-arrow-background-color:\s*var\(--lm-paper-surface-elevated\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-arrow::before,\s*\.ant-popconfirm\s+\.ant-popover-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-paper-surface\)\s*!important\s*;/,
    );
    expect(paperOverlaysCss).toMatch(
      /html\[data-color-mode='dark'\]\s+\.ant-popover:not\(\.ant-popconfirm\)\s+\.ant-popover-arrow::before,\s*html\[data-color-mode='dark'\]\s+\.ant-popconfirm\s+\.ant-popover-arrow::before,\s*html\[data-color-mode='dark'\]\s+\.ant-tooltip\s+\.ant-tooltip-arrow::before\s*\{[\s\S]*background:\s*var\(--lm-paper-surface-elevated\)\s*!important\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-toolbar-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*filter:\s*none\s*!important\s*;/,
    );
  });
});
