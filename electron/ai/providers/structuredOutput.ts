import type { AIValidationSurface } from '../../../src/shared/ai/providerTypes';
import { ProviderValidationHttpError } from '../providerRegistry';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const looksLikeSsePayload = (text: string): boolean => /(^|\n)(event:|data:)/.test(text);

interface ParsedSseEvent {
  event: string;
  data: string;
}

const parseJsonPayload = (text: string, surface: AIValidationSurface): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderValidationHttpError(
      200,
      'Provider returned invalid JSON content',
      surface,
    );
  }
};

const extractFirstJsonObject = (text: string): string | null => {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    const fencedCandidate = fencedMatch[1].trim();
    if (fencedCandidate) {
      return fencedCandidate;
    }
  }

  const firstBraceIndex = trimmed.indexOf('{');
  if (firstBraceIndex < 0) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = firstBraceIndex; index < trimmed.length; index += 1) {
    const char = trimmed[index];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }

      if (char === '\\') {
        escaped = true;
        continue;
      }

      if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      depth += 1;
      continue;
    }

    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return trimmed.slice(firstBraceIndex, index + 1);
      }
    }
  }

  return null;
};

const parseStructuredJsonText = (
  text: string,
  surface: AIValidationSurface,
): unknown => {
  try {
    return parseJsonPayload(text, surface);
  } catch (error) {
    if (!(error instanceof ProviderValidationHttpError)) {
      throw error;
    }

    const embeddedJson = extractFirstJsonObject(text);
    if (!embeddedJson || embeddedJson === text.trim()) {
      throw error;
    }

    return parseJsonPayload(embeddedJson, surface);
  }
};

const parseSseEvents = (text: string): ParsedSseEvent[] => {
  const normalized = text.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const events: ParsedSseEvent[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) {
      continue;
    }

    let event = 'message';
    const dataLines: string[] = [];

    trimmedBlock.split('\n').forEach((line) => {
      if (line.startsWith(':')) {
        return;
      }

      if (line.startsWith('event:')) {
        event = line.slice(6).trim() || 'message';
        return;
      }

      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    });

    if (dataLines.length === 0) {
      continue;
    }

    events.push({
      event,
      data: dataLines.join('\n'),
    });
  }

  return events;
};

const extractStreamErrorMessage = (payload: unknown): string | null => {
  if (!isPlainObject(payload)) {
    return null;
  }

  if (
    isPlainObject(payload.error)
    && typeof payload.error.message === 'string'
    && payload.error.message.trim()
  ) {
    return payload.error.message.trim();
  }

  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim();
  }

  return null;
};

const extractResponsesDeltaText = (payload: unknown): string => {
  if (!isPlainObject(payload)) {
    return '';
  }

  return typeof payload.delta === 'string' ? payload.delta : '';
};

const extractChatDeltaText = (payload: unknown): string => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return '';
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.delta)) {
    return '';
  }

  const { content } = firstChoice.delta;
  if (typeof content === 'string') {
    return content;
  }

  if (!Array.isArray(content)) {
    return '';
  }

  return content
    .map((part) => {
      if (!isPlainObject(part)) {
        return '';
      }

      if (typeof part.text === 'string') {
        return part.text;
      }

      if (isPlainObject(part.text) && typeof part.text.value === 'string') {
        return part.text.value;
      }

      return '';
    })
    .join('');
};

export const extractResponsesOutputText = (payload: unknown): string | null => {
  if (!isPlainObject(payload)) {
    return null;
  }

  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }

  if (!Array.isArray(payload.output)) {
    return null;
  }

  for (const item of payload.output) {
    if (!isPlainObject(item) || !Array.isArray(item.content)) {
      continue;
    }

    for (const part of item.content) {
      if (!isPlainObject(part)) {
        continue;
      }

      if (
        (part.type === 'output_text' || part.type === 'text')
        && typeof part.text === 'string'
        && part.text.trim()
      ) {
        return part.text;
      }
    }
  }

  return null;
};

export const extractChatCompletionText = (payload: unknown): string | null => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return null;
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
    return null;
  }

  const { content } = firstChoice.message;
  if (typeof content === 'string' && content.trim()) {
    return content;
  }

  if (!Array.isArray(content)) {
    return null;
  }

  return content
    .map((part) => {
      if (!isPlainObject(part)) {
        return '';
      }

      if (typeof part.text === 'string') {
        return part.text;
      }

      if (isPlainObject(part.text) && typeof part.text.value === 'string') {
        return part.text.value;
      }

      return '';
    })
    .join('')
    .trim() || null;
};

const parseStructuredOutputFromSse = (
  text: string,
  surface: AIValidationSurface,
  options: {
    extractDeltaText: (payload: unknown) => string;
    extractCompletedText?: (payload: unknown) => string | null;
    completedEventName?: string;
    failureEventNames?: string[];
  },
): unknown => {
  let accumulatedText = '';
  let completedPayload: unknown = null;
  const failureEventNames = new Set(options.failureEventNames ?? []);

  parseSseEvents(text).forEach((event) => {
    if (!event.data || event.data === '[DONE]') {
      return;
    }

    const payload = parseJsonPayload(event.data, surface);

    if (event.event === 'error' || failureEventNames.has(event.event)) {
      throw new ProviderValidationHttpError(
        200,
        extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
        surface,
      );
    }

    if (options.completedEventName && event.event === options.completedEventName) {
      completedPayload = payload;
      return;
    }

    accumulatedText += options.extractDeltaText(payload);
  });

  if (accumulatedText.trim()) {
    return parseStructuredJsonText(accumulatedText, surface);
  }

  if (completedPayload && options.extractCompletedText) {
    const completedText = options.extractCompletedText(completedPayload);
    if (completedText) {
      return parseJsonPayload(completedText, surface);
    }
  }

  throw new ProviderValidationHttpError(
    200,
    'Provider returned an empty structured response',
    surface,
  );
};

export const parseResponsesStructuredBody = (text: string): unknown => {
  if (!looksLikeSsePayload(text)) {
    const payload = parseJsonPayload(text, 'responses');
    const outputText = extractResponsesOutputText(payload);

    if (!outputText) {
      throw new ProviderValidationHttpError(
        200,
        'Provider returned an empty structured response',
        'responses',
      );
    }

    return parseStructuredJsonText(outputText, 'responses');
  }

  return parseStructuredOutputFromSse(text, 'responses', {
    extractDeltaText: extractResponsesDeltaText,
    extractCompletedText: extractResponsesOutputText,
    completedEventName: 'response.completed',
    failureEventNames: ['response.failed'],
  });
};

const extractPlainTextFromSse = (
  text: string,
  surface: AIValidationSurface,
  options: {
    extractDeltaText: (payload: unknown) => string;
    extractCompletedText?: (payload: unknown) => string | null;
    completedEventName?: string;
    failureEventNames?: string[];
  },
): string => {
  let accumulatedText = '';
  let completedPayload: unknown = null;
  const failureEventNames = new Set(options.failureEventNames ?? []);

  parseSseEvents(text).forEach((event) => {
    if (!event.data || event.data === '[DONE]') {
      return;
    }

    const payload = parseJsonPayload(event.data, surface);

    if (event.event === 'error' || failureEventNames.has(event.event)) {
      throw new ProviderValidationHttpError(
        200,
        extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
        surface,
      );
    }

    if (options.completedEventName && event.event === options.completedEventName) {
      completedPayload = payload;
      return;
    }

    accumulatedText += options.extractDeltaText(payload);
  });

  if (accumulatedText.trim()) {
    return accumulatedText;
  }

  if (completedPayload && options.extractCompletedText) {
    const completedText = options.extractCompletedText(completedPayload);
    if (completedText) {
      return completedText;
    }
  }

  throw new ProviderValidationHttpError(
    200,
    'Provider returned an empty response',
    surface,
  );
};

export const extractResponsesPlainText = (text: string): string => {
  if (!looksLikeSsePayload(text)) {
    const payload = parseJsonPayload(text, 'responses');
    const outputText = extractResponsesOutputText(payload);

    if (!outputText) {
      throw new ProviderValidationHttpError(
        200,
        'Provider returned an empty response',
        'responses',
      );
    }

    return outputText;
  }

  return extractPlainTextFromSse(text, 'responses', {
    extractDeltaText: extractResponsesDeltaText,
    extractCompletedText: extractResponsesOutputText,
    completedEventName: 'response.completed',
    failureEventNames: ['response.failed'],
  });
};

export const extractChatPlainText = (text: string): string => {
  if (!looksLikeSsePayload(text)) {
    const payload = parseJsonPayload(text, 'chat-completions');
    const outputText = extractChatCompletionText(payload);

    if (!outputText) {
      throw new ProviderValidationHttpError(
        200,
        'Provider returned an empty response',
        'chat-completions',
      );
    }

    return outputText;
  }

  return extractPlainTextFromSse(text, 'chat-completions', {
    extractDeltaText: extractChatDeltaText,
  });
};

export const parseChatCompletionsStructuredBody = (text: string): unknown => {
  if (!looksLikeSsePayload(text)) {
    const payload = parseJsonPayload(text, 'chat-completions');
    const outputText = extractChatCompletionText(payload);

    if (!outputText) {
      throw new ProviderValidationHttpError(
        200,
        'Provider returned an empty structured response',
        'chat-completions',
      );
    }

    return parseStructuredJsonText(outputText, 'chat-completions');
  }

  return parseStructuredOutputFromSse(text, 'chat-completions', {
    extractDeltaText: extractChatDeltaText,
  });
};
