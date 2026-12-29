import {
  SHARED_SECRET_TOKEN_PREFIXES,
  SHARED_SECRET_VENDOR_PATTERN_SOURCES,
} from '../../../src/shared/ai/userFacingCopy';

const escapeRegexLiteral = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildPrefixPartials = (prefixes: readonly string[]): string[] => {
  const partials = new Set<string>();
  for (const prefix of prefixes) {
    if (prefix === 'Bearer' || prefix === 'Basic') {
      continue;
    }
    for (let len = 1; len <= prefix.length; len += 1) {
      partials.add(prefix.slice(0, len));
    }
  }
  return Array.from(partials).sort((a, b) => b.length - a.length);
};

const EM_DASH_PATTERN = /(?<!—)[ \t]*——[ \t]*(?!—)/gu;
const EM_DASH_BEFORE_PUNCT_PATTERN = /^[，,。！？!?;；：:（(「“]$/u;
const EM_DASH_AFTER_PUNCT_PATTERN = /^[，,。！？!?;；：:）)」”\n]$/u;
const EM_DASH_DIGIT_PATTERN = /^[0-9]$/u;
const EM_DASH_QUOTE_ATTRIBUTION_BEFORE_PATTERN = /^[」”』]$/u;
const QUOTE_ATTRIBUTION_AFTER_DASH_PATTERN =
  /^(?!这(?:句话|一点|个|样|是)|那(?:句话|一点|个|样|是)|其实|因为|所以|但是|不过|换句话说)[^，,。！？!?;；：:\n]{1,12}(?:$|[。！？!?])/u;

const SECRET_TOKEN_PATTERN = new RegExp(
  `(?<![A-Za-z0-9_])(?:`
    + `Bearer[ \\t]+[A-Za-z0-9._~+/=-]{11,}[A-Za-z0-9_~+/=-](?![A-Za-z0-9_~+/=-])|`
    + `Basic[ \\t]+(?=[A-Za-z0-9._~+/=-]*[A-Z0-9+/=])[A-Za-z0-9._~+/=-]{11,}[A-Za-z0-9_~+/=-](?![A-Za-z0-9_~+/=-])|`
    + SHARED_SECRET_VENDOR_PATTERN_SOURCES.map((source) => `(?:${source})(?![A-Za-z0-9_-])`).join('|')
    + `)`,
  'gu',
);

const MAY_CONTAIN_POLISH_TARGET_PATTERN = new RegExp(
  `(?:——|(?<![A-Za-z0-9_])(?:${SHARED_SECRET_TOKEN_PREFIXES.map((prefix) =>
    prefix === 'Bearer' || prefix === 'Basic'
      ? `${escapeRegexLiteral(prefix)}[ \\t]`
      : escapeRegexLiteral(prefix),
  ).join('|')}))`,
  'u',
);
const SECRET_TOKEN_PLACEHOLDER = '「已隐藏密钥片段」';
const CONTAINS_CJK_PATTERN = /[\u3400-\u9fff]/u;
const LEADING_ENGLISH_META_LINE_PATTERN =
  /^(?:I\s+(?:have\s+all|now\s+have|can't|cannot)\b[^\n]{0,200}|Let\s+me\s+(?:write|check|summarize|organize|look|help)\b[^\n]{0,200}|Sure,\s*(?:I\s+|here\s+)[^\n]{0,200}|Here\s+(?:is|are)\s+(?:the|your)\b[^\n]{0,200})$/iu;
const LEADING_ENGLISH_PREFIX_STARTS = ['i', 'let', 'sure', 'here'];
const LEADING_ENGLISH_CJK_LOOKAHEAD = 200;

const POTENTIAL_EM_DASH_TAIL_PATTERN =
  /(?:[」”』][ \t]*——[ \t]*[^，,。！？!?;；：:\n]{0,12}|[ \t]*—+[ \t]*|[ \t]+)$/u;
const PREFIX_TAIL_BRANCHES = SHARED_SECRET_TOKEN_PREFIXES
  .filter((prefix) => prefix !== 'Bearer' && prefix !== 'Basic')
  .map((prefix) => (prefix === 'eyJ'
    ? 'eyJ[A-Za-z0-9_.-]*'
    : `${escapeRegexLiteral(prefix)}[A-Za-z0-9_-]*`));
const POTENTIAL_SECRET_TAIL_PATTERN = new RegExp(
  `(?:(?<![A-Za-z0-9_])(?:`
    + `Bearer(?:[ \\t]+[A-Za-z0-9._~+/=-]*)?|`
    + `Basic(?:[ \\t]+[A-Za-z0-9._~+/=-]*)?|`
    + `Beare|Bear|Bea|Be|Basi|Bas|Ba|B|`
    + `${PREFIX_TAIL_BRANCHES.join('|')}|`
    + `${buildPrefixPartials(SHARED_SECRET_TOKEN_PREFIXES).map(escapeRegexLiteral).join('|')}`
    + `))$`,
  'u',
);
const WORD_CHAR_END_PATTERN = /[A-Za-z0-9_]$/u;

interface SpanReplacement {
  start: number;
  end: number;
  text: string;
}

/**
 * 温和替换普通正文里的单个长破折号 `——`（保护 3 连及以上分隔线、行首署名、学年/数字区间、书名/引号署名与前后已带标点情况）。
 */
const polishEmDashes = (segment: string, contextTail: string): string => {
  if (!segment || !segment.includes('——')) {
    return segment;
  }

  const combined = `${contextTail}${segment}`;
  const ctxLen = contextTail.length;
  const replacements: SpanReplacement[] = [];
  const emDashRegex = new RegExp(EM_DASH_PATTERN.source, 'gu');
  let m: RegExpExecArray | null;

  while ((m = emDashRegex.exec(combined)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (start < ctxLen) {
      continue;
    }
    // 整行最开头的署名形式（如 `—— 某人`）原样保留
    if (start === 0) {
      continue;
    }

    const beforeChar = combined[start - 1] ?? '';
    const afterChar = end < combined.length ? combined[end] : '';

    // 保护学年/数字区间（如 `2026——2027`、`1——5`）
    if (EM_DASH_DIGIT_PATTERN.test(beforeChar) && EM_DASH_DIGIT_PATTERN.test(afterChar)) {
      continue;
    }

    // 保护书名署名（如 `《红楼梦》——曹雪芹`）
    if (beforeChar === '》') {
      continue;
    }

    // 保护引号短署名（如 `「标题」——作者`、`“名言”——鲁迅`），同时不误伤长解释句
    if (
      EM_DASH_QUOTE_ATTRIBUTION_BEFORE_PATTERN.test(beforeChar)
      && QUOTE_ATTRIBUTION_AFTER_DASH_PATTERN.test(combined.slice(end))
    ) {
      continue;
    }

    const shouldDropOnly =
      end === combined.length
      || EM_DASH_BEFORE_PUNCT_PATTERN.test(beforeChar)
      || EM_DASH_AFTER_PUNCT_PATTERN.test(afterChar);

    replacements.push({
      start: start - ctxLen,
      end: end - ctxLen,
      text: shouldDropOnly ? '' : '，',
    });
  }

  if (replacements.length === 0) {
    return segment;
  }

  let result = '';
  let cursor = 0;
  for (const r of replacements) {
    if (r.start < cursor) {
      continue;
    }
    result += segment.slice(cursor, r.start);
    result += r.text;
    cursor = r.end;
  }
  result += segment.slice(cursor);
  return result;
};

/**
 * 仅针对普通正文片段温和整理偶发长破折号 `——`，
 * 完整保留「不是……而是……」「不在于……而在于……」原句语义不做改写。
 * 敏感密钥脱敏由无条件全格式 `SecretRedactionStreamFilter` 统一执行，永不跳过任何 Markdown 结构。
 */
const polishProseSegment = (segment: string, contextTail = ''): string => {
  if (!segment) {
    return segment;
  }
  return polishEmDashes(segment, contextTail);
};

/**
 * 将单行非围栏文本按行内代码（`` `...` ``）拆分，仅整理代码外的偶发长破折号；
 * 敏感密钥脱敏统一由下游无条件 `SecretRedactionStreamFilter` 处理。
 */
const polishInlineLine = (line: string): string => {
  if (!line || !line.includes('——')) {
    return line;
  }
  if (/^[ \t]*[|>]/u.test(line)) {
    return line;
  }

  const inlineCodeRegex = /`[^`\n]+`/g;
  let result = '';
  let cursor = 0;
  let contextTail = '';
  let match: RegExpExecArray | null;

  while ((match = inlineCodeRegex.exec(line)) !== null) {
    const plainChunk = line.slice(cursor, match.index);
    if (plainChunk) {
      result += polishProseSegment(plainChunk, contextTail);
      contextTail = `${contextTail}${plainChunk}`;
    }
    result += match[0];
    contextTail = `${contextTail}${match[0]}`;
    cursor = match.index + match[0].length;
  }

  const tail = line.slice(cursor);
  if (tail) {
    result += polishProseSegment(tail, contextTail);
  }
  return result;
};

/**
 * 仅执行明文敏感密钥/令牌脱敏（不改写任何标点与措辞），用于危机态、待确认文案等路径的无条件安全保护。
 */
export const redactSensitiveTokensOnly = (text: string): string => {
  if (typeof text !== 'string' || !text) {
    return '';
  }
  return text.replace(SECRET_TOKEN_PATTERN, SECRET_TOKEN_PLACEHOLDER);
};

/**
 * 无条件全格式流式密钥脱敏过滤器：
 * 对所有输出（含围栏代码块 ``` / ~~~、Markdown 表格、> 引用块、行内代码与普通正文）统一拦截明文密钥/令牌，
 * 并保证任意分块 `push + flush` 与一次性 `redactSensitiveTokensOnly` 逐字节一致。
 */
export const createSecretRedactionStreamFilter = (): AssistantReplyStreamPolisher => {
  let buffer = '';
  let prevEndedWithWordChar = false;

  const findSafeEmitLength = (combined: string, prefixLen: number): number => {
    let safeCombinedEnd = combined.length;
    while (safeCombinedEnd > prefixLen) {
      const slice = combined.slice(0, safeCombinedEnd);
      const tailMatch = slice.match(POTENTIAL_SECRET_TAIL_PATTERN);
      if (!tailMatch || !tailMatch[0]) {
        break;
      }
      safeCombinedEnd -= tailMatch[0].length;
    }
    return Math.max(0, safeCombinedEnd - prefixLen);
  };

  const redactWithBoundaryPrefix = (segment: string): string => {
    const prefix = prevEndedWithWordChar ? '_' : '';
    const redacted = `${prefix}${segment}`.replace(SECRET_TOKEN_PATTERN, SECRET_TOKEN_PLACEHOLDER);
    prevEndedWithWordChar = WORD_CHAR_END_PATTERN.test(segment);
    return prefix ? redacted.slice(prefix.length) : redacted;
  };

  return {
    push(chunk: string): string {
      if (!chunk) {
        return '';
      }
      buffer += chunk;
      const prefix = prevEndedWithWordChar ? '_' : '';
      const combined = `${prefix}${buffer}`;
      const safeBufEnd = findSafeEmitLength(combined, prefix.length);
      if (safeBufEnd <= 0) {
        return '';
      }
      const ready = buffer.slice(0, safeBufEnd);
      buffer = buffer.slice(safeBufEnd);
      return redactWithBoundaryPrefix(ready);
    },
    flush(): string {
      if (!buffer) {
        return '';
      }
      const remaining = buffer;
      buffer = '';
      return redactWithBoundaryPrefix(remaining);
    },
  };
};

/**
 * 收尾表达润色主函数：
 * 自动保护 ```` ``` ```` 与 `~~~` 围栏代码块、行内代码、Markdown 表格行与 `>` 引用行免受长破折号改写，
 * 温和替换普通正文中的偶发长破折号 `——`（保留学年区间与书名/引号署名），
 * 完整保留「不是……而是……」「不在于……而在于……」原句语义，
 * 剥离中文回复开头偶发的整句英文元过渡语，并对所有格式无条件执行明文密钥/令牌脱敏。
 */
export const polishAssistantReplyStyle = (text: string): string => {
  if (typeof text !== 'string' || !text) {
    return typeof text === 'string' ? text : '';
  }
  const mayNeedPreambleCheck = /^[ \t]*[ilshILSH]/u.test(text);
  if (!mayNeedPreambleCheck && !MAY_CONTAIN_POLISH_TARGET_PATTERN.test(text)) {
    return text;
  }

  const polisher = createAssistantReplyStreamPolisher();
  return `${polisher.push(text)}${polisher.flush()}`;
};

export interface AssistantReplyStreamPolisher {
  push(chunk: string): string;
  flush(): string;
}

/**
 * 计算普通文本行当前可安全定稿并输出的前缀长度。
 * 规则：
 * - 若包含未闭合的行内反引号 `` ` ``，在最后一个反引号之后全部保留等待闭合；
 * - 循环剥离末尾可能与后续字符组成长破折号、引号署名或明文密钥前缀的尾巴，其余立刻直出。
 */
const findSafeEmitEndOnNormalLine = (pending: string): number => {
  if (!pending) {
    return 0;
  }

  // 先识别行内代码 span：成对 `...` 原样跨过，未闭合 ` 之后一律保留至闭合或行末。
  const inlineCodeRegex = /`[^`\n]+`/g;
  let lastProtectedEnd = 0;
  let codeMatch: RegExpExecArray | null;
  while ((codeMatch = inlineCodeRegex.exec(pending)) !== null) {
    lastProtectedEnd = codeMatch.index + codeMatch[0].length;
  }
  const unclosedTickIdx = pending.indexOf('`', lastProtectedEnd);
  const scanLimit = unclosedTickIdx >= 0 ? unclosedTickIdx : pending.length;
  if (scanLimit === 0) {
    return 0;
  }

  let safeEnd = scanLimit;

  // 若 scanLimit == pending.length（没有未闭合反引号），循环回退可能跨边界变化的末尾片段
  if (unclosedTickIdx < 0) {
    while (safeEnd > 0) {
      const slice = pending.slice(0, safeEnd);
      const tailMatch = slice.match(POTENTIAL_EM_DASH_TAIL_PATTERN);
      if (!tailMatch || !tailMatch[0]) {
        break;
      }
      safeEnd -= tailMatch[0].length;
    }
  }

  // 若切点刚好落在已有成对反引号行内代码内部（极罕见），退回到反引号起始之前
  const codeRegexCheck = /`[^`\n]+`/g;
  let cm: RegExpExecArray | null;
  while ((cm = codeRegexCheck.exec(pending.slice(0, scanLimit))) !== null) {
    if (safeEnd > cm.index && safeEnd < cm.index + cm[0].length) {
      safeEnd = cm.index;
      break;
    }
  }

  return Math.max(0, safeEnd);
};

const canStillFormLeadingEnglishOpener = (linePrefix: string): boolean => {
  const trimmed = linePrefix.replace(/^[ \t]+/, '');
  if (!trimmed) {
    return true;
  }
  if (CONTAINS_CJK_PATTERN.test(trimmed) || trimmed.length > 220) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  return LEADING_ENGLISH_PREFIX_STARTS.some(
    (prefix) => lower.startsWith(prefix) || prefix.startsWith(lower),
  );
};

const parseOpeningFence = (trimmedLine: string): { char: '`' | '~'; length: number } | null => {
  const match = trimmedLine.match(/^(`{3,}|~{3,})/);
  if (!match || !match[1]) {
    return null;
  }
  return {
    char: match[1][0] as '`' | '~',
    length: match[1].length,
  };
};

const isClosingFenceFor = (trimmedLine: string, fenceChar: '`' | '~', fenceLength: number): boolean => {
  const match = fenceChar === '`'
    ? trimmedLine.match(/^(`+)[ \t\r]*$/)
    : trimmedLine.match(/^(~+)[ \t\r]*$/);
  return Boolean(match && match[1] && match[1].length >= fenceLength);
};

/**
 * 流式与非流式严格一致的风格润色器：
 * 确保逐字符、任意分块 `push + flush` 的结果与一次性调用 `polishAssistantReplyStyle` 完全相同。
 */
export const createAssistantReplyStreamPolisher = (): AssistantReplyStreamPolisher => {
  const secretFilter = createSecretRedactionStreamFilter();
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLength = 0;
  let currentLine = '';
  let emittedRawLen = 0;
  let emittedPolishedTail = '';
  let lineKind: 'unknown' | 'fence' | 'protected_line' | 'normal' = 'unknown';

  // 首行英文元过渡语探测状态（按单字符推进，保障分块完全无关性）
  let preambleStage: 'check_first_line' | 'collect_after_header' | 'done' = 'check_first_line';
  let firstLineBuf = '';
  let headerLineWithNl = '';
  let afterHeaderBuf = '';
  let afterHeaderNonBlankCount = 0;

  const detectLineKind = (linePrefix: string): 'unknown' | 'fence' | 'protected_line' | 'normal' => {
    const trimmed = linePrefix.replace(/^[ \t]+/, '');
    if (trimmed.length === 0) {
      return 'unknown';
    }
    if (trimmed.startsWith('|') || trimmed.startsWith('>')) {
      return 'protected_line';
    }
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      return 'fence';
    }
    if (trimmed.length < 3 && ('```'.startsWith(trimmed) || '~~~'.startsWith(trimmed))) {
      return 'unknown';
    }
    return 'normal';
  };

  const resetLineState = () => {
    currentLine = '';
    emittedRawLen = 0;
    emittedPolishedTail = '';
    lineKind = 'unknown';
  };

  const processCompleteLine = (isLastLine: boolean): string => {
    const trimmed = currentLine.replace(/^[ \t]+/, '');
    let out = '';

    if (activeFenceChar !== null) {
      if (isClosingFenceFor(trimmed, activeFenceChar, activeFenceLength)) {
        activeFenceChar = null;
        activeFenceLength = 0;
      }
      out = currentLine.slice(emittedRawLen);
    } else {
      const kind = lineKind === 'unknown' ? detectLineKind(currentLine) : lineKind;
      if (kind === 'fence') {
        const opening = parseOpeningFence(trimmed);
        if (opening) {
          activeFenceChar = opening.char;
          activeFenceLength = opening.length;
        }
        out = currentLine.slice(emittedRawLen);
      } else if (kind === 'protected_line') {
        out = currentLine.slice(emittedRawLen);
      } else {
        const fullPolished = polishInlineLine(currentLine);
        out = fullPolished.slice(emittedPolishedTail.length);
      }
    }

    resetLineState();
    return isLastLine ? out : `${out}\n`;
  };

  const tryEmitIncremental = (): string => {
    if (activeFenceChar !== null) {
      const delta = currentLine.slice(emittedRawLen);
      emittedRawLen = currentLine.length;
      return delta;
    }

    if (lineKind === 'unknown') {
      lineKind = detectLineKind(currentLine);
      if (lineKind === 'unknown') {
        return '';
      }
    }

    if (lineKind === 'fence' || lineKind === 'protected_line') {
      const delta = currentLine.slice(emittedRawLen);
      emittedRawLen = currentLine.length;
      return delta;
    }

    // 普通正文行：找出可安全定稿的后缀边界
    const safeRawEnd = findSafeEmitEndOnNormalLine(currentLine);
    if (safeRawEnd <= emittedRawLen) {
      return '';
    }

    const prefixPolished = polishInlineLine(currentLine.slice(0, safeRawEnd));
    const delta = prefixPolished.slice(emittedPolishedTail.length);
    emittedRawLen = safeRawEnd;
    emittedPolishedTail = prefixPolished;
    return delta;
  };

  const pushToLinePolisher = (chunk: string): string => {
    if (!chunk) {
      return '';
    }
    let out = '';
    let rest = chunk;

    while (rest.length > 0) {
      const nlIdx = rest.indexOf('\n');
      if (nlIdx >= 0) {
        currentLine += rest.slice(0, nlIdx);
        out += processCompleteLine(false);
        rest = rest.slice(nlIdx + 1);
        continue;
      }
      currentLine += rest;
      out += tryEmitIncremental();
      rest = '';
    }

    return out;
  };

  const feedPreamble = (chunk: string): string => {
    if (preambleStage === 'done') {
      return pushToLinePolisher(chunk);
    }
    let out = '';
    for (let i = 0; i < chunk.length; i += 1) {
      if (preambleStage === 'done') {
        out += pushToLinePolisher(chunk.slice(i));
        break;
      }
      const ch = chunk[i]!;
      if (preambleStage === 'check_first_line') {
        if (ch === '\n') {
          const trimmedLine = firstLineBuf.trim();
          if (
            trimmedLine
            && !CONTAINS_CJK_PATTERN.test(trimmedLine)
            && LEADING_ENGLISH_META_LINE_PATTERN.test(trimmedLine)
          ) {
            headerLineWithNl = `${firstLineBuf}\n`;
            firstLineBuf = '';
            afterHeaderBuf = '';
            afterHeaderNonBlankCount = 0;
            preambleStage = 'collect_after_header';
          } else {
            const release = `${firstLineBuf}\n`;
            firstLineBuf = '';
            preambleStage = 'done';
            out += pushToLinePolisher(release);
          }
          continue;
        }
        firstLineBuf += ch;
        if (!canStillFormLeadingEnglishOpener(firstLineBuf)) {
          const release = firstLineBuf;
          firstLineBuf = '';
          preambleStage = 'done';
          out += pushToLinePolisher(release);
        }
        continue;
      }

      // collect_after_header
      afterHeaderBuf += ch;
      if (CONTAINS_CJK_PATTERN.test(ch)) {
        // 确认是中文正文前的英文元过渡语，剥离英文首行及其后纯空行
        const strippedBodyStart = afterHeaderBuf.replace(/^(?:[ \t]*\r?\n)+/u, '');
        headerLineWithNl = '';
        afterHeaderBuf = '';
        afterHeaderNonBlankCount = 0;
        preambleStage = 'done';
        out += pushToLinePolisher(strippedBodyStart);
        continue;
      }
      if (ch !== '\n' && ch !== '\r' && ch !== ' ' && ch !== '\t') {
        afterHeaderNonBlankCount += 1;
      }
      if (afterHeaderNonBlankCount >= LEADING_ENGLISH_CJK_LOOKAHEAD) {
        const release = `${headerLineWithNl}${afterHeaderBuf}`;
        headerLineWithNl = '';
        afterHeaderBuf = '';
        afterHeaderNonBlankCount = 0;
        preambleStage = 'done';
        out += pushToLinePolisher(release);
      }
    }
    return out;
  };

  return {
    push(chunk: string): string {
      if (!chunk) {
        return '';
      }
      const styled = feedPreamble(chunk);
      return styled ? secretFilter.push(styled) : '';
    },
    flush(): string {
      let out = '';
      if (preambleStage === 'check_first_line') {
        if (firstLineBuf) {
          out += pushToLinePolisher(firstLineBuf);
          firstLineBuf = '';
        }
        preambleStage = 'done';
      } else if (preambleStage === 'collect_after_header') {
        const release = `${headerLineWithNl}${afterHeaderBuf}`;
        headerLineWithNl = '';
        afterHeaderBuf = '';
        afterHeaderNonBlankCount = 0;
        preambleStage = 'done';
        out += pushToLinePolisher(release);
      }

      if (currentLine || emittedRawLen !== 0) {
        out += processCompleteLine(true);
      }
      const pushed = out ? secretFilter.push(out) : '';
      return `${pushed}${secretFilter.flush()}`;
    },
  };
};
