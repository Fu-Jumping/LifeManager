import { describe, expect, it } from 'vitest';
import {
  createAIKnowledgeCitations,
  resolveAIKnowledgeSources,
} from './aiKnowledgeBaseTool';

describe('aiKnowledgeBaseTool', () => {
  it('keeps local records as the built-in knowledge source', () => {
    const sources = resolveAIKnowledgeSources({
      localRecordsEnabled: true,
      localRecordCount: 12,
    });

    expect(sources[0]).toMatchObject({
      id: 'local-records',
      kind: 'local-records',
      enabled: true,
      recordCount: 12,
    });
  });

  it('disables external file and URL knowledge entries in phase one', () => {
    const sources = resolveAIKnowledgeSources({
      localRecordsEnabled: false,
      externalEntries: [
        { id: 'file-1', kind: 'file', label: 'PDF', enabled: true },
        { id: 'url-1', kind: 'url', label: 'URL', enabled: true },
      ],
    });

    expect(sources.filter((source) => source.kind !== 'local-records')).toEqual([
      expect.objectContaining({ id: 'file-1', enabled: false }),
      expect.objectContaining({ id: 'url-1', enabled: false }),
    ]);
  });

  it('creates citations with source type and score when available', () => {
    const citations = createAIKnowledgeCitations([
      {
        id: 'task-1',
        sourceType: 'task',
        sourceId: 'task-1',
        label: '统计页导出',
        excerpt: '推进较慢',
        score: 0.91,
      },
    ]);

    expect(citations).toEqual([
      expect.objectContaining({
        evidenceId: 'task-1',
        sourceType: 'task',
        sourceId: 'task-1',
        label: '统计页导出',
        score: 0.91,
      }),
    ]);
  });
});
