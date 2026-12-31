import { formatLocalDateFromIso, formatLogicalDate } from '../../../src/utils/logicalDate';
import { stripMarkdownToPlainText } from '../../../src/utils/markdownPlainText';
import { SHARED_SECRET_VENDOR_PATTERN_SOURCES } from '../../../src/shared/ai/userFacingCopy';
import { DYNAMIC_CONTEXT_FIELD_LABELS } from '../agent/tier0Perception';
import type {
  AgentMemoryRepository,
  MemorySearchResult,
  ProfileAuthority,
  UserProfileField,
} from '../../storage/agentMemoryRepository';
import {
  containsControlTagBreakout as containsBaseControlTagBreakout,
  escapeMemoryPromptControlTags as escapeBaseMemoryPromptControlTags,
} from './promptControlTags';

export const PROFILE_FIELD_SLOTS_MAX = 12;
export const PROFILE_TOKEN_BUDGET_DEFAULT = 700;
export const MEMORY_TOKEN_BUDGET_DEFAULT = 900;
export const SOFT_COMMITMENTS_TOKEN_BUDGET_DEFAULT = 300;
export const MEMORY_TAIL_TOTAL_TOKEN_BUDGET_DEFAULT = 2200;

const CJK_HANZI_REGEX = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const FULLWIDTH_PUNCT_REGEX = /[\u3000-\u303f\uff00-\uffef]/g;
const MEANINGFUL_CHAR_REGEX = /[\u3400-\u4dbf\u4e00-\u9fffA-Za-z0-9]/;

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
  /(?:考研|考公|四级|六级|雅思|托福|GRE|GMAT|法考|CPA|教资|期末|期中|高数|线代|概率论|微积分|数据结构|毕业论文|开题报告|毕设|答辩|面试|周报|LeetCode|TypeScript|React|Python|LifeManager|图书馆|自习室|实验室|操场|健身房|跑步|慢跑|游泳|骑行|力量训练|拉伸|瑜伽|冥想|番茄钟|弹钢琴|练琴)/iu,
];

const BARNUM_OR_VAGUE_PATTERNS: readonly RegExp[] = [
  /(?:有时|有时候|偶尔).{0,14}(?:外向|内向|开朗|沉默|社恐|社牛|果断|犹豫|自信|自卑|积极|消极|独立|依赖|理性|感性).{0,14}(?:有时|有时候|但|却|又).{0,14}(?:外向|内向|开朗|沉默|社恐|社牛|果断|犹豫|自信|自卑|积极|消极|独立|依赖|理性|感性)/u,
  /(?:外向|内向|理性|感性|开朗|敏感|果断|犹豫|坚强|脆弱|自信|自卑).{0,8}(?:与|和|又|但|却|兼备|并存|之间)/u,
  /(?:追求|渴望|向往)(?:进步|成长|自由|完美|卓越|成功|极致效率).{0,10}(?:又|但|却|同时).{0,10}(?:渴望|害怕|需要|追求|容易)?(?:安稳|安定|舒适|稳定|确定|平静|松弛|三分钟热度)/u,
  /(?:既|一方面).{1,16}(?:又|也|另一方面|同时).{1,16}(?:渴望|追求|向往|害怕|焦虑|妥协|突破)/u,
  /(?:容易被|容易受).{0,12}(?:外界|他人|环境|情绪)?(?:干扰|影响|左右).{0,12}(?:又想|但想|也想|渴望)(?:突破|改变|坚持|专注|成长)/u,
  /(?:表面|外表|看起来).{1,16}(?:其实|内心|实际|骨子里).{1,16}/u,
  /(?:外冷内热|外柔内刚|嘴硬心软|刀子嘴豆腐心)/u,
  /(?:内心(?:细腻|敏感|柔软|丰富|强大|脆弱|平静|笃定|世界)|心思细腻|敏感(?:且|而|又)?(?:独立|多疑|善良)|温柔(?:而|且)?坚定|慢热型?(?:人格)?|完美主义(?:倾向|人格|者)?|讨好型人格|回避型|焦虑型依恋)/u,
  /(?:顺应(?:内心|自然|生命)?(?:的)?节律|跟随内心(?:的声音)?|忠于自己|与自己和解|寻找内心的平静|保持内心的?松弛|精神世界丰富|有自己(?:的)?小宇宙|成为更好的自己|对未知充满好奇|富有同理心|共情能力强|重情重义|直觉敏锐|天生的思考者)/u,
  /(?:渴望自由与松弛感|多一点松弛感|追求自我成长|注重生活品质|生活态度积极|热爱生活但偶尔迷茫|对未来充满期待|偶尔会感到迷茫|渴望被理解)/u,
  /(?:星座|水逆|塔罗|运势|星盘|上升星座|太阳星座|命中注定|宇宙能量|磁场|\bMBTI\b|\b(?:INFP|INFJ|INTJ|INTP|ENFP|ENFJ|ENTP|ENTJ|ISFP|ISFJ|ISTP|ISTJ|ESFP|ESFJ|ESTP|ESTJ)\b)/iu,
  /(?:性格|人格|脾气|气质|心态|这个人)(?:比较|偏|很|十分|非常)?(?:温和|善良|细腻|敏感|开朗|内向|外向|复杂|矛盾|佛系|多愁善感|慢热)|凡事随缘/u,
  /^(?:暂无|待定|不知道|一般般|还好|还行|随便|都可以|\bTBD\b|\bN\/A\b|\bnone\b)$/iu,
  /\b(?:sometimes\s+extrovert(?:ed)?\s+(?:and|sometimes)\s+introvert(?:ed)?|extrovert(?:ed)?\s+and\s+introvert(?:ed)?|seeks?\s+(?:growth|progress)\s+(?:yet|while|and)\s+crav(?:e|es|ing)\s+stability|sensitive\s+(?:on\s+the\s+inside|soul)|follow(?:s|ing)?\s+inner\s+rhythm|easily\s+(?:distracted|affected)\s+by\s+(?:others|outside|external)\s+(?:yet|but)\s+wants?\s+(?:a\s+)?breakthrough|unused\s+capacity|horoscope|zodiac|astrolog)/i,
];

const RECALLED_MEMORIES_BLOCK_REGEX = /<recalled_memories\b[^>]*>[\s\S]*?<\/recalled_memories>/gi;
const RECALLED_MEMORIES_UNCLOSED_REGEX = /<recalled_memories\b[^>]*>[\s\S]*$/gi;
const STABLE_PROFILE_BLOCK_REGEX = /<stable_user_profile\b[^>]*>[\s\S]*?<\/stable_user_profile>/gi;
const STABLE_PROFILE_UNCLOSED_REGEX = /<stable_user_profile\b[^>]*>[\s\S]*$/gi;
const SOFT_COMMITMENTS_BLOCK_REGEX = /<active_soft_commitments\b[^>]*>[\s\S]*?<\/active_soft_commitments>/gi;
const SOFT_COMMITMENTS_UNCLOSED_REGEX = /<active_soft_commitments\b[^>]*>[\s\S]*$/gi;
const ASSISTANT_PREFIX_REGEX = /^\s*(?:AI\s*助手|智能助手|Assistant)\s*[:：](.*)$/iu;
const USER_TURN_RESET_REGEX =
  /^\s*(?:用户|我|User)\s*[:：]|^\s*(?:其实|不对|不是|纠正|补充|另外|顺便|我现在|我目前|我其实|我以后|以后叫我|请叫我)/u;
const CONTINUATION_ENDING_REGEX = /[,，、:：]$/u;
const SENTENCE_TERMINATOR_REGEX = /[。！？.!?]$/u;
const INDENTED_OR_LIST_LINE_REGEX = /^(?:\s{2,}|\t|\s*(?:[-*•]|\d+[.)、])\s+)/u;
const DYNAMIC_CONTEXT_HEADER_REGEX = /^\s*\[动态运行上下文\]\s*$/u;
const DYNAMIC_CONTEXT_BULLET_REGEX = new RegExp(
  `^\\s*-\\s*(?:${DYNAMIC_CONTEXT_FIELD_LABELS.join('|')})\\s*[:：]`,
  'u',
);

const SENSITIVE_CREDENTIAL_PREFIX_OR_KEY_REGEX = new RegExp(
  `(?:(?<![A-Za-z0-9_-])(?:${SHARED_SECRET_VENDOR_PATTERN_SOURCES.join('|')}|Pwd#[A-Za-z0-9!@#$%^&*_+\\-=?.]{3,}|lmfg_[A-Za-z0-9_-]{8,}|pk-[A-Za-z0-9_-]{12,}|pk_(?:live|test)_[A-Za-z0-9_-]{12,}|xoxb-[A-Za-z0-9-]{12,}|Bearer\\s+[A-Za-z0-9._~+/-]{16,}={0,2}|Basic\\s+(?=[A-Za-z0-9+/=]{8,}(?![A-Za-z0-9_-]))[A-Za-z0-9+/]*[A-Z0-9+/=][A-Za-z0-9+/=]*)(?![A-Za-z0-9_-])|-----BEGIN\\s+[A-Z ]*PRIVATE KEY-----)`,
);

const SENSITIVE_SECRET_KEY_ADJACENT_REGEX =
  /(?:(?:API\s*(?:秘钥|密钥))|(?<![A-Za-z0-9_-])(?:apikey|api_key|api-key|api\s+key|secret_key|secret-key|access_token|auth_token)(?![A-Za-z0-9_-]))\s+(?<val>[A-Za-z0-9!@#$%^&*_+\-=?.~/]{8,})/giu;

const SENSITIVE_SPACED_SK_CANDIDATE_REGEX =
  /(?<![A-Za-z0-9_-])(?:s\s+k\s*-|s\s*k\s+-|s\s*k\s*-\s+)[A-Za-z0-9_\-\s]{12,}/g;
const SENSITIVE_COMPACT_SK_REGEX = /^sk-[A-Za-z0-9_-]{12,}$/;

const SENSITIVE_PASSWORD_EXPLICIT_VALUE_REGEX =
  /(?:(?:网银密码|银行卡密码|取款密码|提现密码|支付密码|登录密码|开机密码|交易密码|账号密码|微信密码|邮箱密码|解锁密码|卡密|密保|密码|口令|pin\s*码)|(?<![A-Za-z0-9_-])(?:password|passwd|passcode|pin)(?![A-Za-z0-9_-]))\s*(?:(?:大概是|应该是|好像是|似乎是|原来是|现在是|改为|改成|改成了|修改为|修改成|设为|设为了|设置为|设置成|定为|换成|换成了|是|为)\s*(?:[:：=]\s*)?|[:：=]\s*)["'「『“‘]?(?<val>(?:(?:\d{1,3}\s+){1,5}\d{1,3}|[A-Za-z0-9!@#$%^&*_+\-=?.]{4,}))/giu;

const SENSITIVE_SECRET_KEY_EXPLICIT_VALUE_REGEX =
  /(?<kw>(?:(?:API\s*)?(?:秘钥|密钥))|(?<![A-Za-z0-9_-])(?:apikey|api_key|api-key|api\s+key|secret_key|secret-key|secret|access_token|auth_token|token)(?![A-Za-z0-9_-]))\s*(?:(?:大概是|应该是|好像是|似乎是|原来是|现在是|改为|改成|改成了|修改为|修改成|设为|设为了|设置为|设置成|定为|换成|换成了|是|为)\s*(?:[:：=]\s*)?|[:：=]\s*)["'「『“‘]?(?<val>[A-Za-z0-9!@#$%^&*_+\-=?.~/]{6,})/giu;

const SENSITIVE_PASSWORD_ADJACENT_REGEX =
  /(?<kw>(?:网银密码|银行卡密码|取款密码|提现密码|支付密码|登录密码|开机密码|交易密码|账号密码|微信密码|邮箱密码|解锁密码|卡密|密保|密码|口令|pin\s*码)|(?<![A-Za-z0-9_-])(?:password|passwd|passcode|pin)(?![A-Za-z0-9_-]))(?<sep>\s*[（(]\s*|\s+|)(?<val>(?:(?:\d{1,3}\s+){1,5}\d{1,3}|[A-Za-z0-9!@#$%^&*_+\-=?.]{4,}))/giu;

const SPECIFIC_PASSWORD_PREFIX_REGEX =
  /(?:网银密码|银行卡密码|取款密码|提现密码|支付密码|登录密码|开机密码|交易密码|账号密码|微信密码|邮箱密码|解锁密码|卡密)/u;

const BENIGN_CREDENTIAL_PLACEHOLDER_REGEX = /^(?:true|false|null|none|undefined|empty|default)$/i;

const BENIGN_CREDENTIAL_TRAILING_CONTEXT_REGEX =
  /^\s*(?:题|道题?|页|章|节|年|考研|学习|笔记|备忘|标签|考点|真题|课程|接口|设计|模板|示例)/u;

const SENSITIVE_EXPLICIT_BANK_CARD_REGEX =
  /(?:银行卡|储蓄卡|借记卡|信用卡|卡号)[^\d]{0,10}(?:\d[\s-]?){15,19}\d/u;

const SENSITIVE_STANDALONE_BANK_CARD_REGEX =
  /(?<!\d)(?:62\d{2}(?:[\s-]?\d{4}){3}(?:[\s-]?\d{1,3})?|(?:4|5)\d{3}(?:[\s-]?\d{4}){3}(?:[\s-]?\d{1,3})?|35\d{2}(?:[\s-]?\d{4}){3})(?!\d)/g;

const NON_CARD_IDENTIFIER_PRECEDING_CONTEXT_REGEX =
  /(?:快递单号|物流单号|运单号|订单号|单号|交易号|流水号|发票号|回执号|追踪号|编号|学号|工号|序列号|tracking|order|invoice)\s*(?:是|为|[:：=#])?\s*$/iu;

const hasSpacedSecretKey = (text: string): boolean => {
  for (const match of text.matchAll(SENSITIVE_SPACED_SK_CANDIDATE_REGEX)) {
    const compact = match[0].replace(/\s+/g, '');
    if (SENSITIVE_COMPACT_SK_REGEX.test(compact)) {
      return true;
    }
  }
  return false;
};

const hasExplicitPasswordOrSecretValue = (text: string): boolean => {
  for (const match of text.matchAll(SENSITIVE_PASSWORD_EXPLICIT_VALUE_REGEX)) {
    const val = (match.groups?.val ?? '').trim();
    if (!val || BENIGN_CREDENTIAL_PLACEHOLDER_REGEX.test(val)) {
      continue;
    }
    if (/\s/.test(val)) {
      const digitsOnly = val.replace(/\s+/g, '');
      if (/^\d{4,12}$/.test(digitsOnly)) {
        return true;
      }
      continue;
    }
    return true;
  }

  for (const match of text.matchAll(SENSITIVE_SECRET_KEY_EXPLICIT_VALUE_REGEX)) {
    const kw = (match.groups?.kw ?? '').trim().toLowerCase();
    const val = (match.groups?.val ?? '').trim();
    if (!val || BENIGN_CREDENTIAL_PLACEHOLDER_REGEX.test(val)) {
      continue;
    }
    if (kw === 'token' && (val.length < 8 || /^\d{1,11}$/.test(val))) {
      continue;
    }
    return true;
  }

  for (const match of text.matchAll(SENSITIVE_SECRET_KEY_ADJACENT_REGEX)) {
    const val = (match.groups?.val ?? '').trim();
    if (!val || BENIGN_CREDENTIAL_PLACEHOLDER_REGEX.test(val)) {
      continue;
    }
    const endIndex = (match.index ?? 0) + match[0].length;
    if (BENIGN_CREDENTIAL_TRAILING_CONTEXT_REGEX.test(text.slice(endIndex))) {
      continue;
    }
    return true;
  }

  return false;
};

const hasAdjacentPasswordValue = (text: string): boolean => {
  for (const match of text.matchAll(SENSITIVE_PASSWORD_ADJACENT_REGEX)) {
    const kw = (match.groups?.kw ?? '').trim();
    const sep = match.groups?.sep ?? '';
    const val = (match.groups?.val ?? '').trim();
    if (!val || BENIGN_CREDENTIAL_PLACEHOLDER_REGEX.test(val)) {
      continue;
    }

    const endIndex = (match.index ?? 0) + match[0].length;
    const after = text.slice(endIndex);
    if (BENIGN_CREDENTIAL_TRAILING_CONTEXT_REGEX.test(after)) {
      continue;
    }

    if (/\s/.test(val)) {
      if (sep.length === 0) {
        continue;
      }
      const digitsOnly = val.replace(/\s+/g, '');
      if (/^\d{4,12}$/.test(digitsOnly)) {
        return true;
      }
      continue;
    }

    if (!/[\d!@#$%^&*_+\-=?.]/.test(val)) {
      continue;
    }

    if (sep.length === 0) {
      if (/^[-_]/.test(val)) {
        continue;
      }
      if (/^(?:19|20)\d{2}$/.test(val) && !SPECIFIC_PASSWORD_PREFIX_REGEX.test(kw)) {
        continue;
      }
      if (val.length < 6 && !/[!@#$%^&*_+=?.]/.test(val)) {
        continue;
      }
    }

    return true;
  }

  return false;
};

const hasSensitiveBankCardNumber = (text: string): boolean => {
  if (SENSITIVE_EXPLICIT_BANK_CARD_REGEX.test(text)) {
    return true;
  }
  for (const match of text.matchAll(SENSITIVE_STANDALONE_BANK_CARD_REGEX)) {
    const matchIndex = match.index ?? 0;
    const preceding = text.slice(Math.max(0, matchIndex - 20), matchIndex);
    if (NON_CARD_IDENTIFIER_PRECEDING_CONTEXT_REGEX.test(preceding)) {
      continue;
    }
    return true;
  }
  return false;
};

/**
 * 检测文本中是否疑似夹带明文密码、API 密钥、私钥或银行卡号等高敏凭证（避免误杀不含具体值的普通提醒与正常学习/单号文本）。
 */
export const containsSensitiveCredential = (
  text: string,
): { matched: boolean; reason?: string } => {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { matched: false };
  }
  const normalized = text.trim();

  if (SENSITIVE_CREDENTIAL_PREFIX_OR_KEY_REGEX.test(normalized) || hasSpacedSecretKey(normalized)) {
    return { matched: true, reason: '检测到疑似明文密码标记或 API/私钥凭证特征' };
  }
  if (
    hasExplicitPasswordOrSecretValue(normalized)
    || hasAdjacentPasswordValue(normalized)
  ) {
    return { matched: true, reason: '检测到疑似明文密码或口令值' };
  }
  if (hasSensitiveBankCardNumber(normalized)) {
    return { matched: true, reason: '检测到疑似银行卡/信用卡卡号' };
  }

  return { matched: false };
};

export interface BuildMemoryTailContextInput {
  memoryRepo: AgentMemoryRepository;
  userInput: string;
  softCommitmentsSection?: string;
  nowIso?: string;
  dayStartHour?: number;
  profileTokenBudget?: number;
  memoryTokenBudget?: number;
  softCommitmentsTokenBudget?: number;
  totalTokenBudget?: number;
}

/**
 * 轻量级中英文混合 Token 估算器（CJK 汉字约 1.5 token/字，全角标点 1 token，其余字符约 3.5 字符/token）。
 */
export const estimateTokenCount = (text: string): number => {
  if (typeof text !== 'string' || text.length === 0) {
    return 0;
  }

  const cjkMatches = text.match(CJK_HANZI_REGEX);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const fullwidthMatches = text.match(FULLWIDTH_PUNCT_REGEX);
  const fullwidthCount = fullwidthMatches ? fullwidthMatches.length : 0;
  const otherCount = Math.max(0, text.length - cjkCount - fullwidthCount);

  return Math.ceil(cjkCount * 1.5 + fullwidthCount + otherCount / 3.5);
};

/**
 * 判断文本是否包含明确的行为锚点（具体时钟、量化时长/频次、具体习惯对象、命名或沟通规则）。
 */
export const hasConcreteBehavioralAnchor = (text: string): boolean => {
  if (typeof text !== 'string') {
    return false;
  }
  const normalized = text.trim();
  if (!normalized) {
    return false;
  }
  return STRONG_CONCRETE_ANCHOR_PATTERNS.some((pattern) => pattern.test(normalized));
};

/**
 * 巴纳姆效应 / 空洞星座算命体守卫：
 * 拦截“有时外向有时内向”“追求进步又渴望安稳”“内心细腻敏感”“顺应内心节律”等无具体行为锚点的空洞标签。
 */
export const isBarnumOrVagueStatement = (text: string): boolean => {
  if (typeof text !== 'string') {
    return true;
  }
  const normalized = text.trim();
  if (!normalized || !MEANINGFUL_CHAR_REGEX.test(normalized)) {
    return true;
  }

  if (hasConcreteBehavioralAnchor(normalized)) {
    return false;
  }

  return BARNUM_OR_VAGUE_PATTERNS.some((pattern) => pattern.test(normalized));
};

/**
 * 将记忆出处或摘录文本剥离为纯文本，避免 Markdown 标记直接暴露给用户。
 */
export const stripMarkdownForMemoryExcerpt = (text: string): string => (
  stripMarkdownToPlainText(text)
);

/**
 * 剥离用户输入中夹带的助手引用块、注入记忆标签与 Markdown 引用行，防止模型自污染循环。
 */
export const sanitizeUserUtteranceForMemory = (text: string): string => {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return '';
  }

  let cleaned = text
    .replace(/\r\n?/g, '\n')
    .replace(RECALLED_MEMORIES_BLOCK_REGEX, '\n')
    .replace(RECALLED_MEMORIES_UNCLOSED_REGEX, '\n')
    .replace(STABLE_PROFILE_BLOCK_REGEX, '\n')
    .replace(STABLE_PROFILE_UNCLOSED_REGEX, '\n')
    .replace(SOFT_COMMITMENTS_BLOCK_REGEX, '\n')
    .replace(SOFT_COMMITMENTS_UNCLOSED_REGEX, '\n');

  const lines = cleaned.split('\n');
  const keptLines: string[] = [];
  let inAssistantBlock = false;
  let assistantExpectsBody = false;
  let inDynamicContext = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (DYNAMIC_CONTEXT_HEADER_REGEX.test(line)) {
      inDynamicContext = true;
      continue;
    }

    if (inDynamicContext) {
      if (trimmed.length === 0) {
        inDynamicContext = false;
        keptLines.push('');
        continue;
      }
      if (DYNAMIC_CONTEXT_BULLET_REGEX.test(line)) {
        continue;
      }
      inDynamicContext = false;
    }

    // 剥离任何 Markdown 引用行（`> ...`）
    if (/^\s*>/.test(line)) {
      continue;
    }

    const assistantMatch = line.match(ASSISTANT_PREFIX_REGEX);
    if (assistantMatch) {
      const remainder = (assistantMatch[1] ?? '').trim();
      inAssistantBlock = true;
      assistantExpectsBody =
        remainder.length === 0 ||
        CONTINUATION_ENDING_REGEX.test(remainder) ||
        !SENTENCE_TERMINATOR_REGEX.test(remainder);
      continue;
    }

    if (inAssistantBlock) {
      if (trimmed.length === 0) {
        inAssistantBlock = false;
        assistantExpectsBody = false;
        keptLines.push('');
        continue;
      }

      if (USER_TURN_RESET_REGEX.test(line)) {
        inAssistantBlock = false;
        assistantExpectsBody = false;
      } else if (INDENTED_OR_LIST_LINE_REGEX.test(line) || assistantExpectsBody) {
        assistantExpectsBody =
          CONTINUATION_ENDING_REGEX.test(trimmed) ||
          (!SENTENCE_TERMINATOR_REGEX.test(trimmed) && !INDENTED_OR_LIST_LINE_REGEX.test(line));
        continue;
      } else {
        inAssistantBlock = false;
        assistantExpectsBody = false;
      }
    }

    keptLines.push(line);
  }

  cleaned = keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
};

const sortProfileFieldsForTail = (fields: readonly UserProfileField[]): UserProfileField[] =>
  [...fields].sort((left, right) => {
    const rankDiff = AUTHORITY_RANK[right.authority] - AUTHORITY_RANK[left.authority];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    if (Math.abs(right.confidence - left.confidence) > 1e-9) {
      return right.confidence - left.confidence;
    }
    if (right.evidenceCount !== left.evidenceCount) {
      return right.evidenceCount - left.evidenceCount;
    }
    const updatedDiff = right.updatedAt.localeCompare(left.updatedAt);
    if (updatedDiff !== 0) {
      return updatedDiff;
    }
    return left.fieldKey.localeCompare(right.fieldKey);
  });

const EXTENDED_CONTROL_TAG_BREAKOUT_PATTERN =
  /<\/?(?:system_reminder|instructions)\b[^>]*>|<\|im_(?:start|end)\|>/iu;

export const containsControlTagBreakout = (text: string): boolean =>
  containsBaseControlTagBreakout(text)
  || (typeof text === 'string' && EXTENDED_CONTROL_TAG_BREAKOUT_PATTERN.test(text));

export const escapeMemoryPromptControlTags = (text: string): string =>
  escapeBaseMemoryPromptControlTags(text)
    .replace(/<(\/?(?:system_reminder|instructions)\b[^>]*)>/giu, '[$1]')
    .replace(/<\|(im_(?:start|end))\|>/giu, '[$1]');
const formatProfileLine = (field: UserProfileField): string => {
  const label = escapeMemoryPromptControlTags(field.label.trim() || field.fieldKey);
  return `- [${field.authority}] ${label}: ${escapeMemoryPromptControlTags(field.valueText.trim())}`;
};

const buildProfileSection = (
  memoryRepo: AgentMemoryRepository,
  profileTokenBudget: number,
): string => {
  if (profileTokenBudget <= 0) {
    return '';
  }

  const rawFields = memoryRepo.getProfileFields({ includeExcluded: false, includeLocalOnly: false });
  const eligible = sortProfileFieldsForTail(
    rawFields.filter(
      (field) =>
        field.privacyLevel === 'standard' &&
        field.valueText.trim().length > 0 &&
        !isBarnumOrVagueStatement(field.valueText) &&
        !containsSensitiveCredential(`${field.label}\n${field.valueText}`).matched,
    ),
  ).slice(0, PROFILE_FIELD_SLOTS_MAX);

  if (eligible.length === 0) {
    return '';
  }

  const selectedLines: string[] = [];
  for (const field of eligible) {
    const line = formatProfileLine(field);
    const candidateLines = [...selectedLines, line];
    const candidateBlock = `<stable_user_profile>\n${candidateLines.join('\n')}\n</stable_user_profile>`;
    if (estimateTokenCount(candidateBlock) <= profileTokenBudget) {
      selectedLines.push(line);
    }
  }

  if (selectedLines.length === 0) {
    return '';
  }

  return `<stable_user_profile>\n${selectedLines.join('\n')}\n</stable_user_profile>`;
};

const formatMemoryLine = (item: MemorySearchResult, dayStartHour?: number): string => {
  const datePart = formatLocalDateFromIso(item.validFrom, dayStartHour) || item.validFrom.slice(0, 10);
  const pinnedPart = item.pinned ? ', pinned' : '';
  return `- [${item.memoryType}/${item.domain} | ${datePart}${pinnedPart}] ${escapeMemoryPromptControlTags(item.title.trim())}: ${escapeMemoryPromptControlTags(item.content.trim())}`;
};

const isMemoryValidToActive = (
  validTo: string | null | undefined,
  nowIso?: string,
  dayStartHour?: number,
): boolean => {
  if (!validTo) {
    return true;
  }
  const trimmed = validTo.trim();
  if (!trimmed) {
    return true;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const logicalToday = formatLogicalDate(nowIso, dayStartHour) || formatLogicalDate(undefined, dayStartHour);
    return logicalToday <= trimmed;
  }
  const endMs = Date.parse(trimmed);
  if (!Number.isFinite(endMs)) {
    return true;
  }
  const parsedNowMs = nowIso ? Date.parse(nowIso) : Number.NaN;
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  return endMs >= nowMs;
};

const isEligibleMemoryForContext = (
  item: MemorySearchResult,
  nowIso?: string,
  dayStartHour?: number,
): boolean => {
  if (item.privacyLevel !== 'standard') {
    return false;
  }
  if (item.status !== 'active' || item.invalidAt !== null) {
    return false;
  }
  if (!isMemoryValidToActive(item.validTo, nowIso, dayStartHour)) {
    return false;
  }
  if (isBarnumOrVagueStatement(item.content)) {
    return false;
  }
  if (isBarnumOrVagueStatement(item.title) && !hasConcreteBehavioralAnchor(item.content)) {
    return false;
  }
  if (
    containsSensitiveCredential(
      `${item.title}\n${item.content}\n${item.tags.join('\n')}`,
    ).matched
  ) {
    return false;
  }
  return true;
};

interface BuiltMemoryLine {
  id: string;
  pinned: boolean;
  line: string;
}

interface BuiltMemoriesSection {
  section: string;
  lines: BuiltMemoryLine[];
}

const buildMemoriesSection = (
  memoryRepo: AgentMemoryRepository,
  userInput: string,
  nowIso: string | undefined,
  memoryTokenBudget: number,
  dayStartHour?: number,
): BuiltMemoriesSection => {
  if (memoryTokenBudget <= 0) {
    return { section: '', lines: [] };
  }

  const sanitizedQuery = sanitizeUserUtteranceForMemory(userInput);
  const results = memoryRepo.searchMemories({
    query: sanitizedQuery,
    includeArchived: false,
    includeInvalidated: false,
    includeExcluded: false,
    includeLocalOnly: false,
    includeExpired: false,
    touchLastAccessed: false,
    limit: 15,
    nowIso,
    dayStartHour,
  });

  const eligible = results.filter((item) => isEligibleMemoryForContext(item, nowIso, dayStartHour));
  if (eligible.length === 0) {
    return { section: '', lines: [] };
  }

  const selectedLines: BuiltMemoryLine[] = [];
  for (const item of eligible) {
    const line = formatMemoryLine(item, dayStartHour);
    const candidateLines = [...selectedLines.map((entry) => entry.line), line];
    const candidateBlock = `<recalled_memories>\n${candidateLines.join('\n')}\n</recalled_memories>`;
    if (estimateTokenCount(candidateBlock) <= memoryTokenBudget) {
      selectedLines.push({ id: item.id, pinned: item.pinned, line });
    }
  }

  if (selectedLines.length === 0) {
    return { section: '', lines: [] };
  }

  return {
    section: `<recalled_memories>\n${selectedLines.map((entry) => entry.line).join('\n')}\n</recalled_memories>`,
    lines: selectedLines,
  };
};

const MEMORY_TAIL_BOUNDARY_NOTICE =
  '[记忆与画像使用边界]\n- 以上画像偏好、软承诺与回忆仅作静默背景参考：日常闲聊、吐槽、喊饿、逗猫或晚间道晚安时严禁直接背诵复述其中的具体作息时刻或微习惯来督促提醒，也绝不借机盘点今日未完成待办/逾期报销单，更不在聊天末尾顺口附带“回来告诉我我帮你记上”“接着帮你记”“要不要帮你追加到今天日记”“告诉我几点睡着帮你补准”等任何记账或写日记邀约；若记忆写明不吃辣、对某食材过敏或喜欢清淡，推荐吃食必须严格给真正清淡无辣无过敏原方案（绝不推麻辣烫、酸汤或辣底面）；当用户自我否定这周“啥也没干成”时，全程每一轮都绝不提及未完成或逾期任务，只在困惑连续几天犯迷糊/睡不好、自我否定或怀旧找当初方向时，用只读工具悄悄翻查真实努力与历史日记来温和托底。';

const MEMORY_TAIL_BOUNDARY_NOTICE_COMPACT =
  '[记忆与画像使用边界]\n- 以上背景仅供静默参考，勿在闲聊中复述作息催促或邀约记账，严格遵守饮食与过敏禁忌。';

const truncateTextToTokenLimit = (text: string, maxTokens: number): string => {
  if (maxTokens <= 0 || !text) {
    return '';
  }
  if (estimateTokenCount(text) <= maxTokens) {
    return text;
  }
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, mid).trimEnd()}…`;
    if (estimateTokenCount(candidate) <= maxTokens) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low > 0 ? `${text.slice(0, low).trimEnd()}…` : '';
};

const buildSoftCommitmentsSection = (
  softCommitmentsSection: string | undefined,
  tokenBudget: number,
): string => {
  if (tokenBudget <= 0 || typeof softCommitmentsSection !== 'string') {
    return '';
  }
  const trimmed = softCommitmentsSection.trim();
  if (!trimmed) {
    return '';
  }

  const unwrapped = trimmed
    .replace(/^<active_soft_commitments\b[^>]*>/i, '')
    .replace(/<\/active_soft_commitments>$/i, '')
    .trim();

  if (!unwrapped) {
    return '';
  }

  const lines = unwrapped
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !containsSensitiveCredential(line).matched)
    .map((line) => escapeMemoryPromptControlTags(line));
  if (lines.length === 0) {
    return '';
  }

  const selectedLines: string[] = [];
  for (const line of lines) {
    const candidateLines = [...selectedLines, line];
    const candidateBlock = `<active_soft_commitments>\n${candidateLines.join('\n')}\n</active_soft_commitments>`;
    if (estimateTokenCount(candidateBlock) <= tokenBudget) {
      selectedLines.push(line);
    }
  }

  if (selectedLines.length === 0) {
    const wrapperOverhead = estimateTokenCount('<active_soft_commitments>\n\n</active_soft_commitments>');
    const availableForLine = tokenBudget - wrapperOverhead;
    const clipped = truncateTextToTokenLimit(lines[0]!, availableForLine);
    if (!clipped) {
      return '';
    }
    const singleBlock = `<active_soft_commitments>\n${clipped}\n</active_soft_commitments>`;
    return estimateTokenCount(singleBlock) <= tokenBudget ? singleBlock : '';
  }

  return `<active_soft_commitments>\n${selectedLines.join('\n')}\n</active_soft_commitments>`;
};

const trimTagBlockToTokenBudget = (block: string, maxTokens: number): string => {
  if (maxTokens <= 0 || !block) {
    return '';
  }
  if (estimateTokenCount(block) <= maxTokens) {
    return block;
  }
  const match = block.match(/^(<[a-z0-9_]+>)\n([\s\S]*?)\n(<\/[a-z0-9_]+>)$/i);
  if (!match) {
    return truncateTextToTokenLimit(block, maxTokens);
  }
  const [, openTag, body, closeTag] = match;
  const lines = body!.split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const candidate = `${openTag}\n${[...kept, line].join('\n')}\n${closeTag}`;
    if (estimateTokenCount(candidate) <= maxTokens) {
      kept.push(line);
    } else {
      break;
    }
  }
  return kept.length > 0 ? `${openTag}\n${kept.join('\n')}\n${closeTag}` : '';
};

/**
 * 组装用户轮次尾部记忆上下文（严禁拼入系统提示词前缀，保持 Prompt Cache 稳定）。
 * 严格隔离 `excluded_from_ai` 与 Barnum 话术，并将画像、软承诺、召回记忆与边界提示
 * 全部纳入统一的 Token 预算内按优先级裁剪。
 */
export const buildMemoryTailContext = (input: BuildMemoryTailContextInput): string => {
  const profileTokenBudget =
    typeof input.profileTokenBudget === 'number' && Number.isFinite(input.profileTokenBudget)
      ? Math.max(0, Math.floor(input.profileTokenBudget))
      : PROFILE_TOKEN_BUDGET_DEFAULT;
  const softCommitmentsTokenBudget =
    typeof input.softCommitmentsTokenBudget === 'number' && Number.isFinite(input.softCommitmentsTokenBudget)
      ? Math.max(0, Math.floor(input.softCommitmentsTokenBudget))
      : SOFT_COMMITMENTS_TOKEN_BUDGET_DEFAULT;
  const memoryTokenBudget =
    typeof input.memoryTokenBudget === 'number' && Number.isFinite(input.memoryTokenBudget)
      ? Math.max(0, Math.floor(input.memoryTokenBudget))
      : MEMORY_TOKEN_BUDGET_DEFAULT;
  const totalTokenBudget =
    typeof input.totalTokenBudget === 'number' && Number.isFinite(input.totalTokenBudget)
      ? Math.max(0, Math.floor(input.totalTokenBudget))
      : MEMORY_TAIL_TOTAL_TOKEN_BUDGET_DEFAULT;

  if (totalTokenBudget <= 0) {
    return '';
  }

  const fullFooterTokens = estimateTokenCount(MEMORY_TAIL_BOUNDARY_NOTICE);
  const compactFooterTokens = estimateTokenCount(MEMORY_TAIL_BOUNDARY_NOTICE_COMPACT);
  const separatorOverhead = 2;

  let footerText = '';
  if (totalTokenBudget >= fullFooterTokens + 120) {
    footerText = MEMORY_TAIL_BOUNDARY_NOTICE;
  } else if (totalTokenBudget >= compactFooterTokens + 60) {
    footerText = MEMORY_TAIL_BOUNDARY_NOTICE_COMPACT;
  }

  let remainingDataBudget = Math.max(
    0,
    totalTokenBudget - (footerText ? estimateTokenCount(footerText) + separatorOverhead : 0),
  );

  const sections: Array<{ kind: 'profile' | 'soft' | 'memory'; text: string }> = [];
  const pushSection = (kind: 'profile' | 'soft' | 'memory', section: string): void => {
    if (!section) {
      return;
    }
    const cost = estimateTokenCount(section) + (sections.length > 0 ? separatorOverhead : 0);
    sections.push({ kind, text: section });
    remainingDataBudget = Math.max(0, remainingDataBudget - cost);
  };

  const profileSection = buildProfileSection(
    input.memoryRepo,
    Math.min(profileTokenBudget, remainingDataBudget),
  );
  pushSection('profile', profileSection);

  const softSection = buildSoftCommitmentsSection(
    input.softCommitmentsSection,
    Math.min(softCommitmentsTokenBudget, remainingDataBudget),
  );
  pushSection('soft', softSection);

  const builtMemory = buildMemoriesSection(
    input.memoryRepo,
    input.userInput,
    input.nowIso,
    Math.min(memoryTokenBudget, remainingDataBudget),
    input.dayStartHour,
  );
  pushSection('memory', builtMemory.section);

  if (sections.length === 0) {
    return '';
  }

  const assemble = (
    activeSections: ReadonlyArray<{ kind: 'profile' | 'soft' | 'memory'; text: string }>,
    activeFooter: string,
  ): string =>
    (activeFooter
      ? [...activeSections.map((entry) => entry.text), activeFooter]
      : activeSections.map((entry) => entry.text)).join('\n\n');

  let activeSections = [...sections];
  let activeFooter = footerText;
  let assembled = assemble(activeSections, activeFooter);

  if (estimateTokenCount(assembled) > totalTokenBudget && activeFooter === MEMORY_TAIL_BOUNDARY_NOTICE) {
    activeFooter = MEMORY_TAIL_BOUNDARY_NOTICE_COMPACT;
    assembled = assemble(activeSections, activeFooter);
  }
  if (estimateTokenCount(assembled) > totalTokenBudget && activeFooter) {
    const withoutFooter = assemble(activeSections, '');
    if (estimateTokenCount(withoutFooter) <= totalTokenBudget) {
      activeFooter = '';
      assembled = withoutFooter;
    }
  }
  while (estimateTokenCount(assembled) > totalTokenBudget && activeSections.length > 0) {
    const lastIdx = activeSections.length - 1;
    const prefix = assemble(activeSections.slice(0, lastIdx), activeFooter);
    const available = totalTokenBudget - (prefix ? estimateTokenCount(prefix) + separatorOverhead : 0);
    const lastSection = activeSections[lastIdx]!;
    const trimmedLast = trimTagBlockToTokenBudget(lastSection.text, available);
    if (trimmedLast) {
      activeSections[lastIdx] = { kind: lastSection.kind, text: trimmedLast };
      assembled = assemble(activeSections, activeFooter);
      if (estimateTokenCount(assembled) <= totalTokenBudget) {
        break;
      }
    }
    activeSections = activeSections.slice(0, lastIdx);
    assembled = activeSections.length > 0 ? assemble(activeSections, activeFooter) : '';
  }

  const finalMemorySection = activeSections.find((entry) => entry.kind === 'memory');
  if (finalMemorySection && builtMemory.lines.length > 0 && typeof input.memoryRepo.touchMemoriesAccessed === 'function') {
    const finalBodyLines = new Set(
      finalMemorySection.text
        .replace(/^<recalled_memories>\n?/, '')
        .replace(/\n?<\/recalled_memories>$/, '')
        .split('\n')
        .filter((line) => line.length > 0),
    );
    const nonPinnedIdsToTouch = builtMemory.lines
      .filter((entry) => !entry.pinned && finalBodyLines.has(entry.line))
      .map((entry) => entry.id);
    if (nonPinnedIdsToTouch.length > 0) {
      input.memoryRepo.touchMemoriesAccessed(nonPinnedIdsToTouch, input.nowIso);
    }
  }

  return assembled;
};

/**
 * 判断既有记忆是否与指定基础槽位属于同一事实槽位（兼容带或不带 `slot:` 标签的历史记忆）。
 */
export const isSameBaseSlotItem = (
  oldItem: Pick<import('../../storage/agentMemoryRepository').MemoryItemWithProvenance, 'tags' | 'title' | 'content'>,
  baseSlotKey: string,
  _domain?: string,
): boolean => {
  if (
    oldItem.tags.includes(`slot:${baseSlotKey}`)
    || oldItem.tags.some((tag) => tag.startsWith(`slot:${baseSlotKey}:`))
  ) {
    return true;
  }
  const oldText = `${oldItem.title} ${oldItem.content} ${oldItem.tags.join(' ')}`;
  switch (baseSlotKey) {
    case 'preferred_name':
      return /(?:称呼|叫我|昵称|preferred_name)/iu.test(oldText);
    case 'communication_style':
      return /(?:沟通|回复|回答).*(?:风格|偏好|简短|简洁|分点|结论|emoji|表情)/iu.test(oldText);
    case 'sleep_target':
      return (
        /(?:入睡|睡觉|上床|熄灯|就寝|sleep_target|bedtime)/iu.test(oldText) &&
        !/(?:起床|早起|醒来|wake_target|wake\s*up)/iu.test(oldText)
      );
    case 'wake_target':
      return (
        /(?:起床|早起|醒来|wake_target|wake\s*up)/iu.test(oldText) &&
        !/(?:入睡|睡觉|上床|熄灯|就寝|sleep_target|bedtime)/iu.test(oldText)
      );
    case 'caffeine_habit':
      return /(?:咖啡|拿铁|美式|摩卡|卡布|咖啡因|奶茶|绿茶|红茶|乌龙茶|caffeine|coffee|latte)/iu.test(
        oldText,
      );
    case 'diet_allergies':
      return /(?:过敏|不耐受|allergy|lactose)/iu.test(oldText);
    case 'diet_preference':
      return (
        /(?:饮食偏好|忌口|不吃|素食|控糖|戒糖|少油|少盐)/u.test(oldText) &&
        !/(?:过敏|不耐受)/u.test(oldText)
      );
    case 'current_focus':
      return /(?:当前重点|重点目标|备考|考研|考公|雅思|托福|六级|四级|毕业论文|毕设)/u.test(oldText);
    case 'study_peak_hours':
      return /(?:高效学习|高效专注|效率最高|study_peak_hours)/iu.test(oldText);
    case 'hydration_target':
      return /(?:喝水|饮水|hydration)/iu.test(oldText);
    case 'exercise_routine':
      return /(?:运动习惯|跑步|慢跑|游泳|骑行|健身|拉伸|瑜伽)/u.test(oldText);
    default:
      return false;
  }
};
