import React, { useCallback } from 'react';
import { MemoryCenterModal } from './AIAssistant/MemoryCenterModal';
import { useAIMemoryCenter } from '../pages/AIAssistant/hooks/useAIMemoryCenter';

export interface AppMemoryCenterHostProps {
  open: boolean;
  onClose: () => void;
  onError?: (message: string) => void;
}

/**
 * 全局按需懒挂载的「记忆与画像」弹窗宿主（供设置页 AI 分区原地打开，避免强制跳转到 AI 工作台）。
 */
const AppMemoryCenterHost: React.FC<AppMemoryCenterHostProps> = ({
  open,
  onClose,
  onError,
}) => {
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
