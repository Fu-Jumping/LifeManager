import { PaperModal } from '../paper/PaperModal';
import { ProfileAndMemoryPanel } from './ProfileAndMemoryPanel';
import type {
  AgentMemoryCenterSnapshot,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemRestoreRequest,
  MemoryItemUpdateRequest,
  ProfileFieldUpsertRequest,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from '../../types/aiMemory';
import type { ReactNode } from 'react';

export interface MemoryCenterModalProps {
  open: boolean;
  onClose: () => void;
  stackLevel?: 1 | 2;
  memorySnapshot?: AgentMemoryCenterSnapshot | null;
  memoryLoading?: boolean;
  incognito?: boolean;
  dayStartHour?: number;
  legacyMemoryContent?: ReactNode;
  onRefreshMemory?: () => void | Promise<void>;
  onConsolidateMemory?: () => void | Promise<void>;
  consolidatingMemory?: boolean;
  onResolveProfileProposal?: (req: ProfileResolveProposalRequest) => boolean | void | Promise<boolean | void>;
  onUpsertProfileField?: (req: ProfileFieldUpsertRequest) => boolean | void | Promise<boolean | void>;
  onSetProfileLock?: (req: ProfileSetLockRequest) => boolean | void | Promise<boolean | void>;
  onUpdateMemoryItem?: (req: MemoryItemUpdateRequest) => boolean | void | Promise<boolean | void>;
  onForgetMemoryItem?: (req: MemoryItemForgetRequest) => boolean | MemoryForgetResult | void | Promise<boolean | MemoryForgetResult | void>;
  onRestoreMemoryItem?: (req: MemoryItemRestoreRequest) => boolean | void | Promise<boolean | void>;
}

/** 独立「记忆与画像」弹窗：与右侧对话工作台彻底拆分，互不抢占开关与状态。 */
export const MemoryCenterModal = ({
  open,
  onClose,
  stackLevel = 1,
  memorySnapshot,
  memoryLoading,
  incognito,
  dayStartHour,
  legacyMemoryContent,
  onRefreshMemory,
  onConsolidateMemory,
  consolidatingMemory,
  onResolveProfileProposal,
  onUpsertProfileField,
  onSetProfileLock,
  onUpdateMemoryItem,
  onForgetMemoryItem,
  onRestoreMemoryItem,
}: MemoryCenterModalProps) => {
  // 仅当调用方显式提供旧版兜底内容且无 Agent 记忆数据时展示旧版内容；否则始终渲染画像与记忆面板（含内置空态/重试UI）。
  const showLegacyContent = Boolean(legacyMemoryContent)
    && memorySnapshot === undefined
    && !memoryLoading;

  return (
    <PaperModal
      open={open}
      onClose={onClose}
      stackLevel={stackLevel}
      title="记忆与画像"
      kind="detail"
      width={720}
      className="aiwb-memory-modal"
      bodyClassName="aiwb-memory-modal-scroll"
      dataTestId="ai-memory-center-modal"
      destroyOnHidden
    >
      <div className="aiwb-root aiwb-memory-modal-body">
        {!showLegacyContent ? (
          <ProfileAndMemoryPanel
            snapshot={memorySnapshot ?? null}
            loading={memoryLoading}
            incognito={incognito}
            dayStartHour={dayStartHour}
            onRefresh={onRefreshMemory}
            onConsolidate={onConsolidateMemory}
            consolidating={consolidatingMemory}
            onResolveProposal={onResolveProfileProposal}
            onUpsertProfile={onUpsertProfileField}
            onSetProfileLock={onSetProfileLock}
            onUpdateMemory={onUpdateMemoryItem}
            onForgetMemory={onForgetMemoryItem}
            onRestoreMemory={onRestoreMemoryItem}
          />
        ) : (
          legacyMemoryContent
        )}
      </div>
    </PaperModal>
  );
};
