import { getSelectedDirFromMediaSelect, normalizeExportDir, type MediaSelectResult } from './exportPath';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';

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

const notifySaveImageResult = ({
  result,
  successMessage,
  notify,
}: {
  result: SaveImageResult;
  successMessage: string;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
}) => {
  if (result.error) {
    notify('error', result.error);
    return false;
  }

  if (result.canceled) {
    return false;
  }

  if (!result.filePath) {
    notify('error', '导出失败');
    return false;
  }

  notify('success', successMessage);
  return true;
};

export async function runExportWithDefaultPath(opts: {
  exportPath?: string;
  confirm: ConfirmFn;
  selectFolder: () => Promise<MediaSelectResult>;
  persistExportPath: (dir: string) => Promise<void>;
  saveImage: (dataUrl: string, fileName: string, defaultDir?: string) => Promise<SaveImageResult>;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  dataUrl: string;
  fileName: string;
  /** 为 true 时等待用户完成确认弹窗中的选路/仅导出动作后再 resolve，避免调用方提前解锁导出锁。 */
  awaitConfirm?: boolean;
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

    if (!result.error) {
      notifySaveImageResult({
        result,
        successMessage: '已导出到默认路径',
        notify: opts.notify,
      });
      return;
    }

    // The default path failed (deleted / unwritable / not a folder). Surface the
    // reason, then fall through to the setup flow so the user can recover without
    // leaving the export flow.
    opts.notify('error', result.error);
  }

  let confirmRef: { destroy: () => void } | null = null;
  let actionTaken = false;
  let resolveConfirm: (() => void) | null = null;
  const confirmDone = opts.awaitConfirm
    ? new Promise<void>((resolve) => {
        resolveConfirm = resolve;
      })
    : null;

  confirmRef = opts.confirm({
    title: '设置默认导出路径',
    content: normalized
      ? '默认导出路径当前不可用，请重新设置，或选择“本次仅导出”临时保存。'
      : '您尚未设置默认图片导出路径。设置后，后续导出将自动保存到该文件夹，不再弹出选择框。是否立即设置？',
    okText: '设置路径',
    cancelText: '本次仅导出',
    onOk: async () => {
      if (actionTaken) return;
      actionTaken = true;
      try {
        const res = await opts.selectFolder();
        const dir = getSelectedDirFromMediaSelect(res);
        if (!dir) {
          opts.notify('info', '已取消选择');
          return;
        }

        await opts.persistExportPath(dir);
        confirmRef?.destroy();
        const result = await opts.saveImage(opts.dataUrl, opts.fileName, dir);
        if (result.normalizedDir && result.normalizedDir !== dir) {
          await opts.persistExportPath(result.normalizedDir);
        }
        notifySaveImageResult({
          result,
          successMessage: '设置成功并已导出！',
          notify: opts.notify,
        });
      } catch (error) {
        confirmRef?.destroy();
        opts.notify('error', toAppUserFriendlyError(error, '导出失败，请稍后重试'));
      } finally {
        resolveConfirm?.();
      }
    },
    onCancel: async () => {
      if (actionTaken) return;
      actionTaken = true;
      try {
        const result = await opts.saveImage(opts.dataUrl, opts.fileName);
        notifySaveImageResult({
          result,
          successMessage: '导出成功！',
          notify: opts.notify,
        });
      } catch (error) {
        confirmRef?.destroy();
        opts.notify('error', toAppUserFriendlyError(error, '导出失败，请稍后重试'));
      } finally {
        resolveConfirm?.();
      }
    },
  });

  if (confirmDone) {
    await confirmDone;
  }
}
