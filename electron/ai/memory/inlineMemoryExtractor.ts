import { formatLocalDateFromIso } from '../../../src/utils/logicalDate';
import type {
  AgentMemoryRepository,
  MemoryItemWithProvenance,
  MemoryType,
} from '../../storage/agentMemoryRepository';
import {
  containsControlTagBreakout,
  containsSensitiveCredential,
  hasConcreteBehavioralAnchor,
  isBarnumOrVagueStatement,
  sanitizeUserUtteranceForMemory,
} from './memoryGuards';

export interface ExtractInlineMemoriesInput {
  memoryRepo: AgentMemoryRepository;
  userInput: string;
  sessionId: string;
  messageId?: string;
  incognito?: boolean;
  nowIso?: string;
  dayStartHour?: number;
}

export interface ExtractInlineMemoriesResult {
  extractedCount: number;
  invalidatedIds: string[];
  proposedFieldKeys: string[];
  skippedReason?: string;
}

interface ProfileFieldCandidate {
  fieldKey: string;
  category: string;
  label: string;
  valueText: string;
  confidence: number;
}

interface ExtractedMemoryCandidate {
  slotKey: string;
  baseSlotKey?: string;
  itemValue?: string;
  isRevocation?: boolean;
  domain: string;
  memoryType: MemoryType;
  title: string;
  content: string;
  tags: string[];
  importance: number;
  confidence: number;
  excerpt: string;
  contradictionQuery: string;
  profileField?: ProfileFieldCandidate;
}

const MULTI_VALUE_SLOTS = new Set([
  'diet_allergies',
  'diet_preference',
  'current_focus',
  'exercise_routine',
  'communication_style',
]);

const getBaseSlotKey = (candidate: Pick<ExtractedMemoryCandidate, 'slotKey' | 'baseSlotKey'>): string =>
  candidate.baseSlotKey ?? candidate.slotKey.split(':')[0]!;

const THIRD_PERSON_ENTITY_PATTERN =
  /(?:(?:我|本人)(?:的)?(?:好?朋友|室友|舍友|同学|同事|家人|爸妈|父母|父亲|母亲|爸爸|妈妈|哥哥?|姐姐?|弟弟?|妹妹?|伴侣|对象|老公|老婆|男友|女友|猫咪?|小?猫|狗狗?|小?狗|宠物|宝宝|孩子|儿子|女儿|老板|老师|客户)|(?:好?朋友|室友|舍友|同学|同事|家人|爸妈|父母|父亲|母亲|爸爸|妈妈|哥哥?|姐姐?|弟弟?|妹妹?|伴侣|对象|老公|老婆|男友|女友|猫咪?|小?猫|狗狗?|小?狗|宠物|宝宝|孩子|儿子|女儿|老板|老师|客户)|(?:他|她|它)(?:们)?)/u;

const FIRST_PERSON_RESET_AFTER_THIRD_PATTERN =
  /(?:不过|但是|但|而|至于|换|说|叫|喊|告诉|问)\s*(?:我|本人)(?![的]?(?:好?朋友|室友|舍友|同学|同事|家人|爸妈|父母|父亲|母亲|爸爸|妈妈|哥哥?|姐姐?|弟弟?|妹妹?|伴侣|对象|老公|老婆|男友|女友|猫咪?|小?猫|狗狗?|小?狗|宠物|宝宝|孩子|儿子|女儿|老板|老师|客户))/u;

const NAP_OR_DAYTIME_SLEEP_PATTERN =
  /(?:午睡|午休|小睡|打盹|打个盹|午觉|打瞌睡|补觉|中午|午间|午后|下午|白天)/u;

const getLocalClauseAround = (sentence: string, matchIndex: number): { clause: string; localStart: number } => {
  const parts: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;
  for (const part of sentence.split(/([，,；;]+)/)) {
    if (!part) continue;
    parts.push({ start: cursor, end: cursor + part.length, text: part });
    cursor += part.length;
  }
  const hit = parts.find((p) => matchIndex >= p.start && matchIndex < p.end) ?? {
    start: 0,
    end: sentence.length,
    text: sentence,
  };
  return {
    clause: hit.text,
    localStart: Math.max(0, matchIndex - hit.start),
  };
};

const isThirdPersonSubjectAt = (sentence: string, matchIndex: number): boolean => {
  const { clause, localStart } = getLocalClauseAround(sentence, matchIndex);
  const prefix = clause.slice(Math.max(0, localStart - 18), localStart);
  const thirdMatches = [...prefix.matchAll(new RegExp(THIRD_PERSON_ENTITY_PATTERN.source, 'gu'))];
  if (thirdMatches.length === 0) {
    return false;
  }
  const lastThird = thirdMatches[thirdMatches.length - 1]!;
  const afterLastThird = prefix.slice((lastThird.index ?? 0) + lastThird[0].length);
  return !FIRST_PERSON_RESET_AFTER_THIRD_PATTERN.test(afterLastThird);
};

const isNapOrDaytimeAt = (sentence: string, matchIndex: number): boolean => {
  const { clause } = getLocalClauseAround(sentence, matchIndex);
  return NAP_OR_DAYTIME_SLEEP_PATTERN.test(clause);
};

const splitMultiValueItems = (raw: string): string[] =>
  raw
    .split(/[、；;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

const mergeMultiValueProfileText = (existing: string, incoming: string): string => {
  const items = splitMultiValueItems(existing);
  const seen = new Set(items.map((item) => normalizeTextForCompare(item)));
  const incomingItems = splitMultiValueItems(incoming);
  for (const item of incomingItems) {
    const norm = normalizeTextForCompare(item);
    if (!norm || seen.has(norm)) continue;
    // 若既有集合已包含更具体的同义短语，避免重复追加
    if ([...seen].some((existingNorm) => existingNorm === norm)) continue;
    items.push(item);
    seen.add(norm);
  }
  return items.join('、');
};

const removeMultiValueProfileItem = (existing: string, target: string): string => {
  const normTarget = normalizeTextForCompare(target);
  return splitMultiValueItems(existing)
    .filter((item) => {
      const normItem = normalizeTextForCompare(item);
      return normItem !== normTarget && !normItem.includes(normTarget);
    })
    .join('、');
};

const GREETING_OR_CHITCHAT_REGEX =
  /^(?:你好|您好|嗨|哈喽|早安|早上好|上午好|中午好|下午好|晚上好|晚安|在吗|在不在|谢谢(?:你|您|啦)?|多谢|感谢(?:你|您)?|辛苦了|拜拜|再见|好的|好哒|收到|明白|ok|okay|hi|hello|hey|good\s+(?:morning|afternoon|evening|night)|thanks|thank\s+you|bye|got\s+it)[呀啊呢哦啦吧!！?？。.,，~～\s]*$/iu;

const HYPOTHETICAL_OR_QUERY_PREFIX_REGEX =
  /^(?:如果|假如|要是|假设|万一|你觉得|你认为|你说|猜猜|帮我查|帮我看看|查一下|查询|检索|列出|看看|请问|为什么|怎么|如何|是不是|能不能|可不可以|what\s+if|how\s+do|why\s+does|can\s+you)/iu;

const FORGET_OR_DELETE_MEMORY_DIRECTIVE_REGEX =
  /(?:忘掉|忘记|遗忘|删除|删掉|清除|抹掉|移除|别记|不要记|别再记|不要再记|不用记|取消[^，,。！？!?\n]{0,24}记忆|\bforget\b|\bdon'?t\s+remember\b)/iu;

const QUOTED_REFERENCE_ONLY_REGEX =
  /^[「『“"'‘（(][^」』”"'’）)]+[」』”"'’）)]$/u;

const EXPLICIT_DIRECTIVE_REGEX = /(?:请?叫我|以后叫我|称呼我|请?记住|帮我记住|记一下)/u;
const NON_NAME_CAPTURE_REGEX =
  /^(?:起床|起来|吃饭|睡觉|休息|工作|学习|打卡|喝水|出门|回来|一下|一声|提醒|帮|做|去|来|看|写|查|怎么|什么|谁|哪里|什么时候)/u;
const TRAILING_PARTICLE_REGEX = /[吧呀啊呢哦嘛]+$/u;

const SHIFT_PREAMBLE_REGEX =
  /(?:以前|之前|原本|原来|过去|从前)[^，,；;]{1,36}?[，,；;]\s*(?:但是|但|不过)?\s*(?=(?:现在|如今|最近|目前|以后|今后|已|已经|改|换))/u;

const pad2 = (value: number): string => String(value).padStart(2, '0');

const normalizeClockTime = (
  rawTime: string,
  periodHint: string,
  mode: 'sleep' | 'wake',
): string | null => {
  const trimmed = rawTime.trim();
  const hasAm = /\bam\b/i.test(trimmed);
  const hasPm = /\bpm\b/i.test(trimmed);
  const colonMatch = trimmed.match(/(\d{1,2})[:：](\d{2})/);
  let hour: number | null = null;
  let minute = 0;

  if (colonMatch) {
    hour = Number.parseInt(colonMatch[1]!, 10);
    minute = Number.parseInt(colonMatch[2]!, 10);
  } else {
    const cnMatch = trimmed.match(/(\d{1,2})\s*点(?:\s*(半|(\d{1,2})\s*分?))?/u);
    if (cnMatch) {
      hour = Number.parseInt(cnMatch[1]!, 10);
      if (cnMatch[2] === '半') {
        minute = 30;
      } else if (cnMatch[3]) {
        minute = Number.parseInt(cnMatch[3], 10);
      }
    } else if (/^\d{1,2}\s*(?:am|pm)$/i.test(trimmed)) {
      hour = Number.parseInt(trimmed, 10);
    }
  }

  if (hour === null || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    return null;
  }
  if (minute < 0 || minute > 59) {
    return null;
  }

  if (hasPm && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (hasAm && hour === 12) {
    hour = 0;
  } else if (!hasAm && !hasPm && mode === 'sleep') {
    if (/(?:凌晨|半夜)/u.test(periodHint)) {
      if (hour === 12) {
        hour = 0;
      }
    } else if (hour === 12 && /(?:晚上|夜间|夜里|睡前)/u.test(periodHint)) {
      hour = 0;
    } else if (hour >= 7 && hour <= 11 && (!colonMatch || /(?:晚上|夜间|夜里|睡前)/u.test(periodHint))) {
      hour += 12;
    }
  } else if (!hasAm && !hasPm && mode === 'wake') {
    if (hour === 12 && /(?:凌晨|半夜)/u.test(periodHint)) {
      hour = 0;
    }
  }

  if (hour < 0 || hour > 23) {
    return null;
  }
  return `${pad2(hour)}:${pad2(minute)}`;
};

interface SentenceChunk {
  text: string;
  endsWithQuestion: boolean;
}

const splitSentencesWithPunctuation = (input: string): SentenceChunk[] => {
  const chunks: SentenceChunk[] = [];
  const regex = /[^。\n！？!?;；]+[。\n！？!?;；]?/g;
  for (const match of input.matchAll(regex)) {
    const raw = match[0].trim();
    if (!raw) continue;
    const endsWithQuestion = /[？?]$/.test(raw);
    const text = raw.replace(/[。\n！？!?;；]+$/g, '').trim();
    if (text.length > 0) {
      chunks.push({ text, endsWithQuestion });
    }
  }
  return chunks;
};

const trimTemporalShiftPreamble = (sentence: string): string => {
  const match = sentence.match(SHIFT_PREAMBLE_REGEX);
  if (!match || match.index === undefined) {
    return sentence;
  }
  return sentence.slice(match.index + match[0].length).trim();
};

const normalizeTextForCompare = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[\s,，。！？!?:：;；、"'“”‘’「」()[\]]+/g, '')
    .trim();

const hasNegationOrAvoidance = (text: string): boolean =>
  /(?:不喝|戒掉|戒了|戒|不吃|不再|避免|忌口|少喝|quit|stop|avoid|no\s+longer|don't)/iu.test(text);

const JOKING_OR_SELF_DEPRECATING_CONTEXT_REGEX =
  /(?:外号|开玩笑|玩笑|调侃|自嘲|吐槽|嘴上说说|别当真|哈哈|呵呵|改行|讽刺|天天叫我|老叫我)/u;
const PLAYFUL_OR_SELF_DEPRECATING_TITLE_REGEX =
  /(?:大师|咸鱼|菜鸡|废物|摆烂|躺平|摸鱼|社畜|打工仔|牛马|卷王|菜鸟|傻瓜|笨蛋|小丑)/u;

const extractPreferredNameCandidate = (sentence: string): ExtractedMemoryCandidate | null => {
  if (JOKING_OR_SELF_DEPRECATING_CONTEXT_REGEX.test(sentence)) {
    return null;
  }

  const patterns: readonly RegExp[] = [
    /(?:以后|今后|之后|平时|请|直接|你可以|麻烦)?(?:叫我|称呼我为|称呼我|喊我)[「“"'‘\s]*([A-Za-z0-9_\-\u4e00-\u9fff]{1,16})[」”"'’]?(?=$|[，,、\s])/u,
    /(?:我的昵称是|大家(?:平时|一般)?叫我|朋友叫我)[「“"'‘\s]*([A-Za-z0-9_\-\u4e00-\u9fff]{1,16})[」”"'’]?/u,
    /\b(?:please\s+)?(?:call\s+me|my\s+nickname\s+is|i\s+prefer\s+to\s+be\s+called)\s+["']?([A-Za-z0-9_-]{1,20})["']?/i,
  ];

  for (const pattern of patterns) {
    const match = sentence.match(pattern);
    if (!match?.[1]) continue;
    const matchIndex = match.index ?? 0;
    const beforeMatch = sentence.slice(Math.max(0, matchIndex - 10), matchIndex);
    if (
      /(?:不要|别|别再|请勿|勿|不喜欢|不用|不必|不许|不准|停止|don'?t|do\s+not|stop)\s*(?:再|随便|继续|一直|老|总)?\s*$/iu.test(
        beforeMatch,
      )
    ) {
      continue;
    }
    let name = match[1].trim();
    if (name.length >= 2 && TRAILING_PARTICLE_REGEX.test(name)) {
      name = name.replace(TRAILING_PARTICLE_REGEX, '');
    }
    if (!name || NON_NAME_CAPTURE_REGEX.test(name) || PLAYFUL_OR_SELF_DEPRECATING_TITLE_REGEX.test(name)) {
      continue;
    }
    if (isBarnumOrVagueStatement(name)) {
      continue;
    }

    return {
      slotKey: 'preferred_name',
      domain: 'identity',
      memoryType: 'semantic',
      title: '用户称呼偏好',
      content: `用户希望被称为「${name}」`,
      tags: ['slot:preferred_name', '称呼', name],
      importance: 8,
      confidence: 0.92,
      excerpt: sentence.slice(0, 120),
      contradictionQuery: '称呼 叫我 昵称',
      profileField: {
        fieldKey: 'preferred_name',
        category: 'identity',
        label: '称呼偏好',
        valueText: name,
        confidence: 0.92,
      },
    };
  }

  return null;
};

const extractCommunicationStyleCandidate = (
  sentence: string,
): ExtractedMemoryCandidate[] => {
  const hasTopic = /(?:回复|回答|建议|沟通|表达|总结|输出)/u.test(sentence);
  const hasConstraint =
    /(?:简短|简洁|精炼|直接给结论|直奔主题|先给结论|分点|要点|清单|表格|别太长|别啰嗦|少说废话|不要用?emoji|不用表情|不用感叹号|少用感叹号|\bconcise\b|\bbullet\b)/iu.test(
      sentence,
    );
  const hasIntent =
    /(?:请|以后|今后|尽量|希望|偏好|喜欢|习惯|不要|别|少|直接|麻烦|风格|方式)/u.test(sentence);

  if (!hasTopic || !hasConstraint || !hasIntent) {
    return [];
  }

  const matchedClause =
    sentence
      .split(/[，,]+/)
      .find((part) =>
        /(?:回复|回答|建议|沟通|表达|简短|简洁|结论|分点|清单|表格|啰嗦|emoji|表情|感叹号)/iu.test(
          part,
        ),
      )
      ?.trim() ?? sentence;

  if (isBarnumOrVagueStatement(matchedClause)) {
    return [];
  }

  const styleHighlights: string[] = [];
  if (/简短|简洁|精炼|别太长|别啰嗦|少说废话|concise/iu.test(sentence)) {
    styleHighlights.push('简短直接');
  }
  if (/直接给结论|直奔主题|先给结论/u.test(sentence)) {
    styleHighlights.push('先给结论');
  }
  if (/分点|要点|清单|bullet/iu.test(sentence)) {
    styleHighlights.push('分点列出');
  }
  if (/表格/u.test(sentence)) {
    styleHighlights.push('善用表格');
  }
  if (/不要用?emoji|不用表情/iu.test(sentence)) {
    styleHighlights.push('不用表情符号');
  }
  if (/不用感叹号|少用感叹号/u.test(sentence)) {
    styleHighlights.push('少用感叹号');
  }

  if (styleHighlights.length === 0) {
    const fallbackVal = matchedClause.slice(0, 40);
    const norm = normalizeTextForCompare(fallbackVal).slice(0, 20);
    return [
      {
        slotKey: `communication_style:${norm}`,
        baseSlotKey: 'communication_style',
        itemValue: fallbackVal,
        domain: 'communication',
        memoryType: 'procedural',
        title: '沟通与回复风格偏好',
        content: matchedClause,
        tags: ['slot:communication_style', `slot:communication_style:${norm}`, '沟通偏好'],
        importance: 7,
        confidence: 0.86,
        excerpt: sentence.slice(0, 120),
        contradictionQuery: '回复 沟通 简短 分点 风格',
        profileField: {
          fieldKey: 'communication_style',
          category: 'communication',
          label: '沟通偏好',
          valueText: fallbackVal,
          confidence: 0.86,
        },
      },
    ];
  }

  return styleHighlights.map((highlight) => ({
    slotKey: `communication_style:${highlight}`,
    baseSlotKey: 'communication_style',
    itemValue: highlight,
    domain: 'communication',
    memoryType: 'procedural',
    title: `沟通风格偏好：${highlight}`,
    content: `沟通与回复偏好：${highlight}`,
    tags: ['slot:communication_style', `slot:communication_style:${highlight}`, '沟通偏好', highlight],
    importance: 7,
    confidence: 0.86,
    excerpt: sentence.slice(0, 120),
    contradictionQuery: '回复 沟通 简短 分点 风格',
    profileField: {
      fieldKey: 'communication_style',
      category: 'communication',
      label: '沟通偏好',
      valueText: highlight,
      confidence: 0.86,
    },
  }));
};

const extractSleepScheduleCandidates = (sentence: string): ExtractedMemoryCandidate[] => {
  const results: ExtractedMemoryCandidate[] = [];

  // 忽略纯回忆昨夜或纯时长抱怨（如“昨天只睡了5小时”）、午睡/午休/下午睡觉与他称主语
  const sleepBeforeVerbMatch = sentence.match(
    /(晚上|夜间|夜里|凌晨|半夜|中午|午间|午后|下午|白天)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)\s*(?:左右|前|之前|准时|准点)?\s*(?:睡觉|入睡|上床|熄灯|就寝|睡(?!觉|了|眠|得|过|\d))/u,
  );
  const sleepAfterVerbMatch = sentence.match(
    /(?:睡觉|入睡|就寝)(?:时间)?\s*(?:改[成到]|调整[为成到]?|定在|提前到|推迟到|在|是)\s*(晚上|夜间|夜里|凌晨|半夜|中午|午间|午后|下午|白天)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)/u,
  );
  const sleepEnMatch = sentence.match(
    /\b(?:go\s+to\s+bed|bedtime|sleep\s+target)\s+(?:at|by|around|is|to)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i,
  );

  const sleepRaw = sleepBeforeVerbMatch ?? sleepAfterVerbMatch;
  const sleepMatchIdx = sleepRaw?.index ?? sleepEnMatch?.index ?? -1;
  const sleepPeriodHint = sleepRaw?.[1] ?? '';
  const isSleepNegated =
    sleepMatchIdx >= 0
    && /(?:不打算|不想|没打算|不会|不要|别)\s*$/u.test(sentence.slice(Math.max(0, sleepMatchIdx - 6), sleepMatchIdx));
  let sleepTime: string | null = null;
  if (
    sleepMatchIdx >= 0
    && !isSleepNegated
    && !isNapOrDaytimeAt(sentence, sleepMatchIdx)
    && !/(?:中午|午间|午后|下午|白天)/u.test(sleepPeriodHint)
    && !isThirdPersonSubjectAt(sentence, sleepMatchIdx)
  ) {
    if (sleepRaw) {
      sleepTime = normalizeClockTime(sleepRaw[2]!, sleepPeriodHint, 'sleep');
    } else if (sleepEnMatch?.[1]) {
      sleepTime = normalizeClockTime(sleepEnMatch[1], '', 'sleep');
    }
  }

  if (sleepTime && !/昨天|昨夜|昨晚/u.test(sentence)) {
    results.push({
      slotKey: 'sleep_target',
      domain: 'sleep',
      memoryType: 'procedural',
      title: '目标入睡时间',
      content: `目标入睡时间为 ${sleepTime}`,
      tags: ['slot:sleep_target', '睡眠', '入睡', sleepTime],
      importance: 7,
      confidence: 0.88,
      excerpt: sentence.slice(0, 120),
      contradictionQuery: '入睡 睡觉 熄灯 睡眠',
      profileField: {
        fieldKey: 'sleep_target',
        category: 'wellness',
        label: '目标入睡时间',
        valueText: sleepTime,
        confidence: 0.88,
      },
    });
  }

  const wakeBeforeVerbMatch = sentence.match(
    /(早上|早晨|清晨|上午|中午|午后|下午)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)\s*(?:左右|前|之前|准时|准点)?\s*(?:起床|早起|醒来|起来)/u,
  );
  const wakeAfterVerbMatch = sentence.match(
    /(?:起床|早起)(?:时间)?\s*(?:改[成到]|调整[为成到]?|定在|提前到|推迟到|在|是)\s*(早上|早晨|清晨|上午|中午|午后|下午)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)/u,
  );
  const wakeEnMatch = sentence.match(
    /\b(?:wake\s+up|get\s+up|wake\s+target)\s+(?:at|by|around|is|to)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i,
  );

  const wakeRaw = wakeBeforeVerbMatch ?? wakeAfterVerbMatch;
  const wakeMatchIdx = wakeRaw?.index ?? wakeEnMatch?.index ?? -1;
  const wakePeriodHint = wakeRaw?.[1] ?? '';
  const isWakeNegated =
    wakeMatchIdx >= 0
    && /(?:不打算|不想|没打算|不会|不要|别|不用)\s*$/u.test(sentence.slice(Math.max(0, wakeMatchIdx - 6), wakeMatchIdx));
  let wakeTime: string | null = null;
  if (
    wakeMatchIdx >= 0
    && !isWakeNegated
    && !isNapOrDaytimeAt(sentence, wakeMatchIdx)
    && !/(?:中午|午后|下午)/u.test(wakePeriodHint)
    && !isThirdPersonSubjectAt(sentence, wakeMatchIdx)
  ) {
    if (wakeRaw) {
      wakeTime = normalizeClockTime(wakeRaw[2]!, wakePeriodHint, 'wake');
    } else if (wakeEnMatch?.[1]) {
      wakeTime = normalizeClockTime(wakeEnMatch[1], '', 'wake');
    }
  }

  if (wakeTime && !/昨天|昨早/u.test(sentence)) {
    results.push({
      slotKey: 'wake_target',
      domain: 'sleep',
      memoryType: 'procedural',
      title: '目标起床时间',
      content: `目标起床时间为 ${wakeTime}`,
      tags: ['slot:wake_target', '睡眠', '起床', wakeTime],
      importance: 7,
      confidence: 0.88,
      excerpt: sentence.slice(0, 120),
      contradictionQuery: '起床 早起 醒来',
      profileField: {
        fieldKey: 'wake_target',
        category: 'wellness',
        label: '目标起床时间',
        valueText: wakeTime,
        confidence: 0.88,
      },
    });
  }

  return results;
};

const extractCaffeineCandidate = (sentence: string): ExtractedMemoryCandidate | null => {
  const hasCaffeineEntity =
    /(?:咖啡|美式|拿铁|摩卡|卡布奇诺|咖啡因|奶茶|绿茶|红茶|乌龙茶|抹茶|\bcoffee\b|\bcaffeine\b|\blatte\b|\bamericano\b)/iu.test(
      sentence,
    );
  if (!hasCaffeineEntity) {
    return null;
  }

  const hasHabitSignal =
    /(?:戒掉?|不喝|不再喝|少喝|只喝|改喝|习惯|每天|每日|早上|上午|下午|晚上|\d{1,2}(?:[:：]\d{2}|点)\s*后|喜欢|偏好|避免|不再|quit|stop|avoid|prefer|every\s+day|after\s+\d)/iu.test(
      sentence,
    );
  const isOneOffPast = /^(?:今天|刚才|刚刚|昨天).*(?:买了|喝了|撒了|点了一杯)/u.test(sentence)
    && !/(?:改喝|戒|不再|以后|每天|习惯)/u.test(sentence);

  if (!hasHabitSignal || isOneOffPast) {
    return null;
  }

  const drinkMatch = sentence.match(
    /(?:咖啡|美式|拿铁|摩卡|卡布奇诺|咖啡因|奶茶|绿茶|红茶|乌龙茶|抹茶|\bcoffee\b|\bcaffeine\b|\blatte\b|\bamericano\b)/iu,
  );
  if (drinkMatch && drinkMatch.index !== undefined && isThirdPersonSubjectAt(sentence, drinkMatch.index)) {
    return null;
  }

  const relevantClauses = sentence
    .split(/[，,]+/)
    .map((part) => part.trim())
    .filter((part) =>
      /(?:咖啡|美式|拿铁|摩卡|卡布|咖啡因|奶茶|绿茶|红茶|乌龙茶|抹茶|点后|戒|不喝|改喝|只喝|coffee|caffeine|latte)/iu.test(
        part,
      ),
    );

  const summary = (relevantClauses.length > 0 ? relevantClauses.join('，') : sentence).trim();
  if (isBarnumOrVagueStatement(summary)) {
    return null;
  }

  return {
    slotKey: 'caffeine_habit',
    domain: 'diet',
    memoryType: 'procedural',
    title: '咖啡因与饮品习惯',
    content: summary,
    tags: ['slot:caffeine_habit', '饮食', '咖啡因'],
    importance: 7,
    confidence: 0.86,
    excerpt: sentence.slice(0, 120),
    contradictionQuery: '咖啡 拿铁 美式 咖啡因 奶茶 绿茶 乌龙茶',
    profileField: {
      fieldKey: 'caffeine_habit',
      category: 'wellness',
      label: '咖啡因与饮品习惯',
      valueText: summary.slice(0, 48),
      confidence: 0.86,
    },
  };
};

const extractDietPreferenceCandidates = (sentence: string): ExtractedMemoryCandidate[] => {
  const results: ExtractedMemoryCandidate[] = [];

  const allergyPattern =
    /(?:((?:已?不再|已经?不|不|并?没(?:有)?|无)\s*)|(?:我对|本人对|对))([^\n，。,！？!?]{1,18}?)(?:现在|已经)?(?:严重)?(?:过敏|不耐受)|((?:乳糖|花生|海鲜|牛奶|坚果|芒果|麸质)(?:过敏|不耐受))/gu;
  for (const allergyMatch of sentence.matchAll(allergyPattern)) {
    const matchIndex = allergyMatch.index ?? 0;
    if (isThirdPersonSubjectAt(sentence, matchIndex)) {
      continue;
    }

    const negPrefix = allergyMatch[1] ?? '';
    const beforeSlice = sentence.slice(Math.max(0, matchIndex - 8), matchIndex);
    const rawBody = (allergyMatch[2] ?? allergyMatch[3] ?? '').trim();
    const bodyRevocationMatch = rawBody.match(/(?:已不再|已经不|现在不|如今不|不再)\s*$/u);
    const bodySimpleNegationMatch = rawBody.match(/(?:从不|并没有|并不|并未|没有|没|不|无)\s*$/u);
    const hasRevocationSignal =
      /(?:不再|已不再|已经不)/u.test(negPrefix)
      || /(?:不再|已不再|已经不)\s*$/u.test(beforeSlice)
      || Boolean(bodyRevocationMatch);
    const hasSimpleNegation =
      Boolean(negPrefix)
      || /(?:不对|不是对|并不对|并没有对|没有对|没对|不|没|没有|并未|并无|毫无|无|从不)\s*$/u.test(
        beforeSlice,
      )
      || Boolean(bodySimpleNegationMatch);

    const cleanedBody = rawBody
      .replace(/^(?:对|于)/u, '')
      .replace(/(?:已不再|已经不|现在不|如今不|不再|从不|并没有|并不|并未|没有|没|不|无)\s*$/u, '')
      .replace(/(?:过敏|不耐受)$/u, '')
      .replace(/(?:也|都|还|一直|有点|比较|严重|轻微|非常|很|确实|其实)$/u, '')
      .trim();
    if (!cleanedBody || /不过敏|不不耐受/u.test(rawBody)) {
      continue;
    }
    const isIntolerance = /不耐受/u.test(allergyMatch[0]);
    const targets = cleanedBody
      .split(/[和与及、/]+/u)
      .map((part) => part.replace(/(?:也|都|等|之类的|的)$/u, '').trim())
      .filter((part) => part.length >= 1 && part.length <= 12);
    const finalTargets = targets.length > 0 ? targets : [cleanedBody];

    if (hasSimpleNegation && !hasRevocationSignal) {
      continue;
    }

    for (const target of finalTargets) {
      const content = `对${target}${isIntolerance ? '不耐受' : '过敏'}`;
      if (isBarnumOrVagueStatement(content)) {
        continue;
      }
      const normTarget = normalizeTextForCompare(target);
      results.push({
        slotKey: `diet_allergies:${normTarget}`,
        baseSlotKey: 'diet_allergies',
        itemValue: content,
        ...(hasRevocationSignal ? { isRevocation: true } : {}),
        domain: 'diet',
        memoryType: 'semantic',
        title: `饮食过敏与禁忌：${target}`,
        content,
        tags: ['slot:diet_allergies', `slot:diet_allergies:${normTarget}`, '饮食禁忌', '过敏', target],
        importance: 9,
        confidence: 0.95,
        excerpt: sentence.slice(0, 120),
        contradictionQuery: `${target} 过敏 不耐受 禁忌`,
        profileField: {
          fieldKey: 'diet_allergies',
          category: 'wellness',
          label: '饮食过敏与禁忌',
          valueText: content,
          confidence: 0.95,
        },
      });
    }
  }

  // 非咖啡因类的长期饮食偏好/忌口（多值并存，按规范化条目拆分槽位）
  const foodPrefPattern =
    /(?:不吃辣|不吃香菜|不吃葱|不吃蒜|不吃[^\n，。,！？!?、和与及]{1,8}|戒糖|控糖|少油|少盐|吃素|素食|纯素|生酮|轻食|不吃夜宵|少吃甜食|忌口[^\n，。,！？!?、]{0,10}|偏好清淡)/gu;
  for (const prefMatch of sentence.matchAll(foodPrefPattern)) {
    const matchIndex = prefMatch.index ?? 0;
    if (isThirdPersonSubjectAt(sentence, matchIndex)) {
      continue;
    }
    const beforePref = sentence.slice(Math.max(0, matchIndex - 6), matchIndex);
    if (/(?:没|没有|不|不再|并未|并无|并非|不是)\s*$/u.test(beforePref)) {
      continue;
    }
    const phrase = prefMatch[0].replace(/(?:的|了|啦|呀|哦)$/u, '').trim();
    if (!phrase || phrase === '忌口' || isBarnumOrVagueStatement(phrase)) {
      continue;
    }
    const normPref = normalizeTextForCompare(phrase).slice(0, 20);
    results.push({
      slotKey: `diet_preference:${normPref}`,
      baseSlotKey: 'diet_preference',
      itemValue: phrase,
      domain: 'diet',
      memoryType: 'semantic',
      title: `长期饮食偏好：${phrase}`,
      content: phrase,
      tags: ['slot:diet_preference', `slot:diet_preference:${normPref}`, '饮食偏好', phrase],
      importance: 7,
      confidence: 0.85,
      excerpt: sentence.slice(0, 120),
      contradictionQuery: `${phrase} 饮食 忌口 不吃 控糖 戒糖 素食 清淡`,
      profileField: {
        fieldKey: 'diet_preference',
        category: 'wellness',
        label: '饮食偏好',
        valueText: phrase.slice(0, 48),
        confidence: 0.85,
      },
    });
  }

  return results;
};

const extractFocusGoalCandidate = (sentence: string): ExtractedMemoryCandidate | null => {
  const focusMatch = sentence.match(
    /(?:最近|目前|这段时间|今年|这学期|接下来|正在|一直|开始|重点|主攻|全力|改)(?:同时|也|还|又)?(?:在|去)?(?:准备|备考|冲刺|复习|做|负责|推进|开发|写|主攻|转向|换成)(?:一个)?([^\n。！？!?]{0,36}?(?:考研|考公|四级|六级|雅思|托福|GRE|GMAT|法考|CPA|教资|高数|线代|概率论|期末|毕业论文|开题报告|论文|毕设|课程设计|项目|系统|重构|产品|实验|实习|面试|答辩|算法|真题))/u,
  );
  const switchFocusMatch = sentence.match(
    /(?:重点|重心|目标)(?:已经)?(?:转向|换成|改成|定为|是)\s*([^\n。！？!?]{2,36})/u,
  );

  const activeFocusMatch = focusMatch ?? switchFocusMatch;
  const matchedFocus = (focusMatch?.[1] ?? switchFocusMatch?.[1] ?? '').trim();
  if (!matchedFocus) {
    return null;
  }
  if (activeFocusMatch?.index !== undefined && isThirdPersonSubjectAt(sentence, activeFocusMatch.index)) {
    return null;
  }

  // 剥离“不再准备X，现在改准备Y”的前半段否定
  const cleanedFocus = matchedFocus
    .replace(/^(?:不再|暂停|放弃)[^，,]+?[，,]\s*(?:现在|改|转而)?(?:准备|备考|做)?/u, '')
    .trim();

  if (!cleanedFocus || isBarnumOrVagueStatement(cleanedFocus)) {
    return null;
  }

  const isStudyDomain =
    /(?:考研|考公|四级|六级|雅思|托福|GRE|GMAT|法考|CPA|教资|高数|线代|概率论|期末|毕业论文|开题报告|论文|毕设|课程|真题|学习|复习|备考)/iu.test(
      cleanedFocus,
    );
  const domain = isStudyDomain ? 'study' : 'work';
  const normFocus = normalizeTextForCompare(cleanedFocus).slice(0, 20);

  return {
    slotKey: `current_focus:${normFocus}`,
    baseSlotKey: 'current_focus',
    itemValue: cleanedFocus.slice(0, 48),
    domain,
    memoryType: 'semantic',
    title: `当前重点目标：${cleanedFocus.slice(0, 20)}`,
    content: sentence.trim(),
    tags: ['slot:current_focus', `slot:current_focus:${normFocus}`, domain, '当前重点', cleanedFocus.slice(0, 20)],
    importance: 8,
    confidence: 0.87,
    excerpt: sentence.slice(0, 120),
    contradictionQuery: `${cleanedFocus.slice(0, 20)} 重点 目标 备考`,
    profileField: {
      fieldKey: 'current_focus',
      category: 'goals',
      label: '当前重点目标',
      valueText: cleanedFocus.slice(0, 48),
      confidence: 0.87,
    },
  };
};

const extractStudyPeakHoursCandidate = (sentence: string): ExtractedMemoryCandidate | null => {
  const rangeMatch = sentence.match(
    /((?:上午|早晨|早上|下午|晚上|夜间|清晨)\s*(?:\d{1,2}[:：]\d{2}\s*[-~至到]\s*\d{1,2}[:：]\d{2}|\d{1,2}\s*点\s*[-~至到]\s*\d{1,2}\s*点(?:半)?))[^\n。！？!?]{0,16}(?:效率最高|精力最好|最专注|高效学习|高效专注|黄金时段)/u,
  );
  const explicitMatch = sentence.match(
    /(?:高效学习时段|最佳专注时段)(?:是|在|改成|调到)\s*([^\n，。,！？!?]{3,28})/u,
  );

  const value = (rangeMatch?.[1] ?? explicitMatch?.[1] ?? '').trim();
  if (!value || isBarnumOrVagueStatement(value)) {
    return null;
  }

  return {
    slotKey: 'study_peak_hours',
    domain: 'study',
    memoryType: 'procedural',
    title: '高效学习时段',
    content: `高效学习/专注时段为 ${value}`,
    tags: ['slot:study_peak_hours', '学习', '高效时段'],
    importance: 7,
    confidence: 0.86,
    excerpt: sentence.slice(0, 120),
    contradictionQuery: '高效 学习时段 效率最高 专注时段',
    profileField: {
      fieldKey: 'study_peak_hours',
      category: 'study',
      label: '高效学习时段',
      valueText: value,
      confidence: 0.86,
    },
  };
};

const extractRoutineCandidates = (sentence: string): ExtractedMemoryCandidate[] => {
  const results: ExtractedMemoryCandidate[] = [];

  const hydrationMatch = sentence.match(
    /(?:每天|每日|习惯|目标)(?:至少|固定|坚持)?喝水?\s*(\d{3,4}\s*(?:ml|毫升|L|升))/iu,
  );
  if (hydrationMatch?.[1]) {
    const target = hydrationMatch[1].replace(/\s+/g, '');
    results.push({
      slotKey: 'hydration_target',
      domain: 'wellness',
      memoryType: 'procedural',
      title: '每日饮水目标',
      content: `每天饮水目标为 ${target}`,
      tags: ['slot:hydration_target', '饮水', target],
      importance: 6,
      confidence: 0.85,
      excerpt: sentence.slice(0, 120),
      contradictionQuery: '喝水 饮水 目标',
      profileField: {
        fieldKey: 'hydration_target',
        category: 'wellness',
        label: '每日饮水目标',
        valueText: target,
        confidence: 0.85,
      },
    });
  }

  const exerciseMatch = sentence.match(
    /((?:每天|每周[一二三四五六日天、和,，]*|固定|坚持|改成|改到)[^\n。！？!?]{0,16}(跑步|慢跑|游泳|骑行|健身|力量训练|瑜伽|拉伸|散步)[^\n。！？!?]{0,20})/u,
  );
  if (
    exerciseMatch?.[1]
    && (exerciseMatch.index === undefined || !isThirdPersonSubjectAt(sentence, exerciseMatch.index))
  ) {
    const clause = exerciseMatch[1].trim();
    const sport = exerciseMatch[2]!.trim();
    if (hasConcreteBehavioralAnchor(clause) && !isBarnumOrVagueStatement(clause)) {
      results.push({
        slotKey: `exercise_routine:${sport}`,
        baseSlotKey: 'exercise_routine',
        itemValue: clause.slice(0, 48),
        domain: 'fitness',
        memoryType: 'procedural',
        title: `固定运动习惯：${sport}`,
        content: clause,
        tags: ['slot:exercise_routine', `slot:exercise_routine:${sport}`, '运动', '习惯', sport],
        importance: 7,
        confidence: 0.84,
        excerpt: sentence.slice(0, 120),
        contradictionQuery: `${sport} 运动 习惯`,
        profileField: {
          fieldKey: 'exercise_routine',
          category: 'wellness',
          label: '运动习惯',
          valueText: clause.slice(0, 48),
          confidence: 0.84,
        },
      });
    }
  }

  return results;
};

const extractExplicitRememberCandidate = (sentence: string): ExtractedMemoryCandidate | null => {
  const match = sentence.match(/(?:请记住|记住|帮我记住|记一下)[：:，,\s]*([^\n。！？!?]{4,80})/u);
  if (!match?.[1]) {
    return null;
  }
  const fact = match[1].trim();
  if (
    isBarnumOrVagueStatement(fact) ||
    /(?:明天|待会|一会).*(?:买|交|提醒)|花[了费]\s*\d+\s*元/u.test(fact) ||
    /(?:今天|刚才|刚刚|昨晚|昨天|今晚|早上|中午|晚上|顺手|这杯|这顿|刚).*(?:喝水|饮水|喝了|吃饭|午饭|晚饭|早饭|饮食|睡觉|睡眠|睡了|待办|任务|日记|打卡|开销|花销)/u.test(sentence) ||
    /(?:喝水|饮水|\d+\s*(?:ml|毫升|L|升)|吃饭|午饭|晚饭|早饭|睡眠|入睡|待办|任务|日记|打卡)/u.test(fact)
  ) {
    return null;
  }

  return {
    slotKey: `explicit:${normalizeTextForCompare(fact).slice(0, 24)}`,
    domain: 'general',
    memoryType: 'semantic',
    title: fact.slice(0, 20),
    content: fact,
    tags: ['用户显式记忆'],
    importance: 7,
    confidence: 0.85,
    excerpt: sentence.slice(0, 120),
    contradictionQuery: fact.slice(0, 24),
  };
};

import { isSameBaseSlotItem } from './memoryGuards';

const isSlotConflictMatch = (
  oldItem: MemoryItemWithProvenance,
  candidate: ExtractedMemoryCandidate,
): boolean => {
  const baseSlotKey = getBaseSlotKey(candidate);
  if (oldItem.tags.includes(`slot:${candidate.slotKey}`)) {
    return true;
  }
  if (MULTI_VALUE_SLOTS.has(baseSlotKey)) {
    // 多值并存槽位仅在命中同一细分对象时才视为更替或去重，绝不互相作废其他项。
    const normValue = normalizeTextForCompare(candidate.itemValue ?? candidate.content);
    const subTagSuffix = candidate.slotKey.includes(':')
      ? normalizeTextForCompare(candidate.slotKey.split(':').slice(1).join(':'))
      : '';
    const oldNorm = normalizeTextForCompare(`${oldItem.title} ${oldItem.content}`);
    if (normValue && oldNorm.includes(normValue)) {
      return true;
    }
    if (
      subTagSuffix.length >= 2
      && isSameBaseSlotItem(oldItem, baseSlotKey, candidate.domain)
      && oldNorm.includes(subTagSuffix)
    ) {
      return true;
    }
    return false;
  }
  if (oldItem.domain === candidate.domain && oldItem.title === candidate.title) {
    return true;
  }
  return isSameBaseSlotItem(oldItem, baseSlotKey, candidate.domain);
};

const isEquivalentActiveFact = (
  oldItem: MemoryItemWithProvenance,
  candidate: ExtractedMemoryCandidate,
): boolean => {
  if (normalizeTextForCompare(oldItem.content) === normalizeTextForCompare(candidate.content)) {
    return true;
  }

  if (
    candidate.profileField &&
    ['preferred_name', 'sleep_target', 'wake_target', 'study_peak_hours', 'hydration_target'].includes(
      candidate.slotKey,
    )
  ) {
    const val = candidate.profileField.valueText;
    if (
      val.length > 0 &&
      oldItem.content.includes(val) &&
      hasNegationOrAvoidance(oldItem.content) === hasNegationOrAvoidance(candidate.content)
    ) {
      return true;
    }
  }

  return false;
};

const hasProtectedSameSlotMemory = (
  memoryRepo: AgentMemoryRepository,
  candidate: ExtractedMemoryCandidate,
  nowIso: string,
): boolean => {
  const baseSlotKey = getBaseSlotKey(candidate);
  const byDomain = memoryRepo.searchMemories({
    domains: [candidate.domain],
    includeArchived: false,
    includeInvalidated: false,
    includeExcluded: true,
    includeLocalOnly: true,
    touchLastAccessed: false,
    limit: 200,
    nowIso,
  });
  const bySlotQuery = memoryRepo.searchMemories({
    query: `slot:${baseSlotKey}`,
    includeArchived: false,
    includeInvalidated: false,
    includeExcluded: true,
    includeLocalOnly: true,
    touchLastAccessed: false,
    limit: 100,
    nowIso,
  });
  const byQuery = candidate.contradictionQuery
    ? memoryRepo.searchMemories({
        query: candidate.contradictionQuery,
        includeArchived: false,
        includeInvalidated: false,
        includeExcluded: true,
        includeLocalOnly: true,
        touchLastAccessed: false,
        limit: 100,
        nowIso,
      })
    : [];

  for (const item of [...byDomain, ...bySlotQuery, ...byQuery]) {
    if (item.status !== 'active' || item.invalidAt !== null) {
      continue;
    }
    if (item.privacyLevel !== 'excluded_from_ai' && item.privacyLevel !== 'local_only') {
      continue;
    }
    if (isSameBaseSlotItem(item, baseSlotKey, candidate.domain)) {
      return true;
    }
  }
  return false;
};

const findConflictingActiveMemories = (
  memoryRepo: AgentMemoryRepository,
  candidate: ExtractedMemoryCandidate,
  nowIso: string,
): MemoryItemWithProvenance[] => {
  const byDomain = memoryRepo.searchMemories({
    domains: [candidate.domain],
    includeArchived: false,
    includeInvalidated: false,
    includeExcluded: false,
    includeLocalOnly: false,
    touchLastAccessed: false,
    limit: 30,
    nowIso,
  });
  const byQuery = candidate.contradictionQuery
    ? memoryRepo.searchMemories({
        query: candidate.contradictionQuery,
        includeArchived: false,
        includeInvalidated: false,
        includeExcluded: false,
        includeLocalOnly: false,
        touchLastAccessed: false,
        limit: 20,
        nowIso,
      })
    : [];

  const merged = new Map<string, MemoryItemWithProvenance>();
  for (const item of [...byDomain, ...byQuery]) {
    if (item.status !== 'active' || item.invalidAt !== null) {
      continue;
    }
    if (item.privacyLevel === 'excluded_from_ai' || item.privacyLevel === 'local_only') {
      continue;
    }
    if (isSlotConflictMatch(item, candidate)) {
      merged.set(item.id, item);
    }
  }

  return [...merged.values()];
};

/**
 * 对话轮内静默记忆提取器：
 * - 严格只接收 `userInput`（无助手回复入参，防止模型自污染循环）；
 * - `incognito: true` 时零读写直接短路返回；
 * - 冲突偏好自动追加新记忆并置旧记忆 `invalidAt` + `supersededBy`；
 * - 尊重画像 `user_locked` / `user_edited` 用户锁，只提交修订提案绝不覆写。
 */
export const extractAndPersistInlineMemories = async (
  input: ExtractInlineMemoriesInput,
): Promise<ExtractInlineMemoriesResult> => {
  if (input.incognito) {
    return {
      extractedCount: 0,
      invalidatedIds: [],
      proposedFieldKeys: [],
      skippedReason: 'incognito',
    };
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const rawInput = input.userInput ?? '';
  const sanitized = sanitizeUserUtteranceForMemory(rawInput);
  if (
    containsSensitiveCredential(rawInput).matched
    || containsSensitiveCredential(sanitized).matched
  ) {
    return {
      extractedCount: 0,
      invalidatedIds: [],
      proposedFieldKeys: [],
      skippedReason: 'sensitive_credential',
    };
  }
  if (!sanitized) {
    return {
      extractedCount: 0,
      invalidatedIds: [],
      proposedFieldKeys: [],
      skippedReason: 'empty',
    };
  }

  if (GREETING_OR_CHITCHAT_REGEX.test(sanitized)) {
    return {
      extractedCount: 0,
      invalidatedIds: [],
      proposedFieldKeys: [],
      skippedReason: 'chitchat',
    };
  }

  const sentences = splitSentencesWithPunctuation(sanitized);
  if (
    sentences.length === 1
    && FORGET_OR_DELETE_MEMORY_DIRECTIVE_REGEX.test(sentences[0]!.text)
  ) {
    return {
      extractedCount: 0,
      invalidatedIds: [],
      proposedFieldKeys: [],
      skippedReason: 'forget_directive',
    };
  }

  const candidateBySlot = new Map<string, ExtractedMemoryCandidate>();
  let sawBarnumOnlySentence = false;
  let sawChitchatSentence = false;
  let sawOtherSentence = false;
  let sawForgetDirectiveSentence = false;
  let sawNonForgetContentSentence = false;
  let prevSentenceWasForgetDirective = false;
  let prevForgetEndedWithColon = false;

  for (const { text, endsWithQuestion } of sentences) {
    if (GREETING_OR_CHITCHAT_REGEX.test(text)) {
      sawChitchatSentence = true;
      prevSentenceWasForgetDirective = false;
      prevForgetEndedWithColon = false;
      continue;
    }
    sawOtherSentence = true;
    if (FORGET_OR_DELETE_MEMORY_DIRECTIVE_REGEX.test(text)) {
      sawForgetDirectiveSentence = true;
      prevSentenceWasForgetDirective = true;
      prevForgetEndedWithColon = /[:：]\s*$/u.test(text);
      continue;
    }
    if (
      prevSentenceWasForgetDirective
      && (QUOTED_REFERENCE_ONLY_REGEX.test(text.trim()) || prevForgetEndedWithColon)
    ) {
      prevForgetEndedWithColon = false;
      continue;
    }
    prevSentenceWasForgetDirective = false;
    prevForgetEndedWithColon = false;
    sawNonForgetContentSentence = true;
    if (endsWithQuestion && !EXPLICIT_DIRECTIVE_REGEX.test(text)) {
      continue;
    }
    if (HYPOTHETICAL_OR_QUERY_PREFIX_REGEX.test(text) && !EXPLICIT_DIRECTIVE_REGEX.test(text)) {
      continue;
    }

    const cleanedSentence = trimTemporalShiftPreamble(text);
    if (!cleanedSentence) {
      continue;
    }

    const extractedForSentence: ExtractedMemoryCandidate[] = [];
    const nickname = extractPreferredNameCandidate(cleanedSentence);
    if (nickname) extractedForSentence.push(nickname);

    const commStyles = extractCommunicationStyleCandidate(cleanedSentence);
    if (commStyles.length > 0) extractedForSentence.push(...commStyles);

    extractedForSentence.push(...extractSleepScheduleCandidates(cleanedSentence));

    const caffeine = extractCaffeineCandidate(cleanedSentence);
    if (caffeine) extractedForSentence.push(caffeine);

    extractedForSentence.push(...extractDietPreferenceCandidates(cleanedSentence));

    const focusGoal = extractFocusGoalCandidate(cleanedSentence);
    if (focusGoal) extractedForSentence.push(focusGoal);

    const studyPeak = extractStudyPeakHoursCandidate(cleanedSentence);
    if (studyPeak) extractedForSentence.push(studyPeak);

    extractedForSentence.push(...extractRoutineCandidates(cleanedSentence));

    if (extractedForSentence.length === 0) {
      const explicitFact = extractExplicitRememberCandidate(cleanedSentence);
      if (explicitFact) {
        extractedForSentence.push(explicitFact);
      }
    }

    if (extractedForSentence.length === 0 && isBarnumOrVagueStatement(cleanedSentence)) {
      sawBarnumOnlySentence = true;
      continue;
    }

    for (const candidate of extractedForSentence) {
      if (
        isBarnumOrVagueStatement(candidate.content) ||
        (candidate.profileField && isBarnumOrVagueStatement(candidate.profileField.valueText))
      ) {
        sawBarnumOnlySentence = true;
        continue;
      }
      candidateBySlot.set(candidate.slotKey, candidate);
    }
  }

  const candidates = [...candidateBySlot.values()];
  if (candidates.length === 0) {
    const skippedReason = sawForgetDirectiveSentence && !sawNonForgetContentSentence
      ? 'forget_directive'
      : sawBarnumOnlySentence
        ? 'barnum_or_vague'
        : sawChitchatSentence && !sawOtherSentence
          ? 'chitchat'
          : 'no_extractable_facts';
    return {
      extractedCount: 0,
      invalidatedIds: [],
      proposedFieldKeys: [],
      skippedReason,
    };
  }

  let extractedCount = 0;
  let reconfirmedCount = 0;
  const invalidatedIdSet = new Set<string>();
  const proposedFieldKeys: string[] = [];
  const sourceId = input.messageId ?? input.sessionId;
  const sourceDate = formatLocalDateFromIso(nowIso, input.dayStartHour) || nowIso.slice(0, 10);
  const runAtomic = <T>(fn: () => T): T =>
    typeof input.memoryRepo.runInTransaction === 'function'
      ? input.memoryRepo.runInTransaction(fn)
      : fn();

  for (const candidate of candidates) {
    const candidateText = [
      candidate.title,
      candidate.content,
      candidate.excerpt,
      ...candidate.tags,
      candidate.profileField?.label ?? '',
      candidate.profileField?.valueText ?? '',
    ].join('\n');
    if (
      containsSensitiveCredential(candidateText).matched
      || containsControlTagBreakout(candidateText)
    ) {
      continue;
    }

    try {
      const outcome = runAtomic(() => {
        let localExtracted = 0;
        let localReconfirmed = 0;
        const localInvalidatedIds: string[] = [];
        const localProposedFieldKeys: string[] = [];

        const baseSlotKey = getBaseSlotKey(candidate);
        const existingField = candidate.profileField
          ? input.memoryRepo.getProfileField(candidate.profileField.fieldKey)
          : input.memoryRepo.getProfileField(baseSlotKey);

        // AI-028：写入 memory_items 前先检查同槽位画像与活跃记忆是否已被设为 local_only / excluded_from_ai。
        if (
          existingField?.privacyLevel === 'excluded_from_ai'
          || existingField?.privacyLevel === 'local_only'
          || hasProtectedSameSlotMemory(input.memoryRepo, candidate, nowIso)
        ) {
          return {
            extracted: 0,
            reconfirmed: 0,
            invalidatedIds: localInvalidatedIds,
            proposedFieldKeys: localProposedFieldKeys,
          };
        }

        const conflictingOld = findConflictingActiveMemories(input.memoryRepo, candidate, nowIso);

        if (candidate.isRevocation) {
          for (const oldItem of conflictingOld) {
            input.memoryRepo.invalidateMemoryItem(oldItem.id, {
              invalidAt: nowIso,
              reason: 'Revoked by explicit user negation',
              actor: 'ai',
            });
            localInvalidatedIds.push(oldItem.id);
          }
          if (candidate.profileField && existingField && MULTI_VALUE_SLOTS.has(baseSlotKey)) {
            const nextMerged = removeMultiValueProfileItem(
              existingField.valueText,
              candidate.itemValue ?? candidate.profileField.valueText,
            );
            if (nextMerged !== existingField.valueText) {
              if (existingField.authority === 'user_locked' || existingField.authority === 'user_edited') {
                const proposalResult = input.memoryRepo.proposeProfileRevision({
                  fieldKey: candidate.profileField.fieldKey,
                  currentValue: existingField.valueText,
                  proposedValue: nextMerged,
                  rationale: `用户在对话中取消了旧偏好项：${candidate.excerpt}`,
                  evidenceRefs: [
                    { sourceType: 'chat', sourceId, date: sourceDate, excerpt: candidate.excerpt },
                  ],
                  confidence: candidate.profileField.confidence,
                  nowIso,
                });
                if (proposalResult.created) {
                  localProposedFieldKeys.push(candidate.profileField.fieldKey);
                }
              } else {
                input.memoryRepo.upsertProfileField({
                  fieldKey: candidate.profileField.fieldKey,
                  category: candidate.profileField.category,
                  label: candidate.profileField.label,
                  valueText: nextMerged,
                  actor: 'ai',
                  authority: 'ai_inferred',
                  confidence: candidate.profileField.confidence,
                  evidenceCount: existingField.evidenceCount + 1,
                  evidenceRefs: [
                    ...existingField.evidenceRefs,
                    { sourceType: 'chat', sourceId, date: sourceDate, excerpt: candidate.excerpt },
                  ],
                  reason: nextMerged
                    ? 'Revoked item from multi-value profile field'
                    : 'Cleared revoked sole item from multi-value profile field',
                  nowIso,
                });
              }
            }
          }
          return {
            extracted: 0,
            reconfirmed: 0,
            invalidatedIds: localInvalidatedIds,
            proposedFieldKeys: localProposedFieldKeys,
          };
        }

        const exactMatch = conflictingOld.find((item) => isEquivalentActiveFact(item, candidate));

        if (exactMatch && conflictingOld.length === 1) {
          if (nowIso > exactMatch.lastConfirmedAt) {
            input.memoryRepo.updateMemoryItem(exactMatch.id, {
              lastConfirmedAt: nowIso,
              actor: 'ai',
              reason: 'Reconfirmed by explicit user utterance',
              nowIso,
            });
          }
          localReconfirmed += 1;
        } else {
          const created = input.memoryRepo.addMemoryItem({
            memoryType: candidate.memoryType,
            domain: candidate.domain,
            title: candidate.title,
            content: candidate.content,
            tags: candidate.tags,
            validFrom: nowIso,
            createdAt: nowIso,
            lastConfirmedAt: nowIso,
            importance: candidate.importance,
            confidence: candidate.confidence,
            evidenceCount: 1,
            authority: 'user_explicit',
            privacyLevel: 'standard',
            provenance: [
              {
                sourceType: 'chat',
                sourceId,
                sourceDate,
                sourceExcerpt: candidate.excerpt,
                createdAt: nowIso,
              },
            ],
            actor: 'ai',
            reason: 'Inline extraction from user utterance',
          });
          localExtracted += 1;

          for (const oldItem of conflictingOld) {
            if (oldItem.id === created.id) continue;
            input.memoryRepo.invalidateMemoryItem(oldItem.id, {
              supersededBy: created.id,
              invalidAt: nowIso,
              reason: 'Superseded by explicit user update',
              actor: 'ai',
            });
            localInvalidatedIds.push(oldItem.id);
          }
        }

        if (candidate.profileField) {
          const pf = candidate.profileField;
          const resolvedValueText =
            MULTI_VALUE_SLOTS.has(baseSlotKey) && existingField?.valueText
              ? mergeMultiValueProfileText(existingField.valueText, pf.valueText)
              : pf.valueText;

          if (
            existingField &&
            (existingField.authority === 'user_locked' || existingField.authority === 'user_edited')
          ) {
            if (existingField.valueText !== resolvedValueText) {
              const proposalResult = input.memoryRepo.proposeProfileRevision({
                fieldKey: pf.fieldKey,
                currentValue: existingField.valueText,
                proposedValue: resolvedValueText,
                rationale: `用户在对话中更新表达：${candidate.content}`,
                evidenceRefs: [
                  {
                    sourceType: 'chat',
                    sourceId,
                    date: sourceDate,
                    excerpt: candidate.excerpt,
                  },
                ],
                confidence: pf.confidence,
                nowIso,
              });
              if (proposalResult.created) {
                localProposedFieldKeys.push(pf.fieldKey);
              }
            }
          } else {
            input.memoryRepo.upsertProfileField({
              fieldKey: pf.fieldKey,
              category: pf.category,
              label: pf.label,
              valueText: resolvedValueText,
              actor: 'ai',
              authority: 'ai_inferred',
              confidence: pf.confidence,
              evidenceCount: (existingField?.evidenceCount ?? 0) + 1,
              evidenceRefs: [
                ...(existingField?.evidenceRefs ?? []),
                {
                  sourceType: 'chat',
                  sourceId,
                  date: sourceDate,
                  excerpt: candidate.excerpt,
                },
              ],
              reason: 'Inline extraction from user utterance',
              nowIso,
            });
          }
        }

        return {
          extracted: localExtracted,
          reconfirmed: localReconfirmed,
          invalidatedIds: localInvalidatedIds,
          proposedFieldKeys: localProposedFieldKeys,
        };
      });

      extractedCount += outcome.extracted;
      reconfirmedCount += outcome.reconfirmed;
      for (const id of outcome.invalidatedIds) {
        invalidatedIdSet.add(id);
      }
      for (const key of outcome.proposedFieldKeys) {
        proposedFieldKeys.push(key);
      }
    } catch (error) {
      console.error('[InlineMemory] Candidate transaction failed, skipping candidate:', error);
    }
  }

  return {
    extractedCount,
    invalidatedIds: [...invalidatedIdSet],
    proposedFieldKeys,
    ...(extractedCount === 0 && proposedFieldKeys.length === 0 && reconfirmedCount === 0
      ? { skippedReason: 'no_extractable_facts' }
      : {}),
  };
};
