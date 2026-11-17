import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectAIAssistantNotesEvidence } from './aiAssistantNotesEvidence';

// 笔记证据收集（2026-11-17 F4）：夹具树/截断/无接口降级/单文件失败跳过。
describe('aiAssistantNotesEvidence', () => {
  const originalNotesAPI = (globalThis as { notesAPI?: unknown }).notesAPI;

  const mockNotesAPI = (payload: unknown) => {
    (globalThis as { notesAPI?: unknown }).notesAPI = payload;
  };

  afterEach(() => {
    (globalThis as { notesAPI?: unknown }).notesAPI = originalNotesAPI;
    vi.restoreAllMocks();
  });

  it('展开目录树并读取文件内容生成证据', async () => {
    mockNotesAPI({
      readDir: async () => ({
        success: true,
        data: [
          {
            key: '学习', title: '学习', isLeaf: false, type: 'directory',
            children: [
              { key: '学习/考研复习计划.md', title: '考研复习计划.md', isLeaf: true, type: 'file' },
            ],
          },
          { key: '买菜清单.md', title: '买菜清单.md', isLeaf: true, type: 'file' },
        ],
      }),
      readFile: async (path: string) => path.includes('考研')
        ? { success: true, content: '# 考研复习计划\n\n数学一复习计划：每天三小时，十月下旬开始做真题。' }
        : { success: true, content: '番茄、牛肉、土豆' },
    });

    const evidence = await collectAIAssistantNotesEvidence();
    expect(evidence).toHaveLength(2);
    expect(evidence[0]).toEqual({
      path: '学习/考研复习计划.md',
      title: '考研复习计划',
      excerpt: '数学一复习计划：每天三小时，十月下旬开始做真题。',
    });
    expect(evidence[1].title).toBe('买菜清单');
  });

  it('摘录超过 200 字截断，且标题去 .md 扩展名', async () => {
    mockNotesAPI({
      readDir: async () => ({
        success: true,
        data: [{ key: 'a.md', title: 'a.md', isLeaf: true, type: 'file' }],
      }),
      readFile: async () => ({ success: true, content: '长'.repeat(300) }),
    });

    const evidence = await collectAIAssistantNotesEvidence();
    expect(evidence).toHaveLength(1);
    expect(evidence[0].excerpt).toHaveLength(200);
    expect(evidence[0].title).toBe('a');
  });

  it('条数上限生效', async () => {
    const files = Array.from({ length: 20 }, (_, i) => ({
      key: `n${i}.md`, title: `n${i}.md`, isLeaf: true, type: 'file',
    }));
    mockNotesAPI({
      readDir: async () => ({ success: true, data: files }),
      readFile: async () => ({ success: true, content: '内容' }),
    });

    const evidence = await collectAIAssistantNotesEvidence();
    expect(evidence).toHaveLength(12);
  });

  it('接口缺失/读目录失败降级为空数组，不抛错', async () => {
    delete (globalThis as { notesAPI?: unknown }).notesAPI;
    expect(await collectAIAssistantNotesEvidence()).toEqual([]);

    mockNotesAPI({
      readDir: async () => { throw new Error('boom'); },
      readFile: async () => ({ success: false }),
    });
    expect(await collectAIAssistantNotesEvidence()).toEqual([]);

    mockNotesAPI({
      readDir: async () => ({ success: false }),
      readFile: async () => ({ success: false }),
    });
    expect(await collectAIAssistantNotesEvidence()).toEqual([]);
  });

  it('单文件读取失败跳过，其余笔记不受影响；空内容跳过', async () => {
    mockNotesAPI({
      readDir: async () => ({
        success: true,
        data: [
          { key: 'bad.md', title: 'bad.md', isLeaf: true, type: 'file' },
          { key: 'empty.md', title: 'empty.md', isLeaf: true, type: 'file' },
          { key: 'good.md', title: 'good.md', isLeaf: true, type: 'file' },
        ],
      }),
      readFile: async (path: string) => {
        if (path === 'bad.md') throw new Error('read failed');
        if (path === 'empty.md') return { success: true, content: '# 只有标题行' };
        return { success: true, content: '有效内容' };
      },
    });

    const evidence = await collectAIAssistantNotesEvidence();
    expect(evidence).toHaveLength(1);
    expect(evidence[0].path).toBe('good.md');
  });
});
