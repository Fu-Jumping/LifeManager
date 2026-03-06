import { getSelectedDirFromMediaSelect, normalizeExportDir, type MediaSelectResult } from './exportPath';

export type SaveImageResult = {
  canceled: boolean;
  filePath?: string;
  error?: string;
  normalizedDir?: string;
};

export type ConfirmConfig = {
  title: string;
  content: string;
  okText?: string;
  cancelText?: string;
  onOk?: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
};

export type ConfirmFn = (config: ConfirmConfig) => { destroy: () => void };

export async function runExportWithDefaultPath(opts: {
  exportPath?: string;
  confirm: ConfirmFn;
  selectFolder: () => Promise<MediaSelectResult>;
  persistExportPath: (dir: string) => Promise<void>;
  saveImage: (dataUrl: string, fileName: string, defaultDir?: string) => Promise<SaveImageResult>;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  dataUrl: string;
  fileName: string;
}): Promise<void> {
  const normalized = normalizeExportDir(opts.exportPath);

  if (normalized && normalized !== opts.exportPath) {
    await opts.persistExportPath(normalized);
  }

  if (normalized) {
    const result = await opts.saveImage(opts.dataUrl, opts.fileName, normalized);
    if (result.normalizedDir && result.normalizedDir !== normalized) {
      await opts.persistExportPath(result.normalizedDir);
    }
    if (result.error) {
      opts.notify('error', result.error);
      return;
    }
    if (!result.canceled) {
      opts.notify('success', '已导出到默认路径');
    }
    return;
  }

  let confirmRef: { destroy: () => void } | null = null;

  confirmRef = opts.confirm({
    title: '设置默认导出路径',
    content: '您尚未设置默认图片导出路径。设置后，后续导出将自动保存到该文件夹，不再弹出选择框。是否立即设置？',
    okText: '设置路径',
    cancelText: '本次仅导出',
    onOk: async () => {
      const res = await opts.selectFolder();
      const dir = getSelectedDirFromMediaSelect(res);
      if (!dir) {
        opts.notify('info', '已取消选择');
        throw new Error('exportPathNotSelected');
      }

      await opts.persistExportPath(dir);
      confirmRef?.destroy();
      const result = await opts.saveImage(opts.dataUrl, opts.fileName, dir);
      if (result.normalizedDir && result.normalizedDir !== dir) {
        await opts.persistExportPath(result.normalizedDir);
      }
      if (result.error) {
        opts.notify('error', result.error);
        return;
      }
      if (!result.canceled) {
        opts.notify('success', '设置成功并已导出！');
      }
    },
    onCancel: async () => {
      const result = await opts.saveImage(opts.dataUrl, opts.fileName);
      if (result.error) {
        opts.notify('error', result.error);
        return;
      }
      if (!result.canceled) {
        opts.notify('success', '导出成功！');
      }
    },
  });
}
