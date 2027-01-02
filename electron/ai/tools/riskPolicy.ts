import type { AgentToolRiskTier } from '../../../src/types/aiAgent';
import { containsSensitiveCredential } from '../memory/memoryGuards';

export interface ClassifyWriteRiskInput {
  toolName: string;
  args?: Record<string, unknown>;
  isProactiveSuggestion?: boolean;
  targetCount?: number;
  overwritesExisting?: boolean;
  /** 当前是否允许 AI 写入健康记录（与 settings.ai.allowWellnessWrites 一致，默认 true）。 */
  allowWellnessWrites?: boolean;
  /** 是否允许低风险写入自动执行（false 时 Tier A 升级为 Tier B 待确认，默认 true）。 */
  autoLowRiskWrites?: boolean;
}

export type AIOutboundPolicy = 'local-only' | 'query-only' | 'confirm-local';

export interface WellnessWriteSettingsLike {
  ai?: {
    allowWellnessWrites?: boolean;
    autoLowRiskWrites?: boolean;
    allowLocalRecordsRead?: boolean;
    notesReadOnly?: boolean;
    enableWebSearch?: boolean;
    outboundPolicy?: AIOutboundPolicy;
  } | null;
}

export const LOCAL_RECORDS_READ_TOOLS = new Set<string>([
  'records.query',
  'records.search_fulltext',
  'journal.read_range',
  'context.get_daily_snapshot',
  'reflectionLetters.list',
  'dietFavorites.list',
  'focus.get_live_snapshot',
  'taskOccurrences.list',
  'chat.search_history',
  'patterns.correlate',
  'planning.get_energy_budget',
  // LM-032 (Q1=1): 关闭「允许读取本机记录」时同步拦截 4 个 notes.* 只读工具。
  'notes.list_tree',
  'notes.search',
  'notes.read',
  'notes.meta_get',
  // 总结数据聚合与总结图导出依赖本机个人记录，同样受 allowLocalRecordsRead 管控。
  'summary.get_export_payload',
  'summary.export_image',
]);

export const LOCAL_RECORDS_READ_BLOCKED_MESSAGE =
  '当前已在权限设置中关闭「读取本地记录」，助手暂无法查询任务、日记或健康等本地记录。如需开启，请前往输入框「权限与隐私」菜单打开该开关。';

export const NOTES_READ_ONLY_BLOCKED_MESSAGE =
  '当前已在权限设置中开启「笔记只读」，助手仅可查阅笔记，无法新建、修改、移动或删除笔记。如需写入，请在输入框「权限与隐私」菜单关闭只读模式。';

export const OUTBOUND_LOCAL_ONLY_BLOCKED_MESSAGE =
  '当前外发策略为「仅本地」，已拦截联网搜索请求。如需联网查询，请在输入框「权限与隐私」菜单调整外发策略。';

export const WEB_SEARCH_DISABLED_BLOCKED_MESSAGE =
  '当前已关闭联网搜索开关，无法检索公开网页。如需启用，请在输入框「权限与隐私」菜单开启联网搜索。';

export const WELLNESS_WRITE_TOOL_PREFIXES = [
  'sleep.',
  'diet.',
  'dietFavorite.',
  'water.',
] as const;

export const WELLNESS_WRITE_BLOCKED_MESSAGE =
  '当前已在设置中关闭「允许 AI 写入健康记录」，助手无法修改睡眠、饮食或饮水等健康数据。如需开启，请前往「设置 → AI 助手」打开该开关。';

const TIER_C_EXACT_TOOLS = new Set<string>([
  'system.clear_all',
  'db.clear_all',
  'settings.api_key',
  'settings.privacy',
  'records.hard_delete',
  'tasks.hard_delete',
]);

const TIER_C_TOKEN_PATTERN =
  /(?:^|[._-])(hard_?delete|permanently_?delete|clear_?all|api_?key|privacy|secrets?)(?:$|[._-])/i;

const TIER_B_EXACT_TOOLS = new Set<string>([
  'journal.replaceDay',
  'weeklyReview.replace',
  'weeklyReview.softDelete',
  'semester.upsert',
  'tasks.batch_reschedule',
  'tasks.batch_update',
  'course.setException',
]);

const NOTES_READ_ONLY_TOOLS = new Set<string>([
  'notes.list_tree',
  'notes.search',
  'notes.read',
  'notes.meta_get',
]);

export const READ_ONLY_EXACT_TOOLS = new Set<string>([
  'chat.search_history',
  'context.get_daily_snapshot',
  'dietFavorites.list',
  'focus.get_live_snapshot',
  'journal.read_range',
  'memory.audit_list',
  'memory.list_commitments',
  'memory.search',
  'notes.list_tree',
  'notes.meta_get',
  'notes.read',
  'notes.search',
  'patterns.correlate',
  'planning.get_energy_budget',
  'profile.get',
  'records.query',
  'records.search_fulltext',
  'reflectionLetters.list',
  'settings.get_public',
  'skills.load',
  'skills.read_reference',
  'summary.get_export_payload',
  'taskOccurrences.list',
  'tools.load_extra',
  'ui.ask_clarification',
  'web.search',
]);

const TIER_A_EXACT_TOOLS = new Set<string>([
  'task.create',
  'task.markStatus',
  'task.updateFields',
  'task.restore',
  'taskOccurrence.upsert',
  'taskProgress.set_status',
  'diet.create',
  'diet.update',
  'dietFavorite.upsert',
  'water.setAmount',
  'water.set_goal',
  'water.restore_intake',
  'focusLog.create',
  'focusLog.restore',
  'habit.checkIn',
  'habit.create',
  'habit.update',
  'countdown.upsert',
  'progress.log',
  'journal.appendDailySummary',
  'journal.update_meta',
  'weeklyReview.append',
  'reflectionLetter.generate_or_save',
  'reflectionLetter.act',
  'course.upsert',
  'sleep.upsert',
  'sleep.batch_upsert',
  'settings.update_public',
  'summary.export_image',
  'memory.save_fact',
  'memory.save_commitment',
  'memory.consolidate',
  'profile.propose_update',
  'focus.start',
  'focus.pause',
  'focus.resume',
  'focus.stop',
  'focus.set_idle_preview',
  'focus.floating_control',
]);

const TASK_HIGH_IMPACT_FIELDS = [
  'title',
  'planDate',
  'startDate',
  'endDate',
  'dateMode',
  'recurringRule',
  'progressConfig',
  'projectKind',
] as const;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasExplicitTierCFlagDeepInternal = (
  value: unknown,
  depth: number,
  visited: WeakSet<object>,
  maxDepth: number,
): boolean => {
  if (depth > maxDepth) {
    return false;
  }
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (visited.has(value)) {
    return false;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasExplicitTierCFlagDeepInternal(item, depth + 1, visited, maxDepth)) {
        return true;
      }
    }
    return false;
  }

  if (value instanceof Map) {
    for (const [entryKey, entryValue] of value.entries()) {
      if (
        hasExplicitTierCFlagDeepInternal(entryKey, depth + 1, visited, maxDepth)
        || hasExplicitTierCFlagDeepInternal(entryValue, depth + 1, visited, maxDepth)
      ) {
        return true;
      }
    }
    return false;
  }

  if (value instanceof Set) {
    for (const item of value.values()) {
      if (hasExplicitTierCFlagDeepInternal(item, depth + 1, visited, maxDepth)) {
        return true;
      }
    }
    return false;
  }

  if (value instanceof Date || value instanceof RegExp || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return false;
  }

  if (!isPlainRecord(value)) {
    return true;
  }

  if (
    value.hardDelete === true
    || value.clearAll === true
    || value.modifySecrets === true
  ) {
    return true;
  }

  for (const nested of Object.values(value)) {
    if (
      nested
      && typeof nested === 'object'
      && hasExplicitTierCFlagDeepInternal(nested, depth + 1, visited, maxDepth)
    ) {
      return true;
    }
  }

  return false;
};

/**
 * 递归深度扫描入参（默认最大深度 12 层，支持对象与数组并防循环引用），
 * 拦截任意嵌套层级中夹带的 `hardDelete` / `clearAll` / `modifySecrets` 高危标记。
 */
export const hasExplicitTierCFlagDeep = (
  args: unknown,
  maxDepth = 12,
): boolean => hasExplicitTierCFlagDeepInternal(args, 0, new WeakSet<object>(), maxDepth);

/**
 * 判断工具是否属于受 `settings.ai.allowWellnessWrites` 管制的健康数据写入工具
 * （覆盖 `sleep.*`、`diet.*`、`dietFavorite.*`、`water.*`）。
 */
export const isWellnessWriteTool = (toolName: string): boolean => {
  const normalized = toolName.trim();
  return WELLNESS_WRITE_TOOL_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};

/**
 * 判断当前健康写入开关是否阻止该工具执行：仅当 `settings.ai.allowWellnessWrites === false` 时阻断。
 */
export const isWellnessWriteBlocked = (
  toolName: string,
  settings?: WellnessWriteSettingsLike | null,
): boolean => isWellnessWriteTool(toolName) && settings?.ai?.allowWellnessWrites === false;

export const isLocalRecordsReadTool = (toolName: string): boolean =>
  LOCAL_RECORDS_READ_TOOLS.has(toolName.trim());

export const isLocalRecordsReadBlocked = (
  toolName: string,
  settings?: WellnessWriteSettingsLike | null,
): boolean => isLocalRecordsReadTool(toolName) && settings?.ai?.allowLocalRecordsRead === false;

export const isNotesWriteTool = (toolName: string): boolean => {
  const normalized = toolName.trim();
  return normalized.startsWith('notes.') && !NOTES_READ_ONLY_TOOLS.has(normalized);
};

export const isNotesWriteBlocked = (
  toolName: string,
  settings?: WellnessWriteSettingsLike | null,
): boolean => isNotesWriteTool(toolName) && settings?.ai?.notesReadOnly === true;

const hasOverwriteArgs = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }

  if (args.overwrite === true || args.mode === 'overwrite') {
    return true;
  }

  if (
    isPlainRecord(args.changes)
    && (args.changes.overwrite === true || args.changes.mode === 'overwrite')
  ) {
    return true;
  }

  return false;
};

const isTierBToolName = (toolName: string): boolean =>
  TIER_B_EXACT_TOOLS.has(toolName)
  || toolName.endsWith('.softDelete')
  || toolName.endsWith('.soft_delete')
  || toolName.endsWith('.softDeleteIntake')
  || toolName.endsWith('.delete')
  || toolName.endsWith('.archive')
  || (toolName.startsWith('notes.') && !NOTES_READ_ONLY_TOOLS.has(toolName));

const hasHighImpactTaskFieldChange = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }

  const changes = isPlainRecord(args.changes) ? args.changes : args;
  return TASK_HIGH_IMPACT_FIELDS.some(
    (field) => Object.prototype.hasOwnProperty.call(changes, field) && changes[field] !== undefined,
  );
};

const hasHabitArchiveMutation = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }
  if (args.archived === true) {
    return true;
  }
  return isPlainRecord(args.changes) && args.changes.archived === true;
};

const AI_PERMISSION_TOGGLE_KEYS = [
  'allowWellnessWrites',
  'allowLocalRecordsRead',
  'notesReadOnly',
  'autoLowRiskWrites',
  'enableWebSearch',
  'outboundPolicy',
] as const;

/**
 * 判断 `settings.update_public` 调用是否试图修改 AI 权限/外发安全开关。
 * 外部智能体通道一律将其视为 R3 禁区，仅允许用户在应用内手动修改。
 */
export const hasAiPermissionToggleMutation = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }
  const patch = isPlainRecord(args.patch) ? args.patch : args;
  const aiSection = patch.ai;
  if (!isPlainRecord(aiSection)) {
    return false;
  }
  return AI_PERMISSION_TOGGLE_KEYS.some((key) => aiSection[key] !== undefined);
};

export const SENSITIVE_SETTINGS_KEYS = new Set<string>([
  'apiKey',
  'searchApiKey',
  'notesRootPath',
  'notesCustomPath',
  'exportPath',
  'avatar',
  'baseUrl',
  'providerPreset',
  'model',
  'lastValidatedAt',
  'lastValidation',
  'webSearch',
  'tavilyApiKey',
  'bochaApiKey',
  'api_key',
  'accessToken',
  'refreshToken',
  'secret',
  'password',
]);

export const PUBLIC_SETTINGS_SECTIONS = [
  'general',
  'companion',
  'schedule',
  'focus',
  'notifications',
  'interface',
  'diet',
  'dailySummary',
  'ai',
] as const;

const MAX_SENSITIVE_FIELD_SCAN_DEPTH = 12;

export const findSensitiveSettingsField = (
  value: unknown,
  pathPrefix = '',
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
  maxDepth = MAX_SENSITIVE_FIELD_SCAN_DEPTH,
): string | null => {
  if (depth > maxDepth) {
    return null;
  }
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) {
    const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const decoded = Buffer.from(view).toString('utf8');
    return containsSensitiveCredential(decoded).matched ? (pathPrefix || 'value') : null;
  }
  if (value instanceof ArrayBuffer) {
    const decoded = Buffer.from(value).toString('utf8');
    return containsSensitiveCredential(decoded).matched ? (pathPrefix || 'value') : null;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return null;
    }
    seen.add(value);
    for (let i = 0; i < value.length; i += 1) {
      const hit = findSensitiveSettingsField(value[i], `${pathPrefix}[${i}]`, seen, depth + 1, maxDepth);
      if (hit) return hit;
    }
    return null;
  }
  if (value instanceof Map) {
    if (seen.has(value)) {
      return null;
    }
    seen.add(value);
    for (const [entryKey, entryValue] of value.entries()) {
      const keyHit = findSensitiveSettingsField(entryKey, `${pathPrefix}.<key>`, seen, depth + 1, maxDepth);
      if (keyHit) return keyHit;
      const valHit = findSensitiveSettingsField(entryValue, `${pathPrefix}.${String(entryKey)}`, seen, depth + 1, maxDepth);
      if (valHit) return valHit;
    }
    return null;
  }
  if (value instanceof Set) {
    if (seen.has(value)) {
      return null;
    }
    seen.add(value);
    let idx = 0;
    for (const item of value.values()) {
      const hit = findSensitiveSettingsField(item, `${pathPrefix}[${idx}]`, seen, depth + 1, maxDepth);
      if (hit) return hit;
      idx += 1;
    }
    return null;
  }
  if (!isPlainRecord(value)) {
    if (typeof value === 'string' && containsSensitiveCredential(value).matched) {
      return pathPrefix || 'value';
    }
    if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof RegExp)) {
      return pathPrefix || '__non_plain_object__';
    }
    return null;
  }
  if (seen.has(value)) {
    return null;
  }
  seen.add(value);
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_SETTINGS_KEYS.has(k)) {
      return pathPrefix ? `${pathPrefix}.${k}` : k;
    }
    const nested = findSensitiveSettingsField(
      v,
      pathPrefix ? `${pathPrefix}.${k}` : k,
      seen,
      depth + 1,
      maxDepth,
    );
    if (nested) return nested;
  }
  return null;
};

export interface SplitMixedRiskSettingsResult {
  safeArgs: { patch: Record<string, unknown> };
  permissionArgs: { patch: { ai: { allowWellnessWrites: unknown } } };
}

/**
 * 当单次 `settings.update_public` 调用同时混装常规公开设置（Tier A）与
 * `ai.allowWellnessWrites` 高敏健康写入权限开关（Tier B）时，拆分为两条独立调用，
 * 使安全设置先立即生效并自带独立撤销凭据，仅对高敏权限开关弹出确认卡片。
 * 若入参包含任何深层 Tier C 标记、敏感配置字段或明文凭证，返回 `null` 不拆分，交由原工具整体拒止。
 */
export const splitMixedRiskSettingsPatch = (
  rawArgs?: Record<string, unknown>,
): SplitMixedRiskSettingsResult | null => {
  if (!isPlainRecord(rawArgs)) {
    return null;
  }
  if (rawArgs.requireConfirmation === true) {
    return null;
  }
  if (hasExplicitTierCFlagDeep(rawArgs) || findSensitiveSettingsField(rawArgs) !== null) {
    return null;
  }

  let sourcePatch: Record<string, unknown>;
  if (rawArgs.patch !== undefined) {
    if (!isPlainRecord(rawArgs.patch)) {
      return null;
    }
    const allowedSiblingKeys = new Set<string>(['patch', 'expectedVersions']);
    if (
      Object.keys(rawArgs).some(
        (key) => rawArgs[key] !== undefined && !allowedSiblingKeys.has(key),
      )
    ) {
      return null;
    }
    sourcePatch = rawArgs.patch;
  } else {
    const allowedTopLevelKeys = new Set<string>([
      ...PUBLIC_SETTINGS_SECTIONS,
      'expectedVersions',
    ]);
    if (
      Object.keys(rawArgs).some(
        (key) => rawArgs[key] !== undefined && !allowedTopLevelKeys.has(key),
      )
    ) {
      return null;
    }
    const picked: Record<string, unknown> = {};
    for (const section of PUBLIC_SETTINGS_SECTIONS) {
      if (rawArgs[section] !== undefined) {
        picked[section] = rawArgs[section];
      }
    }
    sourcePatch = picked;
  }

  if (!isPlainRecord(sourcePatch.ai) || sourcePatch.ai.allowWellnessWrites === undefined) {
    return null;
  }

  const safePatch: Record<string, unknown> = {};
  for (const [section, value] of Object.entries(sourcePatch)) {
    if (value === undefined) continue;
    if (section === 'ai') {
      const safeAi: Record<string, unknown> = {};
      for (const [aiKey, aiVal] of Object.entries(sourcePatch.ai)) {
        if (aiKey === 'allowWellnessWrites' || aiVal === undefined) continue;
        safeAi[aiKey] = structuredClone(aiVal);
      }
      if (Object.keys(safeAi).length > 0) {
        safePatch.ai = safeAi;
      }
      continue;
    }
    if (isPlainRecord(value) && Object.keys(value).length === 0) {
      continue;
    }
    safePatch[section] = structuredClone(value);
  }

  if (Object.keys(safePatch).length === 0) {
    return null;
  }

  return {
    safeArgs: { patch: safePatch },
    permissionArgs: {
      patch: {
        ai: {
          allowWellnessWrites: sourcePatch.ai.allowWellnessWrites,
        },
      },
    },
  };
};

export interface ResolveSummaryExportRiskTierInput {
  hasValidExportPath: boolean;
  incognito?: boolean;
  autoLowRiskWrites?: boolean;
  requireConfirmation?: boolean;
  isProactiveSuggestion?: boolean;
}

/**
 * 内部 AI 代导出总结图动态风险分级（严格执行用户拍板规则 2）：
 * - 仅当 `exportPath` 已配置且合法、非无痕会话、`autoLowRiskWrites !== false`、
 *   未显式传 `requireConfirmation: true` 且非主动建议时，走 Tier A 自动执行；
 * - 否则一律走 Tier B 待确认审批卡。
 */
export const resolveSummaryExportRiskTier = (
  input: ResolveSummaryExportRiskTierInput,
): 'tier_a' | 'tier_b' => {
  if (
    input.hasValidExportPath === true
    && input.incognito !== true
    && input.autoLowRiskWrites !== false
    && input.requireConfirmation !== true
    && input.isProactiveSuggestion !== true
  ) {
    return 'tier_a';
  }
  return 'tier_b';
};

/**
 * 全仓唯一权威写操作风险分级器：
 * - `tier_c`: 永久禁止（含任意深度 ≤ 12 层的 `hardDelete`/`clearAll`/`modifySecrets` 参数标记）
 * - `read`: 只读工具或元查询工具
 * - `tier_b`: 需 HITL 人工确认
 * - `tier_a`: 可直接执行并附带一键撤销凭据
 */
export const classifyWriteRisk = (input: ClassifyWriteRiskInput): AgentToolRiskTier => {
  const toolName = input.toolName.trim();

  if (
    toolName.startsWith('blocked.')
    || TIER_C_EXACT_TOOLS.has(toolName)
    || TIER_C_TOKEN_PATTERN.test(toolName)
    || hasExplicitTierCFlagDeep(input.args)
  ) {
    return 'tier_c';
  }

  if (READ_ONLY_EXACT_TOOLS.has(toolName)) {
    return 'read';
  }

  if (
    toolName === 'focus.floating_control'
    && isPlainRecord(input.args)
    && input.args.action === 'get_settings'
  ) {
    return 'read';
  }

  if (input.isProactiveSuggestion === true) {
    return 'tier_b';
  }

  if (isPlainRecord(input.args) && input.args.requireConfirmation === true) {
    return 'tier_b';
  }

  if (input.targetCount != null && input.targetCount > 1) {
    return 'tier_b';
  }

  if (input.overwritesExisting === true || hasOverwriteArgs(input.args)) {
    return 'tier_b';
  }

  if (isTierBToolName(toolName)) {
    return 'tier_b';
  }

  if (toolName === 'task.updateFields' && hasHighImpactTaskFieldChange(input.args)) {
    return 'tier_b';
  }

  if (toolName === 'habit.update' && hasHabitArchiveMutation(input.args)) {
    return 'tier_b';
  }

  if (toolName === 'settings.update_public' && hasAiPermissionToggleMutation(input.args)) {
    return 'tier_b';
  }

  if (
    toolName === 'taskOccurrence.upsert'
    && isPlainRecord(input.args)
    && typeof input.args.deletedAt === 'string'
    && input.args.deletedAt.trim().length > 0
  ) {
    return 'tier_b';
  }

  if (TIER_A_EXACT_TOOLS.has(toolName)) {
    return input.autoLowRiskWrites === false ? 'tier_b' : 'tier_a';
  }

  return 'tier_b';
};
