import type { AIAssistantNoteEvidenceInput } from '../types/ai';

/**
 * 笔记证据收集（2026-11-17 历史材料读取轮，F4）：
 * 经 window.notesAPI 把笔记工作区的 Markdown 文件转成证据入参，供证据包构建消费。
 * - 树展开按目录顺序取前 MAX_NOTE_EVIDENCE 篇（FileNode 无修改时间字段，目录
 *   顺序即全部排序依据；无日期语义，不参与区间过滤）；
 * - 任何失败（接口缺失/读目录/读单文件）都按「无笔记证据」降级为空数组，
 *   不向对话回合抛错——笔记读取失败不能拖垮回看/建议链路。
 */
export const MAX_NOTE_EVIDENCE = 12;

interface NotesFileNodeLike {
  key: string;
  title: string;
  isLeaf: boolean;
  type: 'file' | 'directory';
  children?: NotesFileNodeLike[];
}

interface NotesAPIReadResultLike {
  success: boolean;
  data?: NotesFileNodeLike[];
}

interface NotesAPIReadFileResultLike {
  success: boolean;
  content?: string;
}

interface NotesAPILike {
  readDir: () => Promise<NotesAPIReadResultLike>;
  readFile: (path: string) => Promise<NotesAPIReadFileResultLike>;
}

const getNotesAPI = (): NotesAPILike | null => {
  const candidate = (globalThis as { notesAPI?: NotesAPILike }).notesAPI;
  return candidate && typeof candidate.readDir === 'function' && typeof candidate.readFile === 'function'
    ? candidate
    : null;
};

const stripMarkdownExtension = (title: string): string => title.replace(/\.md$/iu, '');

const flattenFileNodes = (nodes: NotesFileNodeLike[]): NotesFileNodeLike[] => {
  const files: NotesFileNodeLike[] = [];
  const walk = (list: NotesFileNodeLike[]) => {
    for (const node of list) {
      if (node.type === 'file' && node.isLeaf) {
        files.push(node);
      }
      if (node.children?.length) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return files;
};

const buildNoteExcerpt = (content: string): string => {
  // 去掉 Markdown 标记行后取正文开头，再截到 200 字（与日记摘录口径一致）。
  const body = content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .join('\n')
    .trim();
  return body.slice(0, 200);
};

export const collectAIAssistantNotesEvidence = async (
  options: { maxNotes?: number } = {},
): Promise<AIAssistantNoteEvidenceInput[]> => {
  const notesAPI = getNotesAPI();
  if (!notesAPI) {
    return [];
  }
  const maxNotes = options.maxNotes ?? MAX_NOTE_EVIDENCE;

  let tree: NotesAPIReadResultLike;
  try {
    tree = await notesAPI.readDir();
  } catch {
    return [];
  }
  if (!tree.success || !Array.isArray(tree.data)) {
    return [];
  }

  const files = flattenFileNodes(tree.data).slice(0, maxNotes);
  const evidence: AIAssistantNoteEvidenceInput[] = [];
  for (const file of files) {
    try {
      const fileResult = await notesAPI.readFile(file.key);
      if (!fileResult.success || !fileResult.content?.trim()) {
        continue;
      }
      const excerpt = buildNoteExcerpt(fileResult.content);
      if (!excerpt) {
        continue;
      }
      evidence.push({
        path: file.key,
        title: stripMarkdownExtension(file.title),
        excerpt,
      });
    } catch {
      // 单文件失败跳过，不影响其余笔记证据。
    }
  }
  return evidence;
};
