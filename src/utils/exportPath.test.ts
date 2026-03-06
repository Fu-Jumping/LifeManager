import { describe, it, expect } from 'vitest';
import { getSelectedDirFromMediaSelect, normalizeExportDir } from './exportPath';

describe('exportPath utils', () => {
  it('normalizes image file path to directory', () => {
    expect(normalizeExportDir('C:\\Users\\sky\\Desktop\\0.jpg')).toBe('C:\\Users\\sky\\Desktop');
  });

  it('keeps directory path unchanged', () => {
    expect(normalizeExportDir('C:\\Users\\sky\\Desktop')).toBe('C:\\Users\\sky\\Desktop');
  });

  it('uses baseDir for folder selection results', () => {
    const res = {
      canceled: false,
      baseDir: 'C:\\Users\\sky\\Desktop',
      filePaths: ['C:\\Users\\sky\\Desktop\\0.jpg'],
    };
    expect(getSelectedDirFromMediaSelect(res)).toBe('C:\\Users\\sky\\Desktop');
  });
});

