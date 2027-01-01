import { createReadTools } from './readTools';
import { createSignatureTools } from './signatureTools';
import type { MobileRegisteredTool } from './toolTypes';
import { createWriteTools } from './writeTools';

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
    description: '控制番茄钟/正计时启动暂停停止、悬浮条、空闲预览，以及替换/删除/恢复专注日志',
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
    description: '新建习惯、修改习惯目标/时段、归档习惯或删除某次打卡记录',
    tools: ['habit.create', 'habit.update', 'habit.archive', 'habitRecord.soft_delete'],
  },
  {
    id: 'wellness_manage',
    label: '饮食收藏、饮水目标与健康记录删改恢复',
    description: '批量补录或删除睡眠、删除饮食、管理常吃收藏、调整饮水目标或删改单笔饮水',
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
    description: '读写笔记标签/元信息、新建文件夹、重命名/移动笔记、移入回收站或恢复',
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
    description: '创建/更新/删除学期与课程、删除调课异常或删除倒计时',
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
    description: '生成/列出/响应/删除回顾信、周复盘增删改、改日记心情星标、记忆维护与聊天检索',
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

/** 默认常驻给大模型的 44 个 Core 高频工具集合（对齐桌面端 toolCatalogTiers.ts）。 */
export const CORE_LLM_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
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
  'planning.get_energy_budget',
  'patterns.correlate',
  'memory.list_commitments',
  'web.search',
  'skills.load',
  'skills.read_reference',
  'tools.load_extra',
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

export interface MobileToolRegistry {
  allTools: ReadonlyMap<string, MobileRegisteredTool>;
  getTool: (name: string) => MobileRegisteredTool | undefined;
  getCoreTools: () => MobileRegisteredTool[];
  getToolsForDomains: (domains: readonly string[]) => MobileRegisteredTool[];
  getActiveTools: (loadedDomains: ReadonlySet<string>) => MobileRegisteredTool[];
  getCatalogSummary: () => { coreCount: number; extraCount: number; totalCount: number };
}

const createLoadExtraTool = (registryRef: { current: ReadonlyMap<string, MobileRegisteredTool> | null }): MobileRegisteredTool => ({
  definition: {
    name: 'tools.load_extra',
    description: `按需挂载扩展领域工具包。可选 domains：${EXTRA_TOOL_DOMAIN_PACKS.map((p) => p.id).join(', ')}`,
    parameters: {
      type: 'object',
      required: ['domains'],
      properties: {
        domains: {
          type: 'array',
          items: {
            type: 'string',
            enum: EXTRA_TOOL_DOMAIN_PACKS.map((p) => p.id),
          },
        },
      },
    },
  },
  riskTier: 'read',
  readOnly: true,
  execute: async (args, ctx) => {
    const rawDomains = Array.isArray(args.domains) ? args.domains : [];
    const loaded: string[] = [];
    const mountedTools: string[] = [];
    for (const raw of rawDomains) {
      if (typeof raw !== 'string') continue;
      const id = raw.trim() as ExtraToolDomainId;
      const pack = EXTRA_TOOL_DOMAIN_BY_ID.get(id);
      if (!pack) continue;
      ctx.loadedExtraDomains.add(id);
      loaded.push(id);
      for (const toolName of pack.tools) {
        if (registryRef.current?.has(toolName)) {
          mountedTools.push(toolName);
        }
      }
    }
    return {
      kind: 'ok',
      data: {
        loadedDomains: loaded,
        mountedTools: [...new Set(mountedTools)],
        availableDomains: EXTRA_TOOL_DOMAIN_PACKS.map((p) => ({
          id: p.id,
          label: p.label,
          toolCount: p.tools.length,
        })),
      },
      summary:
        loaded.length > 0
          ? `已加载扩展领域包（${loaded.join('、')}），新增挂载 ${new Set(mountedTools).size} 个工具。`
          : '未匹配到有效的扩展领域包名称。',
    };
  },
});

/**
 * 创建完整移动端工具注册表（44 Core + 53 Extra = 97 个工具）。
 */
export const createMobileToolRegistry = (): MobileToolRegistry => {
  const map = new Map<string, MobileRegisteredTool>();
  const registryRef: { current: ReadonlyMap<string, MobileRegisteredTool> | null } = { current: null };

  const all: MobileRegisteredTool[] = [
    ...createReadTools(),
    ...createSignatureTools(),
    ...createWriteTools(),
    createLoadExtraTool(registryRef),
  ];

  for (const tool of all) {
    if (map.has(tool.definition.name)) {
      throw new Error(`Duplicate mobile tool registration: ${tool.definition.name}`);
    }
    map.set(tool.definition.name, tool);
  }
  registryRef.current = map;

  const coreTools = [...map.values()].filter((t) => CORE_LLM_TOOL_NAMES.has(t.definition.name));
  const extraCount = map.size - coreTools.length;

  return {
    allTools: map,
    getTool: (name) => map.get(name),
    getCoreTools: () => coreTools,
    getToolsForDomains: (domains) => {
      const seen = new Set<string>();
      const out: MobileRegisteredTool[] = [];
      for (const raw of domains) {
        const pack = EXTRA_TOOL_DOMAIN_BY_ID.get(raw.trim() as ExtraToolDomainId);
        if (!pack) continue;
        for (const name of pack.tools) {
          if (seen.has(name)) continue;
          const tool = map.get(name);
          if (tool) {
            seen.add(name);
            out.push(tool);
          }
        }
      }
      return out;
    },
    getActiveTools: (loadedDomains) => {
      const seen = new Set<string>();
      const out: MobileRegisteredTool[] = [];
      for (const tool of coreTools) {
        seen.add(tool.definition.name);
        out.push(tool);
      }
      for (const domainId of loadedDomains) {
        const pack = EXTRA_TOOL_DOMAIN_BY_ID.get(domainId as ExtraToolDomainId);
        if (!pack) continue;
        for (const name of pack.tools) {
          if (seen.has(name)) continue;
          const tool = map.get(name);
          if (tool) {
            seen.add(name);
            out.push(tool);
          }
        }
      }
      return out;
    },
    getCatalogSummary: () => ({
      coreCount: coreTools.length,
      extraCount,
      totalCount: map.size,
    }),
  };
};
