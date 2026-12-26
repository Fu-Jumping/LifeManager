import { getSelectedDirFromMediaSelect, normalizeExportDir, type MediaSelectResult } from './exportPath';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';

export type SaveImageResult = {
  canceled: boolean;
  success?: boolean;
  filePath?: string;
  error?: string;
  errorCode?: string;
  errorMessage?: string;
  normalizedDir?: string;
};

export type ConfirmConfig = {
  title: string;
  content: string;
  okText?: string;
  cancelText?: string;
  cancelButtonProps?: { onClick?: () => void | Promise<void> };
  closable?: boolean;
  keyboard?: boolean;
  maskClosable?: boolean;
  onOk?: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
  afterClose?: () => void;
};

export type ConfirmFn = (config: ConfirmConfig) => { destroy: () => void };

const RECOVERABLE_PATH_ERROR_CODES = new Set([
  'INVALID_EXPORT_DIR',
  'STAT_FAILED',
  'ENOTDIR',
  'ENOENT',
  'EACCES',
  'EPERM',
  'EROFS',
  'ENOSPC',
  'ENAMETOOLONG',
]);

const resolveSaveImageErrorMessage = (result: SaveImageResult): string | undefined => {
  if (result.error) {
    return result.error;
  }
  if (result.errorMessage) {
    return result.errorMessage;
  }
  if (result.success === false) {
    return '默认导出路径当前不可用，请重新设置后重试';
  }
  return undefined;
};

const notifySaveImageResult = ({
  result,
  successMessage,
  notify,
}: {
  result: SaveImageResult;
  successMessage: string;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
}) => {
  const errorMessage = resolveSaveImageErrorMessage(result);
  if (errorMessage) {
    notify('error', errorMessage);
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
  const normalized = normalizeExportDir(opts.exportPath, { treatAsDirectory: true });

  if (normalized && normalized !== opts.exportPath) {
    try {
      await opts.persistExportPath(normalized);
    } catch (error) {
      console.warn('Failed to persist normalized export path:', error);
    }
  }

  if (normalized) {
    let result: SaveImageResult;
    try {
      result = await opts.saveImage(opts.dataUrl, opts.fileName, normalized);
    } catch (error) {
      result = {
        canceled: true,
        success: false,
        error: toAppUserFriendlyError(error, '默认导出路径当前不可用，请重新设置后重试'),
      };
    }

    if (result.normalizedDir && result.normalizedDir !== normalized) {
      try {
        await opts.persistExportPath(result.normalizedDir);
      } catch (error) {
        console.warn('Failed to persist normalized dir returned from saveImage:', error);
      }
    }

    const errorMessage = resolveSaveImageErrorMessage(result);
    if (!errorMessage) {
      notifySaveImageResult({
        result,
        successMessage: '已导出到默认路径',
        notify: opts.notify,
      });
      return;
    }

    // The default path failed. Surface the reason, and only enter directory re-setup for
    // recoverable filesystem/path errors (or legacy/IPC failures without an errorCode).
    opts.notify('error', errorMessage);
    if (result.errorCode && !RECOVERABLE_PATH_ERROR_CODES.has(result.errorCode)) {
      return;
    }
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
    closable: true,
    keyboard: true,
    maskClosable: false,
    afterClose: () => {
      resolveConfirm?.();
    },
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

        confirmRef?.destroy();
        const result = await opts.saveImage(opts.dataUrl, opts.fileName, dir);
        const saved = notifySaveImageResult({
          result,
          successMessage: '设置成功并已导出！',
          notify: opts.notify,
        });
        if (saved) {
          const dirToPersist =
            result.normalizedDir && result.normalizedDir !== dir ? result.normalizedDir : dir;
          try {
            await opts.persistExportPath(dirToPersist);
          } catch (persistError) {
            console.warn('Failed to persist export path after saveImage succeeded:', persistError);
            opts.notify('info', '图片已导出，但保存默认导出路径失败，可在设置中重新配置');
          }
        }
      } catch (error) {
        confirmRef?.destroy();
        opts.notify('error', toAppUserFriendlyError(error, '导出失败，请稍后重试'));
      } finally {
        resolveConfirm?.();
      }
    },
    cancelButtonProps: {
      onClick: async () => {
        if (actionTaken) return;
        actionTaken = true;
        confirmRef?.destroy();
        try {
          const result = await opts.saveImage(opts.dataUrl, opts.fileName);
          notifySaveImageResult({
            result,
            successMessage: '导出成功！',
            notify: opts.notify,
          });
        } catch (error) {
          opts.notify('error', toAppUserFriendlyError(error, '导出失败，请稍后重试'));
        } finally {
          resolveConfirm?.();
        }
      },
    },
    onCancel: () => {
      if (actionTaken) return;
      actionTaken = true;
      resolveConfirm?.();
    },
  });

  if (confirmDone) {
    await confirmDone;
  }
}
