import { PaperModal } from '../paper/PaperModal';
import { ProfileAndMemoryPanel } from './ProfileAndMemoryPanel';
import type {
  AgentMemoryCenterSnapshot,
  MemoryItemForgetRequest,
  MemoryItemUpdateRequest,
  ProfileFieldUpsertRequest,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from '../../types/aiMemory';
import type { ReactNode } from 'react';

export interface MemoryCenterModalProps {
  open: boolean;
  onClose: () => void;
  memorySnapshot?: AgentMemoryCenterSnapshot | null;
  memoryLoading?: boolean;
  incognito?: boolean;
  legacyMemoryContent?: ReactNode;
  onRefreshMemory?: () => void | Promise<void>;
  onConsolidateMemory?: () => void | Promise<void>;
  consolidatingMemory?: boolean;
  onResolveProfileProposal?: (req: ProfileResolveProposalRequest) => boolean | void | Promise<boolean | void>;
  onUpsertProfileField?: (req: ProfileFieldUpsertRequest) => boolean | void | Promise<boolean | void>;
  onSetProfileLock?: (req: ProfileSetLockRequest) => boolean | void | Promise<boolean | void>;
  onUpdateMemoryItem?: (req: MemoryItemUpdateRequest) => boolean | void | Promise<boolean | void>;
  onForgetMemoryItem?: (req: MemoryItemForgetRequest) => boolean | void | Promise<boolean | void>;
}

/** 独立「记忆与画像」弹窗：与右侧对话工作台彻底拆分，互不抢占开关与状态。 */
export const MemoryCenterModal = ({
  open,
  onClose,
  memorySnapshot,
  memoryLoading,
  incognito,
  legacyMemoryContent,
  onRefreshMemory,
  onConsolidateMemory,
  consolidatingMemory,
  onResolveProfileProposal,
  onUpsertProfileField,
  onSetProfileLock,
  onUpdateMemoryItem,
  onForgetMemoryItem,
}: MemoryCenterModalProps) => {
  const hasAgentMemory = memorySnapshot !== undefined || Boolean(memoryLoading);

  return (
    <PaperModal
      open={open}
      onClose={onClose}
      title="记忆与画像"
      kind="detail"
      width={720}
      className="aiwb-memory-modal"
      bodyClassName="aiwb-memory-modal-scroll"
      dataTestId="ai-memory-center-modal"
      destroyOnHidden
    >
      <div className="aiwb-root aiwb-memory-modal-body">
        {hasAgentMemory ? (
          <ProfileAndMemoryPanel
            snapshot={memorySnapshot ?? null}
            loading={memoryLoading}
            incognito={incognito}
            onRefresh={onRefreshMemory}
            onConsolidate={onConsolidateMemory}
            consolidating={consolidatingMemory}
            onResolveProposal={onResolveProfileProposal}
            onUpsertProfile={onUpsertProfileField}
            onSetProfileLock={onSetProfileLock}
            onUpdateMemory={onUpdateMemoryItem}
            onForgetMemory={onForgetMemoryItem}
          />
        ) : (
          legacyMemoryContent ?? null
        )}
      </div>
    </PaperModal>
  );
};
