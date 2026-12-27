import { readRawDbSnapshot } from '../../services/dbSnapshot';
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
}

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
  output: AIAttachedLocalRef[],
  limit = 30,
): void => {
  if (!nodes || output.length >= limit) {
    return;
  }
  for (const node of nodes) {
    if (output.length >= limit) {
      return;
    }
    if (!node.isLeaf && Array.isArray(node.children)) {
      flattenMarkdownNodes(node.children, output, limit);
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
      id: `note:${rawKey}`,
      kind: 'note',
      title: cleanTitle,
      ...(folder ? { subtitle: folder } : {}),
    });
  }
};

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/**
 * 从当前本地数据快照与笔记目录只读聚合可引用的真实资料条目（零假数据、零新增 IPC）。
 */
export const loadLocalRefCatalog = async (
  logicalToday?: string,
): Promise<AIAttachedLocalRef[]> => {
  const refs: AIAttachedLocalRef[] = [];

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
          return (right.updatedAt || '').localeCompare(left.updatedAt || '');
        });

      let taskCount = 0;
      let projectCount = 0;
      for (const task of activeTasks) {
        const isProject = Boolean(task.progressConfig);
        if (isProject && task.progressConfig) {
          if (projectCount >= 15) continue;
          projectCount += 1;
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
          if (taskCount >= 20) continue;
          taskCount += 1;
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
        .filter((course) => course && !course.deletedAt)
        .slice(0, 15);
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
        .sort((left, right) => (right.date || '').localeCompare(left.date || ''))
        .slice(0, 7);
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
        .sort((left, right) => (right.date || '').localeCompare(left.date || ''))
        .slice(0, 8);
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
        .sort((left, right) => (right.date || '').localeCompare(left.date || ''))
        .slice(0, 5);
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
        .sort((left, right) => (right.entry.date || right.key).localeCompare(left.entry.date || left.key))
        .slice(0, 12);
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
    if (typeof window !== 'undefined' && typeof window.notesAPI?.readDir === 'function') {
      const res = await window.notesAPI.readDir();
      if (res?.success && Array.isArray(res.data)) {
        flattenMarkdownNodes(res.data, refs, refs.length + 30);
      }
    }
  } catch {
    // 忽略笔记目录读取异常
  }

  return refs;
};

export const filterAndGroupLocalRefs = (
  refs: readonly AIAttachedLocalRef[],
  query: string,
): LocalRefGroup[] => {
  const keyword = query.trim().toLowerCase();
  const buckets = new Map<LocalRefKind, AIAttachedLocalRef[]>();
  for (const kind of LOCAL_REF_KIND_ORDER) {
    buckets.set(kind, []);
  }
  for (const item of refs) {
    if (keyword) {
      const haystack = [item.title, item.subtitle, item.date, item.excerpt, LOCAL_REF_KIND_META[item.kind].label]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(keyword)) {
        continue;
      }
    }
    const list = buckets.get(item.kind);
    if (list) {
      list.push(item);
    }
  }
  return LOCAL_REF_KIND_ORDER
    .map((kind) => ({
      kind,
      label: LOCAL_REF_KIND_META[kind].label,
      items: buckets.get(kind) ?? [],
    }))
    .filter((group) => group.items.length > 0);
};
