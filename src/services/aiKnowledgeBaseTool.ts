import type {
  AIAssistantCitation,
  AIMemoryEvidenceSourceType,
  AIKnowledgeSourceKind,
} from '../types/ai';

export interface AIKnowledgeExternalEntry {
  id: string;
  kind: Exclude<AIKnowledgeSourceKind, 'local-records'>;
  label: string;
  enabled: boolean;
}

export interface AIKnowledgeSource {
  id: string;
  kind: AIKnowledgeSourceKind;
  label: string;
  enabled: boolean;
  recordCount?: number;
  disabledReason?: string;
}

export interface ResolveAIKnowledgeSourcesInput {
  localRecordsEnabled: boolean;
  localRecordCount?: number;
  externalEntries?: AIKnowledgeExternalEntry[];
}

export interface AIKnowledgeCitationInput {
  id: string;
  sourceType: AIMemoryEvidenceSourceType;
  sourceId: string;
  label: string;
  date?: string;
  excerpt?: string;
  score?: number;
}

export type AIKnowledgeCitation = AIAssistantCitation & {
  score?: number;
};

export const resolveAIKnowledgeSources = (
  input: ResolveAIKnowledgeSourcesInput,
): AIKnowledgeSource[] => [
  {
    id: 'local-records',
    kind: 'local-records',
    label: '本地记录',
    enabled: input.localRecordsEnabled,
    recordCount: input.localRecordCount ?? 0,
  },
  ...(input.externalEntries ?? []).map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    label: entry.label,
    enabled: false,
    disabledReason: 'phase-one-disabled',
  })),
];

export const createAIKnowledgeCitations = (
  items: AIKnowledgeCitationInput[],
): AIKnowledgeCitation[] =>
  items.map((item) => ({
    evidenceId: item.id,
    label: item.label,
    sourceType: item.sourceType,
    sourceId: item.sourceId,
    ...(item.date ? { date: item.date } : {}),
    ...(item.excerpt ? { excerpt: item.excerpt } : {}),
    ...(typeof item.score === 'number' ? { score: item.score } : {}),
  }));
