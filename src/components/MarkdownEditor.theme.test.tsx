import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ThemeContext, type ThemeContextType } from '../context/ThemeContext';
import MarkdownEditor from './MarkdownEditor';

vi.mock('./BlockEditor/BlockEditor', () => ({
  default: ({ value }: { value: string }) => <div data-testid="block-editor">{value}</div>,
}));

const createThemeValue = (overrides: Partial<ThemeContextType> = {}): ThemeContextType => ({
  currentTheme: 'emerald',
  resolvedTheme: 'emerald',
  isDarkMode: false,
  userTheme: 'emerald',
  colorModePref: 'light',
  resolvedColorMode: 'light',
  themeAccent: 'emerald',
  themeTimeAuto: false,
  tempColorOverride: null,
  setAppearanceMode: async () => undefined,
  setThemeAccent: async () => undefined,
  setThemeTimeAuto: async () => undefined,
  toggleTempColorMode: async () => ({ mode: 'light', message: '', isTempOverride: false }),
  ...overrides,
});

describe('MarkdownEditor theme binding', () => {
  it('keeps the editor color mode light even when legacy soil theme remains on the document', () => {
    document.documentElement.setAttribute('data-theme', 'soil');

    const { container } = render(
      <MarkdownEditor value="hello" onChange={() => {}} />,
    );

    expect(container.querySelector('.markdown-editor-container')).toHaveAttribute('data-color-mode', 'light');
    expect(container.querySelector('style')).toBeNull();
  });

  it('binds data-color-mode from ThemeContext resolvedColorMode in dark mode', () => {
    const { container } = render(
      <ThemeContext.Provider value={createThemeValue({ isDarkMode: true, resolvedColorMode: 'dark' })}>
        <MarkdownEditor value="hello" onChange={() => {}} />
      </ThemeContext.Provider>,
    );

    expect(container.querySelector('.markdown-editor-container')).toHaveAttribute('data-color-mode', 'dark');
  });
});
