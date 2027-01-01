/**
 * AI Agent 核心工具分级配置（Core 常驻工具面 + 按需领域扩展包）。
 *
 * 设计目标：
 * - `toolBus` 完整保留全部 95+ 规范工具（供外部 MCP/CLI、全工具撤销、OCC 与只读护栏零损复用）；
 * - 面向大模型的单步请求默认只挂载高频 Core 工具集（45 个，大幅削减 Schema 词元噪音），
 *   低频管理/恢复/实时计时器控制等工具按领域打包，模型需要时调用 `tools.load_extra({ domains })` 按需挂载。
 */

export type ExtraToolDomainId =
  | 'focus_live'
  | 'habits_manage'
  | 'wellness_manage'
  | 'notes_manage'
  | 'calendar_admin'
  | 'tasks_advanced'
  | 'reviews_and_memory_admin';

export interface ExtraToolDomainPack {
  id: ExtraToolDomainId;
  label: string;
  description: string;
  tools: readonly string[];
}

export const EXTRA_TOOL_DOMAIN_PACKS: readonly ExtraToolDomainPack[] = [
  {
    id: 'focus_live',
    label: '实时专注计时器与日志高级管理',
    description: '控制番茄钟/正计时启动暂停停止、悬浮窗、空闲预览，以及替换/删除/恢复历史专注日志',
    tools: [
      'focus.get_live_snapshot',
      'focus.start',
      'focus.pause',
      'focus.resume',
      'focus.stop',
      'focus.set_idle_preview',
      'focus.floating_control',
      'focusLog.replace',
      'focusLog.delete',
      'focusLog.restore',
    ],
  },
  {
    id: 'habits_manage',
    label: '习惯创建、编辑、归档与打卡删除',
    description: '新建习惯、修改习惯目标/时段/取消归档、归档习惯或删除某次打卡记录',
    tools: [
      'habit.create',
      'habit.update',
      'habit.archive',
      'habitRecord.soft_delete',
    ],
  },
  {
    id: 'wellness_manage',
    label: '饮食收藏、饮水目标与健康记录删改恢复',
    description: '批量补录或删除睡眠、删除饮食、管理常吃收藏、调整饮水目标或删除/恢复单笔饮水',
    tools: [
      'sleep.batch_upsert',
      'sleep.softDelete',
      'diet.softDelete',
      'dietFavorites.list',
      'dietFavorite.upsert',
      'dietFavorite.soft_delete',
      'water.set_goal',
      'water.softDeleteIntake',
      'water.restore_intake',
    ],
  },
  {
    id: 'notes_manage',
    label: '笔记目录、元信息、重命名移动与回收站恢复',
    description: '读写笔记标签/元信息、新建文件夹、重命名/移动笔记、移入回收站或从回收站恢复',
    tools: [
      'notes.meta_get',
      'notes.meta_set',
      'notes.create_dir',
      'notes.rename',
      'notes.move',
      'notes.soft_delete',
      'notes.restore',
    ],
  },
  {
    id: 'calendar_admin',
    label: '学期、课程增删与倒计时删除',
    description: '创建/更新/删除学期与课程、删除某次调课异常或删除倒计时',
    tools: [
      'semester.upsert',
      'semester.soft_delete',
      'course.upsert',
      'course.softDelete',
      'courseException.soft_delete',
      'countdown.softDelete',
    ],
  },
  {
    id: 'tasks_advanced',
    label: '任务批量更新、重复实例与回收站恢复',
    description: '批量改任务字段、恢复已删任务、管理重复任务单次实例或删除进度记录',
    tools: [
      'tasks.batch_update',
      'task.restore',
      'taskOccurrences.list',
      'taskOccurrence.upsert',
      'taskProgress.soft_delete',
    ],
  },
  {
    id: 'reviews_and_memory_admin',
    label: '回顾信、周复盘、日记元信息、记忆审计与历史聊天检索',
    description: '生成/列出/响应/删除每周回顾信、追加/替换/删除周复盘、改日记心情星标、更新/合并/审计记忆、搜索历史聊天',
    tools: [
      'journal.update_meta',
      'weeklyReview.append',
      'weeklyReview.replace',
      'weeklyReview.softDelete',
      'reflectionLetters.list',
      'reflectionLetter.generate_or_save',
      'reflectionLetter.act',
      'reflectionLetter.soft_delete',
      'memory.update',
      'memory.consolidate',
      'memory.audit_list',
      'chat.search_history',
    ],
  },
] as const;

export const EXTRA_TOOL_DOMAIN_BY_ID: ReadonlyMap<ExtraToolDomainId, ExtraToolDomainPack> = new Map(
  EXTRA_TOOL_DOMAIN_PACKS.map((pack) => [pack.id, pack]),
);

export const EXTRA_TOOL_DOMAIN_IDS: readonly ExtraToolDomainId[] = EXTRA_TOOL_DOMAIN_PACKS.map(
  (pack) => pack.id,
);

/**
 * 默认常驻给大模型的 Core 高频工具集合（覆盖 95%+ 日常读写、分析、笔记、记忆与设置场景）。
 * 其余 55+ 低频工具归入上方 7 个按需扩展包，通过 `tools.load_extra` 在本轮动态加载。
 */
export const CORE_LLM_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  // 只读检索与上下文（10）
  'context.get_daily_snapshot',
  'records.query',
  'records.search_fulltext',
  'journal.read_range',
  'notes.list_tree',
  'notes.search',
  'notes.read',
  'memory.search',
  'profile.get',
  'settings.get_public',
  'summary.get_export_payload',
  // 分析、约定、联网、技能、澄清与按需发现（8）
  'planning.get_energy_budget',
  'patterns.correlate',
  'memory.list_commitments',
  'web.search',
  'skills.load',
  'skills.read_reference',
  'tools.load_extra',
  'ui.ask_clarification',
  // 核心日常与高敏写入（25）
  'task.create',
  'task.updateFields',
  'task.markStatus',
  'task.softDelete',
  'tasks.batch_reschedule',
  'progress.log',
  'taskProgress.set_status',
  'sleep.upsert',
  'diet.create',
  'diet.update',
  'water.setAmount',
  'habit.checkIn',
  'focusLog.create',
  'journal.appendDailySummary',
  'journal.replaceDay',
  'course.setException',
  'countdown.upsert',
  'notes.create_note',
  'notes.append_to_note',
  'notes.update_note',
  'memory.save_fact',
  'memory.save_commitment',
  'memory.forget',
  'profile.propose_update',
  'settings.update_public',
  'summary.export_image',
]);

export const getToolsForExtraDomains = (
  domains: readonly string[],
): string[] => {
  const result = new Set<string>();
  for (const raw of domains) {
    const id = raw.trim() as ExtraToolDomainId;
    const pack = EXTRA_TOOL_DOMAIN_BY_ID.get(id);
    if (!pack) continue;
    for (const toolName of pack.tools) {
      result.add(toolName);
    }
  }
  return [...result];
};

export const isValidExtraToolDomain = (value: string): value is ExtraToolDomainId =>
  EXTRA_TOOL_DOMAIN_BY_ID.has(value as ExtraToolDomainId);
