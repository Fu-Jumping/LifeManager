import { truncateUtf16Safe } from '../../../src/shared/textTruncate';
import type { AgentMessage, AgentToolCall } from '../agentToolTypes';

export interface PruneToolObservationsOptions {
  keepRecentToolResults?: number;
  maxToolResultChars?: number;
}

export interface CompactConversationHistoryOptions {
  maxTokens?: number;
  triggerRatio?: number;
  keepTailTurns?: number;
}

export interface CompactConversationHistoryResult {
  messages: AgentMessage[];
  compacted: boolean;
}

const DEFAULT_KEEP_RECENT_TOOL_RESULTS = 3;
const DEFAULT_MAX_TOOL_RESULT_CHARS = 1200;
const DEFAULT_MAX_TOKENS = 16_000;
const DEFAULT_TRIGGER_RATIO = 0.72;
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
 * 并剥离早先 assistant 轮次的 reasoningContent（仅保留最近一条 assistant 的思考文本），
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
  let lastAssistantIndex = -1;

  messages.forEach((message, index) => {
    if (message.role === 'tool') {
      toolIndices.push(index);
    } else if (message.role === 'assistant') {
      lastAssistantIndex = index;
    }
  });

  const preservedToolIndices = keepRecentToolResults > 0
    ? new Set(toolIndices.slice(-keepRecentToolResults))
    : new Set<number>();

  const recentHardCap = Math.max(maxToolResultChars, 16_000);

  return messages.map((message, index) => {
    if (message.role === 'tool') {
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
        stripReasoning: index < lastAssistantIndex,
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

const truncateSnippet = (text: string, maxChars: number): string => {
  const cleaned = text
    .replace(/\[动态运行上下文\][\s\S]*$/u, '')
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
    ...(keyConstraintsAndNumbers.length > 0
      ? [
          '【前序约定与关键数字/约束】',
          ...keyConstraintsAndNumbers.map((item) => `- ${item}`),
        ]
      : []),
    '【已查明事实】',
    ...(facts.length > 0 ? facts.map((item) => `- ${item}`) : ['- 暂无额外工具或文本事实记录']),
    '【已执行或待确认动作】',
    ...(actions.length > 0 ? actions.map((item) => `- ${item}`) : ['- 早期轮次未执行外部工具动作']),
    '【待办下一步】',
    `- ${nextStepHint}`,
  ].join('\n');
};

/**
 * 对话历史压缩：当估算 token 超过 maxTokens * triggerRatio 且轮次数大于 keepTailTurns 时，
 * 按安全边界（永不拆散 assistant.toolCalls 与后续 tool 消息）切分，将早期轮次确定性压缩为
 * 单条结构化摘要消息。
 */
export const compactConversationHistory = (
  messages: readonly AgentMessage[],
  options: CompactConversationHistoryOptions = {},
): CompactConversationHistoryResult => {
  if (messages.length === 0) {
    return { messages: [], compacted: false };
  }

  const maxTokens = Math.max(1, options.maxTokens ?? DEFAULT_MAX_TOKENS);
  const triggerRatio = Math.min(1, Math.max(0.1, options.triggerRatio ?? DEFAULT_TRIGGER_RATIO));
  const keepTailTurns = Math.max(1, options.keepTailTurns ?? DEFAULT_KEEP_TAIL_TURNS);

  const estimatedTokens = estimateConversationTokens(messages);
  if (estimatedTokens <= maxTokens * triggerRatio) {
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

  if (atomicUnits.length <= keepTailTurns) {
    // 轮次虽少但总长度已超预算时，仍对超长单条文本/工具输出执行安全裁剪，防止挤爆上下文窗口。
    const perMessageCap = Math.max(1000, Math.floor((maxTokens * triggerRatio * 3) / Math.max(1, conversationBody.length)));
    let trimmedAny = false;
    const trimmedBody = conversationBody.map((msg) => {
      if ((msg.role === 'tool' || msg.role === 'user' || msg.role === 'assistant') && msg.content.length > perMessageCap) {
        trimmedAny = true;
        return {
          ...cloneAgentMessage(msg),
          content: truncateUtf16Safe(msg.content, perMessageCap, '\n…[内容过长已截断]'),
        };
      }
      return cloneAgentMessage(msg);
    });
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

  const splitIndex = atomicUnits.length - keepTailTurns;
  const olderMessages = atomicUnits.slice(0, splitIndex).flat();
  const tailMessages = atomicUnits.slice(splitIndex).flat();

  const digestMessage: AgentMessage = {
    role: 'user',
    content: summarizeOlderMessagesDigest(olderMessages),
  };

  return {
    messages: [
      ...leadingSystems.map((msg) => cloneAgentMessage(msg)),
      digestMessage,
      ...tailMessages.map((msg) => cloneAgentMessage(msg)),
    ],
    compacted: true,
  };
};
