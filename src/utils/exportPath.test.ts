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

  it('HLT-5: preserves Windows drive roots and POSIX root in normalizeExportDir and getSelectedDirFromMediaSelect', () => {
    expect(normalizeExportDir('E:\\')).toBe('E:\\');
    expect(normalizeExportDir('E:/')).toBe('E:\\');
    expect(normalizeExportDir('E:\\\\\\')).toBe('E:\\');
    expect(normalizeExportDir('D:\\')).toBe('D:\\');
    expect(normalizeExportDir('/')).toBe('/');
    expect(normalizeExportDir('///')).toBe('/');
    expect(normalizeExportDir('E:\\foo.png')).toBe('E:\\');
    expect(normalizeExportDir('E:/foo.png')).toBe('E:\\');
    expect(normalizeExportDir('/foo.png')).toBe('/');

    expect(getSelectedDirFromMediaSelect({
      canceled: false,
      baseDir: 'E:\\',
      filePaths: [],
    })).toBe('E:\\');
    expect(getSelectedDirFromMediaSelect({
      canceled: false,
      baseDir: '/',
      filePaths: [],
    })).toBe('/');
  });
});

