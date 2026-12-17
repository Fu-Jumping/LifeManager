const ANAPHORA_GUARD_PATTERN = /(?:前者|后者|两者|这两者|这两件|这种区别)/u;
const QUOTE_PAIR_OPEN_CLOSE: ReadonlyArray<readonly [string, string]> = [
  ['“', '”'],
  ['「', '」'],
];

const NOT_IN_PATTERN = /(?:从来|根本|并)?不在于([^，。！？；\n]{1,24})(?:，|,)?[ \t]*而在于/gu;
const NOT_BUT_PATTERN = /(从来|根本|绝|决|也)?(?:并不是|不是)([^，。！？；\n]{1,26})(?:，|,)?[ \t]*而是/gu;
const EM_DASH_PATTERN = /(?<!—)[ \t]*——[ \t]*(?!—)/gu;
const EM_DASH_BEFORE_PUNCT_PATTERN = /^[，,。！？!?;；：:（(「“]$/u;
const EM_DASH_AFTER_PUNCT_PATTERN = /^[，,。！？!?;；：:）)」”\n]$/u;
const SECRET_TOKEN_PATTERN = /\bsk-[A-Za-z0-9_-]{12,}\b/gu;
const SECRET_TOKEN_PLACEHOLDER = '「已隐藏密钥片段」';
const CONTAINS_CJK_PATTERN = /[\u3400-\u9fff]/u;
const LEADING_ENGLISH_META_LINE_PATTERN =
  /^(?:I\s+(?:have\s+all|now\s+have|can't|cannot)\b[^\n]{0,200}|Let\s+me\s+(?:write|check|summarize|organize|look|help)\b[^\n]{0,200}|Sure,\s*(?:I\s+|here\s+)[^\n]{0,200}|Here\s+(?:is|are)\s+(?:the|your)\b[^\n]{0,200})$/iu;
const LEADING_ENGLISH_PREFIX_STARTS = ['i', 'let', 'sure', 'here'];
const LEADING_ENGLISH_CJK_LOOKAHEAD = 200;

const POTENTIAL_TRIGGER_TAIL_PATTERN =
  /(?:[ \t]*—+[ \t]*|[ \t]+|(?:从来|根本|绝|决|也|并)(?:并不?|不在?)?|并不?|不在?|[从根]|sk-[A-Za-z0-9_-]*|sk|s)$/u;

const countChar = (text: string, target: string): number => {
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === target) {
      total += 1;
    }
  }
  return total;
};

const hasUnbalancedQuotesInSpan = (combined: string, start: number, negatedClause: string): boolean => {
  const beforeMatch = combined.slice(0, start);
  for (const [open, close] of QUOTE_PAIR_OPEN_CLOSE) {
    if (countChar(negatedClause, open) !== countChar(negatedClause, close)) {
      return true;
    }
    if (countChar(beforeMatch, open) > countChar(beforeMatch, close)) {
      return true;
    }
  }
  return false;
};

const hasAnaphoraAfterMatch = (segment: string, matchEnd: number): boolean => {
  const lookahead = segment.slice(matchEnd, Math.min(segment.length, matchEnd + 35));
  return ANAPHORA_GUARD_PATTERN.test(lookahead);
};

interface SpanReplacement {
  start: number;
  end: number;
  text: string;
}

const chooseNotButReplacement = (
  prose: string,
  matchStart: number,
  matchEnd: number,
  prefix: string | undefined,
): string => {
  const beforeChar = matchStart > 0 ? prose[matchStart - 1] : '';
  const afterChar = matchEnd < prose.length ? prose[matchEnd] : '';
  const hasShiAfter = afterChar === '是';

  if (prefix === '也') {
    const contextBefore = prose.slice(Math.max(0, matchStart - 6), matchStart);
    if (/(?:其实|说白了|多半)$/u.test(contextBefore)) {
      return hasShiAfter ? '' : '是';
    }
    return hasShiAfter ? '其实' : '其实是';
  }

  if (!beforeChar || /^[：:。！？!?\n；;]$/u.test(beforeChar)) {
    return '';
  }

  if (beforeChar === '，' || beforeChar === ',') {
    if (/^[“「"']$/u.test(afterChar)) {
      return '就是';
    }
    return hasShiAfter ? '主要' : '主要是';
  }

  return hasShiAfter ? '' : '是';
};

/**
 * 温和替换普通正文里的单个长破折号 `——`（排除 3 连及以上分隔线、行首署名与前后已带标点情况）。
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
 * 仅针对普通正文片段改写「不是……而是……」「不在于……而在于……」对照转折句及偶发长破折号 `——`。
 * 通过前置上下文长度维持流式与整段批处理的完全一致性。
 */
const polishProseSegment = (segment: string, contextTail = ''): string => {
  if (!segment) {
    return segment;
  }
  let current = segment;

  if (current.includes('而是') || current.includes('而在于')) {
    const combined = `${contextTail}${current}`;
    const ctxLen = contextTail.length;
    const replacements: SpanReplacement[] = [];

    const notInRegex = new RegExp(NOT_IN_PATTERN.source, 'gu');
    let m: RegExpExecArray | null;
    while ((m = notInRegex.exec(combined)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (start < ctxLen) {
        continue;
      }
      const negatedClause = m[1] ?? '';
      if (hasUnbalancedQuotesInSpan(combined, start, negatedClause) || hasAnaphoraAfterMatch(combined, end)) {
        continue;
      }
      const afterChar = end < combined.length ? combined[end] : '';
      const replacementText = afterChar === '于' || afterChar === '在' ? '' : '在于';
      replacements.push({ start: start - ctxLen, end: end - ctxLen, text: replacementText });
    }

    const notButRegex = new RegExp(NOT_BUT_PATTERN.source, 'gu');
    while ((m = notButRegex.exec(combined)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (start < ctxLen) {
        continue;
      }
      const overlapsExisting = replacements.some((r) => !(end - ctxLen <= r.start || start - ctxLen >= r.end));
      if (overlapsExisting) {
        continue;
      }
      const prefix = m[1];
      const negatedClause = m[2] ?? '';
      if (hasUnbalancedQuotesInSpan(combined, start, negatedClause) || hasAnaphoraAfterMatch(combined, end)) {
        continue;
      }
      const replacementText = chooseNotButReplacement(combined, start, end, prefix);
      replacements.push({ start: start - ctxLen, end: end - ctxLen, text: replacementText });
    }

    if (replacements.length > 0) {
      replacements.sort((a, b) => a.start - b.start);
      let rewritten = '';
      let cursor = 0;
      for (const r of replacements) {
        if (r.start < cursor) {
          continue;
        }
        rewritten += current.slice(cursor, r.start);
        rewritten += r.text;
        cursor = r.end;
      }
      rewritten += current.slice(cursor);
      current = rewritten;
    }
  }

  return polishEmDashes(current, contextTail).replace(SECRET_TOKEN_PATTERN, SECRET_TOKEN_PLACEHOLDER);
};

/**
 * 将单行非围栏文本按行内代码（`` `...` ``）拆分，仅改写代码外的普通正文部分，
 * 并统一脱敏任何形如 `sk-...` 的明文 API 密钥（含行内反引号包裹形态）。
 */
const polishInlineLine = (line: string): string => {
  if (
    !line
    || (
      !line.includes('而是')
      && !line.includes('而在于')
      && !line.includes('——')
      && !line.includes('sk-')
    )
  ) {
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
    const maskedCode = match[0].replace(SECRET_TOKEN_PATTERN, SECRET_TOKEN_PLACEHOLDER);
    result += maskedCode;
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
 * 收尾表达润色主函数：
 * 自动保护围栏代码块、行内代码、Markdown 表格行与 `>` 引用行，
 * 仅对普通正文段落将「不是……而是……」「不在于……而在于……」与偶发长破折号 `——` 改写为自然正面口语，
 * 同时剥离中文回复开头偶发的整句英文元过渡语，并脱敏正文误回显的 `sk-...` 密钥。
 */
export const polishAssistantReplyStyle = (text: string): string => {
  if (typeof text !== 'string' || !text) {
    return typeof text === 'string' ? text : '';
  }
  const mayNeedPreambleCheck = /^[ \t]*[ilshILSH]/u.test(text);
  if (
    !mayNeedPreambleCheck
    && !text.includes('而是')
    && !text.includes('而在于')
    && !text.includes('——')
    && !text.includes('sk-')
  ) {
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
 * - 若不存在活跃触发词，仅保留结尾最多 6 个可能组成触发前缀的尾巴字符，其余立刻直出；
 * - 若存在活跃触发词（`不是`/`并不是`/`不在于`）：
 *   1) 找到最后一个“仍处于待定窗口内”或“需要 35 字后向回指探测”的位置；
 *   2) 该位置之前的纯文本对全句结果永远不会再发生跨边界改写变化，可安全截取。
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

  // 从最后一个可能受影响的位置往前找安全切点
  let safeEnd = scanLimit;

  // 若 scanLimit == pending.length（没有未闭合反引号），末尾保留可能与下一 chunk 拼成触发词的尾巴
  if (unclosedTickIdx < 0) {
    const tailMatch = pending.match(POTENTIAL_TRIGGER_TAIL_PATTERN);
    if (tailMatch && tailMatch[0]) {
      safeEnd = Math.min(safeEnd, pending.length - tailMatch[0].length);
    }
  }

  // 检查 scanLimit 之前是否还有未定型的触发窗口：
  // 1) 从末尾往前找最近出现过的「并不是 / 不是 / 不在于」
  const activeRegion = pending.slice(0, scanLimit);
  const triggerScan = /(?:并不是|不是|不在于)/gu;
  let m: RegExpExecArray | null;
  while ((m = triggerScan.exec(activeRegion)) !== null) {
    const trigStart = m.index;
    const trigEnd = trigStart + m[0].length;
    const prefixStart = Math.max(0, trigStart - 2);
    const afterTrig = activeRegion.slice(trigEnd);

    // 看触发词后是否已有分句止符或超过最大子句长度（26 字）才没遇到 而是/而在于
    const stopIdx = afterTrig.search(/[。！？；\n]/u);
    const joinerMatch = afterTrig.match(/^[^，。！？；\n]{1,26}(?:，|,)?[ \t]*(?:而是|而在于)/u);

    if (joinerMatch) {
      const joinerEnd = trigEnd + joinerMatch[0].length;
      // 匹配成功后，需要保留至少 35 字符的后向回指安全窗；窗未凑齐前不能切在这个匹配内部或前面
      if (scanLimit - joinerEnd < 35) {
        safeEnd = Math.min(safeEnd, prefixStart);
        break;
      }
      // 已有足够回指窗，继续往后检查更晚的触发词
      continue;
    }

    // 还没看到 joiner（而是/而在于）：
    // 若中间已经碰到句末标点（[。！？；]）或中间超过 28 字符不含分隔的字（加上可能 2 个逗号空白已超上限），
    // 则当前这个 trig 永远不可能再连出 而是/而在于。
    const commaMatch = afterTrig.match(/^[^，。！？；\n]{1,26}(?:，|,)[ \t]*[^，。！？；\n]*/u);
    const maxNonStopLen = commaMatch ? 34 : 28;
    const alreadyDead = stopIdx >= 0 || afterTrig.length >= maxNonStopLen;
    if (!alreadyDead) {
      safeEnd = Math.min(safeEnd, prefixStart);
      break;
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

/**
 * 流式与非流式严格一致的风格润色器：
 * 确保逐字符、任意分块 `push + flush` 的结果与一次性调用 `polishAssistantReplyStyle` 完全相同。
 */
export const createAssistantReplyStreamPolisher = (): AssistantReplyStreamPolisher => {
  let inFencedBlock = false;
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
    if (trimmed.startsWith('```')) {
      return 'fence';
    }
    if (trimmed.length < 3 && '```'.startsWith(trimmed)) {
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
    const kind = lineKind === 'unknown' ? detectLineKind(currentLine) : lineKind;
    let out = '';

    if (kind === 'fence') {
      inFencedBlock = !inFencedBlock;
      out = currentLine.slice(emittedRawLen);
    } else if (inFencedBlock || kind === 'protected_line') {
      out = currentLine.slice(emittedRawLen);
    } else {
      const fullPolished = polishInlineLine(currentLine);
      out = fullPolished.slice(emittedPolishedTail.length);
    }

    resetLineState();
    return isLastLine ? out : `${out}\n`;
  };

  const tryEmitIncremental = (): string => {
    if (lineKind === 'unknown') {
      lineKind = detectLineKind(currentLine);
      if (lineKind === 'unknown') {
        return '';
      }
    }

    if (inFencedBlock || lineKind === 'fence' || lineKind === 'protected_line') {
      const delta = currentLine.slice(emittedRawLen);
      emittedRawLen = currentLine.length;
      return delta;
    }

    // 普通正文行：找出可安全定稿的后缀边界
    const safeRawEnd = findSafeEmitEndOnNormalLine(currentLine);
    if (safeRawEnd <= emittedRawLen) {
      return '';
    }

    // 检查 safeRawEnd 是否处于 `不是` 的 2 个前缀字符中（避免截断 `从来不是`）；findSafeEmitEndOnNormalLine 已保证安全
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
      return feedPreamble(chunk);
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

      if (!currentLine && emittedRawLen === 0) {
        return out;
      }
      return `${out}${processCompleteLine(true)}`;
    },
  };
};
