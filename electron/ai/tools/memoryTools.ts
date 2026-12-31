import * as dbModule from '../../db';
import type { DBData } from '../../../src/types';
import type { AgentExpectedVersion } from '../../../src/types/aiAgent';
import type { MemoryEvidenceRef, MemoryStatus } from '../../../src/types/aiMemory';
import type {
  AgentMemoryRepository,
  MemoryType,
  PrivacyLevel,
} from '../../storage/agentMemoryRepository';
import {
  listSoftCommitmentSummaries,
  MAX_ACTIVE_SOFT_COMMITMENTS,
} from '../memory/softCommitments';
import {
  containsControlTagBreakout,
  containsSensitiveCredential,
} from '../memory/memoryGuards';
import { formatLogicalDate, isValidCalendarDate } from '../../../src/utils/logicalDate';
import {
  consolidateOfflineMemories,
  DEFAULT_DECAY_AFTER_DAYS,
  DEFAULT_LOOKBACK_DAYS,
  MAX_CONSOLIDATION_DAYS,
  runWithMemoryConsolidationLock,
  type ConsolidateOfflineMemoriesInput,
} from '../memory/sleepTimeConsolidator';
import { isAttachedRefsBlockedByPermissions } from '../../../src/shared/ai/permissionGuards';
import {
  formatProfileFieldLabel,
  formatVersionConflictMessage,
  MEMORY_DOMAIN_LABELS,
  SOFT_COMMITMENT_STATUS_LABELS,
} from '../../../src/shared/ai/userFacingCopy';
import { freezeToolDefinitions } from '../toolSchemaFreeze';
import { computeMemoryItemFingerprint } from './agentUndo';
import { verifyExpectedVersions } from './hitlGate';
import type {
  AgentRegisteredTool,
  AgentToolBlockedCode,
  AgentToolContext,
  AgentToolDefinition,
  AgentToolExecutionOutcome,
} from './toolContract';
import { createScopedWriteMiddleware } from './toolMiddleware';
import { serializeTypedUndoToken } from './undoTypes';

export interface MemoryToolsDeps {
  memoryRepo: AgentMemoryRepository | null;
  getSnapshot?: () => DBData;
  isIncognito?: () => boolean;
  isBarnumStatement?: (text: string) => boolean;
  consolidateMemories?: (input: ConsolidateOfflineMemoriesInput) => unknown;
  /** 可选外部写租约与备份态校验；抛错时中止写操作并返回受控提示。 */
  checkCanWrite?: (toolName: string, ctx?: AgentToolContext) => void;
  /** 可选外部中止信号（如备份开始或热切库）。 */
  shouldAbort?: (ctx?: AgentToolContext) => boolean;
}

const isBackupOperationInFlightSafe = (): boolean => {
  try {
    const fn = dbModule.isBackupOperationInFlight;
    return typeof fn === 'function' ? Boolean(fn()) : false;
  } catch {
    return false;
  }
};

const checkMemoryWriteAllowed = (
  deps: MemoryToolsDeps,
  toolName: string,
  ctx?: AgentToolContext,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null => {
  if (isBackupOperationInFlightSafe()) {
    return blockedOutcome('conflict', '正在执行备份或恢复操作，请等待完成后再试。', true);
  }
  try {
    deps.checkCanWrite?.(toolName, ctx);
  } catch (error) {
    const msg = error instanceof Error && error.message.trim()
      ? error.message.trim()
      : '当前无法写入长期记忆，请稍后再试。';
    return blockedOutcome('permission_denied', msg, true);
  }
  return null;
};

const VALID_MEMORY_TYPES = new Set<MemoryType>(['episodic', 'semantic', 'procedural']);
const VALID_MEMORY_STATUSES = new Set<MemoryStatus>(['active', 'archived', 'invalidated']);
const VALID_PRIVACY_LEVELS = new Set<PrivacyLevel>([
  'standard',
  'local_only',
  'excluded_from_ai',
]);
const SOFT_COMMITMENT_DOMAIN = 'soft_commitment';

const FALLBACK_BARNUM_PATTERNS: readonly RegExp[] = [
  /(?:既.{1,12}又.{1,12}(?:性格|人格|的人|一面))/u,
  /(?:外向.{0,12}内向|内向.{0,12}外向|坚强.{0,12}(?:脆弱|敏感|柔软)|敏感.{0,12}坚强|自由.{0,12}(?:自律|安全感|规则)|独立.{0,12}依赖)/u,
  /(?:外表|表面上?).{1,16}(?:其实|内心|实际上).{1,16}(?:敏感|脆弱|柔软|孤独|需要|渴望|在意)/u,
  /(?:有时候|有时).{1,14}(?:开朗|外向|自信|果断|乐观|自律).{1,16}(?:有时候|有时|偶尔|却|又).{1,14}(?:沉默|内向|怀疑|犹豫|焦虑|拖延|感性)/u,
  /(?:你有|你拥有).{0,8}(?:很大的?|许多|很多|不少)(?:潜力|潜能|天赋).{0,14}(?:还没|尚未|未完全)(?:发挥|释放|激发)/u,
  /(?:渴望|希望|喜欢)(?:被|得到).{0,8}(?:理解|认可|喜欢|欣赏).{0,16}(?:同时|却|但).{0,12}(?:对自己|自我)(?:严格|苛刻|要求高|怀疑)/u,
  /(?:对自己的?要求|自我要求)(?:很|太|比较)高.{0,16}(?:容易|经常|常常|偶尔)(?:内耗|自我怀疑|焦虑|迷茫)/u,
  /(?:看似|表面).{0,12}(?:随和|乐观|冷静|不在乎).{0,16}(?:其实|内心).{0,12}(?:很在意|重感情|有原则|容易受伤|想得多)/u,
  /^(?:你|用户)?(?:本质上|总体上|归根结底|天生)?(?:是一个?|属于)(?:非常|很|比较)?(?:善良|聪明|敏感|努力|矛盾|复杂|温柔|重感情|有想法|有主见|容易想太多)的人[。！!]?$/u,
  /\b(?:great\s+(?:need|deal)\s+of\s+unused\s+capacity|unused\s+potential|tendency\s+to\s+be\s+critical\s+of\s+yourself|extroverted.*introverted|introverted.*extroverted|at\s+times\s+you\s+are.*while\s+at\s+other\s+times)\b/i,
];

const defaultIsBarnumStatement = (text: string): boolean => {
  const normalized = text.trim();
  if (!normalized) {
    return true;
  }
  return FALLBACK_BARNUM_PATTERNS.some((pattern) => pattern.test(normalized));
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const pickWhitelistedArgs = (
  args: Record<string, unknown>,
  allowedKeys: readonly string[],
): Record<string, unknown> => {
  const normalized: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (args[key] !== undefined) {
      normalized[key] = args[key];
    }
  }
  return normalized;
};

const blockedOutcome = (
  code: AgentToolBlockedCode,
  message: string,
  recoverable: boolean,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code,
  message,
  recoverable,
});

const isIncognitoActive = (deps: MemoryToolsDeps, ctx: AgentToolContext): boolean =>
  deps.isIncognito?.() === true
  || (ctx as AgentToolContext & { incognito?: boolean }).incognito === true;

const freezeDefinition = (definition: AgentToolDefinition): AgentToolDefinition =>
  freezeToolDefinitions([definition]).tools[0];

const parseNonEmptyString = (
  value: unknown,
  fieldName: string,
): { ok: true; value: string } | { ok: false; error: string } => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, error: `${fieldName} 必须是非空字符串` };
  }
  return { ok: true, value: value.trim() };
};

const parseOptionalString = (
  value: unknown,
  fieldName: string,
): { ok: true; value: string | undefined } | { ok: false; error: string } => {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldName} 必须是字符串` };
  }
  const trimmed = value.trim();
  return { ok: true, value: trimmed.length > 0 ? trimmed : undefined };
};

const parseTagsArray = (
  value: unknown,
): { ok: true; value: string[] } | { ok: false; error: string } => {
  if (value === undefined) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: 'tags 必须是字符串数组' };
  }
  const normalized: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'tags 数组元素必须为字符串' };
    }
    const trimmed = item.trim();
    if (trimmed.length > 0) {
      normalized.push(trimmed);
    }
  }
  return { ok: true, value: [...new Set(normalized)] };
};

const parseImportance = (
  value: unknown,
  fallback: number,
): { ok: true; value: number } | { ok: false; error: string } => {
  if (value === undefined) {
    return { ok: true, value: fallback };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'importance 必须是 1 到 10 之间的有效数字' };
  }
  return { ok: true, value: Math.min(10, Math.max(1, Math.round(value))) };
};

const parseConfidence = (
  value: unknown,
  fallback: number,
): { ok: true; value: number } | { ok: false; error: string } => {
  if (value === undefined) {
    return { ok: true, value: fallback };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'confidence 必须是 0 到 1 之间的有效数字' };
  }
  return { ok: true, value: Math.min(1, Math.max(0, value)) };
};

const parseOptionalDateOrIsoString = (
  value: unknown,
  fieldName: string,
): { ok: true; value: string | null | undefined } | { ok: false; error: string } => {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldName} 必须是日期或 ISO 时间字符串` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  const dateOnlyMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  if (dateOnlyMatch && !isValidCalendarDate(dateOnlyMatch[1])) {
    return { ok: false, error: `${fieldName} 日期无效：${trimmed}` };
  }
  const isoPrefixMatch = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(trimmed);
  if (isoPrefixMatch && !isValidCalendarDate(isoPrefixMatch[1])) {
    return { ok: false, error: `${fieldName} 日期无效：${trimmed}` };
  }
  if (!Number.isFinite(Date.parse(trimmed))) {
    return { ok: false, error: `${fieldName} 日期格式无效：${trimmed}` };
  }
  return { ok: true, value: trimmed };
};

const parseEvidenceRefs = (
  value: unknown,
): { ok: true; value: MemoryEvidenceRef[] } | { ok: false; error: string } => {
  if (value === undefined) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: 'evidenceRefs 必须是数组' };
  }
  const refs: MemoryEvidenceRef[] = [];
  for (const item of value) {
    if (!isPlainRecord(item)) {
      return { ok: false, error: 'evidenceRefs 每项必须是对象' };
    }
    const sourceType = typeof item.sourceType === 'string' ? item.sourceType.trim() : '';
    const sourceId = typeof item.sourceId === 'string' ? item.sourceId.trim() : '';
    if (!sourceType || !sourceId) {
      return { ok: false, error: 'evidenceRefs 每项必须包含非空 sourceType 与 sourceId' };
    }
    const ref: MemoryEvidenceRef = { sourceType, sourceId };
    if (typeof item.date === 'string' && item.date.trim()) {
      ref.date = item.date.trim();
    }
    if (typeof item.excerpt === 'string' && item.excerpt.trim()) {
      ref.excerpt = item.excerpt.trim();
    }
    if (typeof item.label === 'string' && item.label.trim()) {
      ref.label = item.label.trim();
    }
    refs.push(ref);
  }
  return { ok: true, value: refs };
};

/**
 * 构建长期记忆、温和软承诺与用户画像修订提案工具集（7 项）。
 * 所有写操作接入 `toolMiddleware` 统一治理管道（无痕守卫、内容感知幂等去重、OCC 版本校验、强类型撤销令牌）。
 */
export const createMemoryTools = (deps: MemoryToolsDeps): AgentRegisteredTool[] => {
  const middleware = createScopedWriteMiddleware();
  const checkBarnum = (text: string): boolean =>
    deps.isBarnumStatement ? deps.isBarnumStatement(text) : defaultIsBarnumStatement(text);

  const verifyMemoryResumeOcc = async (
    storedExpectedVersions?: AgentExpectedVersion[],
  ): Promise<Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null> => {
    if (!storedExpectedVersions || storedExpectedVersions.length === 0) {
      return null;
    }
    const check = await verifyExpectedVersions({
      snapshot: {} as DBData,
      expectedVersions: storedExpectedVersions,
      readMemoryVersion: (memoryId) => {
        const item = deps.memoryRepo?.getMemoryItem(memoryId);
        if (!item) {
          return null;
        }
        return {
          updatedAt: item.lastConfirmedAt ?? null,
          contentHash: computeMemoryItemFingerprint(item),
        };
      },
    });
    if (!check.ok) {
      return blockedOutcome('version_conflict', formatVersionConflictMessage(check.conflicts), false);
    }
    return null;
  };

  const memorySaveFactTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.save_fact',
      description: '保存具体的个人事实或偏好记忆（禁存泛化/巴纳姆描述）。',
      parameters: {
        type: 'object',
        required: ['domain', 'title', 'content'],
        properties: {
          domain: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          memoryType: { type: 'string', enum: ['episodic', 'semantic', 'procedural'] },
          tags: { type: 'array', items: { type: 'string' } },
          validFrom: { type: 'string' },
          importance: { type: 'integer', minimum: 1, maximum: 10 },
          privacyLevel: { type: 'string', enum: ['standard', 'local_only', 'excluded_from_ai'] },
        },
      },
    }),
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => ({
      ok: true,
      normalized: pickWhitelistedArgs(args, [
        'domain',
        'title',
        'content',
        'memoryType',
        'tags',
        'validFrom',
        'importance',
        'privacyLevel',
      ]),
    }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> =>
      middleware.run({
        toolName: 'memory.save_fact',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        beforeGuard: () => {
          if (isIncognitoActive(deps, ctx)) {
            return blockedOutcome('permission_denied', '无痕模式下禁用记忆写入。', false);
          }
          if (!deps.memoryRepo) {
            return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
          }
          return checkMemoryWriteAllowed(deps, 'memory.save_fact', ctx);
        },
        prepare: async () => {
          const domainRes = parseNonEmptyString(args.domain, 'domain');
          if (!domainRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', domainRes.error, true) };
          }
          const titleRes = parseNonEmptyString(args.title, 'title');
          if (!titleRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', titleRes.error, true) };
          }
          const contentRes = parseNonEmptyString(args.content, 'content');
          if (!contentRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', contentRes.error, true) };
          }

          let memoryType: MemoryType = 'semantic';
          if (args.memoryType !== undefined) {
            if (typeof args.memoryType !== 'string' || !VALID_MEMORY_TYPES.has(args.memoryType as MemoryType)) {
              return {
                ok: false,
                outcome: blockedOutcome(
                  'validation_error',
                  'memoryType 仅支持 episodic / semantic / procedural。',
                  true,
                ),
              };
            }
            memoryType = args.memoryType as MemoryType;
          }

          let privacyLevel: PrivacyLevel = 'standard';
          if (args.privacyLevel !== undefined) {
            if (
              typeof args.privacyLevel !== 'string'
              || !VALID_PRIVACY_LEVELS.has(args.privacyLevel as PrivacyLevel)
            ) {
              return {
                ok: false,
                outcome: blockedOutcome(
                  'validation_error',
                  'privacyLevel 仅支持 standard / local_only / excluded_from_ai。',
                  true,
                ),
              };
            }
            privacyLevel = args.privacyLevel as PrivacyLevel;
          }

          const tagsRes = parseTagsArray(args.tags);
          if (!tagsRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', tagsRes.error, true) };
          }
          const importanceRes = parseImportance(args.importance, 5);
          if (!importanceRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', importanceRes.error, true) };
          }
          const validFromRes = parseOptionalDateOrIsoString(args.validFrom, 'validFrom');
          if (!validFromRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', validFromRes.error, true) };
          }

          if (checkBarnum(titleRes.value) || checkBarnum(contentRes.value)) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'validation_error',
                '请不要保存过于笼统、对谁都适用的泛泛描述，请提供具体的个人事实或习惯偏好。',
                true,
              ),
            };
          }

          if (containsSensitiveCredential(`${titleRes.value}\n${contentRes.value}`).matched) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入长期记忆（即便是仅本地展示也不允许）。',
                false,
              ),
            };
          }

          if (containsControlTagBreakout([domainRes.value, titleRes.value, contentRes.value, ...tagsRes.value].join('\n'))) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似系统控制标签或提示词注入片段，出于安全红线禁止写入长期记忆。',
                false,
              ),
            };
          }

          return {
            ok: true,
            plan: {
              label: `保存记忆「${titleRes.value}」`,
              summary: `保存${MEMORY_DOMAIN_LABELS[domainRes.value] ?? '相关'}记忆「${titleRes.value}」`,
              draftArgs: args,
              expectedVersions: [],
              execute: async () => {
                const blockedBeforeWrite = checkMemoryWriteAllowed(deps, 'memory.save_fact', ctx);
                if (blockedBeforeWrite) {
                  return blockedBeforeWrite;
                }
                const saved = deps.memoryRepo!.addMemoryItem({
                  memoryType,
                  domain: domainRes.value,
                  title: titleRes.value,
                  content: contentRes.value,
                  tags: tagsRes.value,
                  validFrom: validFromRes.value ?? ctx.nowIso,
                  createdAt: ctx.nowIso,
                  lastConfirmedAt: ctx.nowIso,
                  importance: importanceRes.value,
                  privacyLevel,
                  authority: 'ai_inferred',
                  actor: 'ai',
                  reason: 'Agent tool memory.save_fact',
                });

                const { segmentedText: _ignoredSegmented, ...publicMemory } = saved;
                void _ignoredSegmented;
                const undoToken = serializeTypedUndoToken({
                  kind: 'memory-create-rollback',
                  domain: 'memoryItems',
                  memoryId: saved.id,
                  expectedPostWriteLastConfirmedAt: saved.lastConfirmedAt,
                  expectedPostWriteHash: computeMemoryItemFingerprint(saved),
                });

                return {
                  kind: 'ok',
                  data: {
                    saved: true,
                    memoryId: saved.id,
                    memory: publicMemory,
                  },
                  summary: `已记录${MEMORY_DOMAIN_LABELS[domainRes.value] ?? '相关'}记忆「${saved.title}」（重要度 ${saved.importance}/10）。`,
                  undoToken,
                  mutatedCollections: ['memoryItems'],
                };
              },
            },
          };
        },
      }),
  };

  const memorySaveCommitmentTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.save_commitment',
      description: `保存温和软承诺（最多 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项活跃）。`,
      parameters: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          validTo: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          importance: { type: 'integer', minimum: 1, maximum: 10 },
        },
      },
    }),
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => ({
      ok: true,
      normalized: pickWhitelistedArgs(args, [
        'title',
        'content',
        'validTo',
        'tags',
        'importance',
      ]),
    }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> =>
      middleware.run({
        toolName: 'memory.save_commitment',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        beforeGuard: () => {
          if (isIncognitoActive(deps, ctx)) {
            return blockedOutcome('permission_denied', '无痕模式下禁用软承诺保存。', false);
          }
          if (!deps.memoryRepo) {
            return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
          }
          return checkMemoryWriteAllowed(deps, 'memory.save_commitment', ctx);
        },
        prepare: async () => {
          const titleRes = parseNonEmptyString(args.title, 'title');
          if (!titleRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', titleRes.error, true) };
          }
          const contentRes = parseNonEmptyString(args.content, 'content');
          if (!contentRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', contentRes.error, true) };
          }
          if (checkBarnum(titleRes.value) || checkBarnum(contentRes.value)) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'validation_error',
                '请不要记录过于笼统、对谁都适用的泛泛描述，请写明具体可落地的小约定。',
                true,
              ),
            };
          }
          if (containsSensitiveCredential(`${titleRes.value}\n${contentRes.value}`).matched) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入软承诺。',
                false,
              ),
            };
          }

          const tagsRes = parseTagsArray(args.tags);
          if (!tagsRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', tagsRes.error, true) };
          }
          if (containsControlTagBreakout([titleRes.value, contentRes.value, ...tagsRes.value].join('\n'))) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似系统控制标签或提示词注入片段，禁止写入软承诺。',
                false,
              ),
            };
          }

          const validToRes = parseOptionalDateOrIsoString(args.validTo, 'validTo');
          if (!validToRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', validToRes.error, true) };
          }
          const importanceRes = parseImportance(args.importance, 6);
          if (!importanceRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', importanceRes.error, true) };
          }

          const dayStartHour = deps.getSnapshot?.().settings?.schedule?.dayStartHour;
          const logicalToday = formatLogicalDate(ctx.nowIso, dayStartHour) || formatLogicalDate(undefined, dayStartHour);
          const nowMs = Date.parse(ctx.nowIso);
          const rawActive = deps.memoryRepo!.searchMemories({
            domains: [SOFT_COMMITMENT_DOMAIN],
            includeArchived: false,
            includeInvalidated: false,
            includeExcluded: true,
            includeLocalOnly: true,
            includeExpired: false,
            touchLastAccessed: false,
            limit: 10,
            nowIso: ctx.nowIso,
            dayStartHour,
          });
          // 排除已过期约定，防止过期条目占死 3 条名额导致无法新建新约定（纯日期按逻辑日比较）。
          const existingActive = rawActive.filter((item) => {
            if (!item.validTo) return true;
            const trimmedValidTo = item.validTo.trim();
            if (!trimmedValidTo) return true;
            if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedValidTo)) {
              return logicalToday <= trimmedValidTo;
            }
            const endMs = Date.parse(trimmedValidTo);
            if (Number.isFinite(endMs) && Number.isFinite(nowMs)) {
              return endMs >= nowMs;
            }
            return trimmedValidTo >= ctx.nowIso;
          });
          if (existingActive.length >= MAX_ACTIVE_SOFT_COMMITMENTS) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'validation_error',
                `当前已有 ${existingActive.length} 项进行中的温和软承诺，已达到最多 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项的上限；请先完成、归档或遗忘其中一项再新建。`,
                true,
              ),
            };
          }

          return {
            ok: true,
            plan: {
              label: `保存软承诺「${titleRes.value}」`,
              summary: `保存温和软承诺「${titleRes.value}」`,
              draftArgs: args,
              expectedVersions: [],
              execute: async () => {
                const blockedBeforeWrite = checkMemoryWriteAllowed(deps, 'memory.save_commitment', ctx);
                if (blockedBeforeWrite) {
                  return blockedBeforeWrite;
                }
                const normalizedValidTo = validToRes.value ?? null;
                const saved = deps.memoryRepo!.addMemoryItem({
                  memoryType: 'procedural',
                  domain: SOFT_COMMITMENT_DOMAIN,
                  title: titleRes.value,
                  content: contentRes.value,
                  tags: tagsRes.value,
                  validFrom: ctx.nowIso,
                  validTo: normalizedValidTo,
                  createdAt: ctx.nowIso,
                  lastConfirmedAt: ctx.nowIso,
                  importance: importanceRes.value,
                  authority: 'ai_inferred',
                  actor: 'ai',
                  reason: 'Agent tool memory.save_commitment',
                });

                const { segmentedText: _ignoredSegmented, ...publicCommitment } = saved;
                void _ignoredSegmented;
                const undoToken = serializeTypedUndoToken({
                  kind: 'memory-create-rollback',
                  domain: 'memoryItems',
                  memoryId: saved.id,
                  expectedPostWriteLastConfirmedAt: saved.lastConfirmedAt,
                  expectedPostWriteHash: computeMemoryItemFingerprint(saved),
                });

                return {
                  kind: 'ok',
                  data: {
                    saved: true,
                    memoryId: saved.id,
                    commitment: publicCommitment,
                    activeCount: existingActive.length + 1,
                    maxActive: MAX_ACTIVE_SOFT_COMMITMENTS,
                  },
                  summary: `已保存温和承诺「${saved.title}」（当前进行中 ${existingActive.length + 1}/${MAX_ACTIVE_SOFT_COMMITMENTS} 项）。`,
                  undoToken,
                  mutatedCollections: ['memoryItems'],
                };
              },
            },
          };
        },
      }),
  };

  const memoryListCommitmentsTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.list_commitments',
      description: `查看当前活跃软承诺（最多 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项）及跟进状态。`,
      parameters: {
        type: 'object',
        properties: {},
      },
    }),
    riskTier: 'read',
    readOnly: true,
    validateArgs: () => ({ ok: true, normalized: {} }),
    execute: async (_args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (isIncognitoActive(deps, ctx)) {
        return blockedOutcome('permission_denied', '无痕模式下禁用软承诺读取。', false);
      }
      if (!deps.memoryRepo) {
        return {
          kind: 'ok',
          data: {
            available: false,
            commitments: [],
            total: 0,
            maxActive: MAX_ACTIVE_SOFT_COMMITMENTS,
          },
          summary: '记忆仓库当前未初始化或不可用，暂无可读取的温和承诺。',
        };
      }

      const snapshot = deps.getSnapshot?.();
      const dbData = isAttachedRefsBlockedByPermissions(snapshot?.settings?.ai)
        ? undefined
        : snapshot;
      const commitments = listSoftCommitmentSummaries({
        memoryRepo: deps.memoryRepo,
        dbData,
        nowIso: ctx.nowIso,
        includeLocalOnly: false,
      });

      const summary = commitments.length === 0
        ? '当前暂无进行中的温和约定。'
        : `当前有 ${commitments.length} 项进行中的温和约定：${commitments
          .map((item) => `「${item.title}」（${SOFT_COMMITMENT_STATUS_LABELS[item.statusLabel] ?? '温和进行中'}）`)
          .join('、')}。`;

      return {
        kind: 'ok',
        data: {
          available: true,
          commitments,
          total: commitments.length,
          maxActive: MAX_ACTIVE_SOFT_COMMITMENTS,
        },
        summary,
      };
    },
  };

  const memoryForgetTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.forget',
      description: '遗忘指定长期记忆或软承诺（需用户确认，支持一键撤销）。',
      parameters: {
        type: 'object',
        required: ['memoryId'],
        properties: {
          memoryId: { type: 'string' },
          reason: { type: 'string' },
        },
      },
    }),
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args) => ({
      ok: true,
      normalized: pickWhitelistedArgs(args, ['memoryId', 'reason']),
    }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      const memoryIdRes = parseNonEmptyString(args.memoryId, 'memoryId');
      const reasonRes = parseOptionalString(args.reason, 'reason');
      const normalizedArgs: Record<string, unknown> =
        memoryIdRes.ok && reasonRes.ok
          ? { memoryId: memoryIdRes.value, ...(reasonRes.value ? { reason: reasonRes.value } : {}) }
          : args;

      return middleware.run({
        toolName: 'memory.forget',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs,
        ctx,
        beforeGuard: () => {
          if (isIncognitoActive(deps, ctx)) {
            return blockedOutcome('permission_denied', '无痕模式下禁用记忆遗忘操作。', false);
          }
          if (!deps.memoryRepo) {
            return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
          }
          const writeBlocked = checkMemoryWriteAllowed(deps, 'memory.forget', ctx);
          if (writeBlocked) {
            return writeBlocked;
          }
          if (!memoryIdRes.ok) {
            return blockedOutcome('validation_error', memoryIdRes.error, true);
          }
          if (!reasonRes.ok) {
            return blockedOutcome('validation_error', reasonRes.error, true);
          }
          return null;
        },
        verifyResumeOcc: ({ storedExpectedVersions }) => verifyMemoryResumeOcc(storedExpectedVersions),
        prepare: async (approved) => {
          const memoryId = (memoryIdRes as { ok: true; value: string }).value;
          const reason = (reasonRes as { ok: true; value: string | undefined }).value;
          const existing = deps.memoryRepo!.getMemoryItem(memoryId);

          if (
            existing
            && (existing.privacyLevel === 'excluded_from_ai' || existing.privacyLevel === 'local_only')
          ) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '该条记忆被设为仅本地或禁止 AI 读取，不能由助手直接删除，请在记忆管理界面手动操作。',
                false,
              ),
            };
          }

          const expectedVersions: AgentExpectedVersion[] = existing
            ? [
                {
                  collection: 'memoryItems',
                  entityId: memoryId,
                  expectedUpdatedAt: existing.lastConfirmedAt,
                  expectedContentHash: computeMemoryItemFingerprint(existing),
                },
              ]
            : [];

          if (!approved) {
            const visibleTitle = existing && existing.privacyLevel === 'standard'
              ? existing.title
              : null;
            const label = visibleTitle ? `遗忘记忆「${visibleTitle}」` : '遗忘该条记忆';
            const summary = visibleTitle
              ? `确认后会先将关于「${visibleTitle}」的长期记忆移出有效记忆，支持在聊天里一键撤销恢复${reason ? `；原因：${reason}` : ''}。`
              : `确认后会先将这条长期记忆移出有效记忆，支持在聊天里一键撤销恢复${reason ? `；原因：${reason}` : ''}。`;
            return {
              ok: true,
              plan: {
                label,
                summary,
                draftArgs: normalizedArgs,
                expectedVersions,
                execute: async () => blockedOutcome('error', '未获审批', false),
              },
            };
          }

          if (!existing) {
            return {
              ok: false,
              outcome: blockedOutcome('not_found', '未找到要遗忘的那条记忆，可能已经被删除了。', false),
            };
          }

          return {
            ok: true,
            plan: {
              label: `遗忘记忆「${existing.title}」`,
              summary: `遗忘关于「${existing.title}」的长期记忆`,
              draftArgs: normalizedArgs,
              expectedVersions,
              execute: async () => {
                const blockedBeforeWrite = checkMemoryWriteAllowed(deps, 'memory.forget', ctx);
                if (blockedBeforeWrite) {
                  return blockedBeforeWrite;
                }
                let undoToken: string | undefined;
                if (typeof deps.memoryRepo!.softForgetMemoryItem === 'function') {
                  const softResult = deps.memoryRepo!.softForgetMemoryItem(memoryId, {
                    ...(reason ? { reason } : {}),
                    actor: ctx.externalClientId ? 'ai' : 'user',
                    nowIso: ctx.nowIso,
                  });
                  if (!softResult.ok) {
                    return blockedOutcome('not_found', '未找到要遗忘的那条记忆，可能已经被删除了。', false);
                  }
                  undoToken = serializeTypedUndoToken({
                    kind: 'memory-restore-soft-forget',
                    domain: 'memoryItems',
                    memoryId,
                    deletedAt: softResult.deletedAt,
                    previousStatus: softResult.previousStatus,
                    previousInvalidAt: softResult.previousInvalidAt,
                    expectedPostWriteDeletedAt: softResult.deletedAt,
                  });
                } else {
                  const forgotten = deps.memoryRepo!.forgetMemoryItem(memoryId, {
                    ...(reason ? { reason } : {}),
                    actor: ctx.externalClientId ? 'ai' : 'user',
                    nowIso: ctx.nowIso,
                  });
                  if (!forgotten) {
                    return blockedOutcome('not_found', '未找到要遗忘的那条记忆，可能已经被删除了。', false);
                  }
                }

                const safeTitle = existing.privacyLevel === 'standard' ? existing.title : undefined;
                return {
                  kind: 'ok',
                  data: {
                    forgotten: true,
                    softDeleted: Boolean(undoToken),
                    memoryId,
                    ...(safeTitle ? { title: safeTitle } : {}),
                  },
                  summary: safeTitle
                    ? `已将关于「${safeTitle}」的记忆移出有效记忆${undoToken ? '，可在聊天中一键撤销恢复' : ''}。`
                    : `已将该条记忆移出有效记忆${undoToken ? '，可在聊天中一键撤销恢复' : ''}。`,
                  ...(undoToken ? { undoToken } : {}),
                  mutatedCollections: ['memoryItems'],
                };
              },
            },
          };
        },
      });
    },
  };

  const profileProposeUpdateTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'profile.propose_update',
      description: '提交用户画像修订提案（不覆写用户锁定字段，遵守冷却期）。',
      parameters: {
        type: 'object',
        required: ['fieldKey', 'proposedValue', 'rationale'],
        properties: {
          fieldKey: {
            type: 'string',
            description: '画像槽位键，如 preferred_name/sleep_target/study_preference/diet_allergies/communication_style',
          },
          proposedValue: { type: 'string' },
          rationale: { type: 'string' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          evidenceRefs: {
            type: 'array',
            items: {
              type: 'object',
              required: ['sourceType', 'sourceId'],
              properties: {
                sourceType: { type: 'string' },
                sourceId: { type: 'string' },
                date: { type: 'string' },
                excerpt: { type: 'string' },
                label: { type: 'string' },
              },
            },
          },
        },
      },
    }),
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => ({
      ok: true,
      normalized: pickWhitelistedArgs(args, [
        'fieldKey',
        'proposedValue',
        'rationale',
        'confidence',
        'evidenceRefs',
      ]),
    }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> =>
      middleware.run({
        toolName: 'profile.propose_update',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        beforeGuard: () => {
          if (isIncognitoActive(deps, ctx)) {
            return blockedOutcome('permission_denied', '无痕模式下禁用画像修订提案。', false);
          }
          if (!deps.memoryRepo) {
            return blockedOutcome('error', '画像仓库当前未初始化或不可用。', false);
          }
          return checkMemoryWriteAllowed(deps, 'profile.propose_update', ctx);
        },
        prepare: async () => {
          const fieldKeyRes = parseNonEmptyString(args.fieldKey, 'fieldKey');
          if (!fieldKeyRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', fieldKeyRes.error, true) };
          }
          const proposedValueRes = parseNonEmptyString(args.proposedValue, 'proposedValue');
          if (!proposedValueRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', proposedValueRes.error, true) };
          }
          const rationaleRes = parseNonEmptyString(args.rationale, 'rationale');
          if (!rationaleRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', rationaleRes.error, true) };
          }
          if (checkBarnum(proposedValueRes.value)) {
            return {
              ok: false,
              outcome: blockedOutcome('validation_error', '画像建议值过于笼统，请给出具体、清晰的个人偏好描述。', true),
            };
          }
          if (containsSensitiveCredential(`${proposedValueRes.value}\n${rationaleRes.value}`).matched) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入个人画像。',
                false,
              ),
            };
          }

          const confidenceRes = parseConfidence(args.confidence, 0.7);
          if (!confidenceRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', confidenceRes.error, true) };
          }
          const evidenceRes = parseEvidenceRefs(args.evidenceRefs);
          if (!evidenceRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', evidenceRes.error, true) };
          }

          const controlCheckText = [
            fieldKeyRes.value,
            proposedValueRes.value,
            rationaleRes.value,
            ...evidenceRes.value.flatMap((ref) => [
              ref.sourceType,
              ref.sourceId,
              ref.date ?? '',
              ref.excerpt ?? '',
              ref.label ?? '',
            ]),
          ].join('\n');
          if (containsControlTagBreakout(controlCheckText)) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似系统控制标签或提示词注入片段，出于安全红线禁止写入个人画像建议。',
                false,
              ),
            };
          }

          const existingField = deps.memoryRepo!.getProfileField(fieldKeyRes.value);
          if (
            existingField?.privacyLevel === 'excluded_from_ai'
            || existingField?.privacyLevel === 'local_only'
          ) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '该画像项已设为不对助手公开或仅本机可见，暂不支持读取或提交修改。',
                false,
              ),
            };
          }
          const displayFieldLabel = formatProfileFieldLabel(fieldKeyRes.value, existingField?.label);

          return {
            ok: true,
            plan: {
              label: `提交「${displayFieldLabel}」画像建议`,
              summary: `提交「${displayFieldLabel}」画像修订提案`,
              draftArgs: args,
              expectedVersions: [],
              execute: async () => {
                const blockedBeforeWrite = checkMemoryWriteAllowed(deps, 'profile.propose_update', ctx);
                if (blockedBeforeWrite) {
                  return blockedBeforeWrite;
                }
                const proposalResult = deps.memoryRepo!.proposeProfileRevision({
                  fieldKey: fieldKeyRes.value,
                  currentValue: existingField?.valueText ?? null,
                  proposedValue: proposedValueRes.value,
                  rationale: rationaleRes.value,
                  evidenceRefs: evidenceRes.value,
                  confidence: confidenceRes.value,
                  nowIso: ctx.nowIso,
                });

                if (!proposalResult.created) {
                  const reasonSummary = proposalResult.reason === 'cooldown'
                    ? `「${displayFieldLabel}」不久前刚选择暂不修改（暂停提示至 ${proposalResult.cooldownUntil ?? '稍后'}），这次先不重复提醒。`
                    : `「${displayFieldLabel}」已经有一条相同内容的修改建议正在等你确认，没有重复提交。`;

                  return {
                    kind: 'ok',
                    data: {
                      created: false,
                      reason: proposalResult.reason,
                      cooldownUntil: proposalResult.cooldownUntil ?? null,
                      proposal: proposalResult.proposal,
                      fieldKey: fieldKeyRes.value,
                      existingAuthority: existingField?.authority ?? null,
                    },
                    summary: reasonSummary,
                  };
                }

                const lockNote = existingField
                  && (existingField.authority === 'user_locked' || existingField.authority === 'user_edited')
                  ? '（你之前手动设置或锁定过这一项，原设置已保留，等待你亲自确认是否采纳）'
                  : '';

                return {
                  kind: 'ok',
                  data: {
                    created: true,
                    proposal: proposalResult.proposal,
                    fieldKey: fieldKeyRes.value,
                    existingAuthority: existingField?.authority ?? null,
                    currentValue: existingField?.valueText ?? null,
                  },
                  summary: `已为你提交「${displayFieldLabel}」的更新建议${lockNote}。`,
                  mutatedCollections: ['memoryItems'],
                };
              },
            },
          };
        },
      }),
  };

  const memoryUpdateTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.update',
      description: '更新长期记忆的置顶、隐私、状态、标题或正文（需确认）。',
      parameters: {
        type: 'object',
        required: ['memoryId'],
        properties: {
          memoryId: { type: 'string' },
          pinned: { type: 'boolean' },
          privacyLevel: { type: 'string', enum: ['standard', 'local_only', 'excluded_from_ai'] },
          status: { type: 'string', enum: ['active', 'archived', 'invalidated'] },
          title: { type: 'string' },
          content: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          reason: { type: 'string' },
        },
      },
    }),
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args) => ({
      ok: true,
      normalized: pickWhitelistedArgs(args, [
        'memoryId',
        'pinned',
        'privacyLevel',
        'status',
        'title',
        'content',
        'tags',
        'reason',
      ]),
    }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> =>
      middleware.run({
        toolName: 'memory.update',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        beforeGuard: () => {
          if (isIncognitoActive(deps, ctx)) {
            return blockedOutcome('permission_denied', '无痕模式下禁用记忆修改操作。', false);
          }
          if (!deps.memoryRepo) {
            return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
          }
          return checkMemoryWriteAllowed(deps, 'memory.update', ctx);
        },
        verifyResumeOcc: ({ storedExpectedVersions }) => verifyMemoryResumeOcc(storedExpectedVersions),
        prepare: async () => {
          const memoryIdRes = parseNonEmptyString(args.memoryId, 'memoryId');
          if (!memoryIdRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', memoryIdRes.error, true) };
          }
          const hasPatch =
            args.pinned !== undefined
            || args.privacyLevel !== undefined
            || args.status !== undefined
            || args.title !== undefined
            || args.content !== undefined
            || args.tags !== undefined;
          if (!hasPatch) {
            return { ok: false, outcome: blockedOutcome('validation_error', '至少需要提供一项要修改的记忆字段。', true) };
          }

          let pinned: boolean | undefined;
          if (args.pinned !== undefined) {
            if (typeof args.pinned !== 'boolean') {
              return { ok: false, outcome: blockedOutcome('validation_error', 'pinned 必须是布尔值', true) };
            }
            pinned = args.pinned;
          }

          let privacyLevel: PrivacyLevel | undefined;
          if (args.privacyLevel !== undefined) {
            if (!VALID_PRIVACY_LEVELS.has(args.privacyLevel as PrivacyLevel)) {
              return { ok: false, outcome: blockedOutcome('validation_error', 'privacyLevel 取值不合法', true) };
            }
            privacyLevel = args.privacyLevel as PrivacyLevel;
          }

          let status: MemoryStatus | undefined;
          if (args.status !== undefined) {
            if (!VALID_MEMORY_STATUSES.has(args.status as MemoryStatus)) {
              return { ok: false, outcome: blockedOutcome('validation_error', 'status 必须是 active、archived 或 invalidated', true) };
            }
            status = args.status as MemoryStatus;
          }

          let title: string | undefined;
          if (args.title !== undefined) {
            const titleRes = parseNonEmptyString(args.title, 'title');
            if (!titleRes.ok) {
              return { ok: false, outcome: blockedOutcome('validation_error', titleRes.error, true) };
            }
            title = titleRes.value;
          }

          let content: string | undefined;
          if (args.content !== undefined) {
            const contentRes = parseNonEmptyString(args.content, 'content');
            if (!contentRes.ok) {
              return { ok: false, outcome: blockedOutcome('validation_error', contentRes.error, true) };
            }
            content = contentRes.value;
          }

          let tags: string[] | undefined;
          if (args.tags !== undefined) {
            const tagsRes = parseTagsArray(args.tags);
            if (!tagsRes.ok) {
              return { ok: false, outcome: blockedOutcome('validation_error', tagsRes.error, true) };
            }
            tags = tagsRes.value;
          }

          const reasonRes = parseOptionalString(args.reason, 'reason');
          if (!reasonRes.ok) {
            return { ok: false, outcome: blockedOutcome('validation_error', reasonRes.error, true) };
          }

          if ((title && checkBarnum(title)) || (content && checkBarnum(content))) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'validation_error',
                '记忆描述过于笼统或属于泛化心理陈述，请改用具体、可核查的表述。',
                true,
              ),
            };
          }

          const combinedText = [title, content, ...(tags ?? [])].filter(Boolean).join('\n');
          if (combinedText && containsSensitiveCredential(combinedText).matched) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入长期记忆。',
                false,
              ),
            };
          }
          if (combinedText && containsControlTagBreakout(combinedText)) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '检测到疑似系统控制标签或提示词注入片段，出于安全红线禁止写入长期记忆。',
                false,
              ),
            };
          }

          const existing = deps.memoryRepo!.getMemoryItem(memoryIdRes.value);
          if (!existing) {
            return { ok: false, outcome: blockedOutcome('not_found', '未找到指定的长期记忆条目。', false) };
          }
          if (
            (existing.authority as string) === 'user_locked'
            || existing.privacyLevel === 'excluded_from_ai'
            || existing.privacyLevel === 'local_only'
          ) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'permission_denied',
                '该条记忆已被锁定或设为仅本地/禁止助手访问，禁止直接修改。',
                false,
              ),
            };
          }

          const draftArgs: Record<string, unknown> = {
            memoryId: memoryIdRes.value,
            ...(pinned !== undefined ? { pinned } : {}),
            ...(privacyLevel !== undefined ? { privacyLevel } : {}),
            ...(status !== undefined ? { status } : {}),
            ...(title !== undefined ? { title } : {}),
            ...(content !== undefined ? { content } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(reasonRes.value ? { reason: reasonRes.value } : {}),
          };

          const expectedVersions: AgentExpectedVersion[] = [
            {
              collection: 'memoryItems',
              entityId: existing.id,
              expectedUpdatedAt: existing.lastConfirmedAt,
              expectedContentHash: computeMemoryItemFingerprint(existing),
            },
          ];

          const changeNotes: string[] = [];
          if (title !== undefined) changeNotes.push(`标题改为「${title}」`);
          if (content !== undefined) changeNotes.push('更新内容');
          if (pinned !== undefined) changeNotes.push(pinned ? '置顶' : '取消置顶');
          if (privacyLevel !== undefined) changeNotes.push('调整隐私级别');
          if (status !== undefined) {
            changeNotes.push(status === 'archived' ? '归档' : status === 'invalidated' ? '标为失效' : '恢复有效');
          }
          if (tags !== undefined) changeNotes.push(`更新标签(${tags.length}个)`);

          return {
            ok: true,
            plan: {
              label: `更新记忆「${existing.title}」`,
              summary: `修改长期记忆「${existing.title}」：${changeNotes.join('、') || '更新属性'}`,
              draftArgs,
              expectedVersions,
              execute: async () => {
                const blockedBeforeWrite = checkMemoryWriteAllowed(deps, 'memory.update', ctx);
                if (blockedBeforeWrite) {
                  return blockedBeforeWrite;
                }
                const updated = deps.memoryRepo!.updateMemoryItem(memoryIdRes.value, {
                  ...(pinned !== undefined ? { pinned } : {}),
                  ...(privacyLevel !== undefined ? { privacyLevel } : {}),
                  ...(status !== undefined ? { status } : {}),
                  ...(title !== undefined ? { title } : {}),
                  ...(content !== undefined ? { content } : {}),
                  ...(tags !== undefined ? { tags } : {}),
                  actor: 'ai',
                  ...(reasonRes.value ? { reason: reasonRes.value } : {}),
                  nowIso: ctx.nowIso,
                });

                if (!updated) {
                  return blockedOutcome('not_found', '未找到指定的长期记忆条目。', false);
                }

                const { segmentedText: _prevSeg, ...beforeSafe } = existing;
                const { segmentedText: _nextSeg, ...afterSafe } = updated;
                void _prevSeg;
                void _nextSeg;
                const undoToken = serializeTypedUndoToken({
                  kind: 'memory-snapshot-restore',
                  domain: 'memoryItems',
                  memoryId: updated.id,
                  previousSnapshot: {
                    memoryType: existing.memoryType,
                    domain: existing.domain,
                    title: existing.title,
                    content: existing.content,
                    tags: [...existing.tags],
                    validFrom: existing.validFrom,
                    validTo: existing.validTo,
                    status: existing.status,
                    importance: existing.importance,
                    confidence: existing.confidence,
                    evidenceCount: existing.evidenceCount,
                    lastAccessedAt: existing.lastAccessedAt,
                    lastConfirmedAt: existing.lastConfirmedAt,
                    pinned: existing.pinned,
                    authority: existing.authority,
                    privacyLevel: existing.privacyLevel,
                  },
                  expectedPostWriteLastConfirmedAt: updated.lastConfirmedAt,
                  expectedPostWriteHash: computeMemoryItemFingerprint(updated),
                });

                return {
                  kind: 'ok',
                  data: {
                    memory: afterSafe,
                    previous: beforeSafe,
                  },
                  summary: `已更新记忆「${updated.title}」。`,
                  undoToken,
                  mutatedCollections: ['memoryItems'],
                };
              },
            },
          };
        },
      }),
  };

  const memoryConsolidateTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.consolidate',
      description: '触发离线记忆整理与衰减归档。',
      parameters: {
        type: 'object',
        properties: {
          lookbackDays: {
            type: 'number',
            description: `回溯天数（1..${MAX_CONSOLIDATION_DAYS}，默认 ${DEFAULT_LOOKBACK_DAYS}）`,
          },
          decayAfterDays: {
            type: 'number',
            description: `衰减归档天数（1..${MAX_CONSOLIDATION_DAYS}，默认 ${DEFAULT_DECAY_AFTER_DAYS}）`,
          },
        },
      },
    }),
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => ({
      ok: true,
      normalized: pickWhitelistedArgs(args, ['lookbackDays', 'decayAfterDays']),
    }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> =>
      middleware.run({
        toolName: 'memory.consolidate',
        defaultRiskTier: 'tier_a',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        beforeGuard: () => {
          if (isIncognitoActive(deps, ctx)) {
            return blockedOutcome('permission_denied', '无痕模式下禁用记忆整理任务。', false);
          }
          if (!deps.memoryRepo) {
            return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
          }
          return checkMemoryWriteAllowed(deps, 'memory.consolidate', ctx);
        },
        prepare: async () => {
          let lookbackDays: number | undefined;
          if (args.lookbackDays !== undefined) {
            if (typeof args.lookbackDays !== 'number' || !Number.isFinite(args.lookbackDays)) {
              return { ok: false, outcome: blockedOutcome('validation_error', 'lookbackDays 必须是有效数字', true) };
            }
            lookbackDays = Math.max(1, Math.min(MAX_CONSOLIDATION_DAYS, Math.trunc(args.lookbackDays)));
          }

          let decayAfterDays: number | undefined;
          if (args.decayAfterDays !== undefined) {
            if (typeof args.decayAfterDays !== 'number' || !Number.isFinite(args.decayAfterDays)) {
              return { ok: false, outcome: blockedOutcome('validation_error', 'decayAfterDays 必须是有效数字', true) };
            }
            decayAfterDays = Math.max(1, Math.min(MAX_CONSOLIDATION_DAYS, Math.trunc(args.decayAfterDays)));
          }

          return {
            ok: true,
            plan: {
              label: '整理长期记忆',
              summary: '触发离线记忆整理与衰减归档',
              draftArgs: args,
              expectedVersions: [],
              execute: async () => {
                const blockedBeforeWrite = checkMemoryWriteAllowed(deps, 'memory.consolidate', ctx);
                if (blockedBeforeWrite) {
                  return blockedBeforeWrite;
                }
                const liveSnapshot = deps.getSnapshot?.();
                const localRecordsBlocked = isAttachedRefsBlockedByPermissions(
                  liveSnapshot?.settings?.ai,
                );
                const emptyDbData: DBData = {
                  tasks: [],
                  habits: [],
                  habitRecords: [],
                  focusLogs: [],
                  countdowns: [],
                  journals: {},
                  courses: [],
                  courseExceptions: [],
                  semesters: [],
                  weeklyReviews: [],
                  sleepRecords: [],
                  dietRecords: [],
                  waterRecords: [],
                  ...(liveSnapshot?.settings ? { settings: liveSnapshot.settings } : {}),
                };
                const dbData: DBData = localRecordsBlocked
                  ? emptyDbData
                  : (liveSnapshot ?? emptyDbData);

                const consolidateFn = deps.consolidateMemories ?? consolidateOfflineMemories;
                const lockedRun = runWithMemoryConsolidationLock(() =>
                  consolidateFn({
                    dbData,
                    memoryRepo: deps.memoryRepo!,
                    ...(lookbackDays !== undefined ? { lookbackDays } : {}),
                    ...(decayAfterDays !== undefined ? { decayAfterDays } : {}),
                    nowIso: ctx.nowIso,
                    shouldAbort: () => {
                      if (ctx.signal?.aborted) return true;
                      if (isBackupOperationInFlightSafe()) return true;
                      if (deps.shouldAbort?.(ctx)) return true;
                      try {
                        deps.checkCanWrite?.('memory.consolidate', ctx);
                      } catch {
                        return true;
                      }
                      return false;
                    },
                  }),
                );

                if (!lockedRun.acquired) {
                  return blockedOutcome('conflict', '后台正在整理长期记忆，请稍后再试。', true);
                }

                return {
                  kind: 'ok',
                  data: { result: lockedRun.value },
                  summary: '已完成近期记忆整理与衰减归档。',
                  mutatedCollections: ['memoryItems'],
                };
              },
            },
          };
        },
      }),
  };

  return [
    memorySaveFactTool,
    memorySaveCommitmentTool,
    memoryListCommitmentsTool,
    memoryForgetTool,
    memoryUpdateTool,
    memoryConsolidateTool,
    profileProposeUpdateTool,
  ];
};
