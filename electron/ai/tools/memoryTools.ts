import type { DBData } from '../../../src/types';
import type { AgentPendingActionDraft } from '../../../src/types/aiAgent';
import type { MemoryEvidenceRef } from '../../../src/types/aiMemory';
import type {
  AgentMemoryRepository,
  MemoryType,
  PrivacyLevel,
} from '../../storage/agentMemoryRepository';
import {
  listSoftCommitmentSummaries,
  MAX_ACTIVE_SOFT_COMMITMENTS,
} from '../memory/softCommitments';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import { freezeToolDefinitions } from '../toolSchemaFreeze';
import { computeIdempotencyKey } from './hitlGate';
import type {
  AgentRegisteredTool,
  AgentToolBlockedCode,
  AgentToolContext,
  AgentToolDefinition,
  AgentToolExecutionOutcome,
} from './toolContract';

export interface MemoryToolsDeps {
  memoryRepo: AgentMemoryRepository | null;
  getSnapshot?: () => DBData;
  isIncognito?: () => boolean;
  isBarnumStatement?: (text: string) => boolean;
}

const VALID_MEMORY_TYPES = new Set<MemoryType>(['episodic', 'semantic', 'procedural']);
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

const blockedOutcome = (
  code: AgentToolBlockedCode | 'permission_denied' | 'validation_error',
  message: string,
  recoverable: boolean,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code: code as unknown as AgentToolBlockedCode,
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
 * 构建 Phase D 长期记忆、温和软承诺与用户画像修订提案工具集（5 项）。
 *
 * 安全约束：
 * - 所有工具均优先检查无痕模式（`deps.isIncognito?.()` 或 `ctx.incognito`），命中时立即阻断且零数据库读写；
 * - `memory.save_fact` 与 `profile.propose_update` 拒绝空内容与巴纳姆效应泛化陈述；
 * - `memory.save_commitment` 强制限制活跃软承诺不超过 `MAX_ACTIVE_SOFT_COMMITMENTS`（3 项）；
 * - `memory.forget` 恒为 Tier B，首次调用必须先返回 `needs_approval` 草稿等待人类批准；
 * - `profile.propose_update` 仅能提交修订提案，绝不覆写 `user_locked` 或 `user_edited` 画像字段。
 */
export const createMemoryTools = (deps: MemoryToolsDeps): AgentRegisteredTool[] => {
  const checkBarnum = (text: string): boolean =>
    deps.isBarnumStatement ? deps.isBarnumStatement(text) : defaultIsBarnumStatement(text);

  const memorySaveFactTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.save_fact',
      description:
        '保存具体、可核查的用户个人事实或偏好记忆（严禁保存空泛或巴纳姆效应笼统描述）。',
      parameters: {
        type: 'object',
        required: ['domain', 'title', 'content'],
        properties: {
          domain: {
            type: 'string',
            description: '记忆所属领域，如 study、sleep、diet、focus、preference、life',
          },
          title: {
            type: 'string',
            description: '简明记忆标题',
          },
          content: {
            type: 'string',
            description: '具体、有事实依据的记忆内容',
          },
          memoryType: {
            type: 'string',
            enum: ['episodic', 'semantic', 'procedural'],
            description: '记忆类型（默认 semantic）',
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '可选标签列表',
          },
          validFrom: {
            type: 'string',
            description: '可选生效起始日期或 ISO 时间字符串',
          },
          importance: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: '重要程度（1-10 整数，默认 5）',
          },
          privacyLevel: {
            type: 'string',
            enum: ['standard', 'local_only', 'excluded_from_ai'],
            description: '隐私级别（默认 standard）',
          },
        },
      },
    }),
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => ({ ok: true, normalized: args }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (isIncognitoActive(deps, ctx)) {
        return blockedOutcome('permission_denied', '无痕模式下禁用记忆写入。', false);
      }
      if (!deps.memoryRepo) {
        return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
      }

      const domainRes = parseNonEmptyString(args.domain, 'domain');
      if (!domainRes.ok) {
        return blockedOutcome('validation_error', domainRes.error, true);
      }
      const titleRes = parseNonEmptyString(args.title, 'title');
      if (!titleRes.ok) {
        return blockedOutcome('validation_error', titleRes.error, true);
      }
      const contentRes = parseNonEmptyString(args.content, 'content');
      if (!contentRes.ok) {
        return blockedOutcome('validation_error', contentRes.error, true);
      }

      let memoryType: MemoryType = 'semantic';
      if (args.memoryType !== undefined) {
        if (typeof args.memoryType !== 'string' || !VALID_MEMORY_TYPES.has(args.memoryType as MemoryType)) {
          return blockedOutcome(
            'validation_error',
            'memoryType 仅支持 episodic / semantic / procedural。',
            true,
          );
        }
        memoryType = args.memoryType as MemoryType;
      }

      let privacyLevel: PrivacyLevel = 'standard';
      if (args.privacyLevel !== undefined) {
        if (
          typeof args.privacyLevel !== 'string'
          || !VALID_PRIVACY_LEVELS.has(args.privacyLevel as PrivacyLevel)
        ) {
          return blockedOutcome(
            'validation_error',
            'privacyLevel 仅支持 standard / local_only / excluded_from_ai。',
            true,
          );
        }
        privacyLevel = args.privacyLevel as PrivacyLevel;
      }

      const tagsRes = parseTagsArray(args.tags);
      if (!tagsRes.ok) {
        return blockedOutcome('validation_error', tagsRes.error, true);
      }
      const importanceRes = parseImportance(args.importance, 5);
      if (!importanceRes.ok) {
        return blockedOutcome('validation_error', importanceRes.error, true);
      }
      const validFromRes = parseOptionalDateOrIsoString(args.validFrom, 'validFrom');
      if (!validFromRes.ok) {
        return blockedOutcome('validation_error', validFromRes.error, true);
      }

      if (checkBarnum(titleRes.value) || checkBarnum(contentRes.value)) {
        return blockedOutcome(
          'validation_error',
          '拒绝保存空泛或巴纳姆式笼统陈述，请提供具体、可核查的个人事实或习惯偏好。',
          true,
        );
      }

      const credentialCheck = containsSensitiveCredential(`${titleRes.value}\n${contentRes.value}`);
      if (credentialCheck.matched) {
        return blockedOutcome(
          'permission_denied',
          '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入长期记忆（即便是仅本地展示也不允许）。',
          false,
        );
      }

      const saved = deps.memoryRepo.addMemoryItem({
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

      return {
        kind: 'ok',
        data: {
          saved: true,
          memoryId: saved.id,
          memory: publicMemory,
        },
        summary: `已记录${domainRes.value}记忆「${saved.title}」（重要度 ${saved.importance}/10）。`,
      };
    },
  };

  const memorySaveCommitmentTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.save_commitment',
      description:
        `保存一项温和的自我约定/软承诺（最多同时保留 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项活跃软承诺）。`,
      parameters: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: {
            type: 'string',
            description: '温和承诺简短标题，如「23:30 前放下手机准备休息」',
          },
          content: {
            type: 'string',
            description: '具体、低门槛且自主的行动约定说明',
          },
          validTo: {
            type: 'string',
            description: '可选参考截止日期或 ISO 时间字符串，不传表示长期温和跟进',
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '可选标签列表',
          },
          importance: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: '重要程度（1-10 整数，默认 6）',
          },
        },
      },
    }),
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => ({ ok: true, normalized: args }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (isIncognitoActive(deps, ctx)) {
        return blockedOutcome('permission_denied', '无痕模式下禁用软承诺保存。', false);
      }
      if (!deps.memoryRepo) {
        return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
      }

      const titleRes = parseNonEmptyString(args.title, 'title');
      if (!titleRes.ok) {
        return blockedOutcome('validation_error', titleRes.error, true);
      }
      const contentRes = parseNonEmptyString(args.content, 'content');
      if (!contentRes.ok) {
        return blockedOutcome('validation_error', contentRes.error, true);
      }

      if (checkBarnum(titleRes.value) || checkBarnum(contentRes.value)) {
        return blockedOutcome(
          'validation_error',
          '软承诺内容过于笼统或属于巴纳姆式泛化描述，请写明具体可落地的小约定。',
          true,
        );
      }

      const credentialCheck = containsSensitiveCredential(`${titleRes.value}\n${contentRes.value}`);
      if (credentialCheck.matched) {
        return blockedOutcome(
          'permission_denied',
          '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入软承诺。',
          false,
        );
      }

      const validToRes = parseOptionalDateOrIsoString(args.validTo, 'validTo');
      if (!validToRes.ok) {
        return blockedOutcome('validation_error', validToRes.error, true);
      }
      const tagsRes = parseTagsArray(args.tags);
      if (!tagsRes.ok) {
        return blockedOutcome('validation_error', tagsRes.error, true);
      }
      const importanceRes = parseImportance(args.importance, 6);
      if (!importanceRes.ok) {
        return blockedOutcome('validation_error', importanceRes.error, true);
      }

      const existingActive = deps.memoryRepo.searchMemories({
        domains: [SOFT_COMMITMENT_DOMAIN],
        includeArchived: false,
        includeInvalidated: false,
        includeExcluded: true,
        limit: 10,
        nowIso: ctx.nowIso,
      });

      if (existingActive.length >= MAX_ACTIVE_SOFT_COMMITMENTS) {
        return blockedOutcome(
          'validation_error',
          `当前已有 ${existingActive.length} 项进行中的温和软承诺，已达到最多 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项的上限；请先完成、归档或遗忘其中一项再新建。`,
          true,
        );
      }

      const saved = deps.memoryRepo.addMemoryItem({
        memoryType: 'procedural',
        domain: SOFT_COMMITMENT_DOMAIN,
        title: titleRes.value,
        content: contentRes.value,
        tags: tagsRes.value,
        validFrom: ctx.nowIso,
        validTo: validToRes.value ?? null,
        createdAt: ctx.nowIso,
        lastConfirmedAt: ctx.nowIso,
        importance: importanceRes.value,
        authority: 'ai_inferred',
        actor: 'ai',
        reason: 'Agent tool memory.save_commitment',
      });

      const { segmentedText: _ignoredSegmented, ...publicCommitment } = saved;
      void _ignoredSegmented;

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
      };
    },
  };

  const memoryListCommitmentsTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'memory.list_commitments',
      description:
        `查看当前活跃的温和软承诺（最多 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项）及结合近期行为日志的非惩罚性跟进状态。`,
      parameters: {
        type: 'object',
        properties: {},
      },
    }),
    riskTier: 'tier_a',
    readOnly: true,
    validateArgs: (args) => ({ ok: true, normalized: args }),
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

      const dbData = deps.getSnapshot?.();
      const commitments = listSoftCommitmentSummaries({
        memoryRepo: deps.memoryRepo,
        dbData,
        nowIso: ctx.nowIso,
        includeLocalOnly: false,
      });

      const summary = commitments.length === 0
        ? '当前暂无进行中的温和承诺。'
        : `当前有 ${commitments.length} 项进行中的温和承诺：${commitments
          .map((item) => `「${item.title}」（${item.statusLabel}）`)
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
      description:
        '永久遗忘（级联物理删除）指定的长期记忆或软承诺条目；属于 Tier B 高敏感操作，必须先经用户明确确认。',
      parameters: {
        type: 'object',
        required: ['memoryId'],
        properties: {
          memoryId: {
            type: 'string',
            description: '要永久遗忘的记忆条目 ID',
          },
          reason: {
            type: 'string',
            description: '可选遗忘原因说明',
          },
        },
      },
    }),
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args) => ({ ok: true, normalized: args }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (isIncognitoActive(deps, ctx)) {
        return blockedOutcome('permission_denied', '无痕模式下禁用记忆遗忘操作。', false);
      }
      if (!deps.memoryRepo) {
        return blockedOutcome('error', '记忆仓库当前未初始化或不可用。', false);
      }

      const memoryIdRes = parseNonEmptyString(args.memoryId, 'memoryId');
      if (!memoryIdRes.ok) {
        return blockedOutcome('validation_error', memoryIdRes.error, true);
      }
      const reasonRes = parseOptionalString(args.reason, 'reason');
      if (!reasonRes.ok) {
        return blockedOutcome('validation_error', reasonRes.error, true);
      }

      const memoryId = memoryIdRes.value;
      const reason = reasonRes.value;
      const normalizedArgs: Record<string, unknown> = {
        memoryId,
        ...(reason ? { reason } : {}),
      };

      const toolCallId = ctx.currentToolCallId?.trim() ?? '';
      const idempotencyKey = computeIdempotencyKey(
        ctx.runId,
        toolCallId,
        'memory.forget',
        normalizedArgs,
      );

      const approved =
        (toolCallId.length > 0 && Boolean(ctx.approvedToolCallIds?.has(toolCallId)))
        || Boolean(ctx.approvedIdempotencyKeys?.has(idempotencyKey));

      if (!approved) {
        const previewItem = deps.memoryRepo.getMemoryItem(memoryId);
        const visibleTitle = previewItem && previewItem.privacyLevel === 'standard'
          ? previewItem.title
          : null;
        const label = visibleTitle
          ? `永久遗忘记忆「${visibleTitle}」`
          : `永久遗忘记忆 ${memoryId}`;
        const summary = visibleTitle
          ? `将永久删除记忆「${visibleTitle}」（ID: ${memoryId}）及其来源出处与检索索引，操作不可撤销${reason ? `；原因：${reason}` : ''}。`
          : `将永久删除记忆条目（ID: ${memoryId}）及其来源出处与检索索引，操作不可撤销${reason ? `；原因：${reason}` : ''}。`;

        const draft: AgentPendingActionDraft = {
          toolCallId,
          toolName: 'memory.forget',
          riskTier: 'tier_b',
          label,
          summary,
          args: normalizedArgs,
          expectedVersions: [],
          idempotencyKey,
        };

        return {
          kind: 'needs_approval',
          draft,
        };
      }

      const existing = deps.memoryRepo.getMemoryItem(memoryId);
      if (!existing) {
        return blockedOutcome('not_found', `未找到记忆条目「${memoryId}」，无法执行遗忘。`, false);
      }

      const forgotten = deps.memoryRepo.forgetMemoryItem(memoryId, {
        ...(reason ? { reason } : {}),
        actor: 'user',
        nowIso: ctx.nowIso,
      });

      if (!forgotten) {
        return blockedOutcome('not_found', `未找到记忆条目「${memoryId}」，无法执行遗忘。`, false);
      }

      const safeTitle = existing.privacyLevel === 'standard' ? existing.title : undefined;

      return {
        kind: 'ok',
        data: {
          forgotten: true,
          memoryId,
          ...(safeTitle ? { title: safeTitle } : {}),
        },
        summary: safeTitle
          ? `已永久遗忘记忆「${safeTitle}」（${memoryId}），并写入审计日志。`
          : `已永久遗忘记忆条目「${memoryId}」，并写入审计日志。`,
      };
    },
  };

  const profileProposeUpdateTool: AgentRegisteredTool = {
    definition: freezeDefinition({
      name: 'profile.propose_update',
      description:
        '为用户画像字段提交修订提案（绝不直接覆盖 user_locked 或 user_edited 字段，并遵守被拒冷却期）。',
      parameters: {
        type: 'object',
        required: ['fieldKey', 'proposedValue', 'rationale'],
        properties: {
          fieldKey: {
            type: 'string',
            description: '目标画像字段唯一键，如 sleep_target、focus_peak_window',
          },
          proposedValue: {
            type: 'string',
            description: '建议更新后的具体画像值',
          },
          rationale: {
            type: 'string',
            description: '提出该画像修订提案的依据与理由',
          },
          confidence: {
            type: 'number',
            minimum: 0,
            maximum: 1,
            description: '置信度（0-1 之间，默认 0.7）',
          },
          evidenceRefs: {
            type: 'array',
            description: '可选证据出处列表',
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
    validateArgs: (args) => ({ ok: true, normalized: args }),
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (isIncognitoActive(deps, ctx)) {
        return blockedOutcome('permission_denied', '无痕模式下禁用画像修订提案。', false);
      }
      if (!deps.memoryRepo) {
        return blockedOutcome('error', '画像仓库当前未初始化或不可用。', false);
      }

      const fieldKeyRes = parseNonEmptyString(args.fieldKey, 'fieldKey');
      if (!fieldKeyRes.ok) {
        return blockedOutcome('validation_error', fieldKeyRes.error, true);
      }
      const proposedValueRes = parseNonEmptyString(args.proposedValue, 'proposedValue');
      if (!proposedValueRes.ok) {
        return blockedOutcome('validation_error', proposedValueRes.error, true);
      }
      const rationaleRes = parseNonEmptyString(args.rationale, 'rationale');
      if (!rationaleRes.ok) {
        return blockedOutcome('validation_error', rationaleRes.error, true);
      }

      if (checkBarnum(proposedValueRes.value)) {
        return blockedOutcome(
          'validation_error',
          '画像建议值过于空泛或属于巴纳姆式笼统描述，请给出具体可核查的表述。',
          true,
        );
      }

      const credentialCheck = containsSensitiveCredential(
        `${proposedValueRes.value}\n${rationaleRes.value}`,
      );
      if (credentialCheck.matched) {
        return blockedOutcome(
          'permission_denied',
          '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入个人画像。',
          false,
        );
      }

      const confidenceRes = parseConfidence(args.confidence, 0.7);
      if (!confidenceRes.ok) {
        return blockedOutcome('validation_error', confidenceRes.error, true);
      }
      const evidenceRes = parseEvidenceRefs(args.evidenceRefs);
      if (!evidenceRes.ok) {
        return blockedOutcome('validation_error', evidenceRes.error, true);
      }

      const existingField = deps.memoryRepo.getProfileField(fieldKeyRes.value);
      if (
        existingField?.privacyLevel === 'excluded_from_ai'
        || existingField?.privacyLevel === 'local_only'
      ) {
        return blockedOutcome(
          'permission_denied',
          `画像字段「${fieldKeyRes.value}」已设为对 AI 不可见或仅本地展示（${existingField.privacyLevel}），禁止读取或提出修订。`,
          false,
        );
      }

      const proposalResult = deps.memoryRepo.proposeProfileRevision({
        fieldKey: fieldKeyRes.value,
        currentValue: existingField?.valueText ?? null,
        proposedValue: proposedValueRes.value,
        rationale: rationaleRes.value,
        evidenceRefs: evidenceRes.value,
        confidence: confidenceRes.value,
        nowIso: ctx.nowIso,
      });

      const fieldLabel = existingField?.label || fieldKeyRes.value;

      if (!proposalResult.created) {
        const reasonSummary = proposalResult.reason === 'cooldown'
          ? `画像字段「${fieldLabel}」正处于被拒冷却期（至 ${proposalResult.cooldownUntil ?? '未知时间'}），本次未创建修订提案（reason: cooldown）。`
          : `画像字段「${fieldLabel}」已存在相同的待确认修订提案（${proposalResult.proposal?.id ?? ''}），未重复创建（reason: already_pending）。`;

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
        ? `（原字段为 ${existingField.authority}，已保留原值等待用户确认）`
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
        summary: `已为画像字段「${fieldLabel}」提交修订提案 ${proposalResult.proposal.id}${lockNote}。`,
      };
    },
  };

  return [
    memorySaveFactTool,
    memorySaveCommitmentTool,
    memoryListCommitmentsTool,
    memoryForgetTool,
    profileProposeUpdateTool,
  ];
};
