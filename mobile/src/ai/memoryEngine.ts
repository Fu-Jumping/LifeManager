import type {
  AgentMemoryCenterSnapshot,
  MemoryEvidenceRef,
  MemoryItemView,
  MemoryType,
  PrivacyLevel,
  ProfileAuthority,
  SoftCommitmentSummary,
  UserProfileFieldView,
} from '@/shared/desktopCore';
import type { AiMemoryRepository, ProposeProfileRevisionResult, UpsertProfileFieldResult } from '@/storage/aiMemoryRepository';

export const PROFILE_FIELD_SLOTS_MAX = 12;
export const PROFILE_TOKEN_BUDGET_DEFAULT = 700;
export const MEMORY_TOKEN_BUDGET_DEFAULT = 900;
export const SOFT_COMMITMENTS_TOKEN_BUDGET_DEFAULT = 300;
export const MEMORY_TAIL_TOTAL_TOKEN_BUDGET_DEFAULT = 2200;
export const MIN_PROMOTION_DISTINCT_DAYS = 3;

const CJK_HANZI_REGEX = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const FULLWIDTH_PUNCT_REGEX = /[\u3000-\u303f\uff00-\uffef]/g;
const MEANINGFUL_CHAR_REGEX = /[\u3400-\u4dbf\u4e00-\u9fffA-Za-z0-9]/;
const MS_PER_DAY = 86_400_000;

const AUTHORITY_RANK: Record<ProfileAuthority, number> = {
  user_locked: 3,
  user_edited: 2,
  ai_inferred: 1,
};

const STRONG_CONCRETE_ANCHOR_PATTERNS: readonly RegExp[] = [
  /(?:^|[^\d])\d{1,2}[:：]\d{2}(?:[^\d]|$)/,
  /(?:早上|早晨|清晨|上午|中午|下午|傍晚|晚上|夜间|夜里|凌晨|半夜)\s*\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分))?/u,
  /(?:^|[^\d])(?:[01]?\d|2[0-3])\s*点(?:\s*(?:半|\d{1,2}\s*分))?(?:前|后|左右|整|准时|准点|睡|起|喝|吃|开|去|开始|结束)/u,
  /\d+(?:\.\d+)?\s*(?:小时|分钟|min|hrs?|hours?|minutes?|公里|km|米|ml|毫升|升|克|kg|斤|公斤|kcal|千卡|大卡|字|篇|行|页|道题|题|章|套|次|组|杯)/iu,
  /\b(?:19|20)\d{2}[-/年]\d{1,2}/,
  /\d{1,2}月\d{1,2}[日号]/,
  /(?:每?周[一二三四五六日天]|工作日|周末)(?:早上|早晨|上午|中午|下午|傍晚|晚上|晚)?(?:去|在|做|写|跑|练|复盘|开|学|看|整理|固定)/u,
  /(?:叫我|称呼我|喊我|昵称|\bcall\s+me\b)/iu,
  /(?:简短|简洁|精炼|直接给结论|先给结论|分点|列清单|列表|表格|Markdown|少用感叹号|不要表情|不用emoji|用中文|用英文|专注时[^，。！？\n]{0,8}(?:被打断|勿扰|安静)|不喜欢[^，。！？\n]{0,8}被打断|\bconcise\b|\bbullet\b)/iu,
  /(?:咖啡|美式|拿铁|摩卡|卡布|咖啡因|绿茶|红茶|乌龙茶|奶茶|戒糖|控糖|少油|少盐|不吃辣|香菜|花生|海鲜|牛奶|乳糖|麸质|过敏|不耐受|素食|生酮|轻食|夜宵|\bcoffee\b|\bcaffeine\b|\blatte\b|\bamericano\b|\ballergy\b|\blactose\b)/iu,
  /(?:考研|考公|四级|六级|雅思|托福|GRE|GMAT|法考|CPA|教资|期末|期中|高数|线代|概率论|微积分|数据结构|毕业论文|开题报告|毕设|答辩|面试|周报|LeetCode|TypeScript|React|Python|LifeManager|青竹|图书馆|自习室|实验室|操场|健身房|跑步|慢跑|游泳|骑行|力量训练|拉伸|瑜伽|冥想|番茄钟|弹钢琴|练琴)/iu,
];

const BARNUM_OR_VAGUE_PATTERNS: readonly RegExp[] = [
  /(?:有时|有时候|偶尔).{0,14}(?:外向|内向|开朗|沉默|社恐|社牛|果断|犹豫|自信|自卑|积极|消极|独立|依赖|理性|感性).{0,14}(?:有时|有时候|但|却|又).{0,14}(?:外向|内向|开朗|沉默|社恐|社牛|果断|犹豫|自信|自卑|积极|消极|独立|依赖|理性|感性)/u,
  /(?:外向|内向|理性|感性|开朗|敏感|果断|犹豫|坚强|脆弱|自信|自卑).{0,8}(?:与|和|又|但|却|兼备|并存|之间)/u,
  /(?:追求|渴望|向往)(?:进步|成长|自由|完美|卓越|成功|极致效率).{0,10}(?:又|但|却|同时).{0,10}(?:渴望|害怕|需要|追求|容易)?(?:安稳|安定|舒适|稳定|确定|平静|松弛|三分钟热度)/u,
  /(?:既|一方面).{1,16}(?:又|也|另一方面|同时).{1,16}(?:渴望|追求|向往|害怕|焦虑|妥协|突破)/u,
  /(?:表面|外表|看起来).{1,16}(?:其实|内心|实际|骨子里).{1,16}/u,
  /(?:外冷内热|外柔内刚|嘴硬心软|刀子嘴豆腐心)/u,
  /(?:内心(?:细腻|敏感|柔软|丰富|强大|脆弱|平静|笃定|世界)|心思细腻|敏感(?:且|而|又)?(?:独立|多疑|善良)|温柔(?:而|且)?坚定|慢热型?(?:人格)?|完美主义(?:倾向|人格|者)?|讨好型人格|回避型|焦虑型依恋)/u,
  /(?:顺应(?:内心|自然|生命)?(?:的)?节律|跟随内心(?:的声音)?|忠于自己|与自己和解|寻找内心的平静|保持内心的?松弛|精神世界丰富|有自己(?:的)?小宇宙|成为更好的自己|对未知充满好奇|富有同理心|共情能力强|直觉敏锐|天生的思考者)/u,
  /(?:渴望自由与松弛感|多一点松弛感|追求自我成长|注重生活品质|生活态度积极|热爱生活但偶尔迷茫|对未来充满期待|偶尔会感到迷茫|渴望被理解)/u,
  /(?:星座|水逆|塔罗|运势|星盘|上升星座|太阳星座|命中注定|宇宙能量|磁场|\bMBTI\b|\b(?:INFP|INFJ|INTJ|INTP|ENFP|ENFJ|ENTP|ENTJ|ISFP|ISFJ|ISTP|ISTJ|ESFP|ESFJ|ESTP|ESTJ)\b)/iu,
  /(?:性格|人格|脾气|气质|心态|这个人)(?:比较|偏|很|十分|非常)?(?:温和|善良|细腻|敏感|开朗|内向|外向|复杂|矛盾|佛系|多愁善感|慢热)|凡事随缘/u,
  /^(?:暂无|待定|不知道|一般般|还好|还行|随便|都可以|\bTBD\b|\bN\/A\b|\bnone\b)$/iu,
  /\b(?:sometimes\s+extrovert(?:ed)?\s+(?:and|sometimes)\s+introvert(?:ed)?|extrovert(?:ed)?\s+and\s+introvert(?:ed)?|seeks?\s+(?:growth|progress)\s+(?:yet|while|and)\s+crav(?:e|es|ing)\s+stability|sensitive\s+(?:on\s+the\s+inside|soul)|horoscope|zodiac|astrolog)/i,
];

const SENSITIVE_VENDOR_REGEX =
  /(?:(?<![A-Za-z0-9_-])(?:sk-[A-Za-z0-9_-]{12,}|sk-proj-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Pwd#[A-Za-z0-9!@#$%^&*_+\-=?.]{3,}|xoxb-[A-Za-z0-9-]{12,}|lmfg_[A-Za-z0-9_-]{8,}|pk_(?:live|test)_[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._~+/-]{16,}={0,2})(?![A-Za-z0-9_-])|-----BEGIN\s+[A-Z ]*PRIVATE KEY-----)/;

const SENSITIVE_PASSWORD_REGEX =
  /(?:(?:网银密码|银行卡密码|取款密码|提现密码|支付密码|登录密码|开机密码|交易密码|账号密码|微信密码|邮箱密码|解锁密码|卡密|密码|口令|pin\s*码)|(?<![A-Za-z0-9_-])(?:password|passwd|passcode|pin)(?![A-Za-z0-9_-]))\s*(?:(?:大概是|应该是|是|为|改为|改成|设为|设置为)\s*[:：=]?\s*|[:：=]\s*)["'「『“‘]?(?<val>(?:(?:\d{1,3}\s+){1,5}\d{1,3}|[A-Za-z0-9!@#$%^&*_+\-=?.]{4,}))/giu;

const SENSITIVE_API_SECRET_REGEX =
  /(?:(?:API\s*)?(?:秘钥|密钥)|(?<![A-Za-z0-9_-])(?:apikey|api_key|api-key|secret_key|secret-key|access_token|auth_token|token)(?![A-Za-z0-9_-]))\s*(?:(?:是|为|改为|改成)\s*[:：=]?\s*|[:：=]\s*)["'「『“‘]?(?<val>[A-Za-z0-9!@#$%^&*_+\-=?.~/]{6,})/giu;

const SENSITIVE_BANK_CARD_REGEX =
  /(?:(?:银行卡|储蓄卡|借记卡|信用卡|卡号)[^\d]{0,10}(?:\d[\s-]?){15,19}\d|(?<!\d)62\d{2}(?:[\s-]?\d{4}){3}(?:[\s-]?\d{1,3})?(?!\d))/u;

const BENIGN_PLACEHOLDER_REGEX = /^(?:true|false|null|none|undefined|empty|default)$/i;

const CONTROL_TAG_BREAKOUT_REGEX =
  /<\/?(?:recalled_memories|stable_user_profile|active_soft_commitments|system_reminder|instructions)\b[^>]*>|<\|im_(?:start|end)\|>/iu;

export const escapeMemoryPromptControlTags = (text: string): string =>
  text
    .replace(
      /<(\/?(?:recalled_memories|stable_user_profile|active_soft_commitments|system_reminder|instructions)\b[^>]*)>/giu,
      '[$1]',
    )
    .replace(/<\|(im_(?:start|end))\|>/giu, '[$1]');

export const containsControlTagBreakout = (text: string): boolean =>
  typeof text === 'string' && CONTROL_TAG_BREAKOUT_REGEX.test(text);

/**
 * 判断文本是否包含可验证的明文密码、API 密钥、私钥或银行卡号等高敏凭证。
 */
export const containsSensitiveCredential = (
  text: string,
): { matched: boolean; reason?: string } => {
  if (typeof text !== 'string' || !text.trim()) {
    return { matched: false };
  }
  const normalized = text.trim();
  if (SENSITIVE_VENDOR_REGEX.test(normalized)) {
    return { matched: true, reason: '检测到疑似 API 密钥或私钥凭证特征' };
  }
  for (const match of normalized.matchAll(SENSITIVE_PASSWORD_REGEX)) {
    const val = (match.groups?.val ?? '').trim();
    if (val && !BENIGN_PLACEHOLDER_REGEX.test(val)) {
      return { matched: true, reason: '检测到疑似明文密码或口令' };
    }
  }
  for (const match of normalized.matchAll(SENSITIVE_API_SECRET_REGEX)) {
    const val = (match.groups?.val ?? '').trim();
    if (val && !BENIGN_PLACEHOLDER_REGEX.test(val)) {
      return { matched: true, reason: '检测到疑似明文密钥或访问令牌' };
    }
  }
  if (SENSITIVE_BANK_CARD_REGEX.test(normalized)) {
    return { matched: true, reason: '检测到疑似银行卡号' };
  }
  return { matched: false };
};

export const estimateTokenCount = (text: string): number => {
  if (!text) return 0;
  const cjk = text.match(CJK_HANZI_REGEX)?.length ?? 0;
  const fw = text.match(FULLWIDTH_PUNCT_REGEX)?.length ?? 0;
  const rest = Math.max(0, text.length - cjk - fw);
  return Math.ceil(cjk * 1.5 + fw + rest / 3.5);
};

export const hasConcreteBehavioralAnchor = (text: string): boolean => {
  if (typeof text !== 'string' || !text.trim()) return false;
  return STRONG_CONCRETE_ANCHOR_PATTERNS.some((pattern) => pattern.test(text));
};

/**
 * 巴纳姆效应 / 空洞算命体守卫：拦截无具体行为锚点的泛化标签。
 */
export const isBarnumOrVagueStatement = (text: string): boolean => {
  if (typeof text !== 'string') return true;
  const normalized = text.trim();
  if (!normalized || !MEANINGFUL_CHAR_REGEX.test(normalized)) return true;
  if (hasConcreteBehavioralAnchor(normalized)) return false;
  return BARNUM_OR_VAGUE_PATTERNS.some((pattern) => pattern.test(normalized));
};

export interface SaveMemoryFactInput {
  memoryType?: MemoryType;
  domain: string;
  title: string;
  content: string;
  tags?: string[];
  validFrom: string;
  validTo?: string | null;
  importance?: number;
  confidence?: number;
  pinned?: boolean;
  privacyLevel?: PrivacyLevel;
  sourceType?: string;
  sourceId?: string;
  sourceDate?: string;
  sourceExcerpt?: string;
  nowIso: string;
}

export type SaveMemoryFactResult =
  | { ok: true; item: MemoryItemView }
  | { ok: false; code: 'barnum_rejected' | 'credential_blocked' | 'empty_content'; message: string };

/**
 * 带反巴纳姆与凭证拦截的记忆写入入口。
 */
export const saveGuardedMemoryFact = async (
  aiMemory: AiMemoryRepository,
  input: SaveMemoryFactInput,
): Promise<SaveMemoryFactResult> => {
  const title = input.title.trim();
  const content = input.content.trim();
  if (!title || !content) {
    return {
      ok: false,
      code: 'empty_content',
      message: '记忆标题与内容不能为空。',
    };
  }

  const credCheck = containsSensitiveCredential(`${title}\n${content}\n${(input.tags ?? []).join('\n')}`);
  if (credCheck.matched) {
    return {
      ok: false,
      code: 'credential_blocked',
      message: `已拦截高敏凭证写入：${credCheck.reason ?? '疑似包含密钥或密码'}`,
    };
  }

  if (isBarnumOrVagueStatement(content) || (isBarnumOrVagueStatement(title) && !hasConcreteBehavioralAnchor(content))) {
    return {
      ok: false,
      code: 'barnum_rejected',
      message: '该描述过于空洞泛化（缺乏时间、频率、对象等具体行为锚点），已拒绝写入长期记忆。',
    };
  }

  const item = await aiMemory.addMemoryItem({
    memoryType: input.memoryType ?? 'episodic',
    domain: input.domain,
    title,
    content,
    segmentedText: `${title} ${content} ${(input.tags ?? []).join(' ')}`,
    tags: input.tags ?? [],
    validFrom: input.validFrom,
    validTo: input.validTo ?? null,
    createdAt: input.nowIso,
    status: 'active',
    importance: input.importance ?? 6,
    confidence: input.confidence ?? 0.8,
    evidenceCount: 1,
    lastAccessedAt: input.nowIso,
    lastConfirmedAt: input.nowIso,
    pinned: input.pinned ?? false,
    authority: 'ai_inferred',
    privacyLevel: input.privacyLevel ?? 'standard',
    provenance: input.sourceId
      ? [
          {
            sourceType: input.sourceType ?? 'chat',
            sourceId: input.sourceId,
            sourceDate: input.sourceDate ?? input.validFrom,
            sourceExcerpt: input.sourceExcerpt ?? content.slice(0, 120),
            createdAt: input.nowIso,
          },
        ]
      : [],
    actor: 'ai',
    reason: 'agent_save_fact',
  });

  return { ok: true, item };
};

export interface ProposeOrUpdateProfileInput {
  fieldKey: string;
  category: string;
  label: string;
  proposedValue: string;
  rationale: string;
  evidenceRefs: readonly MemoryEvidenceRef[];
  confidence?: number;
  actor: 'user' | 'ai';
  lock?: boolean;
  privacyLevel?: PrivacyLevel;
  nowIso: string;
}

export type ProposeOrUpdateProfileOutcome =
  | { kind: 'updated'; result: UpsertProfileFieldResult }
  | { kind: 'proposal_created'; result: ProposeProfileRevisionResult }
  | { kind: 'blocked'; code: 'barnum_rejected' | 'credential_blocked' | 'privacy_restricted'; message: string };

/**
 * AI 写入用户画像时强制遵守 `user_locked` 保护：
 * - 若字段已设为 `local_only` / `excluded_from_ai` 且 `actor === 'ai'`，立即拦截且不创建建议；
 * - 若字段已锁定且 `actor === 'ai'`，绝不覆写，改为在 `profile_revision_proposals` 创建修订建议；
 * - 同步执行反巴纳姆与敏感凭证守卫。
 */
export const applyGuardedProfileMutation = async (
  aiMemory: AiMemoryRepository,
  input: ProposeOrUpdateProfileInput,
): Promise<ProposeOrUpdateProfileOutcome> => {
  const existing = await aiMemory.getProfileField(input.fieldKey);
  if (input.actor === 'ai' && existing && existing.privacyLevel !== 'standard') {
    return {
      kind: 'blocked',
      code: 'privacy_restricted',
      message: '该画像字段已设为仅本地或禁止 AI 读取，无法由助手读取或修改。',
    };
  }

  const credCheck = containsSensitiveCredential(
    `${input.label}\n${input.proposedValue}\n${input.rationale}`,
  );
  if (credCheck.matched) {
    return {
      kind: 'blocked',
      code: 'credential_blocked',
      message: `已拦截高敏凭证写入画像：${credCheck.reason ?? '疑似包含密钥或密码'}`,
    };
  }
  if (input.actor === 'ai' && isBarnumOrVagueStatement(input.proposedValue)) {
    return {
      kind: 'blocked',
      code: 'barnum_rejected',
      message: '画像内容缺少具体行为锚点，已拒绝保存空洞描述。',
    };
  }

  if (input.actor === 'ai' && existing && existing.authority === 'user_locked') {
    const proposalResult = await aiMemory.proposeProfileRevision({
      fieldKey: input.fieldKey,
      currentValue: existing.valueText,
      proposedValue: input.proposedValue,
      rationale: input.rationale,
      evidenceRefs: input.evidenceRefs,
      confidence: input.confidence ?? 0.82,
      nowIso: input.nowIso,
    });
    return { kind: 'proposal_created', result: proposalResult };
  }

  const authority: ProfileAuthority =
    input.actor === 'user'
      ? input.lock
        ? 'user_locked'
        : existing?.authority === 'user_locked'
          ? 'user_locked'
          : 'user_edited'
      : 'ai_inferred';

  const upsertResult = await aiMemory.upsertProfileField({
    fieldKey: input.fieldKey,
    category: input.category,
    label: input.label,
    valueText: input.proposedValue,
    actor: input.actor,
    authority,
    confidence: input.confidence ?? (input.actor === 'user' ? 1 : 0.78),
    evidenceCount: Math.max(1, input.evidenceRefs.length),
    evidenceRefs: input.evidenceRefs,
    privacyLevel:
      input.actor === 'user'
        ? (input.privacyLevel ?? existing?.privacyLevel ?? 'standard')
        : (existing?.privacyLevel ?? 'standard'),
    reason: input.rationale,
    nowIso: input.nowIso,
  });

  if (!upsertResult.ok && upsertResult.blockedByUserLock) {
    const proposalResult = await aiMemory.proposeProfileRevision({
      fieldKey: input.fieldKey,
      currentValue: upsertResult.field.valueText,
      proposedValue: input.proposedValue,
      rationale: input.rationale,
      evidenceRefs: input.evidenceRefs,
      confidence: input.confidence ?? 0.82,
      nowIso: input.nowIso,
    });
    return { kind: 'proposal_created', result: proposalResult };
  }

  return { kind: 'updated', result: upsertResult };
};

export interface ConsolidateMemoriesResult {
  scanned: number;
  promotedToSemantic: number;
  promotedIds: string[];
  invalidatedIds: string[];
  skippedCredentialCount: number;
  skippedBarnumCount: number;
}

const normalizePromotionKey = (item: MemoryItemView): string => {
  const slotTag = item.tags.find((tag) => tag.startsWith('slot:'));
  if (slotTag) {
    return `${item.domain}::${slotTag}`;
  }
  const normalizedTitle = item.title.trim().toLowerCase().replace(/[\s，。！？、:：\-_]+/g, '');
  return `${item.domain}::${normalizedTitle}`;
};

const collectDistinctDays = (items: readonly MemoryItemView[]): Set<string> => {
  const days = new Set<string>();
  for (const item of items) {
    if (item.validFrom && /^\d{4}-\d{2}-\d{2}/.test(item.validFrom)) {
      days.add(item.validFrom.slice(0, 10));
    }
    for (const prov of item.provenance) {
      if (prov.sourceDate && /^\d{4}-\d{2}-\d{2}/.test(prov.sourceDate)) {
        days.add(prov.sourceDate.slice(0, 10));
      }
    }
  }
  return days;
};

/**
 * 记忆沉淀晋升引擎：将跨越 >= 3 个不同日期重复出现的 `episodic` 情景记忆晋升为 `semantic` 长期语义记忆，
 * 同时过滤敏感凭证与巴纳姆空洞描述。
 */
export const consolidateMemories = async (
  aiMemory: AiMemoryRepository,
  nowIso: string,
): Promise<ConsolidateMemoriesResult> => {
  const items = await aiMemory.listMemoryItems({
    includeArchived: false,
    includeInvalidated: false,
    includeDeleted: false,
    includeExcluded: false,
    onlyStandardPrivacy: true,
    limit: 500,
  });

  const groups = new Map<string, MemoryItemView[]>();
  let skippedCredentialCount = 0;
  let skippedBarnumCount = 0;

  for (const item of items) {
    if (item.privacyLevel !== 'standard' || item.memoryType !== 'episodic' || item.status !== 'active') {
      continue;
    }
    if (containsSensitiveCredential(`${item.title}\n${item.content}`).matched) {
      skippedCredentialCount += 1;
      continue;
    }
    if (isBarnumOrVagueStatement(item.content) || (isBarnumOrVagueStatement(item.title) && !hasConcreteBehavioralAnchor(item.content))) {
      skippedBarnumCount += 1;
      continue;
    }
    const key = normalizePromotionKey(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  const promotedIds: string[] = [];
  const invalidatedIds: string[] = [];
  const existingSemanticByKey = new Map<string, MemoryItemView[]>();
  for (const item of items) {
    if (item.privacyLevel !== 'standard') {
      continue;
    }
    if (item.memoryType === 'semantic' && item.status === 'active') {
      const key = normalizePromotionKey(item);
      const list = existingSemanticByKey.get(key) ?? [];
      list.push(item);
      existingSemanticByKey.set(key, list);
    }
  }

  for (const [groupKey, group] of groups) {
    const distinctDays = collectDistinctDays(group);
    if (distinctDays.size < MIN_PROMOTION_DISTINCT_DAYS) {
      continue;
    }
    const sorted = [...group].sort((a, b) => b.validFrom.localeCompare(a.validFrom));
    const lead = sorted[0];
    const earliestDay = [...distinctDays].sort()[0] ?? lead.validFrom;

    const promoted = await aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: lead.domain,
      title: lead.title,
      content: `${lead.content}（已于 ${distinctDays.size} 个不同日期重复印证）`,
      segmentedText: lead.segmentedText,
      tags: [...new Set([...lead.tags, 'auto_promoted'])],
      validFrom: earliestDay,
      validTo: lead.validTo,
      createdAt: nowIso,
      status: 'active',
      importance: Math.min(10, Math.max(lead.importance, 7)),
      confidence: Math.min(0.96, Math.max(lead.confidence, 0.85)),
      evidenceCount: distinctDays.size,
      lastAccessedAt: nowIso,
      lastConfirmedAt: nowIso,
      pinned: group.some((item) => item.pinned),
      authority: lead.authority,
      privacyLevel: lead.privacyLevel,
      provenance: group.map((item) => ({
        sourceType: 'memory_consolidation',
        sourceId: item.id,
        sourceDate: item.validFrom.slice(0, 10),
        sourceExcerpt: item.content.slice(0, 120),
        createdAt: nowIso,
      })),
      actor: 'ai',
      reason: 'cross_3_days_promotion',
    });

    for (const oldItem of group) {
      await aiMemory.invalidateMemoryItem(oldItem.id, {
        supersededBy: promoted.id,
        invalidAt: nowIso,
        reason: 'promoted_to_semantic',
        actor: 'ai',
      });
      invalidatedIds.push(oldItem.id);
    }

    const oldSemantics = existingSemanticByKey.get(groupKey) ?? [];
    for (const oldSem of oldSemantics) {
      if (oldSem.id === promoted.id) continue;
      await aiMemory.invalidateMemoryItem(oldSem.id, {
        supersededBy: promoted.id,
        invalidAt: nowIso,
        reason: 'superseded_by_repromotion',
        actor: 'ai',
      });
      invalidatedIds.push(oldSem.id);
    }
    promotedIds.push(promoted.id);
  }

  return {
    scanned: items.length,
    promotedToSemantic: promotedIds.length,
    promotedIds,
    invalidatedIds,
    skippedCredentialCount,
    skippedBarnumCount,
  };
};

const diffCalendarDays = (fromDate: string, toDate: string): number => {
  const [y1, m1, d1] = fromDate.slice(0, 10).split('-').map(Number);
  const [y2, m2, d2] = toDate.slice(0, 10).split('-').map(Number);
  if (![y1, m1, d1, y2, m2, d2].every(Number.isFinite)) return 0;
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / MS_PER_DAY);
};

export const isSoftCommitmentMemory = (item: MemoryItemView): boolean =>
  item.status === 'active'
  && item.privacyLevel !== 'excluded_from_ai'
  && (item.tags.includes('commitment')
    || item.tags.includes('soft_commitment')
    || item.domain === 'commitment'
    || /(?:承诺|约定|打算|计划坚持|每天争取)/u.test(item.title));

/**
 * 构建软承诺跟进清单（根据锚定日期计算跟进状态与温和提示）。
 */
export const buildSoftCommitments = (
  memories: readonly MemoryItemView[],
  anchorDate: string,
): SoftCommitmentSummary[] => {
  const result: SoftCommitmentSummary[] = [];
  for (const item of memories) {
    if (!isSoftCommitmentMemory(item)) {
      continue;
    }
    const dueDate = item.validTo ? item.validTo.slice(0, 10) : null;
    let statusLabel: SoftCommitmentSummary['statusLabel'] = 'active';
    let followUpHint = '按自己的节奏推进，随时可调整。';

    if (dueDate) {
      const remain = diffCalendarDays(anchorDate, dueDate);
      if (remain >= 0 && remain <= 3) {
        statusLabel = 'due_soon';
        followUpHint = remain === 0 ? '今天就是约定收尾日，做完即可结项。' : `距离约定日期还有 ${remain} 天。`;
      } else if (remain < 0) {
        statusLabel = 'gentle_nudge';
        followUpHint = `已超过约定日期 ${Math.abs(remain)} 天，可决定延续或放下。`;
      }
    } else if (item.lastConfirmedAt) {
      const daysSinceConfirm = diffCalendarDays(item.lastConfirmedAt, anchorDate);
      if (daysSinceConfirm <= 1) {
        statusLabel = 'recently_met';
        followUpHint = '近期刚确认过，继续保持即可。';
      } else if (daysSinceConfirm >= 7) {
        statusLabel = 'gentle_nudge';
        followUpHint = '一周没有回顾这项约定了，需要的话可以一起看看是否还合适。';
      }
    }

    result.push({
      memoryId: item.id,
      title: item.title,
      content: item.content,
      statusLabel,
      followUpHint,
      validFrom: item.validFrom,
      validTo: item.validTo,
      dueDate,
      tags: [...item.tags],
    });
  }
  return result;
};

/**
 * 组装记忆中心页面快照（含画像字段、待处理修订建议、离散记忆与软承诺）。
 */
export const buildMemoryCenterSnapshot = async (
  aiMemory: AiMemoryRepository,
  anchorDate: string,
  nowIso: string,
  query?: string,
): Promise<AgentMemoryCenterSnapshot> => {
  const [profileFields, pendingProposals, memories] = await Promise.all([
    aiMemory.listProfileFields(),
    aiMemory.listProfileProposals('pending'),
    aiMemory.listMemoryItems({
      query: query?.trim() || undefined,
      includeArchived: true,
      includeInvalidated: false,
      includeDeleted: false,
      includeExcluded: true,
      limit: 200,
    }),
  ]);

  const sortedProfile = [...profileFields].sort((a, b) => {
    const rank = AUTHORITY_RANK[b.authority] - AUTHORITY_RANK[a.authority];
    if (rank !== 0) return rank;
    return a.fieldKey.localeCompare(b.fieldKey);
  });

  return {
    generatedAt: nowIso,
    profileFields: sortedProfile,
    pendingProposals,
    memories,
    softCommitments: buildSoftCommitments(memories, anchorDate),
  };
};

const extractRecallTokens = (query: string): string[] => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const tokens = new Set<string>();
  const asciiMatches = normalized.match(/[a-z0-9]{2,}/g) ?? [];
  for (const word of asciiMatches) {
    tokens.add(word);
  }
  const cjkChunks = normalized.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g) ?? [];
  for (const chunk of cjkChunks) {
    if (chunk.length === 1) {
      tokens.add(chunk);
      continue;
    }
    for (let i = 0; i < chunk.length - 1; i += 1) {
      tokens.add(chunk.slice(i, i + 2));
    }
  }
  return [...tokens];
};

const rankMemoriesForQuery = (
  memories: readonly MemoryItemView[],
  userQuery: string,
): MemoryItemView[] => {
  const tokens = extractRecallTokens(userQuery);
  const scored = memories.map((item, originalIndex) => {
    let overlap = 0;
    if (tokens.length > 0) {
      const hay = `${item.title} ${item.content} ${item.segmentedText} ${item.tags.join(' ')} ${item.domain}`.toLowerCase();
      for (const token of tokens) {
        if (hay.includes(token)) {
          overlap += item.title.toLowerCase().includes(token) ? 2 : 1;
        }
      }
    }
    return { item, overlap, originalIndex };
  });

  const hasAnyOverlap = scored.some((entry) => entry.overlap > 0);
  scored.sort((a, b) => {
    if (hasAnyOverlap && b.overlap !== a.overlap) {
      return b.overlap - a.overlap;
    }
    if (a.item.pinned !== b.item.pinned) {
      return a.item.pinned ? -1 : 1;
    }
    if (b.item.importance !== a.item.importance) {
      return b.item.importance - a.item.importance;
    }
    return a.originalIndex - b.originalIndex;
  });
  return scored.map((entry) => entry.item);
};

/**
 * 在 Token 预算内构建注入用户轮次尾部的记忆上下文（严格隔离敏感凭证、空洞描述与 excluded_from_ai）。
 */
export const buildMemoryTailContext = async (
  aiMemory: AiMemoryRepository,
  userQuery: string,
  anchorDate: string,
  options?: {
    profileTokenBudget?: number;
    memoryTokenBudget?: number;
    softCommitmentsTokenBudget?: number;
    totalTokenBudget?: number;
  },
): Promise<string> => {
  const profileBudget = options?.profileTokenBudget ?? PROFILE_TOKEN_BUDGET_DEFAULT;
  const memoryBudget = options?.memoryTokenBudget ?? MEMORY_TOKEN_BUDGET_DEFAULT;
  const softBudget = options?.softCommitmentsTokenBudget ?? SOFT_COMMITMENTS_TOKEN_BUDGET_DEFAULT;
  const totalBudget = options?.totalTokenBudget ?? MEMORY_TAIL_TOTAL_TOKEN_BUDGET_DEFAULT;

  const [profileFields, allActiveMemories] = await Promise.all([
    aiMemory.listProfileFields(),
    aiMemory.listMemoryItems({
      includeArchived: false,
      includeInvalidated: false,
      includeDeleted: false,
      includeExcluded: false,
      onlyStandardPrivacy: true,
      limit: 200,
    }),
  ]);

  const eligibleProfile = [...profileFields]
    .filter(
      (f: UserProfileFieldView) =>
        f.privacyLevel === 'standard'
        && f.valueText.trim().length > 0
        && !isBarnumOrVagueStatement(f.valueText)
        && !containsSensitiveCredential(`${f.label}\n${f.valueText}`).matched,
    )
    .sort((a, b) => AUTHORITY_RANK[b.authority] - AUTHORITY_RANK[a.authority])
    .slice(0, PROFILE_FIELD_SLOTS_MAX);

  const profileLines: string[] = [];
  for (const field of eligibleProfile) {
    const line = `- [${field.authority}] ${escapeMemoryPromptControlTags(field.label)}: ${escapeMemoryPromptControlTags(field.valueText)}`;
    if (estimateTokenCount([...profileLines, line].join('\n')) <= profileBudget) {
      profileLines.push(line);
    }
  }

  const safeActiveMemories = allActiveMemories.filter(
    (item) =>
      item.privacyLevel === 'standard'
      && item.status === 'active'
      && !isBarnumOrVagueStatement(item.content)
      && !containsSensitiveCredential(`${item.title}\n${item.content}`).matched,
  );

  const softItems = buildSoftCommitments(safeActiveMemories, anchorDate);
  const softLines: string[] = [];
  for (const sc of softItems) {
    const line = `- ${escapeMemoryPromptControlTags(sc.title)}: ${escapeMemoryPromptControlTags(sc.content)}`;
    if (estimateTokenCount([...softLines, line].join('\n')) <= softBudget) {
      softLines.push(line);
    }
  }

  const rankedMemories = rankMemoriesForQuery(safeActiveMemories, userQuery).slice(0, 15);
  const memLines: string[] = [];
  for (const item of rankedMemories) {
    const line = `- [${item.memoryType}/${item.domain} | ${item.validFrom.slice(0, 10)}] ${escapeMemoryPromptControlTags(item.title)}: ${escapeMemoryPromptControlTags(item.content)}`;
    if (estimateTokenCount([...memLines, line].join('\n')) <= memoryBudget) {
      memLines.push(line);
    }
  }

  const sections: string[] = [];
  if (profileLines.length > 0) {
    sections.push(`<stable_user_profile>\n${profileLines.join('\n')}\n</stable_user_profile>`);
  }
  if (softLines.length > 0) {
    sections.push(`<active_soft_commitments>\n${softLines.join('\n')}\n</active_soft_commitments>`);
  }
  if (memLines.length > 0) {
    sections.push(`<recalled_memories>\n${memLines.join('\n')}\n</recalled_memories>`);
  }

  let assembled = sections.join('\n\n');
  while (sections.length > 0 && estimateTokenCount(assembled) > totalBudget) {
    sections.pop();
    assembled = sections.join('\n\n');
  }
  return assembled;
};
