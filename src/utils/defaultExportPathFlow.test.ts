import { describe, it, expect, vi } from 'vitest';
import { runExportWithDefaultPath } from './defaultExportPathFlow';

describe('runExportWithDefaultPath', () => {
  it('when path missing: confirm -> pick folder(baseDir) -> persist -> export -> close confirm', async () => {
    const destroy = vi.fn();
    const confirm = vi.fn((cfg: any) => {
      (confirm as any).cfg = cfg;
      return { destroy };
    });

    const selectFolder = vi.fn(async () => ({
      canceled: false,
      baseDir: 'C:\\Users\\sky\\Desktop',
      filePaths: ['C:\\Users\\sky\\Desktop\\0.jpg'],
    }));

    const persist = vi.fn(async () => {});
    const saveImage = vi.fn(async () => ({ canceled: false, filePath: 'C:\\Users\\sky\\Desktop\\x.png' }));
    const notify = vi.fn();

    await runExportWithDefaultPath({
      exportPath: undefined,
      confirm,
      selectFolder,
      persistExportPath: persist,
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    await (confirm as any).cfg.onOk();
    expect(persist).toHaveBeenCalledWith('C:\\Users\\sky\\Desktop');
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\Users\\sky\\Desktop');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('when stored path is file: normalize to directory, persist correction, then export', async () => {
    const confirm = vi.fn();
    const selectFolder = vi.fn();
    const persist = vi.fn(async () => {});
    const saveImage = vi.fn(async () => ({ canceled: false, filePath: 'C:\\Users\\sky\\Desktop\\x.png' }));
    const notify = vi.fn();

    await runExportWithDefaultPath({
      exportPath: 'C:\\Users\\sky\\Desktop\\0.jpg',
      confirm,
      selectFolder,
      persistExportPath: persist,
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(persist).toHaveBeenCalledWith('C:\\Users\\sky\\Desktop');
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\Users\\sky\\Desktop');
    expect(confirm).not.toHaveBeenCalled();
  });
});

