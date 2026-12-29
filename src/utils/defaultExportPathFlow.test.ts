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

    const callOrder: string[] = [];
    const persist = vi.fn(async () => {
      callOrder.push('persist');
    });
    const saveImage = vi.fn(async () => {
      callOrder.push('saveImage');
      return { canceled: false, filePath: 'C:\\Users\\sky\\Desktop\\x.png' };
    });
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
    expect(callOrder).toEqual(['saveImage', 'persist']);
    expect(persist).toHaveBeenCalledWith('C:\\Users\\sky\\Desktop');
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\Users\\sky\\Desktop');
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('success', '设置成功并已导出！');
  });

  it('AUD-092: does NOT persist selected folder when saveImage fails inside setup onOk', async () => {
    const confirm = vi.fn((cfg: any) => {
      (confirm as any).cfg = cfg;
      return { destroy: vi.fn() };
    });
    const selectFolder = vi.fn(async () => ({
      canceled: false,
      baseDir: 'C:\\ReadOnly\\Folder',
      filePaths: [],
    }));
    const persist = vi.fn(async () => {});
    const saveImage = vi.fn(async () => ({
      canceled: true,
      success: false,
      errorCode: 'EACCES',
      errorMessage: '导出路径不可写，请重新设置后重试',
    }));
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

    await (confirm as any).cfg.onOk();
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\ReadOnly\\Folder');
    expect(persist).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('error', '导出路径不可写，请重新设置后重试');
  });

  it('AUD-092: preserves .png-suffixed export directory without truncating and normalizes bare drive / trailing slash', async () => {
    const confirm = vi.fn();
    const selectFolder = vi.fn();
    const persist = vi.fn(async () => {});
    const saveImage = vi.fn(async () => ({ canceled: false, filePath: 'C:\\Users\\sky\\Desktop\\exports.png\\x.png' }));
    const notify = vi.fn();

    await runExportWithDefaultPath({
      exportPath: 'C:\\Users\\sky\\Desktop\\exports.png',
      confirm,
      selectFolder,
      persistExportPath: persist,
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(persist).not.toHaveBeenCalled();
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'C:\\Users\\sky\\Desktop\\exports.png');
    expect(confirm).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('success', '已导出到默认路径');

    // Bare drive D: normalizes to D:\ and persists correction
    const persistDrive = vi.fn(async () => {});
    const saveDrive = vi.fn(async () => ({ canceled: false, filePath: 'D:\\x.png' }));
    await runExportWithDefaultPath({
      exportPath: 'D:',
      confirm,
      selectFolder,
      persistExportPath: persistDrive,
      saveImage: saveDrive,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });
    expect(persistDrive).toHaveBeenCalledWith('D:\\');
    expect(saveDrive).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png', 'D:\\');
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

  it('HLT-14 / AUD-092: executes export-once via cancelButtonProps.onClick while onCancel (Esc/X) strictly aborts without saving', async () => {
    const destroy = vi.fn();
    let capturedCfg: any;
    const confirm = vi.fn((cfg: any) => {
      capturedCfg = cfg;
      return { destroy };
    });
    const saveImage = vi.fn(async () => ({ canceled: false, filePath: 'C:\\temp\\x.png' }));
    const notify = vi.fn();

    // 1. Esc / close button dismiss: AntD invokes onCancel -> must NOT call saveImage and MUST resolve awaitConfirm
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
    expect(typeof capturedCfg.cancelButtonProps?.onClick).toBe('function');

    await capturedCfg.onCancel();
    await expect(dismissPromise).resolves.toBeUndefined();
    expect(saveImage).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();

    // 2. Explicit click on 本次仅导出 button: invokes cancelButtonProps.onClick -> calls saveImage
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

    await capturedCfg.cancelButtonProps.onClick();
    await expect(exportOnlyPromise).resolves.toBeUndefined();
    expect(saveImage).toHaveBeenCalledTimes(1);
    expect(saveImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'x.png');
    expect(notify).toHaveBeenCalledWith('success', '导出成功！');
  });

  it('T04-03: triggers path-recovery modal when saveImage rejects or returns { success: false, errorCode, errorMessage }', async () => {
    const destroy = vi.fn();
    let capturedCfg: any;
    const confirm = vi.fn((cfg: any) => {
      capturedCfg = cfg;
      return { destroy };
    });
    const notify = vi.fn();
    const saveImageRejecting = vi
      .fn()
      .mockRejectedValueOnce(new Error('EACCES: permission denied'))
      .mockResolvedValueOnce({ canceled: false, filePath: 'D:\\Temp\\x.png' });

    await runExportWithDefaultPath({
      exportPath: 'C:\\Program Files\\Protected',
      confirm,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage: saveImageRejecting,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(notify).toHaveBeenCalledWith('error', '没有权限访问该位置，请检查文件夹权限后重试。');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(capturedCfg.okText).toBe('设置路径');
    expect(capturedCfg.cancelText).toBe('本次仅导出');

    await capturedCfg.cancelButtonProps.onClick();
    expect(saveImageRejecting).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith('success', '导出成功！');

    // Structured errorMessage / success: false without legacy error field also opens recovery modal
    const confirm2 = vi.fn(() => ({ destroy: vi.fn() }));
    const notify2 = vi.fn();
    await runExportWithDefaultPath({
      exportPath: 'C:\\Program Files\\Protected',
      confirm: confirm2,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage: vi.fn(async () => ({
        canceled: true,
        success: false,
        errorCode: 'EPERM',
        errorMessage: '导出路径没有写入权限，请重新设置后重试',
      })),
      notify: notify2,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });

    expect(notify2).toHaveBeenCalledWith('error', '导出路径没有写入权限，请重新设置后重试');
    expect(confirm2).toHaveBeenCalledTimes(1);
  });

  it('RC-02: afterClose triggered by HookModal.destroy() does not prematurely resolve awaitConfirm before saveImage finishes', async () => {
    let capturedCfg: any;
    const confirm = vi.fn((cfg: any) => {
      capturedCfg = cfg;
      return {
        destroy: vi.fn(() => {
          // Simulate AntD v6 HookModal.destroy() triggering afterClose while saveImage is still pending
          cfg.afterClose?.();
        }),
      };
    });

    let resolveSave!: (val: any) => void;
    const saveImage = vi.fn(
      () =>
        new Promise<any>((res) => {
          resolveSave = res;
        }),
    );
    const notify = vi.fn();

    let flowResolved = false;
    const flowPromise = runExportWithDefaultPath({
      exportPath: undefined,
      confirm,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage,
      notify,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
      awaitConfirm: true,
    }).then(() => {
      flowResolved = true;
    });

    // Click 本次仅导出 -> destroy() fires afterClose() immediately, but saveImage is still open!
    const clickPromise = capturedCfg.cancelButtonProps.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect(saveImage).toHaveBeenCalledTimes(1);
    expect(flowResolved).toBe(false);

    resolveSave({ canceled: false, filePath: 'C:\\Temp\\x.png' });
    await clickPromise;
    await flowPromise;
    expect(flowResolved).toBe(true);
    expect(notify).toHaveBeenCalledWith('success', '导出成功！');

    // Same guarantee for onOk (设置路径): destroy() fires afterClose() before saveImage & persist finish
    let resolveOkSave!: (val: any) => void;
    const okSaveImage = vi.fn(
      () =>
        new Promise<any>((res) => {
          resolveOkSave = res;
        }),
    );
    const persist = vi.fn(async () => {});
    let okFlowResolved = false;
    const okFlowPromise = runExportWithDefaultPath({
      exportPath: undefined,
      confirm,
      selectFolder: vi.fn(async () => ({ canceled: false, baseDir: 'D:\\Exports', filePaths: [] })),
      persistExportPath: persist,
      saveImage: okSaveImage,
      notify: vi.fn(),
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'y.png',
      awaitConfirm: true,
    }).then(() => {
      okFlowResolved = true;
    });

    const okClickPromise = capturedCfg.onOk();
    await Promise.resolve();
    await Promise.resolve();
    expect(okSaveImage).toHaveBeenCalledTimes(1);
    expect(okFlowResolved).toBe(false);

    resolveOkSave({ canceled: false, filePath: 'D:\\Exports\\y.png' });
    await okClickPromise;
    await okFlowPromise;
    expect(okFlowResolved).toBe(true);
    expect(persist).toHaveBeenCalledWith('D:\\Exports');
  });

  it('RC-07: prompts recovery for EIO/EBUSY/UNKNOWN/EINVAL/ENODEV/ENXIO and never prompts for PAYLOAD_TOO_LARGE, FOCUS_LOCKED, or unknown thrown errors', async () => {
    for (const code of ['EIO', 'EBUSY', 'UNKNOWN', 'EINVAL', 'ENODEV', 'ENXIO']) {
      const confirm = vi.fn(() => ({ destroy: vi.fn() }));
      const notify = vi.fn();
      await runExportWithDefaultPath({
        exportPath: 'E:\\USBDrive\\Exports',
        confirm,
        selectFolder: vi.fn(),
        persistExportPath: vi.fn(async () => {}),
        saveImage: vi.fn(async () => ({
          canceled: true,
          success: false,
          errorCode: code,
          errorMessage: `磁盘异常 (${code})`,
        })),
        notify,
        dataUrl: 'data:image/png;base64,AAAA',
        fileName: 'x.png',
      });
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('error', `磁盘异常 (${code})`);
    }

    for (const nonPathCode of ['PAYLOAD_TOO_LARGE', 'FOCUS_LOCKED']) {
      const confirm = vi.fn(() => ({ destroy: vi.fn() }));
      const notify = vi.fn();
      await runExportWithDefaultPath({
        exportPath: 'C:\\Exports',
        confirm,
        selectFolder: vi.fn(),
        persistExportPath: vi.fn(async () => {}),
        saveImage: vi.fn(async () => ({
          canceled: true,
          success: false,
          errorCode: nonPathCode,
          errorMessage: `非路径限制 (${nonPathCode})`,
        })),
        notify,
        dataUrl: 'data:image/png;base64,AAAA',
        fileName: 'x.png',
      });
      expect(confirm).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith('error', `非路径限制 (${nonPathCode})`);
    }

    // Unknown thrown exception must NOT mistakenly trigger directory reset modal
    const confirmUnknown = vi.fn(() => ({ destroy: vi.fn() }));
    const notifyUnknown = vi.fn();
    await runExportWithDefaultPath({
      exportPath: 'C:\\Exports',
      confirm: confirmUnknown,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage: vi.fn(async () => {
        throw new Error('unexpected IPC transport failure');
      }),
      notify: notifyUnknown,
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
    });
    expect(confirmUnknown).not.toHaveBeenCalled();
    expect(notifyUnknown).toHaveBeenCalledWith('error', expect.any(String));
  });

  it('RC-05: supports abortSignal and onConfirmRef cleanup to destroy open confirm modal on unmount', async () => {
    const destroy = vi.fn();
    const confirm = vi.fn(() => ({ destroy }));
    const refEvents: Array<(() => void) | null> = [];
    const controller = new AbortController();

    const flowPromise = runExportWithDefaultPath({
      exportPath: undefined,
      confirm,
      selectFolder: vi.fn(),
      persistExportPath: vi.fn(async () => {}),
      saveImage: vi.fn(),
      notify: vi.fn(),
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'x.png',
      awaitConfirm: true,
      abortSignal: controller.signal,
      onConfirmRef: (fn) => refEvents.push(fn),
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(typeof refEvents[0]).toBe('function');

    controller.abort();
    await expect(flowPromise).resolves.toBeUndefined();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(refEvents[refEvents.length - 1]).toBeNull();
  });
});

