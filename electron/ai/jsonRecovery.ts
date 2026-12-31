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

const OUTER_MARKDOWN_FENCE_REGEX = /^```(?:jsonc|json|xml)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i;
const OUTER_MARKDOWN_FENCE_INLINE_REGEX = /^```(?:jsonc|json|xml)?\s*([\s\S]*?)\s*```$/i;

/**
 * 剥离单层外包 Markdown 代码围栏（如 ```json ... ``` 或 ```xml ... ```）。
 * 优先匹配最外层成对围栏，避免 JSON 字符串值内嵌 ``` 时被非贪婪正则提前截断。
 */
export const stripOuterMarkdownFence = (text: string): string => {
  const trimmed = text.trim();
  const outerLineMatch = trimmed.match(OUTER_MARKDOWN_FENCE_REGEX);
  if (outerLineMatch?.[1] !== undefined) {
    return outerLineMatch[1].trim();
  }
  const fencedMatch = trimmed.match(OUTER_MARKDOWN_FENCE_INLINE_REGEX);
  if (!fencedMatch?.[1]) {
    return trimmed;
  }
  const inner = fencedMatch[1].trim();
  if (inner.includes('```')) {
    return trimmed;
  }
  return inner;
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

const MAX_JSON_KEY_SCAN_CHARS = 256;
const MAX_STORED_SPANS_PER_BUCKET = 64;

interface ScannedBalancedSpan extends BalancedJsonSlice {
  opener: '{' | '[';
}

interface BalancedScanResult {
  topLevelSpans: ScannedBalancedSpan[];
  nestedSpans: ScannedBalancedSpan[];
  earliestObject: ScannedBalancedSpan | null;
  earliestArray: ScannedBalancedSpan | null;
  /** 若扫描到未闭合或括号失配的 JSON 根对象/数组，记录其最早起始下标；位于其内部的嵌套子对象绝不可被窃取为顶层负载。 */
  firstTruncatedJsonRootStart: number | null;
}

/**
 * 线性判定从 `openIndex` 开始的 `{` 是否以合法 JSON 对象成员键（`{ "key": ...`）开头，
 * 用于区分“被截断的外层 JSON 对象根”与“说明文案中未闭合的普通花括号占位符”。
 */
const startsLikeJsonObjectMember = (text: string, openIndex: number): boolean => {
  if (text[openIndex] !== '{') {
    return false;
  }
  let idx = openIndex + 1;
  while (
    idx < text.length
    && (text[idx] === ' ' || text[idx] === '\t' || text[idx] === '\r' || text[idx] === '\n')
  ) {
    idx += 1;
  }
  if (idx >= text.length || text[idx] !== '"') {
    return false;
  }
  idx += 1;
  let scanned = 0;
  let escaped = false;
  while (idx < text.length && scanned < MAX_JSON_KEY_SCAN_CHARS) {
    const ch = text[idx];
    if (escaped) {
      escaped = false;
      idx += 1;
      scanned += 1;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      idx += 1;
      scanned += 1;
      continue;
    }
    if (ch === '"') {
      idx += 1;
      while (
        idx < text.length
        && (text[idx] === ' ' || text[idx] === '\t' || text[idx] === '\r' || text[idx] === '\n')
      ) {
        idx += 1;
      }
      return idx < text.length && text[idx] === ':';
    }
    if (ch === '\n' || ch === '\r') {
      return false;
    }
    idx += 1;
    scanned += 1;
  }
  return false;
};

const startsLikeJsonArrayValue = (text: string, openIndex: number): boolean => {
  if (text[openIndex] !== '[') {
    return false;
  }
  let idx = openIndex + 1;
  while (
    idx < text.length
    && (text[idx] === ' ' || text[idx] === '\t' || text[idx] === '\r' || text[idx] === '\n')
  ) {
    idx += 1;
  }
  if (idx >= text.length) {
    return false;
  }
  const ch = text[idx]!;
  if (ch === '{' || ch === '[' || ch === '"' || ch === '-' || (ch >= '0' && ch <= '9')) {
    return true;
  }
  for (const literal of ['true', 'false', 'null'] as const) {
    if (text.startsWith(literal, idx)) {
      const end = idx + literal.length;
      if (end >= text.length) {
        return true;
      }
      const next = text[end]!;
      if (
        next === ' '
        || next === '\t'
        || next === '\r'
        || next === '\n'
        || next === ','
        || next === ']'
      ) {
        return true;
      }
    }
  }
  return false;
};

const startsLikeJsonQuotedArrayElement = (text: string, openIndex: number): boolean => {
  if (text[openIndex] !== '[' || text[openIndex + 1] !== '"') {
    return false;
  }
  let idx = openIndex + 2;
  let scanned = 0;
  let escaped = false;
  while (idx < text.length && scanned < MAX_JSON_KEY_SCAN_CHARS) {
    const ch = text[idx];
    if (escaped) {
      escaped = false;
      idx += 1;
      scanned += 1;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      idx += 1;
      scanned += 1;
      continue;
    }
    if (ch === '"') {
      idx += 1;
      while (
        idx < text.length
        && (text[idx] === ' ' || text[idx] === '\t' || text[idx] === '\r' || text[idx] === '\n')
      ) {
        idx += 1;
      }
      return idx < text.length && (text[idx] === ',' || text[idx] === ']');
    }
    if (ch === '\n' || ch === '\r') {
      return false;
    }
    idx += 1;
    scanned += 1;
  }
  return false;
};

const isJsonRootOpener = (
  text: string,
  entry: { opener: '{' | '['; start: number },
  rootAnchorIndex: number,
): boolean =>
  entry.start === rootAnchorIndex
  || (entry.opener === '{' && startsLikeJsonObjectMember(text, entry.start))
  || (entry.opener === '[' && startsLikeJsonArrayValue(text, entry.start));

/**
 * 单遍 O(N) 括号栈扫描器：
 * 即使输入包含数十万个未闭合 `{` / `[` 或超深截断 JSON，也严格在线性时间内完成，
 * 并记录未闭合 JSON 外层根位置，防止把截断外层内的嵌套子对象误当成顶层对象提取。
 */
const scanBalancedJsonSpans = (
  text: string,
  fromIndex = 0,
  options?: {
    stopAfterFirstBalancedOpener?: '{' | '[';
    maxTopLevelSpans?: number;
    maxNestedSpans?: number;
    remainingPlaceholderRetries?: number;
  },
): BalancedScanResult => {
  const safeFrom = Math.max(0, Math.min(fromIndex, text.length));
  const maxTopLevelSpans = options?.maxTopLevelSpans ?? MAX_STORED_SPANS_PER_BUCKET;
  const maxNestedSpans = options?.maxNestedSpans ?? MAX_STORED_SPANS_PER_BUCKET;
  let remainingPlaceholderRetries = options?.remainingPlaceholderRetries ?? 4;

  let firstNonWs = safeFrom;
  while (
    firstNonWs < text.length
    && (text[firstNonWs] === ' ' || text[firstNonWs] === '\t' || text[firstNonWs] === '\r' || text[firstNonWs] === '\n')
  ) {
    firstNonWs += 1;
  }
  const rootAnchorIndex =
    firstNonWs < text.length && (text[firstNonWs] === '{' || text[firstNonWs] === '[')
      ? firstNonWs
      : -1;

  const stack: Array<{ opener: '{' | '['; start: number; isJsonRoot: boolean }> = [];
  const topLevelSpans: ScannedBalancedSpan[] = [];
  const nestedSpans: ScannedBalancedSpan[] = [];
  let earliestObject: ScannedBalancedSpan | null = null;
  let earliestArray: ScannedBalancedSpan | null = null;
  let firstTruncatedJsonRootStart: number | null = null;
  let jsonRootDepthCount = 0;
  let sawClosedJsonRootSpan = false;

  const recordUnclosedRootsFromStack = (): void => {
    for (const entry of stack) {
      if (entry.isJsonRoot) {
        if (firstTruncatedJsonRootStart === null || entry.start < firstTruncatedJsonRootStart) {
          firstTruncatedJsonRootStart = entry.start;
        }
      }
    }
  };

  let inString = false;
  let escaped = false;
  let firstBadPlaceholderQuoteIndex: number | null = null;
  let savedPlaceholderQuoteIndex: number | null = null;

  for (let index = safeFrom; index < text.length; index += 1) {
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
      if (stack.length > 0) {
        if (firstBadPlaceholderQuoteIndex === null && jsonRootDepthCount === 0) {
          firstBadPlaceholderQuoteIndex = index;
          if (savedPlaceholderQuoteIndex === null) {
            savedPlaceholderQuoteIndex = index;
          }
        }
        inString = true;
      }
      continue;
    }

    if (char === '{' || char === '[') {
      // 说明文本里被引起来的单个符号字面量（如 `不要输出 "[" 符号`）不是 JSON 根，直接跳过；
      // 若紧邻引号内实际是完整 JSON 对象/数组开头（如 `输出："{"ok":true}"` 或 `json="["a","b"]"`），则不可跳过。
      if (
        stack.length === 0
        && index > safeFrom
        && index + 1 < text.length
        && text[index - 1] === '"'
        && text[index + 1] === '"'
        && (
          char === '{'
            ? !startsLikeJsonObjectMember(text, index)
            : !startsLikeJsonQuotedArrayElement(text, index)
        )
      ) {
        index += 1;
        continue;
      }
      const isJsonRoot = isJsonRootOpener(text, { opener: char, start: index }, rootAnchorIndex);
      stack.push({ opener: char, start: index, isJsonRoot });
      if (isJsonRoot) {
        jsonRootDepthCount += 1;
      }
      continue;
    }

    if (char === '}' || char === ']') {
      if (stack.length === 0) {
        continue;
      }
      const top = stack[stack.length - 1]!;
      const expected = top.opener === '{' ? '}' : ']';
      if (char !== expected) {
        // 括号失配：若当前未闭合栈中存在 JSON 根，则标记其起始位置后清空栈以线性继续。
        recordUnclosedRootsFromStack();
        stack.length = 0;
        jsonRootDepthCount = 0;
        inString = false;
        escaped = false;
        firstBadPlaceholderQuoteIndex = null;
        continue;
      }

      stack.pop();
      if (top.isJsonRoot) {
        jsonRootDepthCount -= 1;
        sawClosedJsonRootSpan = true;
      }
      if (stack.length === 0) {
        firstBadPlaceholderQuoteIndex = null;
      }
      const span: ScannedBalancedSpan = {
        opener: top.opener,
        candidate: text.slice(top.start, index + 1),
        startIndex: top.start,
        endIndex: index,
      };

      if (span.opener === '{' && (!earliestObject || span.startIndex < earliestObject.startIndex)) {
        earliestObject = span;
      } else if (span.opener === '[' && (!earliestArray || span.startIndex < earliestArray.startIndex)) {
        earliestArray = span;
      }

      if (stack.length === 0) {
        if (topLevelSpans.length < maxTopLevelSpans) {
          topLevelSpans.push(span);
        }
        if (
          (options?.stopAfterFirstBalancedOpener === '{' && earliestObject !== null)
          || (options?.stopAfterFirstBalancedOpener === '[' && earliestArray !== null)
        ) {
          // 栈已归零：此后任何新片段的 startIndex 必大于已闭合片段，可直接 O(1) 提前结束。
          break;
        }
      } else {
        if (nestedSpans.length >= maxNestedSpans) {
          while (
            nestedSpans.length > 0
            && nestedSpans[nestedSpans.length - 1]!.startIndex > span.startIndex
          ) {
            nestedSpans.pop();
          }
        }
        if (nestedSpans.length < maxNestedSpans) {
          nestedSpans.push(span);
        }
      }
    }
  }

  // 说明文字占位符（如 `{例如 "未闭合}，{"ok":true}`）里的孤立引号会吞噬后文合法 JSON：
  // 仅当栈中不含真正 JSON 根且存在未闭合引号，或引号奇偶翻转导致非 JSON 占位符吞并合法 JSON 后闭合时，
  // 从该引号之后线性重扫（严格有界重试）。
  const retryAnchor =
    stack.length > 0 && inString && jsonRootDepthCount === 0
      ? firstBadPlaceholderQuoteIndex
      : stack.length === 0 && !sawClosedJsonRootSpan
        ? savedPlaceholderQuoteIndex
        : null;
  if (retryAnchor !== null && remainingPlaceholderRetries > 0) {
    let retryFrom = retryAnchor + 1;
    while (retryFrom < text.length && remainingPlaceholderRetries > 0) {
      remainingPlaceholderRetries -= 1;
      const nextBrace = text.indexOf('{', retryFrom);
      const nextBracket = text.indexOf('[', retryFrom);
      const nextStart = nextBrace >= 0 && nextBracket >= 0
        ? Math.min(nextBrace, nextBracket)
        : nextBrace >= 0
          ? nextBrace
          : nextBracket;
      if (nextStart < 0) {
        break;
      }
      const recovered = scanBalancedJsonSpans(text, nextStart, {
        ...options,
        maxTopLevelSpans,
        maxNestedSpans,
        remainingPlaceholderRetries,
      });
      if (recovered.firstTruncatedJsonRootStart !== null) {
        firstTruncatedJsonRootStart = firstTruncatedJsonRootStart === null
          ? recovered.firstTruncatedJsonRootStart
          : Math.min(firstTruncatedJsonRootStart, recovered.firstTruncatedJsonRootStart);
        break;
      }
      if (
        recovered.earliestObject !== null
        || recovered.earliestArray !== null
        || recovered.topLevelSpans.length > 0
      ) {
        const earliestObjectIsJsonRoot =
          earliestObject !== null
          && isJsonRootOpener(text, { opener: '{', start: earliestObject.startIndex }, rootAnchorIndex);
        const earliestArrayIsJsonRoot =
          earliestArray !== null
          && isJsonRootOpener(text, { opener: '[', start: earliestArray.startIndex }, rootAnchorIndex);
        return {
          topLevelSpans: [...topLevelSpans, ...recovered.topLevelSpans].slice(0, maxTopLevelSpans),
          nestedSpans: [...nestedSpans, ...recovered.nestedSpans].slice(0, maxNestedSpans),
          earliestObject: earliestObjectIsJsonRoot
            ? earliestObject
            : (recovered.earliestObject ?? earliestObject),
          earliestArray: earliestArrayIsJsonRoot
            ? earliestArray
            : (recovered.earliestArray ?? earliestArray),
          firstTruncatedJsonRootStart: firstTruncatedJsonRootStart ?? recovered.firstTruncatedJsonRootStart,
        };
      }
      retryFrom = nextStart + 1;
    }
  } else if (stack.length > 0) {
    recordUnclosedRootsFromStack();
  }

  return {
    topLevelSpans,
    nestedSpans,
    earliestObject,
    earliestArray,
    firstTruncatedJsonRootStart,
  };
};

const isBlockedByTruncatedJsonRoot = (
  span: BalancedJsonSlice,
  firstTruncatedJsonRootStart: number | null,
): boolean =>
  firstTruncatedJsonRootStart !== null && span.startIndex > firstTruncatedJsonRootStart;

const extractFirstBalancedByOpener = (
  text: string,
  opener: '{' | '[',
  fromIndex = 0,
): BalancedJsonSlice | null => {
  const scan = scanBalancedJsonSpans(text, fromIndex, {
    stopAfterFirstBalancedOpener: opener,
    maxTopLevelSpans: 4,
    maxNestedSpans: 4,
  });
  const matched = opener === '{' ? scan.earliestObject : scan.earliestArray;
  if (!matched || isBlockedByTruncatedJsonRoot(matched, scan.firstTruncatedJsonRootStart)) {
    return null;
  }
  return {
    candidate: matched.candidate,
    startIndex: matched.startIndex,
    endIndex: matched.endIndex,
  };
};

/** 查找文本中首个括号配平的 JSON 对象 `{...}`（严格 O(N) 且不窃取被截断外层对象的内部子对象）。 */
export const extractFirstBalancedJsonObject = (
  text: string,
  fromIndex = 0,
): BalancedJsonSlice | null => extractFirstBalancedByOpener(text, '{', fromIndex);

/** 查找文本中首个括号配平的 JSON 数组 `[...]`（严格 O(N) 且不窃取被截断外层结构的内部子数组）。 */
export const extractFirstBalancedJsonArray = (
  text: string,
  fromIndex = 0,
): BalancedJsonSlice | null => extractFirstBalancedByOpener(text, '[', fromIndex);

/**
 * 从可能混有说明文字或 Markdown 围栏的文本中收集候选 JSON 片段（去重且保留优先级顺序）：
 * 1. ```json / ```jsonc 代码块内容
 * 2. 其他以 `{` 或 `[` 开头的代码块内容
 * 3. 单遍 O(N) 扫描到的全部合法配平 `{...}` 对象与 `[...]` 数组（最多 `maxCandidates` 个，禁止窃取被截断外层 JSON 内部的嵌套子对象）
 */
export const extractJsonCandidates = (text: string, maxCandidates = 24): string[] => {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  const candidates: string[] = [];
  const preferredFences: string[] = [];
  const otherFences: string[] = [];
  let scanPos = 0;
  while (scanPos < trimmed.length && preferredFences.length < maxCandidates) {
    const openIdx = trimmed.indexOf('```', scanPos);
    if (openIdx === -1) {
      break;
    }
    let headerPos = openIdx + 3;
    while (headerPos < trimmed.length && /[A-Za-z0-9_-]/.test(trimmed[headerPos]!)) {
      headerPos += 1;
    }
    const lang = trimmed.slice(openIdx + 3, headerPos).toLowerCase();
    let contentStart = headerPos;
    while (contentStart < trimmed.length && (trimmed[contentStart] === ' ' || trimmed[contentStart] === '\t' || trimmed[contentStart] === '\r')) {
      contentStart += 1;
    }
    if (contentStart < trimmed.length && trimmed[contentStart] === '\n') {
      contentStart += 1;
    }
    const closeIdx = trimmed.indexOf('```', contentStart);
    if (closeIdx === -1) {
      break;
    }
    const inner = trimmed.slice(contentStart, closeIdx).trim();
    scanPos = closeIdx + 3;
    if (!inner) {
      continue;
    }
    if (lang === 'json' || lang === 'jsonc') {
      preferredFences.push(inner);
    } else if (otherFences.length < maxCandidates && (inner.startsWith('{') || inner.startsWith('['))) {
      otherFences.push(inner);
    }
  }
  candidates.push(...preferredFences, ...otherFences);
  if (candidates.length > maxCandidates) {
    candidates.length = maxCandidates;
  }

  // 若外层代码块内嵌套了反引号（如 Markdown 正文），通过单遍 O(N) 括号栈扫描收集配平对象与数组，
  // 按原文出现顺序（startIndex 升序）排列，确保顶层数组（如 `结果：[{"a":1}]`）优先于其内部嵌套对象。
  const remainingSlots = Math.max(0, maxCandidates - candidates.length);
  if (remainingSlots > 0) {
    const scan = scanBalancedJsonSpans(trimmed, 0, {
      maxTopLevelSpans: remainingSlots,
      maxNestedSpans: remainingSlots,
    });
    const seenSpanKeys = new Set<string>();
    const rawSpans: ScannedBalancedSpan[] = [
      ...(scan.earliestObject ? [scan.earliestObject] : []),
      ...(scan.earliestArray ? [scan.earliestArray] : []),
      ...scan.topLevelSpans,
      ...scan.nestedSpans,
    ];
    const combined = rawSpans
      .filter((span) => {
        const key = `${span.startIndex}:${span.endIndex}`;
        if (seenSpanKeys.has(key)) {
          return false;
        }
        seenSpanKeys.add(key);
        return !isBlockedByTruncatedJsonRoot(span, scan.firstTruncatedJsonRootStart);
      })
      .sort((left, right) => left.startIndex - right.startIndex);
    for (const span of combined) {
      if (candidates.length >= maxCandidates) {
        break;
      }
      candidates.push(span.candidate);
    }
  }

  return Array.from(new Set(candidates));
};

/**
 * 宽松解析任意 JSON 值（对象或数组）：先尝试直解，失败后按优先级遍历 `extractJsonCandidates`。
 */
export const parseJsonLenient = (rawText: string): unknown => {
  const trimmedRaw = rawText.trim();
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

  const scanSources = candidate !== trimmedRaw ? [candidate, trimmedRaw] : [candidate];
  for (const source of scanSources) {
    const candidates = extractJsonCandidates(source);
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
  }

  throw directError;
};

/**
 * 宽松解析 JSON 对象（用于工具参数与 `<tool_call>` 负载）：
 * 先剥离单层代码围栏并直解；失败时以单遍 O(N) 扫描配平 `{...}` 对象尝试恢复
 * （允许跳过双份粘连 JSON 后半段或说明文案占位符，但严禁把截断外层对象内部的嵌套子对象当成外层参数返回）。
 */
export const parseJsonObjectLenient = (rawText: string): unknown => {
  const trimmedRaw = rawText.trim();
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

  const scanSources = candidate !== trimmedRaw ? [candidate, trimmedRaw] : [candidate];
  for (const source of scanSources) {
    const scan = scanBalancedJsonSpans(source, 0, {
      maxTopLevelSpans: 24,
      maxNestedSpans: 24,
    });

    // 合并合法的 `{...}` 候选（按原文位置升序，严格过滤掉位于未闭合外层 JSON 根内部的嵌套子对象）。
    const seenObjectKeys = new Set<string>();
    const rawObjectSpans: ScannedBalancedSpan[] = [
      ...(scan.earliestObject ? [scan.earliestObject] : []),
      ...scan.topLevelSpans,
      ...scan.nestedSpans,
    ];
    const objectSpans = rawObjectSpans
      .filter((span) => {
        if (span.opener !== '{') {
          return false;
        }
        const key = `${span.startIndex}:${span.endIndex}`;
        if (seenObjectKeys.has(key)) {
          return false;
        }
        seenObjectKeys.add(key);
        return !isBlockedByTruncatedJsonRoot(span, scan.firstTruncatedJsonRootStart);
      })
      .sort((left, right) => left.startIndex - right.startIndex);

    let attempts = 0;
    for (const slice of objectSpans) {
      if (attempts >= 24) {
        break;
      }
      attempts += 1;
      try {
        return JSON.parse(slice.candidate);
      } catch {
        // 继续寻找下一个合法的配平对象
      }
    }
  }

  throw directError;
};
