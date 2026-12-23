/**
 * 统一的宽松 JSON 提取与恢复工具：
 * 供 `structuredOutput.ts` 与 `xmlReactFallback.ts` 共享，消除重复的括号配平扫描实现。
 */

export interface BalancedJsonSlice {
  candidate: string;
  startIndex: number;
  /** 闭合括号（`}` 或 `]`）在原字符串中的闭区间下标，`candidate === text.slice(startIndex, endIndex + 1)`。 */
  endIndex: number;
}

const OUTER_MARKDOWN_FENCE_REGEX = /^```(?:jsonc|json|xml)?\s*([\s\S]*?)\s*```$/i;

/**
 * 剥离单层外包 Markdown 代码围栏（如 ```json ... ``` 或 ```xml ... ```）。
 */
export const stripOuterMarkdownFence = (text: string): string => {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(OUTER_MARKDOWN_FENCE_REGEX);
  return fencedMatch?.[1] ? fencedMatch[1].trim() : trimmed;
};

/**
 * 从指定下标开始扫描一段括号配平的 JSON 对象 `{...}` 或数组 `[...]`，
 * 正确忽略 JSON 字符串字面量内部的括号与转义引号。
 */
export const extractBalancedJsonAt = (
  text: string,
  startIndex: number,
): BalancedJsonSlice | null => {
  const opener = text[startIndex];
  if (opener !== '{' && opener !== '[') {
    return null;
  }

  const expectedClosers: Array<'}' | ']'> = [opener === '{' ? '}' : ']'];
  let inString = false;
  let escaped = false;

  for (let index = startIndex + 1; index < text.length; index += 1) {
    const char = text[index];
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
      expectedClosers.push('}');
      continue;
    }

    if (char === '[') {
      expectedClosers.push(']');
      continue;
    }

    if (char === '}' || char === ']') {
      if (expectedClosers[expectedClosers.length - 1] !== char) {
        return null;
      }
      expectedClosers.pop();
      if (expectedClosers.length === 0) {
        return {
          candidate: text.slice(startIndex, index + 1),
          startIndex,
          endIndex: index,
        };
      }
    }
  }

  return null;
};

const extractFirstBalancedByOpener = (
  text: string,
  opener: '{' | '[',
  fromIndex = 0,
): BalancedJsonSlice | null => {
  let cursor = text.indexOf(opener, fromIndex);
  while (cursor >= 0 && cursor < text.length) {
    const slice = extractBalancedJsonAt(text, cursor);
    if (slice) {
      return slice;
    }
    cursor = text.indexOf(opener, cursor + 1);
  }
  return null;
};

/** 查找文本中首个括号配平的 JSON 对象 `{...}`。 */
export const extractFirstBalancedJsonObject = (
  text: string,
  fromIndex = 0,
): BalancedJsonSlice | null => extractFirstBalancedByOpener(text, '{', fromIndex);

/** 查找文本中首个括号配平的 JSON 数组 `[...]`。 */
export const extractFirstBalancedJsonArray = (
  text: string,
  fromIndex = 0,
): BalancedJsonSlice | null => extractFirstBalancedByOpener(text, '[', fromIndex);

/**
 * 从可能混有说明文字或 Markdown 围栏的文本中收集候选 JSON 片段（去重且保留优先级顺序）：
 * 1. ```json / ```jsonc 代码块内容
 * 2. 其他以 `{` 或 `[` 开头的代码块内容
 * 3. 从原文向后扫描到的全部配平 `{...}` 对象与 `[...]` 数组（最多 `maxCandidates` 个）
 */
export const extractJsonCandidates = (text: string, maxCandidates = 24): string[] => {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  const candidates: string[] = [];
  const fenceRegex = /```([A-Za-z0-9_-]*)\s*\n?([\s\S]*?)```/g;
  const preferredFences: string[] = [];
  const otherFences: string[] = [];
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
    const lang = (fenceMatch[1] ?? '').toLowerCase();
    const inner = (fenceMatch[2] ?? '').trim();
    if (!inner) {
      continue;
    }
    if (lang === 'json' || lang === 'jsonc') {
      preferredFences.push(inner);
    } else if (inner.startsWith('{') || inner.startsWith('[')) {
      otherFences.push(inner);
    }
  }
  candidates.push(...preferredFences, ...otherFences);

  // 若外层代码块内嵌套了反引号（如 Markdown 正文），按原文出现顺序向后扫描所有可配平的 `{...}` 对象与 `[...]` 数组，
  // 确保顶层数组（如 `结果：[{"a":1}]`）优先于其内部嵌套对象被提取。
  let cursor = 0;
  while (cursor < trimmed.length && candidates.length < maxCandidates) {
    const nextBrace = trimmed.indexOf('{', cursor);
    const nextBracket = trimmed.indexOf('[', cursor);
    let nextOpener = -1;
    if (nextBrace >= 0 && nextBracket >= 0) {
      nextOpener = Math.min(nextBrace, nextBracket);
    } else if (nextBrace >= 0) {
      nextOpener = nextBrace;
    } else if (nextBracket >= 0) {
      nextOpener = nextBracket;
    }
    if (nextOpener < 0) {
      break;
    }
    const extracted = extractBalancedJsonAt(trimmed, nextOpener);
    if (extracted) {
      candidates.push(extracted.candidate);
    }
    cursor = nextOpener + 1;
  }

  return Array.from(new Set(candidates));
};

/**
 * 宽松解析任意 JSON 值（对象或数组）：先尝试直解，失败后按优先级遍历 `extractJsonCandidates`。
 */
export const parseJsonLenient = (rawText: string): unknown => {
  const candidate = stripOuterMarkdownFence(rawText);
  if (!candidate) {
    throw new Error('Empty JSON content');
  }

  let directError: unknown;
  try {
    return JSON.parse(candidate);
  } catch (error) {
    directError = error;
  }

  const candidates = extractJsonCandidates(candidate);
  for (const item of candidates) {
    if (item === candidate) {
      continue;
    }
    try {
      return JSON.parse(item);
    } catch {
      // 跳过说明文字中的非 JSON 片段（如 {占位符}），继续尝试下一个候选。
    }
  }

  throw directError;
};

/**
 * 宽松解析 JSON 对象（用于工具参数与 `<tool_call>` 负载）：
 * 先剥离单层代码围栏并直解；失败时依次扫描文本中的配平 `{...}` 对象尝试恢复（跳过双份粘连 JSON 后半段或噪声前缀）。
 */
export const parseJsonObjectLenient = (rawText: string): unknown => {
  const candidate = stripOuterMarkdownFence(rawText);
  if (!candidate) {
    throw new Error('Empty JSON object');
  }

  let directError: unknown;
  try {
    return JSON.parse(candidate);
  } catch (error) {
    directError = error;
  }

  let cursor = candidate.indexOf('{');
  let attempts = 0;
  while (cursor >= 0 && cursor < candidate.length && attempts < 24) {
    const slice = extractBalancedJsonAt(candidate, cursor);
    if (slice) {
      attempts += 1;
      try {
        return JSON.parse(slice.candidate);
      } catch {
        // 继续寻找下一个合法的配平对象
      }
    }
    cursor = candidate.indexOf('{', cursor + 1);
  }

  throw directError;
};
