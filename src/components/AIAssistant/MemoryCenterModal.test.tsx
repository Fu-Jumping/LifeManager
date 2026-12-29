import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryCenterModal } from './MemoryCenterModal';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';

const sampleSnapshot: AgentMemoryCenterSnapshot = {
  generatedAt: '2026-12-21T09:00:00.000Z',
  profileFields: [],
  pendingProposals: [
    {
      id: 'prop-modal-1',
      fieldKey: 'study_peak',
      currentValue: null,
      proposedValue: '上午 9:00-11:00',
      rationale: '近期上午专注完成率更高',
      evidenceRefs: [],
      confidence: 0.9,
      status: 'pending',
      cooldownUntil: null,
      createdAt: '2026-12-21T08:00:00.000Z',
      resolvedAt: null,
    },
  ],
  memories: [],
  softCommitments: [],
};

describe('MemoryCenterModal', () => {
  it('renders ProfileAndMemoryPanel inside PaperModal and forwards approval callbacks', () => {
    const onResolveProfileProposal = vi.fn();
    const onClose = vi.fn();
    render(
      <MemoryCenterModal
        open
        onClose={onClose}
        memorySnapshot={sampleSnapshot}
        incognito
        onResolveProfileProposal={onResolveProfileProposal}
      />,
    );

    expect(screen.getByTestId('ai-memory-center-modal')).toBeInTheDocument();
    expect(screen.getByText('记忆与画像')).toBeInTheDocument();
    expect(screen.getByTestId('ai-profile-memory-panel')).toBeInTheDocument();
    expect(screen.getByTestId('ai-memory-incognito-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '采纳' }));
    expect(onResolveProfileProposal).toHaveBeenCalledWith({
      proposalId: 'prop-modal-1',
      decision: 'accepted',
    });
  });

  it('renders legacy memory cards when no agent snapshot is available', () => {
    render(
      <MemoryCenterModal
        open
        onClose={vi.fn()}
        legacyMemoryContent={<div>传统记忆内容</div>}
      />,
    );

    expect(screen.getByTestId('ai-memory-center-modal')).toBeInTheDocument();
    expect(screen.getByText('传统记忆内容')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-profile-memory-panel')).toBeNull();
  });

  it('TM-59: forwards dayStartHour to ProfileAndMemoryPanel for logical date formatting', () => {
    const earlyMorningIso = new Date(2026, 11, 23, 2, 15, 0).toISOString();
    render(
      <MemoryCenterModal
        open
        onClose={vi.fn()}
        dayStartHour={4}
        memorySnapshot={{
          ...sampleSnapshot,
          memories: [
            {
              id: 'mem-modal-early',
              memoryType: 'semantic',
              domain: 'general',
              title: '凌晨记忆',
              content: '内容',
              segmentedText: '凌晨',
              tags: [],
              validFrom: earlyMorningIso,
              validTo: null,
              createdAt: earlyMorningIso,
              invalidAt: null,
              supersededBy: null,
              status: 'active',
              importance: 5,
              confidence: 0.9,
              evidenceCount: 1,
              lastAccessedAt: null,
              lastConfirmedAt: earlyMorningIso,
              pinned: false,
              authority: 'user_explicit',
              privacyLevel: 'standard',
              provenance: [],
            },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    expect(screen.getByTestId('ai-memory-item-mem-modal-early')).toHaveTextContent('2026-12-22');
  });
});
