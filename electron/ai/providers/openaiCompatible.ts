import { getAIProviderPreset } from '../../../src/shared/ai/providerPresets';
import {
  isExplicitAIReasoningEffort,
  type AIExplicitReasoningEffort,
} from '../../../src/shared/ai/modelRuntimeSettings';
import {
  markModelNativeToolSupported,
  markModelNativeToolUnsupported,
  resolveAgentModelToolProfile,
  type AgentModelToolProfile,
} from '../../../src/shared/ai/agentModelCapabilities';
import {
  getProviderFallbackSurface,
  getProviderPrimarySurface,
  isProviderFallbackSurface,
} from '../../../src/shared/ai/surfacePolicy';
import type {
  AIProviderKind,
  AIValidationSurface,
} from '../../../src/shared/ai/providerTypes';
import type {
  AgentMessage,
  AgentStepRequest,
  AgentStepSuccess,
} from '../agentToolTypes';
import {
  buildToolWireNameCodec,
  freezeToolDefinitions,
  stripForeignProviderMeta,
  type FrozenToolDefinitions,
  type ToolWireNameCodec,
} from '../toolSchemaFreeze';
import {
  buildXmlReactToolInstructions,
  containsInternalToolOrThinkingMarkup,
  formatXmlToolResultMessage,
  parseXmlToolCalls,
  stripInternalToolMarkup,
} from '../xmlReactFallback';
import type {
  AIProviderAdapter,
  ProviderChatRequest,
  ProviderChatSuccess,
  ProviderListModelsRequest,
  ProviderParseRequest,
  ProviderParseSuccess,
  ProviderValidationRequest,
  ProviderValidationSuccess,
} from '../providerRegistry';
import {
  ProviderRunCancelledError,
  ProviderValidationHttpError,
} from '../providerRegistry';
import { formatSafeErrorSnippet } from '../networkSafety';
import {
  getJson,
  joinEndpointPath,
  normalizeModelOptions,
  parseErrorMessage,
  postJson,
  postJsonWithStreamSupport,
  readAgentStepNonStreamingBody,
  readAgentStepStreamingBody,
  readAndParseStreamingBody,
  readBoundedBody,
  readBoundedJsonBody,
  runWithSurfaceFallback,
  throwIfRunCancelled,
  type StreamTimeoutOptions,
} from './httpTransport';
import {
  extractChatPlainTextWithMeta,
  extractResponsesPlainTextWithMeta,
  parseChatCompletionsStructuredBodyWithMeta,
  parseResponsesStructuredBodyWithMeta,
  type AgentStepParsedResult,
  type PlainTextWithReasoning,
  type ProviderChatRequestWithStream,
  type ProviderParseRequestWithStream,
  type StructuredBodyWithReasoning,
} from './structuredOutput';

// 向后兼容 re-export：确保 webSearch.ts、测试及其他调用方原有导入保持 100% 兼容。
export {
  STREAM_CHUNK_INTERVAL_TIMEOUT_MS,
  STREAM_FIRST_BYTE_TIMEOUT_MS,
  STREAM_TOTAL_DEADLINE_TIMEOUT_MS,
  createAbortSignal,
  createLinkedAbortSignal,
  createStreamTimeoutController,
  readAgentStepNonStreamingBody,
  readAgentStepStreamingBody,
  readStreamingResponseText,
  resolveStreamingTotalDeadlineMs,
  throwIfRunCancelled,
  type LinkedAbortSignal,
  type StreamTimeoutController,
  type StreamTimeoutOptions,
} from './httpTransport';

const getSurfacePath = (
  surface: AIValidationSurface,
): string => (surface === 'responses' ? '/responses' : '/chat/completions');

const buildValidationBody = (
  surface: AIValidationSurface,
  model: string,
): Record<string, unknown> => (
  surface === 'responses'
    ? {
        model,
        input: 'ping',
        max_output_tokens: 1,
      }
    : {
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }
);

const sanitizeCaughtProviderError = (
  error: unknown,
  apiKey: string,
): unknown => {
  if (error instanceof ProviderValidationHttpError) {
    const sanitized = new ProviderValidationHttpError(
      error.statusCode,
      formatSafeErrorSnippet(error.message, [apiKey]),
      error.surface,
    );
    const reasoning = (error as { reasoning?: unknown }).reasoning;
    if (typeof reasoning === 'string' && reasoning.trim()) {
      (sanitized as { reasoning?: string }).reasoning = reasoning;
    }
    return sanitized;
  }
  return error;
};

const shouldDisableThinking = (
  providerPreset: ProviderParseRequest['providerPreset'],
  model: string,
): boolean => {
  const normalizedModel = model.trim().toLowerCase();

  if (providerPreset === 'deepseek') {
    return true;
  }

  if (providerPreset === 'moonshot-kimi') {
    return !/thinking|reason/.test(normalizedModel);
  }

  if (providerPreset === 'zhipu') {
    return /glm-(?:4\.[567]|5)|reason/i.test(normalizedModel);
  }

  return false;
};

const shouldDisableSiliconFlowEnableThinking = (
  providerPreset: ProviderParseRequest['providerPreset'],
  model: string,
): boolean => {
  if (providerPreset !== 'siliconflow') {
    return false;
  }

  const normalizedModel = model.trim().toLowerCase();
  if (/(?:r1|reasoner|qwq)/.test(normalizedModel)) {
    return false;
  }
  return /(?:qwen3|glm[-_/. ]?(?:4\.[567]|5)|kimi|seed-oss|deepseek)/i.test(normalizedModel);
};

export const resolveProviderReasoningExtras = (
  providerPreset: ProviderParseRequest['providerPreset'],
  model: string,
  reasoningEffort: ProviderParseRequest['reasoningEffort'],
  profile: AgentModelToolProfile,
  isThinkingActive: boolean,
): {
  chatExtras: Record<string, unknown>;
  responsesExtras: Record<string, unknown>;
} => {
  const explicitReasoningEffort = isExplicitAIReasoningEffort(reasoningEffort)
    ? reasoningEffort
    : null;

  if (profile.supportsDashscopeEnableThinking) {
    return explicitReasoningEffort
      ? {
          chatExtras: { enable_thinking: true },
          responsesExtras: { enable_thinking: true },
        }
      : { chatExtras: {}, responsesExtras: {} };
  }

  const canSendReasoningEffort = profile.supportsReasoningEffort && explicitReasoningEffort !== null;
  const shouldSendDisabledThinking = !explicitReasoningEffort
    && !isThinkingActive
    && shouldDisableThinking(providerPreset, model);
  const shouldSendSiliconFlowDisable = !explicitReasoningEffort
    && !isThinkingActive
    && shouldDisableSiliconFlowEnableThinking(providerPreset, model);

  return {
    chatExtras: {
      ...(shouldSendDisabledThinking ? { thinking: { type: 'disabled' } } : {}),
      ...(shouldSendSiliconFlowDisable ? { enable_thinking: false } : {}),
      ...(canSendReasoningEffort ? { reasoning_effort: explicitReasoningEffort } : {}),
    },
    responsesExtras: canSendReasoningEffort
      ? { reasoning: { effort: explicitReasoningEffort } }
      : {},
  };
};

const buildParseBody = (
  surface: AIValidationSurface,
  request: ProviderParseRequest,
): Record<string, unknown> => {
  const profile = resolveAgentModelToolProfile(
    request.providerPreset,
    request.model,
    request.baseUrl,
  );
  const isThinkingActive = isExplicitAIReasoningEffort(request.reasoningEffort)
    || isModelInherentThinkingMode(request.providerPreset, request.model, profile);
  const { chatExtras, responsesExtras } = resolveProviderReasoningExtras(
    request.providerPreset,
    request.model,
    request.reasoningEffort,
    profile,
    isThinkingActive,
  );
  const defaultResponsesMaxTokens = isThinkingActive ? 4096 : 900;

  if (surface === 'responses') {
    return {
      model: request.model,
      input: [
        {
          role: 'system',
          content: [{ type: 'input_text', text: request.systemPrompt }],
        },
        {
          role: 'user',
          content: [{ type: 'input_text', text: request.userPrompt }],
        },
      ],
      max_output_tokens: request.maxTokens ?? defaultResponsesMaxTokens,
      ...(request.enableStreaming ? { stream: true } : {}),
      ...responsesExtras,
      text: {
        format: {
          type: 'json_schema',
          name: request.schemaName,
          schema: request.schema,
          strict: true,
        },
      },
    };
  }

  return {
    model: request.model,
    messages: [
      { role: 'system', content: request.systemPrompt },
      { role: 'user', content: request.userPrompt },
    ],
    ...(request.enableStreaming ? { stream: true } : {}),
    response_format: {
      type: 'json_object',
    },
    ...chatExtras,
    ...(profile.supportsReasoningEffort ? {} : { temperature: 0.2 }),
    max_tokens: request.maxTokens ?? (isThinkingActive ? 4096 : 900),
  };
};

const getChatSuccessMessage = (
  providerPreset: ProviderValidationRequest['providerPreset'],
  surface: AIValidationSurface,
): string => {
  if (!isProviderFallbackSurface(providerPreset, surface)) {
    return '对话完成';
  }

  return '对话完成，但当前 endpoint 使用兼容回退链路';
};

const extractChatSurfaceMeta = async (
  surface: AIValidationSurface,
  response: Response,
  externalSignal?: AbortSignal,
): Promise<PlainTextWithReasoning> => {
  const text = await readBoundedBody(response, externalSignal);
  return surface === 'responses'
    ? extractResponsesPlainTextWithMeta(text)
    : extractChatPlainTextWithMeta(text);
};

const getSuccessMessage = (
  providerPreset: ProviderValidationRequest['providerPreset'],
  surface: AIValidationSurface,
  action: 'validate' | 'parse',
): string => {
  if (!isProviderFallbackSurface(providerPreset, surface)) {
    return action === 'validate' ? '连接成功' : '解析完成';
  }

  return action === 'validate'
    ? '连接成功，但当前 endpoint 使用兼容回退链路'
    : '解析完成，但当前 endpoint 使用兼容回退链路';
};

const parseStructuredResult = async (
  surface: AIValidationSurface,
  response: Response,
  externalSignal?: AbortSignal,
): Promise<StructuredBodyWithReasoning> => {
  const text = await readBoundedBody(response, externalSignal);
  return surface === 'responses'
    ? parseResponsesStructuredBodyWithMeta(text)
    : parseChatCompletionsStructuredBodyWithMeta(text);
};

/* ---------- Agent Step 共享准备 / 序列化 / XML 回退工具（openaiCompatible & azureOpenAI 共用） ---------- */

export interface PreparedAgentStepContext {
  frozen: FrozenToolDefinitions;
  sanitizedMessages: AgentMessage[];
  profile: AgentModelToolProfile;
  toolWireCodec: ToolWireNameCodec;
  hasTools: boolean;
  explicitReasoningEffort: AIExplicitReasoningEffort | null;
  isThinkingActive: boolean;
  effectiveToolChoice: 'auto' | 'none' | 'required' | undefined;
}

export const DEFAULT_AGENT_STEP_MAX_TOKENS = 4096;
export const THINKING_AGENT_STEP_MAX_TOKENS = 8192;

export const resolveDefaultAgentStepMaxTokens = (
  providerPreset: AgentStepRequest['providerPreset'],
  model: string,
  isThinkingActive: boolean,
): number => {
  if (isThinkingActive) {
    return THINKING_AGENT_STEP_MAX_TOKENS;
  }
  const normalizedModel = model.trim().toLowerCase();
  if (
    providerPreset === 'deepseek'
    || /(?:deepseek|reasoner|r1|qwq|thinking|qwen3|glm[-_/. ]?(?:4\.[567]|5|z1)|kimi|gemini-2\.5|gemini-3|(?:^|[/_-])(?:o[134](?:$|[/_-])|gpt-5(?:$|[/_.-])))/.test(
      normalizedModel,
    )
  ) {
    return THINKING_AGENT_STEP_MAX_TOKENS;
  }
  return DEFAULT_AGENT_STEP_MAX_TOKENS;
};

export const isModelInherentThinkingMode = (
  providerPreset: AgentStepRequest['providerPreset'],
  model: string,
  profile: AgentModelToolProfile,
): boolean => {
  const normalizedModel = model.trim().toLowerCase();
  if (providerPreset === 'deepseek') {
    return /(?:reasoner|r1|flash)/.test(normalizedModel);
  }
  if (providerPreset === 'dashscope-qwen') {
    return /(?:qwq|thinking)/.test(normalizedModel) || /^qwen3(?!.*instruct)/.test(normalizedModel);
  }
  if (providerPreset === 'siliconflow') {
    return /(?:r1|reasoner|qwq)/.test(normalizedModel);
  }
  if (providerPreset === 'moonshot-kimi') {
    return /(?:thinking|reason)/.test(normalizedModel);
  }
  if (providerPreset === 'openai' || providerPreset === 'azure-openai') {
    return profile.supportsReasoningEffort;
  }
  return /(?:reasoner|r1|qwq)/.test(normalizedModel);
};

export const prepareAgentStepContext = (
  request: AgentStepRequest,
): PreparedAgentStepContext => {
  const frozen = freezeToolDefinitions(request.tools ?? []);
  const sanitizedMessages = stripForeignProviderMeta(
    request.messages,
    request.providerPreset,
    request.model,
  );
  const profile = resolveAgentModelToolProfile(
    request.providerPreset,
    request.model,
    request.baseUrl,
  );
  const toolWireCodec = buildToolWireNameCodec(frozen.tools, profile.encodeDotToolNames);
  const hasTools = frozen.tools.length > 0;
  const explicitReasoningEffort = isExplicitAIReasoningEffort(request.reasoningEffort)
    ? request.reasoningEffort
    : null;
  const isThinkingActive = Boolean(explicitReasoningEffort)
    || isModelInherentThinkingMode(request.providerPreset, request.model, profile);
  const effectiveToolChoice = request.toolChoice === 'required'
    && profile.forbidToolChoiceRequiredWhenThinking
    && isThinkingActive
    ? 'auto'
    : request.toolChoice;

  return {
    frozen,
    sanitizedMessages,
    profile,
    toolWireCodec,
    hasTools,
    explicitReasoningEffort,
    isThinkingActive,
    effectiveToolChoice,
  };
};

const buildAgentReasoningExtras = (
  request: Pick<AgentStepRequest, 'providerPreset' | 'model'>,
  ctx: PreparedAgentStepContext,
): {
  chatExtras: Record<string, unknown>;
  responsesExtras: Record<string, unknown>;
} => resolveProviderReasoningExtras(
  request.providerPreset,
  request.model,
  ctx.explicitReasoningEffort ?? 'default',
  ctx.profile,
  ctx.isThinkingActive,
);

const buildAgentSystemPrompt = (
  systemPrompt: string,
  ctx: PreparedAgentStepContext,
  useXmlFallback: boolean,
): string => {
  if (!useXmlFallback || !ctx.hasTools) {
    return systemPrompt;
  }

  const instructions = buildXmlReactToolInstructions(ctx.frozen.tools);
  if (!instructions) {
    return systemPrompt;
  }

  return systemPrompt.trim() ? `${systemPrompt}\n\n${instructions}` : instructions;
};

const parseXmlSafeJsonArguments = (raw: string): unknown => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {};
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
};

interface XmlFallbackSerializedMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  fromToolResult?: boolean;
}

const serializeXmlFallbackMessages = (
  messages: readonly AgentMessage[],
): XmlFallbackSerializedMessage[] => {
  const result: XmlFallbackSerializedMessage[] = [];

  for (const message of messages) {
    if (message.role === 'system' || message.role === 'user') {
      result.push({ role: message.role, content: message.content });
      continue;
    }

    if (message.role === 'assistant') {
      const xmlBlocks = (message.toolCalls ?? []).map((toolCall) => {
        const argsValue = toolCall.argumentsParsed ?? parseXmlSafeJsonArguments(toolCall.argumentsRaw);
        return `<tool_call>${JSON.stringify({ name: toolCall.name, arguments: argsValue })}</tool_call>`;
      });
      const combined = [message.content, ...xmlBlocks].filter((part) => part.length > 0).join('\n');
      result.push({ role: 'assistant', content: combined });
      continue;
    }

    const toolXml = formatXmlToolResultMessage(message.toolName, message.content);
    const previous = result[result.length - 1];
    if (previous && previous.role === 'user' && previous.fromToolResult) {
      previous.content = `${previous.content}\n${toolXml}`;
    } else {
      result.push({ role: 'user', content: toolXml, fromToolResult: true });
    }
  }

  return result;
};

export const buildResponsesAgentBody = (
  request: AgentStepRequest,
  ctx: PreparedAgentStepContext,
  useXmlFallback: boolean,
): Record<string, unknown> => {
  const { responsesExtras } = buildAgentReasoningExtras(request, ctx);
  const systemText = buildAgentSystemPrompt(request.systemPrompt, ctx, useXmlFallback);
  const inputItems: Array<Record<string, unknown>> = [
    {
      role: 'system',
      content: [{ type: 'input_text', text: systemText }],
    },
  ];

  if (useXmlFallback) {
    for (const msg of serializeXmlFallbackMessages(ctx.sanitizedMessages)) {
      inputItems.push({
        role: msg.role,
        content: [
          {
            type: msg.role === 'assistant' ? 'output_text' : 'input_text',
            text: msg.content,
          },
        ],
      });
    }
  } else {
    for (const msg of ctx.sanitizedMessages) {
      if (msg.role === 'system' || msg.role === 'user') {
        inputItems.push({
          role: msg.role,
          content: [{ type: 'input_text', text: msg.content }],
        });
        continue;
      }

      if (msg.role === 'assistant') {
        if (msg.content.length > 0 || !msg.toolCalls || msg.toolCalls.length === 0) {
          inputItems.push({
            role: 'assistant',
            content: [{ type: 'output_text', text: msg.content }],
          });
        }
        for (const toolCall of msg.toolCalls ?? []) {
          inputItems.push({
            type: 'function_call',
            call_id: toolCall.id,
            name: ctx.toolWireCodec.toWireName(toolCall.name),
            arguments: toolCall.argumentsRaw,
          });
        }
        continue;
      }

      inputItems.push({
        type: 'function_call_output',
        call_id: msg.toolCallId,
        output: msg.content,
      });
    }
  }

  return {
    model: request.model,
    input: inputItems,
    max_output_tokens: request.maxTokens
      ?? resolveDefaultAgentStepMaxTokens(request.providerPreset, request.model, ctx.isThinkingActive),
    ...(request.enableStreaming ? { stream: true } : {}),
    ...responsesExtras,
    ...(request.temperature !== undefined && !ctx.profile.supportsReasoningEffort
      ? { temperature: request.temperature }
      : {}),
    ...(ctx.hasTools && !useXmlFallback
      ? {
          tools: ctx.frozen.tools.map((tool) => ({
            type: 'function',
            name: ctx.toolWireCodec.toWireName(tool.name),
            description: tool.description,
            parameters: tool.parameters,
            ...(ctx.profile.allowStrictToolSchema && tool.strict !== undefined
              ? { strict: tool.strict }
              : {}),
          })),
          ...(ctx.effectiveToolChoice ? { tool_choice: ctx.effectiveToolChoice } : {}),
        }
      : {}),
  };
};

const buildChatAgentBody = (
  request: AgentStepRequest,
  ctx: PreparedAgentStepContext,
  useXmlFallback: boolean,
): Record<string, unknown> => {
  const { chatExtras } = buildAgentReasoningExtras(request, ctx);
  const systemText = buildAgentSystemPrompt(request.systemPrompt, ctx, useXmlFallback);
  const serializedMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemText },
  ];

  if (useXmlFallback) {
    for (const msg of serializeXmlFallbackMessages(ctx.sanitizedMessages)) {
      serializedMessages.push({
        role: msg.role,
        content: msg.content,
      });
    }
  } else {
    for (const msg of ctx.sanitizedMessages) {
      if (msg.role === 'system' || msg.role === 'user') {
        serializedMessages.push({
          role: msg.role,
          content: msg.content,
        });
        continue;
      }

      if (msg.role === 'assistant') {
        const assistantItem: Record<string, unknown> = {
          role: 'assistant',
          content: msg.content,
        };
        if (ctx.profile.preserveReasoningContentInToolLoop && typeof msg.reasoningContent === 'string') {
          assistantItem.reasoning_content = msg.reasoningContent;
        }
        if (ctx.profile.preserveExtraContent && msg.providerMeta?.extraContent) {
          assistantItem.extra_content = msg.providerMeta.extraContent;
        }
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          assistantItem.tool_calls = msg.toolCalls.map((toolCall) => ({
            id: toolCall.id,
            type: 'function',
            function: {
              name: ctx.toolWireCodec.toWireName(toolCall.name),
              arguments: toolCall.argumentsRaw,
            },
            ...(ctx.profile.preserveExtraContent && toolCall.extraContent
              ? { extra_content: toolCall.extraContent }
              : {}),
          }));
        }
        serializedMessages.push(assistantItem);
        continue;
      }

      serializedMessages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content,
      });
    }
  }

  return {
    model: request.model,
    messages: serializedMessages,
    ...(request.enableStreaming
      ? {
          stream: true,
          ...(ctx.profile.supportsStreamIncludeUsage
            ? { stream_options: { include_usage: true } }
            : {}),
        }
      : {}),
    ...chatExtras,
    ...(ctx.profile.supportsReasoningEffort
      ? {}
      : { temperature: request.temperature ?? 0.6 }),
    max_tokens: request.maxTokens
      ?? resolveDefaultAgentStepMaxTokens(request.providerPreset, request.model, ctx.isThinkingActive),
    ...(ctx.hasTools && !useXmlFallback
      ? {
          tools: ctx.frozen.tools.map((tool) => ({
            type: 'function',
            function: {
              name: ctx.toolWireCodec.toWireName(tool.name),
              description: tool.description,
              parameters: tool.parameters,
              ...(ctx.profile.allowStrictToolSchema && tool.strict !== undefined
                ? { strict: tool.strict }
                : {}),
            },
          })),
          ...(ctx.effectiveToolChoice ? { tool_choice: ctx.effectiveToolChoice } : {}),
        }
      : {}),
  };
};

export const isNativeToolUnsupportedHttpError = (
  error: unknown,
  hasTools: boolean,
): error is ProviderValidationHttpError => {
  if (!hasTools || !(error instanceof ProviderValidationHttpError)) {
    return false;
  }

  if (![400, 422, 501].includes(error.statusCode)) {
    return false;
  }

  const message = error.message.toLowerCase();
  const mentionsToolFeature = /(?:tools?|function(?:_call(?:ing)?)?|tool_choice)/.test(message);
  const indicatesUnsupported = /(?:not\s+support|unsupported|doesn't\s+support|does\s+not\s+support|cannot|not\s+allow|not\s+enable|disabled|unrecognized|unknown|extra\s+inputs|invalid|不支持|不可用)/.test(
    message,
  );
  return mentionsToolFeature && indicatesUnsupported;
};

const collectExistingToolCallIds = (messages: readonly AgentMessage[]): Set<string> => {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const toolCall of message.toolCalls ?? []) {
        if (toolCall.id) {
          ids.add(toolCall.id);
        }
      }
    } else if (message.role === 'tool' && message.toolCallId) {
      ids.add(message.toolCallId);
    }
  }
  return ids;
};

export const finalizeAgentStepResult = (
  parsed: AgentStepParsedResult,
  surface: AIValidationSurface,
  request: AgentStepRequest,
  ctx: PreparedAgentStepContext,
  usedXmlFallback: boolean,
): AgentStepSuccess => {
  const existingCallIds = collectExistingToolCallIds(ctx.sanitizedMessages);
  const normalizeDecodedToolCalls = (calls: AgentStepSuccess['toolCalls']) =>
    calls.map((toolCall) => ({
      ...toolCall,
      name: ctx.toolWireCodec.toCanonicalName(toolCall.name),
    }));

  if (usedXmlFallback) {
    const xmlParsed = parseXmlToolCalls(parsed.text, { existingCallIds });
    const toolCalls = normalizeDecodedToolCalls(xmlParsed.toolCalls);
    return {
      surface,
      message: getChatSuccessMessage(request.providerPreset, surface),
      text: xmlParsed.visibleText,
      ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : parsed.finishReason,
      ...(parsed.usage ? { usage: parsed.usage } : {}),
      usedXmlFallback: true,
      salvagedFromTextMarkup: false,
      schemaHash: ctx.frozen.schemaHash,
    };
  }

  let visibleText = parsed.text;
  let toolCalls = normalizeDecodedToolCalls(parsed.toolCalls);
  let finishReason = parsed.finishReason;
  let salvagedFromTextMarkup = false;

  if (containsInternalToolOrThinkingMarkup(parsed.text)) {
    // 原生工具模式下跳过全部围栏代码块（含 ```xml/```json），防止把教学示范当真实工具执行。
    const salvaged = parseXmlToolCalls(parsed.text, {
      existingCallIds,
      skipAllCodeFences: true,
    });
    visibleText = salvaged.visibleText;
    const decodedSalvagedCalls = normalizeDecodedToolCalls(salvaged.toolCalls);
    const shouldPreserveSalvagedCalls =
      toolCalls.length === 0
      && decodedSalvagedCalls.length > 0
      && (ctx.hasTools || !salvaged.visibleText.trim());
    if (shouldPreserveSalvagedCalls) {
      toolCalls = decodedSalvagedCalls;
      finishReason = 'tool_calls';
      salvagedFromTextMarkup = true;
    } else {
      visibleText = stripInternalToolMarkup(parsed.text);
    }
  }

  if (ctx.hasTools && ctx.profile.nativeToolsMode === 'probe' && !salvagedFromTextMarkup) {
    markModelNativeToolSupported(request.providerPreset, request.model, request.baseUrl);
  }

  return {
    surface,
    message: getChatSuccessMessage(request.providerPreset, surface),
    text: visibleText,
    ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
    toolCalls,
    finishReason,
    ...(parsed.usage ? { usage: parsed.usage } : {}),
    usedXmlFallback: false,
    salvagedFromTextMarkup,
    schemaHash: ctx.frozen.schemaHash,
    ...(parsed.extraContent
      ? {
          providerMeta: {
            providerPreset: request.providerPreset,
            model: request.model,
            extraContent: parsed.extraContent,
          },
        }
      : {}),
  };
};

export const createOpenAICompatibleProvider = (deps: {
  fetchImpl?: typeof fetch;
  /** 流式拆分超时可注入（测试用短时长验证语义），缺省 40s 首包 / 45s 间隔。 */
  streamTimeouts?: StreamTimeoutOptions;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const streamTimeoutOptions: StreamTimeoutOptions = deps.streamTimeouts ?? {};

  return {
    kind: 'openai-compatible' satisfies AIProviderKind,
    listModels: async (
      request: ProviderListModelsRequest,
    ) => {
      const response = await getJson(
        fetchImpl,
        joinEndpointPath(request.baseUrl, '/models'),
        {
          Authorization: `Bearer ${request.apiKey}`,
        },
        request.timeoutMs,
        'responses',
        undefined,
        { externalSignal: request.signal },
      );

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response, request.apiKey),
          'responses',
        );
      }

      const payload = await readBoundedJsonBody(response);
      return normalizeModelOptions(payload);
    },
    validateConnection: async (
      request: ProviderValidationRequest,
    ): Promise<ProviderValidationSuccess> => {
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };

      const { surface } = await runWithSurfaceFallback({
        primarySurface,
        fallbackSurface,
        execute: async (targetSurface) => {
          const response = await postJson(
            fetchImpl,
            joinEndpointPath(request.baseUrl, getSurfacePath(targetSurface)),
            authHeaders,
            buildValidationBody(targetSurface, request.model),
            request.timeoutMs,
            targetSurface,
            request.signal,
            request.signal,
          );
          if (!response.ok) {
            throw new ProviderValidationHttpError(
              response.status,
              await parseErrorMessage(response, request.apiKey),
              targetSurface,
            );
          }
        },
      });

      return {
        surface,
        message: getSuccessMessage(request.providerPreset, surface, 'validate'),
      };
    },
    parseInput: async (
      request: ProviderParseRequest,
    ): Promise<ProviderParseSuccess> => {
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };
      const { onDelta } = request as ProviderParseRequestWithStream;

      const { surface: usedSurface, result: structured } = await runWithSurfaceFallback({
        primarySurface,
        fallbackSurface,
        signal: request.signal,
        execute: async (surface): Promise<StructuredBodyWithReasoning> => {
          const { response, timeout, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
            fetchImpl,
            joinEndpointPath(request.baseUrl, getSurfacePath(surface)),
            authHeaders,
            buildParseBody(surface, request),
            request,
            surface,
            streamTimeoutOptions,
          );

          try {
            throwIfRunCancelled(request.signal);
            if (!response.ok) {
              throw new ProviderValidationHttpError(
                response.status,
                await parseErrorMessage(response, request.apiKey),
                surface,
              );
            }

            if (!timeout) {
              return await parseStructuredResult(surface, response, request.signal);
            }

            return await readAndParseStreamingBody(
              response,
              surface,
              timeout,
              onDelta,
              'structured',
              request.signal,
              { apiKey: request.apiKey, totalDeadlineSignal },
            );
          } catch (error) {
            if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
              throw new ProviderRunCancelledError();
            }
            throw sanitizeCaughtProviderError(error, request.apiKey);
          } finally {
            disposeSignal();
            timeout?.dispose();
          }
        },
      });

      return {
        surface: usedSurface,
        message: getSuccessMessage(request.providerPreset, usedSurface, 'parse'),
        ...(structured.reasoning ? { reasoning: structured.reasoning } : {}),
        rawResult: structured.value,
      };
    },
    runChat: async (
      request: ProviderChatRequest,
    ): Promise<ProviderChatSuccess> => {
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };
      const { onDelta } = request as ProviderChatRequestWithStream;
      const profile = resolveAgentModelToolProfile(
        request.providerPreset,
        request.model,
        request.baseUrl,
      );
      const isThinkingActive = isExplicitAIReasoningEffort(request.reasoningEffort)
        || isModelInherentThinkingMode(request.providerPreset, request.model, profile);
      const { chatExtras, responsesExtras } = resolveProviderReasoningExtras(
        request.providerPreset,
        request.model,
        request.reasoningEffort,
        profile,
        isThinkingActive,
      );
      const historyMessages = request.messages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

      const defaultChatMaxTokens = resolveDefaultAgentStepMaxTokens(
        request.providerPreset,
        request.model,
        isThinkingActive,
      );
      const buildChatBody = (surface: AIValidationSurface): Record<string, unknown> => {
        if (surface === 'responses') {
          return {
            model: request.model,
            input: [
              {
                role: 'system',
                content: [{ type: 'input_text', text: request.systemPrompt }],
              },
              ...historyMessages.map((message) => ({
                role: message.role,
                content: [{
                  type: message.role === 'assistant' ? 'output_text' : 'input_text',
                  text: message.content,
                }],
              })),
            ],
            max_output_tokens: request.maxTokens ?? defaultChatMaxTokens,
            ...(request.enableStreaming ? { stream: true } : {}),
            ...responsesExtras,
          };
        }

        return {
          model: request.model,
          messages: [
            { role: 'system', content: request.systemPrompt },
            ...historyMessages,
          ],
          ...(request.enableStreaming ? { stream: true } : {}),
          ...chatExtras,
          ...(profile.supportsReasoningEffort
            ? {}
            : { temperature: request.temperature ?? 0.6 }),
          max_tokens: request.maxTokens ?? defaultChatMaxTokens,
        };
      };

      const { surface: usedSurface, result: chatMeta } = await runWithSurfaceFallback({
        primarySurface,
        fallbackSurface,
        signal: request.signal,
        execute: async (surface): Promise<PlainTextWithReasoning> => {
          const { response, timeout, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
            fetchImpl,
            joinEndpointPath(request.baseUrl, getSurfacePath(surface)),
            authHeaders,
            buildChatBody(surface),
            request,
            surface,
            streamTimeoutOptions,
          );

          try {
            throwIfRunCancelled(request.signal);
            if (!response.ok) {
              throw new ProviderValidationHttpError(
                response.status,
                await parseErrorMessage(response, request.apiKey),
                surface,
              );
            }

            if (!timeout) {
              return await extractChatSurfaceMeta(surface, response, request.signal);
            }

            return await readAndParseStreamingBody(
              response,
              surface,
              timeout,
              onDelta,
              'plain-text',
              request.signal,
              { apiKey: request.apiKey, totalDeadlineSignal },
            );
          } catch (error) {
            if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
              throw new ProviderRunCancelledError();
            }
            throw sanitizeCaughtProviderError(error, request.apiKey);
          } finally {
            disposeSignal();
            timeout?.dispose();
          }
        },
      });

      return {
        surface: usedSurface,
        message: getChatSuccessMessage(request.providerPreset, usedSurface),
        ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
        text: chatMeta.value,
      };
    },
    runAgentStep: async (
      request: AgentStepRequest,
    ): Promise<AgentStepSuccess> => {
      throwIfRunCancelled(request.signal);
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };
      const ctx = prepareAgentStepContext(request);

      const executeWithSurfaceFallback = async (useXmlFallback: boolean): Promise<{
        surface: AIValidationSurface;
        parsed: AgentStepParsedResult;
      }> => {
        const { surface, result: parsed } = await runWithSurfaceFallback({
          primarySurface,
          fallbackSurface,
          signal: request.signal,
          // 当 /responses 报 tool-unsupported 时先回退到 /chat/completions 原生工具面，仅在两者均不支持时再降级 XML。
          execute: async (targetSurface): Promise<AgentStepParsedResult> => {
            const body = targetSurface === 'responses'
              ? buildResponsesAgentBody(request, ctx, useXmlFallback)
              : buildChatAgentBody(request, ctx, useXmlFallback);

            const effectiveStreamTimeouts =
              typeof request.totalDeadlineTimeoutMs === 'number'
              && Number.isFinite(request.totalDeadlineTimeoutMs)
              && request.totalDeadlineTimeoutMs > 0
                ? { ...streamTimeoutOptions, totalDeadlineTimeoutMs: request.totalDeadlineTimeoutMs }
                : streamTimeoutOptions;

            const { response, timeout, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
              fetchImpl,
              joinEndpointPath(request.baseUrl, getSurfacePath(targetSurface)),
              authHeaders,
              body,
              request,
              targetSurface,
              effectiveStreamTimeouts,
            );

            try {
              throwIfRunCancelled(request.signal);
              if (!response.ok) {
                throw new ProviderValidationHttpError(
                  response.status,
                  await parseErrorMessage(response, request.apiKey),
                  targetSurface,
                );
              }

              if (!timeout) {
                return await readAgentStepNonStreamingBody(
                  response,
                  targetSurface,
                  request.signal,
                  request.apiKey,
                );
              }

              return await readAgentStepStreamingBody(
                response,
                targetSurface,
                timeout,
                request.onDelta,
                useXmlFallback,
                request.signal,
                { apiKey: request.apiKey, totalDeadlineSignal },
              );
            } catch (error) {
              if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
                throw new ProviderRunCancelledError();
              }
              throw sanitizeCaughtProviderError(error, request.apiKey);
            } finally {
              disposeSignal();
              timeout?.dispose();
            }
          },
        });
        return { surface, parsed };
      };

      const startWithXml = ctx.hasTools && ctx.profile.nativeToolsMode === 'xml-fallback';
      if (startWithXml) {
        const { surface, parsed } = await executeWithSurfaceFallback(true);
        return finalizeAgentStepResult(parsed, surface, request, ctx, true);
      }

      try {
        const { surface, parsed } = await executeWithSurfaceFallback(false);
        return finalizeAgentStepResult(parsed, surface, request, ctx, false);
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }

        if (!isNativeToolUnsupportedHttpError(error, ctx.hasTools)) {
          throw error;
        }

        markModelNativeToolUnsupported(request.providerPreset, request.model, request.baseUrl);
        const { surface, parsed } = await executeWithSurfaceFallback(true);
        return finalizeAgentStepResult(parsed, surface, request, ctx, true);
      }
    },
  };
};
