import { truncateUtf16Safe } from '../../../src/shared/textTruncate';
import { redactSensitiveText } from '../../../src/shared/ai/userFacingCopy';
import type { AgentMessage, AgentToolCall, AgentToolDefinition } from '../agentToolTypes';
import { escapeMemoryPromptControlTags } from '../memory/promptControlTags';
import { freezeToolDefinitions } from '../toolSchemaFreeze';

export interface PruneToolObservationsOptions {
  keepRecentToolResults?: number;
  maxToolResultChars?: number;
  /** 为 true 时绝不回溯改写历史已入栈的 tool 消息内容（仅剥离历史已完成轮次的 reasoningContent），保障多步 KV Prefix Cache 稳定。 */
  preserveExistingToolOutputs?: boolean;
}

export interface CompactConversationHistoryOptions {
  maxTokens?: number;
  /** 真实模型上下文窗口大小；未显式指定 maxTokens 时据此扣减预留输出后计算输入预算。 */
  contextWindowTokens?: number;
  /** 静态系统提示词，计入固定前缀 token 占用。 */
  systemPrompt?: string;
  /** 当前暴露工具定义列表，计入固定前缀 token 占用。 */
  tools?: readonly AgentToolDefinition[];
  /** 为模型输出预留的 token 缓冲（默认 min(8192, window * 0.25)）。 */
  reservedOutputTokens?: number;
  triggerRatio?: number;
  /** 分期高水位压缩目标比例（触发后一次压缩至该低水位，避免后续每步重复触发改写前缀）。 */
  targetRatio?: number;
  keepTailTurns?: number;
  /** 为 true 时启用深度压缩（用于上下文超限重试：放宽 1000 字符硬下限、裁剪过长 toolCalls.argumentsRaw、允许压缩更多历史单元）。 */
  aggressive?: boolean;
}

export interface CompactConversationHistoryResult {
  messages: AgentMessage[];
  compacted: boolean;
}

export const DEFAULT_ON_PUSH_TOOL_RESULT_CHARS = 12_000;
const DEFAULT_KEEP_RECENT_TOOL_RESULTS = 3;
const DEFAULT_MAX_TOOL_RESULT_CHARS = 1200;
const DEFAULT_MAX_TOKENS = 16_000;
const DEFAULT_TRIGGER_RATIO = 0.72;
const DEFAULT_TARGET_RATIO = 0.48;
const DEFAULT_KEEP_TAIL_TURNS = 4;
const CJK_CHAR_REGEX = /[\u3400-\u9fff\uf900-\ufaff]/g;

const estimateTextTokens = (text: string): number => {
  if (!text) {
    return 0;
  }

  const cjkMatches = text.match(CJK_CHAR_REGEX);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = Math.max(0, text.length - cjkCount);
  return cjkCount * 1.5 + nonCjkCount / 3.5;
};

const cloneToolCall = (toolCall: AgentToolCall): AgentToolCall => ({
  id: toolCall.id,
  name: toolCall.name,
  argumentsRaw: toolCall.argumentsRaw,
  ...(toolCall.argumentsParsed !== undefined
    ? { argumentsParsed: { ...toolCall.argumentsParsed } }
    : {}),
  ...(toolCall.parseError !== undefined ? { parseError: toolCall.parseError } : {}),
  ...(toolCall.extraContent !== undefined
    ? { extraContent: { ...toolCall.extraContent } }
    : {}),
});

const cloneAgentMessage = (
  message: AgentMessage,
  options: { stripReasoning?: boolean } = {},
): AgentMessage => {
  if (message.role === 'system' || message.role === 'user') {
    return { role: message.role, content: message.content };
  }

  if (message.role === 'tool') {
    return {
      role: 'tool',
      toolCallId: message.toolCallId,
      toolName: message.toolName,
      content: message.content,
    };
  }

  return {
    role: 'assistant',
    content: message.content,
    ...(!options.stripReasoning && message.reasoningContent !== undefined
      ? { reasoningContent: message.reasoningContent }
      : {}),
    ...(message.toolCalls !== undefined
      ? { toolCalls: message.toolCalls.map(cloneToolCall) }
      : {}),
    ...(message.providerMeta !== undefined
      ? {
        providerMeta: {
          ...(message.providerMeta.providerPreset !== undefined
            ? { providerPreset: message.providerMeta.providerPreset }
            : {}),
          ...(message.providerMeta.extraContent !== undefined
            ? { extraContent: { ...message.providerMeta.extraContent } }
            : {}),
        },
      }
      : {}),
  };
};

/**
 * 估算单条 AgentMessage 的近似 token 占用（按中文 1.5 token/字、非中文 1 token/3.5 字符 + 结构开销）。
 */
export const estimateMessageTokens = (message: AgentMessage): number => {
  let tokenScore = 4 + estimateTextTokens(message.content);

  if (message.role === 'assistant') {
    if (message.reasoningContent) {
      tokenScore += estimateTextTokens(message.reasoningContent);
    }
    if (message.toolCalls) {
      for (const toolCall of message.toolCalls) {
        tokenScore += 8
          + estimateTextTokens(toolCall.id)
          + estimateTextTokens(toolCall.name)
          + estimateTextTokens(toolCall.argumentsRaw);
      }
    }
  } else if (message.role === 'tool') {
    tokenScore += 4
      + estimateTextTokens(message.toolCallId)
      + estimateTextTokens(message.toolName);
  }

  return Math.max(4, Math.ceil(tokenScore));
};

/**
 * 估算整段对话消息列表的总 token 占用。
 */
export const estimateConversationTokens = (messages: readonly AgentMessage[]): number =>
  messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);

/**
 * 估算系统提示词 + 工具 Schema 前缀的固定 token 占用，使历史压缩阈值准确计入真实上下文开销。
 */
export const estimatePrefixOverheadTokens = (
  systemPrompt?: string,
  tools?: readonly AgentToolDefinition[],
): number => {
  let total = 0;
  if (typeof systemPrompt === 'string' && systemPrompt.length > 0) {
    total += 4 + estimateTextTokens(systemPrompt);
  }
  if (Array.isArray(tools) && tools.length > 0) {
    // 复用 WeakMap 缓存的 serializedToolsJson，避免每步重复 JSON.stringify 全量工具 Schema。
    const serialized = freezeToolDefinitions(tools, { preserveOrder: true }).serializedToolsJson;
    total += estimateTextTokens(serialized);
  }
  return Math.ceil(total);
};

/**
 * 入栈一次性定型截断：工具结果在生成入栈时即完成定长截断，之后多步循环不再反复改写历史 tool 消息，
 * 彻底消除第 4 步起滑动压缩破坏 KV Prefix Cache 的问题，同时保证 UTF-16 代理对完整。
 */
export const truncateToolResultOnPush = (
  toolName: string,
  content: string,
  maxChars = DEFAULT_ON_PUSH_TOOL_RESULT_CHARS,
): string => {
  const safeMax = Math.max(256, Math.floor(maxChars));
  if (content.length <= safeMax) {
    return content;
  }
  const suffix = `\n…[工具 ${toolName} 输出共 ${content.length} 字符，入栈已截断]`;
  const headBudget = Math.max(64, safeMax - suffix.length);
  return truncateUtf16Safe(content, headBudget, suffix);
};

const buildCompactToolObservation = (
  toolName: string,
  originalContent: string,
  maxToolResultChars: number,
): string => {
  const originalLength = originalContent.length;
  const header = `[已压缩历史工具输出 ${toolName} (${originalLength} 字符)]`;
  const normalizedBody = originalContent.replace(/\s+/g, ' ').trim();
  const excerptBudget = Math.min(200, Math.max(24, Math.floor(maxToolResultChars * 0.25)));
  const headExcerpt = normalizedBody.length > excerptBudget
    ? truncateUtf16Safe(normalizedBody, excerptBudget, '...')
    : normalizedBody;

  return headExcerpt ? `${header}\n${headExcerpt}` : header;
};

/**
 * 观察期修剪：保留最新 keepRecentToolResults 条 tool 结果原文，压缩更早的大体积 tool 输出，
 * 并仅剥离已完成历史用户轮次的 reasoningContent（严格保留当前用户轮次内全部 assistant 工具调用的思考文本，
 * 保障 KV Prefix Cache 与 DeepSeek-Reasoner / Kimi-K2 同轮多步工具链协议兼容），
 * 全程保持 assistant.toolCalls 与 tool 消息的配对顺序完整且不修改原数组。
 */
export const pruneToolObservations = (
  messages: readonly AgentMessage[],
  options: PruneToolObservationsOptions = {},
): AgentMessage[] => {
  const keepRecentToolResults = Math.max(
    0,
    options.keepRecentToolResults ?? DEFAULT_KEEP_RECENT_TOOL_RESULTS,
  );
  const maxToolResultChars = Math.max(
    1,
    options.maxToolResultChars ?? DEFAULT_MAX_TOOL_RESULT_CHARS,
  );

  const toolIndices: number[] = [];
  let lastUserIndex = -1;

  messages.forEach((message, index) => {
    if (message.role === 'tool') {
      toolIndices.push(index);
    } else if (message.role === 'user') {
      lastUserIndex = index;
    }
  });

  const preservedToolIndices = keepRecentToolResults > 0
    ? new Set(toolIndices.slice(-keepRecentToolResults))
    : new Set<number>();

  const recentHardCap = Math.max(maxToolResultChars, 16_000);
  const preserveExistingToolOutputs = options.preserveExistingToolOutputs === true;

  return messages.map((message, index) => {
    if (message.role === 'tool') {
      if (preserveExistingToolOutputs) {
        return cloneAgentMessage(message);
      }
      const cap = preservedToolIndices.has(index) ? recentHardCap : maxToolResultChars;
      if (message.content.length > cap) {
        return {
          role: 'tool',
          toolCallId: message.toolCallId,
          toolName: message.toolName,
          content: buildCompactToolObservation(
            message.toolName,
            message.content,
            cap,
          ),
        };
      }
      return cloneAgentMessage(message);
    }

    if (message.role === 'assistant') {
      return cloneAgentMessage(message, {
        stripReasoning: lastUserIndex >= 0 && index < lastUserIndex,
      });
    }

    return cloneAgentMessage(message);
  });
};

const groupIntoAtomicUnits = (messages: readonly AgentMessage[]): AgentMessage[][] => {
  const units: AgentMessage[][] = [];
  let index = 0;

  while (index < messages.length) {
    const current = messages[index];

    if (current.role === 'assistant') {
      const unit: AgentMessage[] = [current];
      index += 1;
      while (index < messages.length && messages[index].role === 'tool') {
        unit.push(messages[index]);
        index += 1;
      }
      units.push(unit);
      continue;
    }

    if (current.role === 'tool') {
      if (units.length > 0) {
        units[units.length - 1].push(current);
      } else {
        units.push([current]);
      }
      index += 1;
      continue;
    }

    units.push([current]);
    index += 1;
  }

  return units;
};

const KNOWN_TAIL_BLOCK_HEADERS = [
  '[动态运行上下文]',
  '[回复篇幅与表达风格]',
  '[当前通道说明]',
  '[联网状态]',
  '[无痕对话模式]',
  '[响应指引]',
  '[用户附带的本机参考资料',
  '[技能路由提示]',
  '[用户显式选择的快捷模式]',
  '[已加载技能规程：',
  '[记忆与画像使用边界]',
] as const;

const stripKnownInternalTailBlocks = (text: string): string =>
  text
    .replace(/\[动态运行上下文\](?:\r?\n[ \t]*-[^\n]*)*/gu, '')
    .replace(/\[回复篇幅与表达风格\](?:\r?\n[ \t]*-[^\n]*)*/gu, '')
    .replace(
      /\[(?:当前通道说明|联网状态|无痕对话模式|响应指引|系统审批状态|技能路由提示|用户显式选择的快捷模式|记忆与画像使用边界)\][^\n]*(?:\r?\n(?![ \t]*\[)(?!\s*$)[^\n]*)*/gu,
      '',
    )
    .replace(
      /\[(?:用户附带的本机参考资料|已加载技能规程：)[^\n]*(?:\r?\n(?![ \t]*\[)(?!\s*$)[^\n]*)*/gu,
      '',
    );

const splitUserBodyAndTailAnchor = (content: string): { body: string; tail: string } => {
  let firstAnchorIdx = -1;
  for (const header of KNOWN_TAIL_BLOCK_HEADERS) {
    const marker = `\n\n${header}`;
    const idx = content.indexOf(marker);
    if (idx >= 0 && (firstAnchorIdx < 0 || idx < firstAnchorIdx)) {
      firstAnchorIdx = idx;
    }
  }
  if (firstAnchorIdx < 0) {
    return { body: content, tail: '' };
  }
  return {
    body: content.slice(0, firstAnchorIdx),
    tail: content.slice(firstAnchorIdx),
  };
};

const truncateSnippet = (text: string | undefined | null, maxChars: number): string => {
  if (typeof text !== 'string' || !text) {
    return '';
  }
  const cleaned = escapeMemoryPromptControlTags(
    redactSensitiveText(stripKnownInternalTailBlocks(text)),
  )
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return '';
  }
  return cleaned.length > maxChars ? truncateUtf16Safe(cleaned, maxChars, '...') : cleaned;
};

const PRIOR_DIGEST_PREFIX = '[历史对话结构化摘要]';
const MID_TURN_CONSTRAINT_OR_NUMBER_PATTERN =
  /(?:不吃|不能碰|过敏|忌口|戒|严禁|绝不|绝对不|预算|以内|不排|休息|原则|规矩|偏好|只喝|只吃|大白话|别用|不要用|不要提|\d+\s*%|进度|推进到|第\s*\d+\s*轮|改口|改成|改为|\d+\s*(?:分钟|小时|元|块|ml|毫升|天))/u;

const extractSectionBullets = (digestText: string, header: string): string[] => {
  const startIdx = digestText.indexOf(header);
  if (startIdx < 0) {
    return [];
  }
  const rest = digestText.slice(startIdx + header.length).replace(/^\s*\n/, '');
  const nextSectionIdx = rest.search(/\n【/);
  const sectionBody = nextSectionIdx >= 0 ? rest.slice(0, nextSectionIdx) : rest;
  return sectionBody
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim())
    .filter(Boolean);
};

const summarizeOlderMessagesDigest = (olderMessages: readonly AgentMessage[]): string => {
  const userTexts: string[] = [];
  const keyConstraintsAndNumbers: string[] = [];
  const seenKeyItems = new Set<string>();
  const facts: string[] = [];
  const actions: string[] = [];
  const toolOutcomeByCallId = new Map<string, string>();

  const pushKeyItem = (rawItem: string) => {
    const cleaned = truncateSnippet(rawItem, 140);
    if (!cleaned || seenKeyItems.has(cleaned)) {
      return;
    }
    if (keyConstraintsAndNumbers.length >= 12) {
      keyConstraintsAndNumbers.shift();
    }
    seenKeyItems.add(cleaned);
    keyConstraintsAndNumbers.push(cleaned);
  };

  for (const msg of olderMessages) {
    if (msg.role === 'tool') {
      let summarySnippet = '';
      try {
        const parsed = JSON.parse(msg.content) as Record<string, unknown>;
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summarySnippet = parsed.summary.trim();
        } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
          summarySnippet = parsed.message.trim();
        }
      } catch {
        summarySnippet = truncateSnippet(msg.content, 100);
      }
      const compactSnippet = truncateSnippet(summarySnippet || msg.content, 100);
      toolOutcomeByCallId.set(msg.toolCallId, compactSnippet);
      if (compactSnippet && facts.length < 6) {
        facts.push(`${msg.toolName}: ${compactSnippet}`);
      }
    }
  }

  for (const msg of olderMessages) {
    if (msg.role === 'user') {
      if (msg.content.trimStart().startsWith(PRIOR_DIGEST_PREFIX)) {
        for (const item of extractSectionBullets(msg.content, '【当前目标】')) {
          if (!userTexts.includes(item)) {
            userTexts.push(item);
          }
        }
        for (const item of extractSectionBullets(msg.content, '【前序约定与关键数字/约束】')) {
          pushKeyItem(item);
        }
        for (const item of extractSectionBullets(msg.content, '【已查明事实】')) {
          if (item !== '暂无额外工具或文本事实记录' && !facts.includes(item) && facts.length < 6) {
            facts.push(item);
          }
        }
        for (const item of extractSectionBullets(msg.content, '【已执行或待确认动作】')) {
          if (item !== '早期轮次未执行外部工具动作' && !actions.includes(item) && actions.length < 6) {
            actions.push(item);
          }
        }
        continue;
      }

      const snippet = truncateSnippet(msg.content, 140);
      if (snippet) {
        userTexts.push(snippet);
        if (MID_TURN_CONSTRAINT_OR_NUMBER_PATTERN.test(msg.content)) {
          pushKeyItem(msg.content);
        }
      }
      continue;
    }

    if (msg.role === 'assistant') {
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const call of msg.toolCalls) {
          if (actions.length >= 6) {
            break;
          }
          const outcome = toolOutcomeByCallId.get(call.id);
          const argsBrief = truncateSnippet(call.argumentsRaw, 60);
          actions.push(
            outcome
              ? `${call.name}(${argsBrief || '{}'}) -> ${outcome}`
              : `${call.name}(${argsBrief || '{}'})`,
          );
        }
      }

      const textSnippet = truncateSnippet(msg.content, 120);
      if (textSnippet && facts.length < 6) {
        facts.push(`助手回复: ${textSnippet}`);
      }
    }
  }

  const goalItems = userTexts.length > 0
    ? (userTexts.length === 1
      ? [userTexts[0]]
      : [userTexts[0], `最近补充: ${userTexts[userTexts.length - 1]}`])
    : ['延续前序会话目标并响应用户最新请求'];

  const nextStepHint = userTexts.length > 0
    ? `基于上述已查明事实与近期轮次，继续处理用户目标「${truncateSnippet(userTexts[userTexts.length - 1], 80)}」`
    : '结合保留的近期上下文继续推理与作答';

  return [
    PRIOR_DIGEST_PREFIX,
    '【当前目标】',
    ...goalItems.map((item) => `- ${item}`),
    '【已执行或待确认动作】',
    ...(actions.length > 0 ? actions.map((item) => `- ${item}`) : ['- 早期轮次未执行外部工具动作']),
    ...(keyConstraintsAndNumbers.length > 0
      ? [
          '【前序约定与关键数字/约束】',
          ...keyConstraintsAndNumbers.map((item) => `- ${item}`),
        ]
      : []),
    '【已查明事实】',
    ...(facts.length > 0 ? facts.map((item) => `- ${item}`) : ['- 暂无额外工具或文本事实记录']),
    '【待办下一步】',
    `- ${nextStepHint}`,
  ].join('\n');
};

const mergeAdjacentUserMessages = (messages: readonly AgentMessage[]): AgentMessage[] => {
  const merged: AgentMessage[] = [];
  for (const msg of messages) {
    const prev = merged[merged.length - 1];
    if (msg.role === 'user' && prev?.role === 'user') {
      merged[merged.length - 1] = {
        role: 'user',
        content: prev.content && msg.content
          ? `${prev.content}\n\n${msg.content}`
          : (prev.content || msg.content),
      };
      continue;
    }
    merged.push(msg);
  }
  return merged;
};

const truncateToolCallArgumentsRaw = (raw: string, maxChars: number): string => {
  if (raw.length <= maxChars) {
    return raw;
  }
  const safePreviewBudget = Math.max(16, maxChars - 36);
  return JSON.stringify({
    _truncated: true,
    preview: truncateUtf16Safe(raw, safePreviewBudget, '...'),
  });
};

const trimMessagesToFitBudget = (
  body: readonly AgentMessage[],
  availableBodyTokens: number,
  options: { aggressive?: boolean } = {},
): { messages: AgentMessage[]; trimmedAny: boolean } => {
  const aggressive = options.aggressive === true;
  const minCap = aggressive ? 80 : 1000;
  const perMessageCap = Math.max(
    minCap,
    Math.floor((Math.max(aggressive ? 64 : 200, availableBodyTokens) * (aggressive ? 2.5 : 3)) / Math.max(1, body.length)),
  );
  const perToolArgCap = aggressive ? Math.max(60, Math.floor(perMessageCap / 2)) : Math.max(1000, perMessageCap);
  let lastUserIdx = -1;
  body.forEach((msg, idx) => {
    if (msg.role === 'user') lastUserIdx = idx;
  });

  let trimmedAny = false;
  const working: AgentMessage[] = body.map((msg, idx) => {
    const isCurrentTurnAssistant = lastUserIdx >= 0
      ? idx > lastUserIdx
      : idx === body.length - 1;
    const stripReasoning = msg.role === 'assistant'
      && Boolean(msg.reasoningContent)
      && (aggressive ? idx !== body.length - 1 : !isCurrentTurnAssistant);
    if (stripReasoning) {
      trimmedAny = true;
    }
    return cloneAgentMessage(msg, { stripReasoning });
  });

  const isWithinBudget = () => estimateConversationTokens(working) <= availableBodyTokens;

  // 1. 优先裁剪工具结果（从最老到最新），尽量不动用户当轮输入与约束尾块。
  for (let i = 0; i < working.length && !isWithinBudget(); i += 1) {
    const msg = working[i]!;
    if (msg.role === 'tool' && msg.content.length > perMessageCap) {
      trimmedAny = true;
      working[i] = {
        ...msg,
        content: truncateUtf16Safe(msg.content, perMessageCap, '\n…[内容过长已截断]'),
      };
    }
  }

  // 1.5. 裁剪过长的历史工具调用参数（保持合法 JSON 结构，避免大入参撑爆上下文窗口）。
  for (let i = 0; i < working.length && !isWithinBudget(); i += 1) {
    const msg = working[i]!;
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      let changedCalls = false;
      const nextCalls = msg.toolCalls.map((call) => {
        if (call.argumentsRaw.length > perToolArgCap) {
          changedCalls = true;
          const nextRaw = truncateToolCallArgumentsRaw(call.argumentsRaw, perToolArgCap);
          return {
            id: call.id,
            name: call.name,
            argumentsRaw: nextRaw,
            ...(call.parseError !== undefined ? { parseError: call.parseError } : {}),
            ...(call.extraContent !== undefined ? { extraContent: { ...call.extraContent } } : {}),
          };
        }
        return call;
      });
      if (changedCalls) {
        trimmedAny = true;
        working[i] = { ...msg, toolCalls: nextCalls };
      }
    }
  }

  // 2. 仍超预算时裁剪历史助手消息。
  for (let i = 0; i < working.length && !isWithinBudget(); i += 1) {
    const msg = working[i]!;
    if (msg.role === 'assistant' && msg.content.length > perMessageCap) {
      trimmedAny = true;
      working[i] = {
        ...msg,
        content: truncateUtf16Safe(msg.content, perMessageCap, '\n…[内容过长已截断]'),
      };
    }
  }

  // 3. 仍超预算时裁剪更早用户消息的正文（保留尾部约束锚点）。
  for (let i = 0; i < working.length && !isWithinBudget(); i += 1) {
    const msg = working[i]!;
    if (msg.role !== 'user' || i === lastUserIdx) continue;
    const { body: userBody, tail } = splitUserBodyAndTailAnchor(msg.content);
    if (userBody.length > perMessageCap) {
      trimmedAny = true;
      working[i] = {
        role: 'user',
        content: `${truncateUtf16Safe(userBody, perMessageCap, '\n…[内容过长已截断]')}${tail}`,
      };
    }
  }

  // 4. 仅在万不得已时裁剪当轮 user 消息的用户正文部分，完整保留动态时间/无痕/联网关闭/显式技能尾块。
  if (lastUserIdx >= 0 && !isWithinBudget()) {
    const msg = working[lastUserIdx]!;
    if (msg.role === 'user') {
      const { body: userBody, tail } = splitUserBodyAndTailAnchor(msg.content);
      if (userBody.length > perMessageCap) {
        trimmedAny = true;
        working[lastUserIdx] = {
          role: 'user',
          content: `${truncateUtf16Safe(userBody, perMessageCap, '\n…[内容过长已截断]')}${tail}`,
        };
      }
    }
  }

  return { messages: working, trimmedAny };
};
export const compactConversationHistory = (
  messages: readonly AgentMessage[],
  options: CompactConversationHistoryOptions = {},
): CompactConversationHistoryResult => {
  if (messages.length === 0) {
    return { messages: [], compacted: false };
  }

  let effectiveMaxTokens: number;
  if (options.maxTokens !== undefined) {
    effectiveMaxTokens = Math.max(1, options.maxTokens);
  } else if (
    typeof options.contextWindowTokens === 'number'
    && Number.isFinite(options.contextWindowTokens)
    && options.contextWindowTokens > 0
  ) {
    const defaultReserved = Math.min(8_192, Math.floor(options.contextWindowTokens * 0.25));
    const reserved = options.reservedOutputTokens ?? defaultReserved;
    effectiveMaxTokens = Math.max(4_000, options.contextWindowTokens - Math.max(0, reserved));
  } else {
    effectiveMaxTokens = DEFAULT_MAX_TOKENS;
  }

  const triggerRatio = Math.min(1, Math.max(0.1, options.triggerRatio ?? DEFAULT_TRIGGER_RATIO));
  const targetRatio = Math.min(
    triggerRatio,
    Math.max(0.1, options.targetRatio ?? Math.min(DEFAULT_TARGET_RATIO, triggerRatio)),
  );
  const keepTailTurns = Math.max(1, options.keepTailTurns ?? DEFAULT_KEEP_TAIL_TURNS);
  const prefixOverheadTokens = estimatePrefixOverheadTokens(options.systemPrompt, options.tools);

  const estimatedTotalTokens = prefixOverheadTokens + estimateConversationTokens(messages);
  if (estimatedTotalTokens <= effectiveMaxTokens * triggerRatio) {
    return {
      messages: messages.map((msg) => cloneAgentMessage(msg)),
      compacted: false,
    };
  }

  let leadingSystemCount = 0;
  while (leadingSystemCount < messages.length && messages[leadingSystemCount].role === 'system') {
    leadingSystemCount += 1;
  }

  const leadingSystems = messages.slice(0, leadingSystemCount);
  const conversationBody = messages.slice(leadingSystemCount);
  const atomicUnits = groupIntoAtomicUnits(conversationBody);
  let lastUserUnitIndex = -1;
  atomicUnits.forEach((unit, idx) => {
    if (unit.some((msg) => msg.role === 'user')) {
      lastUserUnitIndex = idx;
    }
  });

  const aggressive = options.aggressive === true;
  const maxSplitIndexByTail = atomicUnits.length - keepTailTurns;
  const maxSplitIndex = lastUserUnitIndex >= 0
    ? Math.min(aggressive ? atomicUnits.length - 1 : maxSplitIndexByTail, lastUserUnitIndex)
    : (aggressive ? atomicUnits.length - 1 : maxSplitIndexByTail);

  if ((!aggressive && atomicUnits.length <= keepTailTurns) || maxSplitIndex <= 0) {
    // 轮次虽少或当前轮仍含多步工具调用时，绝不把当轮 user0（含动态时间/无痕/技能尾块）压入摘要；
    // 优先裁剪工具结果、过长工具参数与历史思考，保护当轮锚点完整。
    const availableBodyTokens = Math.max(aggressive ? 64 : 200, effectiveMaxTokens * triggerRatio - prefixOverheadTokens);
    const { messages: trimmedBody, trimmedAny } = trimMessagesToFitBudget(
      conversationBody,
      availableBodyTokens,
      { aggressive },
    );
    if (!trimmedAny) {
      return {
        messages: messages.map((msg) => cloneAgentMessage(msg)),
        compacted: false,
      };
    }
    return {
      messages: [
        ...leadingSystems.map((msg) => cloneAgentMessage(msg)),
        ...trimmedBody,
      ],
      compacted: true,
    };
  }

  const targetBudgetTokens = effectiveMaxTokens * targetRatio;
  let splitIndex = maxSplitIndex;

  // 若保留更多近期单元依然能够降到 targetRatio 低水位以下，优先多保留近期上下文；
  // 否则一步压到 maxSplitIndex，使后续多步无需再触发压缩。
  if (options.targetRatio !== undefined || options.contextWindowTokens !== undefined) {
    const leadingTokens = prefixOverheadTokens + estimateConversationTokens(leadingSystems);
    for (let candidate = 1; candidate <= maxSplitIndex; candidate += 1) {
      const olderCandidate = atomicUnits.slice(0, candidate).flat();
      const tailCandidate = atomicUnits.slice(candidate).flat();
      const digestCandidate: AgentMessage = {
        role: 'user',
        content: summarizeOlderMessagesDigest(olderCandidate),
      };
      const candidateTotal =
        leadingTokens
        + estimateMessageTokens(digestCandidate)
        + estimateConversationTokens(tailCandidate);
      if (candidateTotal <= targetBudgetTokens) {
        splitIndex = candidate;
        break;
      }
    }
  }

  const olderMessages = atomicUnits.slice(0, splitIndex).flat();
  const tailMessages = atomicUnits.slice(splitIndex).flat();

  const digestMessage: AgentMessage = {
    role: 'user',
    content: summarizeOlderMessagesDigest(olderMessages),
  };

  let compactedBody: AgentMessage[] = mergeAdjacentUserMessages([
    digestMessage,
    ...tailMessages.map((msg) => cloneAgentMessage(msg)),
  ]);

  const leadingTokens = prefixOverheadTokens + estimateConversationTokens(leadingSystems);
  if (leadingTokens + estimateConversationTokens(compactedBody) > effectiveMaxTokens) {
    const availableBodyTokens = Math.max(aggressive ? 64 : 200, effectiveMaxTokens * triggerRatio - leadingTokens);
    compactedBody = trimMessagesToFitBudget(compactedBody, availableBodyTokens, { aggressive }).messages;
  }

  return {
    messages: [
      ...leadingSystems.map((msg) => cloneAgentMessage(msg)),
      ...compactedBody,
    ],
    compacted: true,
  };
};
