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
    expect((confirm as any).cfg).toMatchObject({
      title: '设置默认导出路径',
      content: '您尚未设置默认图片导出路径。设置后，后续导出将自动保存到该文件夹，不再弹出选择框。是否立即设置？',
      okText: '设置路径',
      cancelText: '本次仅导出',
    });
    await (confirm as any).cfg.onOk();
    expect(persist).toHaveBeenCalledWith('C:\\Users\\sky\\Desktop');
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\Users\\sky\\Desktop');
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('success', '设置成功并已导出！');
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
    expect(notify).toHaveBeenCalledWith('success', '已导出到默认路径');
  });

  it('does not report success when saveImage returns an invalid success result', async () => {
    const confirm = vi.fn();
    const selectFolder = vi.fn();
    const persist = vi.fn(async () => {});
    const saveImage = vi.fn(async () => ({ canceled: false }));
    const notify = vi.fn();

    await runExportWithDefaultPath({
      exportPath: 'C:\\Users\\sky\\Desktop',
      confirm,
      selectFolder,
      persistExportPath: persist,
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(notify).not.toHaveBeenCalledWith('success', '已导出到默认路径');
    expect(notify).toHaveBeenCalledWith('error', '导出失败');
  });

  it('falls back to the setup flow when the default path save fails', async () => {
    const destroy = vi.fn();
    const confirm = vi.fn((cfg: any) => {
      (confirm as any).cfg = cfg;
      return { destroy };
    });
    const selectFolder = vi.fn(async () => ({
      canceled: false,
      baseDir: 'C:\\Users\\sky\\Pictures',
      filePaths: ['C:\\Users\\sky\\Pictures\\0.jpg'],
    }));
    const persist = vi.fn(async () => {});
    const saveImage = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true, error: '导出路径不存在，请重新设置后重试' })
      .mockResolvedValueOnce({ canceled: false, filePath: 'C:\\Users\\sky\\Pictures\\x.png' });
    const notify = vi.fn();

    await runExportWithDefaultPath({
      exportPath: 'C:\\Users\\sky\\Desktop',
      confirm,
      selectFolder,
      persistExportPath: persist,
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(notify).toHaveBeenCalledWith('error', '导出路径不存在，请重新设置后重试');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((confirm as any).cfg.content).toContain('默认导出路径当前不可用');

    await (confirm as any).cfg.onOk();
    expect(persist).toHaveBeenCalledWith('C:\\Users\\sky\\Pictures');
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\Users\\sky\\Pictures');
    expect(notify).toHaveBeenCalledWith('success', '设置成功并已导出！');
  });

  it('closes the setup modal quietly when folder selection is canceled', async () => {
    const confirm = vi.fn((cfg: any) => {
      (confirm as any).cfg = cfg;
      return { destroy: vi.fn() };
    });
    const selectFolder = vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null }));
    const persist = vi.fn(async () => {});
    const saveImage = vi.fn(async () => ({ canceled: false, filePath: 'x.png' }));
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

    await expect((confirm as any).cfg.onOk()).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledWith('info', '已取消选择');
    expect(persist).not.toHaveBeenCalled();
    expect(saveImage).not.toHaveBeenCalled();
  });

  it('HLT-14: distinguishes button click on 本次仅导出 (0 args) from Esc/X dismiss (triggerCancel function arg) and resolves awaitConfirm', async () => {
    const destroy = vi.fn();
    let capturedCfg: any;
    const confirm = vi.fn((cfg: any) => {
      capturedCfg = cfg;
      return { destroy };
    });
    const saveImage = vi.fn(async () => ({ canceled: false, filePath: 'C:\\temp\\x.png' }));
    const notify = vi.fn();

    // 1. Esc / close button dismiss: AntD invokes onCancel(() => {}) -> must NOT call saveImage and MUST resolve awaitConfirm
    const dismissPromise = runExportWithDefaultPath({
      exportPath: undefined,
      confirm,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
      awaitConfirm: true,
    });

    expect(capturedCfg.closable).toBe(true);
    expect(capturedCfg.maskClosable).toBe(false);
    expect(capturedCfg.onCancel.length).toBe(0);

    await capturedCfg.onCancel(() => {});
    await expect(dismissPromise).resolves.toBeUndefined();
    expect(saveImage).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();

    // 2. Explicit click on 本次仅导出 button: AntD ActionButton invokes onCancel() with 0 args -> calls saveImage
    const exportOnlyPromise = runExportWithDefaultPath({
      exportPath: undefined,
      confirm,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
      awaitConfirm: true,
    });

    await capturedCfg.onCancel();
    await expect(exportOnlyPromise).resolves.toBeUndefined();
    expect(saveImage).toHaveBeenCalledTimes(1);
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png');
    expect(notify).toHaveBeenCalledWith('success', '导出成功！');
  });
});

