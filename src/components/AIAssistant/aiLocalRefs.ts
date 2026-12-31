import { readRawDbSnapshot } from '../../services/dbSnapshot';
import { getNotesMutationVersion } from '../../services/notes';
import { stripMarkdownToPlainText } from '../../utils/markdownPlainText';
import type { FileNode } from '../../types/electronApi';
import type { AIAttachedLocalRef } from '../../types/ai';

export const MAX_ATTACHED_LOCAL_REFS = 12;

export type LocalRefKind = AIAttachedLocalRef['kind'];

export const LOCAL_REF_KIND_ORDER: readonly LocalRefKind[] = [
  'task',
  'course',
  'health',
  'project',
  'note',
  'journal',
];

export const LOCAL_REF_KIND_META: Record<LocalRefKind, { label: string }> = {
  task: { label: '任务与日程' },
  course: { label: '课表' },
  health: { label: '健康记录' },
  project: { label: '进度项目' },
  note: { label: '笔记' },
  journal: { label: '近期日记' },
};

export interface LocalRefGroup {
  kind: LocalRefKind;
  label: string;
  items: AIAttachedLocalRef[];
  totalMatched?: number;
  truncated?: boolean;
}

export interface LocalRefCatalogEntry {
  ref: AIAttachedLocalRef;
  sortTimeMs?: number;
}

export interface LocalRefFilteredResult {
  groups: LocalRefGroup[];
  totalShown: number;
  totalMatched: number;
  truncated: boolean;
}

const LOCAL_REF_DISPLAY_LIMITS: Record<LocalRefKind, number> = {
  task: 20,
  project: 15,
  course: 15,
  health: 20,
  journal: 12,
  note: 30,
};

const NOTES_DIR_CACHE_TTL_MS = 15_000;
let notesDirCache: { fetchedAt: number; version: number; entries: LocalRefCatalogEntry[] } | null = null;

export const clearLocalRefCatalogCache = (): void => {
  notesDirCache = null;
};

const stripPlainText = (raw: string | undefined, maxLen = 120): string | undefined => {
  if (!raw || typeof raw !== 'string') {
    return undefined;
  }
  const plain = stripMarkdownToPlainText(raw)
    .replace(/(?:lifemanager-file|local-media|file):\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) {
    return undefined;
  }
  const codePoints = Array.from(plain);
  return codePoints.length > maxLen ? `${codePoints.slice(0, maxLen).join('')}…` : plain;
};

const flattenMarkdownNodes = (
  nodes: readonly FileNode[] | undefined,
  output: LocalRefCatalogEntry[],
): void => {
  if (!nodes) {
    return;
  }
  for (const node of nodes) {
    if (!node.isLeaf && Array.isArray(node.children)) {
      flattenMarkdownNodes(node.children, output);
      continue;
    }
    if (!node.isLeaf) {
      continue;
    }
    const rawKey = typeof node.key === 'string' ? node.key : '';
    const rawTitle = typeof node.title === 'string' ? node.title : rawKey;
    const cleanTitle = rawTitle.replace(/\.md$/i, '').trim();
    if (!rawKey || !cleanTitle) {
      continue;
    }
    const normalized = rawKey.replace(/\\/g, '/');
    const lastSlash = normalized.lastIndexOf('/');
    const folder = lastSlash > 0 ? normalized.slice(0, lastSlash) : undefined;
    output.push({
      ref: {
        id: `note:${rawKey}`,
        kind: 'note',
        title: cleanTitle,
        ...(folder ? { subtitle: folder } : {}),
      },
      ...(typeof node.mtimeMs === 'number' && Number.isFinite(node.mtimeMs)
        ? { sortTimeMs: node.mtimeMs }
        : {}),
    });
  }
};

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/**
 * 从当前本地数据快照与笔记目录只读聚合全量可引用条目（先过滤后截断展示，零假数据、零新增 IPC）。
 * 笔记目录读取结果保留短 TTL 内存缓存，避免反复开关 `@引用` 触发全盘目录遍历。
 */
export const loadLocalRefCatalog = async (
  logicalToday?: string,
  options?: { allowLocalRecordsRead?: boolean; now?: number },
): Promise<AIAttachedLocalRef[]> => {
  if (options?.allowLocalRecordsRead === false) {
    return [];
  }
  const refs: AIAttachedLocalRef[] = [];
  const now = options?.now ?? Date.now();

  try {
    const db = await readRawDbSnapshot();
    if (db) {
      const activeTasks = (Array.isArray(db.tasks) ? db.tasks : [])
        .filter((task) => task && !task.deletedAt && !task.archived)
        .sort((left, right) => {
          const leftDate = left.planDate || '';
          const rightDate = right.planDate || '';
          if (leftDate !== rightDate) {
            return rightDate.localeCompare(leftDate);
          }
          return (Date.parse(right.updatedAt || '') || 0) - (Date.parse(left.updatedAt || '') || 0);
        });

      for (const task of activeTasks) {
        const isProject = Boolean(task.progressConfig);
        if (isProject && task.progressConfig) {
          const progressText =
            typeof task.progressConfig.currentCount === 'number' && typeof task.progressConfig.total === 'number'
              ? `${task.progressConfig.currentCount}/${task.progressConfig.total} ${task.progressConfig.unit || ''}`.trim()
              : task.status === 'completed'
                ? '已完成'
                : '进行中';
          refs.push({
            id: `project:${task.id}`,
            kind: 'project',
            title: task.title || '未命名项目',
            subtitle: progressText,
            ...(task.planDate ? { date: task.planDate } : {}),
            ...(task.description ? { excerpt: stripPlainText(task.description, 100) } : {}),
          });
        } else {
          const statusLabel =
            task.status === 'completed'
              ? '已完成'
              : task.status === 'blocked'
                ? '阻塞中'
                : task.status === 'in_review'
                  ? '待审阅'
                  : '待办';
          const dateLabel = task.planDate === logicalToday ? '今日' : task.planDate;
          refs.push({
            id: `task:${task.id}`,
            kind: 'task',
            title: task.title || '未命名任务',
            subtitle: [dateLabel, statusLabel].filter(Boolean).join(' · ') || undefined,
            ...(task.planDate ? { date: task.planDate } : {}),
            ...(task.description ? { excerpt: stripPlainText(task.description, 100) } : {}),
          });
        }
      }

      const activeCourses = (Array.isArray(db.courses) ? db.courses : [])
        .filter((course) => course && !course.deletedAt);
      for (const course of activeCourses) {
        const firstSlot = Array.isArray(course.schedule) ? course.schedule[0] : undefined;
        const slotText = firstSlot
          ? `${WEEKDAY_LABELS[firstSlot.dayOfWeek % 7] ?? ''} ${firstSlot.startTime || ''}`.trim()
          : '';
        refs.push({
          id: `course:${course.id}`,
          kind: 'course',
          title: course.name || '未命名课程',
          subtitle: [slotText, firstSlot?.location || course.defaultLocation].filter(Boolean).join(' · ') || undefined,
          ...(course.note ? { excerpt: stripPlainText(course.note, 100) } : {}),
        });
      }

      const sleepRecords = (Array.isArray(db.sleepRecords) ? db.sleepRecords : [])
        .filter((record) => record && !record.deletedAt)
        .sort((left, right) => (right.date || '').localeCompare(left.date || ''));
      for (const record of sleepRecords) {
        const hours = typeof record.duration === 'number'
          ? `${(record.duration / 60).toFixed(1)}h`
          : '';
        const span = [record.bedTime, record.wakeTime].filter(Boolean).join('–');
        refs.push({
          id: `health:sleep:${record.id}`,
          kind: 'health',
          title: `睡眠 ${record.date}`,
          subtitle: [hours, span].filter(Boolean).join(' · ') || '睡眠记录',
          date: record.date,
          ...(record.memo ? { excerpt: stripPlainText(record.memo, 100) } : {}),
        });
      }

      const dietRecords = (Array.isArray(db.dietRecords) ? db.dietRecords : [])
        .filter((record) => record && !record.deletedAt)
        .sort((left, right) => (right.date || '').localeCompare(left.date || ''));
      for (const record of dietRecords) {
        refs.push({
          id: `health:diet:${record.id}`,
          kind: 'health',
          title: record.name || `饮食 ${record.date}`,
          subtitle: ['饮食', record.date].filter(Boolean).join(' · '),
          date: record.date,
        });
      }

      const waterRecords = (Array.isArray(db.waterRecords) ? db.waterRecords : [])
        .filter((record) => record && !record.deletedAt)
        .sort((left, right) => (right.date || '').localeCompare(left.date || ''));
      for (const record of waterRecords) {
        refs.push({
          id: `health:water:${record.id}`,
          kind: 'health',
          title: `饮水 ${record.date}`,
          subtitle: `${record.amount ?? 0} ml`,
          date: record.date,
        });
      }

      const journalsObj = db.journals && typeof db.journals === 'object' ? db.journals : {};
      const journalEntries = Object.entries(journalsObj)
        .map(([key, entry]) => ({ key, entry }))
        .filter(({ entry }) => entry && stripPlainText(entry.lifeLog, 10))
        .sort((left, right) => (right.entry.date || right.key).localeCompare(left.entry.date || left.key));
      for (const { key, entry } of journalEntries) {
        const dateText = entry.date || key;
        const snippet = stripPlainText(entry.lifeLog, 100);
        refs.push({
          id: `journal:${dateText}`,
          kind: 'journal',
          title: `${dateText} 日记`,
          ...(entry.mood ? { subtitle: entry.mood } : { subtitle: '日记' }),
          date: dateText,
          ...(snippet ? { excerpt: snippet } : {}),
        });
      }
    }
  } catch {
    // 忽略本地快照读取异常，保持其他可用来源仍可引用
  }

  try {
    const currentNotesVersion = getNotesMutationVersion();
    if (
      notesDirCache
      && notesDirCache.version === currentNotesVersion
      && now - notesDirCache.fetchedAt < NOTES_DIR_CACHE_TTL_MS
    ) {
      for (const entry of notesDirCache.entries) {
        refs.push(entry.ref);
      }
    } else if (typeof window !== 'undefined' && typeof window.notesAPI?.readDir === 'function') {
      const res = await window.notesAPI.readDir();
      if (res?.success && Array.isArray(res.data)) {
        const noteEntries: LocalRefCatalogEntry[] = [];
        flattenMarkdownNodes(res.data, noteEntries);
        noteEntries.sort((left, right) => {
          const lm = left.sortTimeMs ?? -1;
          const rm = right.sortTimeMs ?? -1;
          if (lm !== rm) {
            return rm - lm;
          }
          return left.ref.title.localeCompare(right.ref.title);
        });
        if (getNotesMutationVersion() === currentNotesVersion) {
          notesDirCache = { fetchedAt: now, version: currentNotesVersion, entries: noteEntries };
        }
        for (const entry of noteEntries) {
          refs.push(entry.ref);
        }
      }
    }
  } catch {
    // 忽略笔记目录读取异常
  }

  return refs;
};

const getRefMatchScore = (item: AIAttachedLocalRef, keyword: string): number => {
  if (!keyword) {
    return 0;
  }
  const title = item.title.toLowerCase();
  if (title === keyword) return 4;
  if (title.startsWith(keyword)) return 3;
  if (title.includes(keyword)) return 2;
  return 1;
};

export const filterAndGroupLocalRefsWithMeta = (
  refs: readonly AIAttachedLocalRef[],
  query: string,
): LocalRefFilteredResult => {
  const keyword = query.trim().toLowerCase();
  const buckets = new Map<LocalRefKind, Array<{ item: AIAttachedLocalRef; score: number; order: number }>>();
  for (const kind of LOCAL_REF_KIND_ORDER) {
    buckets.set(kind, []);
  }
  for (let i = 0; i < refs.length; i += 1) {
    const item = refs[i];
    let score = 0;
    if (keyword) {
      const haystack = [item.title, item.subtitle, item.date, item.excerpt, LOCAL_REF_KIND_META[item.kind].label]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(keyword)) {
        continue;
      }
      score = getRefMatchScore(item, keyword);
    }
    const list = buckets.get(item.kind);
    if (list) {
      list.push({ item, score, order: i });
    }
  }

  let totalShown = 0;
  let totalMatched = 0;
  let truncated = false;

  const groups: LocalRefGroup[] = [];
  for (const kind of LOCAL_REF_KIND_ORDER) {
    const matched = buckets.get(kind) ?? [];
    if (matched.length === 0) {
      continue;
    }
    if (keyword) {
      matched.sort((left, right) => right.score - left.score || left.order - right.order);
    }
    const limit = LOCAL_REF_DISPLAY_LIMITS[kind];
    const kindTruncated = matched.length > limit;
    const sliced = kindTruncated ? matched.slice(0, limit) : matched;
    totalMatched += matched.length;
    totalShown += sliced.length;
    if (kindTruncated) {
      truncated = true;
    }
    groups.push({
      kind,
      label: LOCAL_REF_KIND_META[kind].label,
      items: sliced.map((entry) => entry.item),
      totalMatched: matched.length,
      truncated: kindTruncated,
    });
  }

  return { groups, totalShown, totalMatched, truncated };
};

export const filterAndGroupLocalRefs = (
  refs: readonly AIAttachedLocalRef[],
  query: string,
): LocalRefGroup[] => filterAndGroupLocalRefsWithMeta(refs, query).groups;
