import React, { useCallback, useEffect, useState } from 'react';
import { MemoryCenterModal } from './AIAssistant/MemoryCenterModal';
import { useAIMemoryCenter } from '../pages/AIAssistant/hooks/useAIMemoryCenter';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { readSettingsSnapshot } from '../services/settingsSnapshot';

export interface AppMemoryCenterHostProps {
  open: boolean;
  onClose: () => void;
  dayStartHour?: number;
  onError?: (message: string) => void;
}

/**
 * 全局按需懒挂载的「记忆与画像」弹窗宿主（供设置页 AI 分区原地打开，避免强制跳转到 AI 工作台）。
 */
const AppMemoryCenterHost: React.FC<AppMemoryCenterHostProps> = ({
  open,
  onClose,
  dayStartHour,
  onError,
}) => {
  const [resolvedDayStartHour, setResolvedDayStartHour] = useState<number>(dayStartHour ?? 0);

  useEffect(() => {
    if (typeof dayStartHour === 'number') {
      setResolvedDayStartHour(dayStartHour);
      return undefined;
    }
    if (!open) {
      return undefined;
    }
    let cancelled = false;
    let requestSeq = 0;
    const syncDayStartHour = () => {
      const seq = ++requestSeq;
      void readSettingsSnapshot()
        .then((settings) => {
          if (!cancelled && seq === requestSeq) {
            setResolvedDayStartHour(settings.schedule?.dayStartHour ?? 0);
          }
        })
        .catch(() => {
          // 设置读取失败时保持当前值（默认 0）
        });
    };
    syncDayStartHour();
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string } | undefined>).detail;
      if (!detail?.key || detail.key === 'settings' || detail.key === 'all') {
        syncDayStartHour();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    };
  }, [dayStartHour, open]);

  const handleError = useCallback(
    (msg: string) => {
      onError?.(msg);
    },
    [onError],
  );
  const memoryCenter = useAIMemoryCenter({
    enabled: open,
    active: open,
    onError: handleError,
  });

  return (
    <MemoryCenterModal
      open={open}
      onClose={onClose}
      stackLevel={1}
      dayStartHour={dayStartHour ?? resolvedDayStartHour}
      memorySnapshot={memoryCenter.memorySnapshot}
      memoryLoading={memoryCenter.memoryLoading}
      onRefreshMemory={memoryCenter.refreshMemory}
      onConsolidateMemory={memoryCenter.consolidateMemory}
      consolidatingMemory={memoryCenter.consolidatingMemory}
      onResolveProfileProposal={memoryCenter.resolveProfileProposal}
      onUpsertProfileField={memoryCenter.upsertProfileField}
      onSetProfileLock={memoryCenter.setProfileLock}
      onUpdateMemoryItem={memoryCenter.updateMemoryItem}
      onForgetMemoryItem={memoryCenter.softForgetMemoryItem}
      onRestoreMemoryItem={memoryCenter.restoreMemoryItem}
    />
  );
};

export default AppMemoryCenterHost;
