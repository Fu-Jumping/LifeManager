import type { AgentToolTraceItem } from '../../../src/types/aiAgent';
import type { AgentToolBus } from '../tools/toolContract';
import { stripProviderSafetyTags } from '../xmlReactFallback';

export { stripProviderSafetyTags };

const DS_SAFETY_OPEN_RE = /<ds_safety(?:\s[^>]*)?>/i;
const DS_SAFETY_CLOSE_RE = /<\/ds_safety\s*>/i;
const MAX_SAFETY_OPEN_LOOKAHEAD = 512;
const MAX_SAFETY_CLOSE_TAIL = 256;

const parseSafetyOpeningFence = (trimmedLine: string): { char: '`' | '~'; length: number } | null => {
  const match = trimmedLine.match(/^(`{3,}|~{3,})([^\r\n]*)$/);
  if (!match || !match[1]) {
    return null;
  }
  const fenceChar = match[1][0] as '`' | '~';
  const info = match[2] ?? '';
  if (fenceChar === '`' && info.includes('`')) {
    return null;
  }
  return { char: fenceChar, length: match[1].length };
};

const isSafetyClosingFence = (
  trimmedLine: string,
  fenceChar: '`' | '~',
  fenceLength: number,
): boolean => {
  const match = fenceChar === '`'
    ? trimmedLine.match(/^(`+)[ \t\r]*$/)
    : trimmedLine.match(/^(~+)[ \t\r]*$/);
  return Boolean(match && match[1] && match[1].length >= fenceLength);
};

/**
 * 轻量流式 `<ds_safety>...</ds_safety>` 专用过滤器（含围栏代码块状态机，与非流式过滤逐字一致）。
 */
export const createProviderSafetyTagStreamFilter = (): {
  push: (chunk: string) => string;
  flush: () => string;
} => {
  let buf = '';
  let insideSafety = false;
  let emittedVisible = false;
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLength = 0;
  let inlineBacktickLength = 0;
  let atLineStart = true;

  const updateLineStart = (text: string): void => {
    if (!text) return;
    atLineStart = text.endsWith('\n');
  };

  const emitVisible = (text: string): string => {
    if (!text) return '';
    emittedVisible = true;
    updateLineStart(text);
    return text;
  };

  const drain = (isFlush: boolean): string => {
    let out = '';
    for (;;) {
      if (insideSafety) {
        const closeMatch = DS_SAFETY_CLOSE_RE.exec(buf);
        if (closeMatch) {
          buf = buf.slice(closeMatch.index + closeMatch[0].length);
          insideSafety = false;
          if (!emittedVisible) {
            buf = buf.replace(/^[ \t\r\n]+/, '');
          }
          continue;
        }
        if (isFlush) {
          buf = '';
        } else if (buf.length > MAX_SAFETY_CLOSE_TAIL) {
          buf = buf.slice(-MAX_SAFETY_CLOSE_TAIL);
        }
        break;
      }

      if (!buf) {
        break;
      }

      if (atLineStart) {
        const nlIdx = buf.indexOf('\n');
        const maybeLine = nlIdx >= 0 ? buf.slice(0, nlIdx) : buf;
        const trimmedStart = maybeLine.replace(/^[ \t]+/, '');
        if (activeFenceChar !== null) {
          if (nlIdx < 0 && !isFlush) {
            const fencePrefix = trimmedStart.length === 0
              || (activeFenceChar === '`' && /^`+[ \t\r]*$/.test(trimmedStart))
              || (activeFenceChar === '~' && /^~+[ \t\r]*$/.test(trimmedStart));
            if (fencePrefix) {
              break;
            }
          } else {
            const lineWithNl = nlIdx >= 0 ? buf.slice(0, nlIdx + 1) : buf;
            if (isSafetyClosingFence(trimmedStart.replace(/\r$/, ''), activeFenceChar, activeFenceLength)) {
              activeFenceChar = null;
              activeFenceLength = 0;
            }
            buf = nlIdx >= 0 ? buf.slice(nlIdx + 1) : '';
            out += emitVisible(lineWithNl);
            continue;
          }
        } else {
          const mayBeOpeningFence =
            trimmedStart.length === 0
            || (trimmedStart.length < 3 && ('```'.startsWith(trimmedStart) || '~~~'.startsWith(trimmedStart)))
            || trimmedStart.startsWith('```')
            || trimmedStart.startsWith('~~~');
          if (mayBeOpeningFence) {
            if (nlIdx < 0 && !isFlush) {
              break;
            }
            const lineWithNl = nlIdx >= 0 ? buf.slice(0, nlIdx + 1) : buf;
            const opening = parseSafetyOpeningFence(trimmedStart.replace(/\r$/, ''));
            if (opening) {
              activeFenceChar = opening.char;
              activeFenceLength = opening.length;
              buf = nlIdx >= 0 ? buf.slice(nlIdx + 1) : '';
              out += emitVisible(lineWithNl);
              continue;
            }
          }
        }
      }

      if (activeFenceChar !== null) {
        const nlIdx = buf.indexOf('\n');
        if (nlIdx >= 0) {
          const lineWithNl = buf.slice(0, nlIdx + 1);
          buf = buf.slice(nlIdx + 1);
          out += emitVisible(lineWithNl);
          continue;
        }
        out += emitVisible(buf);
        buf = '';
        break;
      }

      if (inlineBacktickLength > 0) {
        if (atLineStart && emittedVisible) {
          if (buf === '\r' && !isFlush) {
            break;
          }
          const leadingNlMatch = /^\r?\n/.exec(buf);
          if (leadingNlMatch) {
            const safe = buf.slice(0, leadingNlMatch[0].length);
            buf = buf.slice(leadingNlMatch[0].length);
            inlineBacktickLength = 0;
            out += emitVisible(safe);
            continue;
          }
        }
        const tickIdx = buf.indexOf('`');
        const blankLineMatch = /\r?\n\r?\n/.exec(buf);
        if (blankLineMatch && (tickIdx < 0 || blankLineMatch.index < tickIdx)) {
          const endIdx = blankLineMatch.index + blankLineMatch[0].length;
          const safe = buf.slice(0, endIdx);
          buf = buf.slice(endIdx);
          inlineBacktickLength = 0;
          out += emitVisible(safe);
          continue;
        }
        if (tickIdx < 0) {
          if (!isFlush && buf.endsWith('\r')) {
            const safe = buf.slice(0, -1);
            buf = '\r';
            if (safe) {
              out += emitVisible(safe);
            }
            break;
          }
          out += emitVisible(buf);
          buf = '';
          break;
        }
        if (tickIdx > 0) {
          const beforeTick = buf.slice(0, tickIdx);
          buf = buf.slice(tickIdx);
          out += emitVisible(beforeTick);
          continue;
        }
        let runEnd = 0;
        while (runEnd < buf.length && buf[runEnd] === '`') {
          runEnd += 1;
        }
        if (runEnd === buf.length && !isFlush) {
          break;
        }
        const run = buf.slice(0, runEnd);
        buf = buf.slice(runEnd);
        if (runEnd === inlineBacktickLength) {
          inlineBacktickLength = 0;
        }
        out += emitVisible(run);
        continue;
      }

      const openMatch = DS_SAFETY_OPEN_RE.exec(buf);
      const strayCloseMatch = DS_SAFETY_CLOSE_RE.exec(buf);
      const nlIdx = buf.indexOf('\n');
      const tickIdx = buf.indexOf('`');
      const earliestSpecial = Math.min(
        openMatch ? openMatch.index : Number.POSITIVE_INFINITY,
        strayCloseMatch ? strayCloseMatch.index : Number.POSITIVE_INFINITY,
        nlIdx >= 0 ? nlIdx : Number.POSITIVE_INFINITY,
        tickIdx >= 0 ? tickIdx : Number.POSITIVE_INFINITY,
      );

      if (tickIdx >= 0 && tickIdx === earliestSpecial) {
        if (tickIdx > 0) {
          const beforeTick = buf.slice(0, tickIdx);
          buf = buf.slice(tickIdx);
          out += emitVisible(beforeTick);
          continue;
        }
        let runEnd = 0;
        while (runEnd < buf.length && buf[runEnd] === '`') {
          runEnd += 1;
        }
        if (runEnd === buf.length && !isFlush) {
          break;
        }
        const run = buf.slice(0, runEnd);
        buf = buf.slice(runEnd);
        inlineBacktickLength = runEnd;
        out += emitVisible(run);
        continue;
      }

      if (nlIdx >= 0 && nlIdx === earliestSpecial) {
        const lineWithNl = buf.slice(0, nlIdx + 1);
        buf = buf.slice(nlIdx + 1);
        out += emitVisible(lineWithNl);
        continue;
      }

      if (strayCloseMatch && strayCloseMatch.index === earliestSpecial) {
        const before = buf.slice(0, strayCloseMatch.index);
        if (before) {
          out += emitVisible(before);
        }
        buf = buf.slice(strayCloseMatch.index + strayCloseMatch[0].length);
        continue;
      }

      if (openMatch && openMatch.index === earliestSpecial) {
        const before = buf.slice(0, openMatch.index);
        if (before) {
          out += emitVisible(before);
        }
        buf = buf.slice(openMatch.index + openMatch[0].length);
        insideSafety = true;
        continue;
      }

      if (isFlush) {
        out += emitVisible(buf);
        buf = '';
        break;
      }

      const lastLt = buf.lastIndexOf('<');
      if (lastLt >= 0) {
        const tail = buf.slice(lastLt).toLowerCase();
        if (
          (
            '<ds_safety>'.startsWith(tail)
            || /^<ds_safety\s[^>]*$/.test(tail)
            || '</ds_safety>'.startsWith(tail)
            || /^<\/ds_safety\s*$/.test(tail)
          )
          && tail.length <= MAX_SAFETY_OPEN_LOOKAHEAD
        ) {
          const safe = buf.slice(0, lastLt);
          if (safe) {
            out += emitVisible(safe);
          }
          buf = buf.slice(lastLt);
          break;
        }
      }

      out += emitVisible(buf);
      buf = '';
      break;
    }
    return out;
  };

  return {
    push(chunk: string): string {
      if (!chunk) return '';
      buf += chunk;
      return drain(false);
    },
    flush(): string {
      return drain(true);
    },
  };
};

export const hasExecutedWriteTool = (
  toolTrace: readonly AgentToolTraceItem[],
  toolBus: Pick<AgentToolBus, 'getTool'>,
): boolean => {
  for (const item of toolTrace) {
    if (item.status !== 'succeeded' && item.status !== 'awaiting_approval') {
      continue;
    }
    const tool = item.toolName ? toolBus.getTool(item.toolName) : undefined;
    if (tool && !tool.readOnly) {
      return true;
    }
  }
  return false;
};

const WRITE_NOUN_MODIFIER_SCRUB_PATTERN =
  /(?:(?:我|你|之前|以前|最近|上次|昨天|今天|前天|刚才|刚刚|已有|历史|本地|当前)?(?:保存|创建|新建|记录|写入|写|修改|改|恢复|删除|删掉|记)的|(?:我|你)?(?:刚才|刚刚|之前|前面)?(?:在[^，。！？\n]{0,12}(?:里|中))?(?:只)?(?:批准|同意|确认|拒绝|取消|驳回)了[^，。！？\n]{0,24}|(?:删除|删掉|新建|创建|修改|恢复|保存)[^，。！？\n]{0,18}(?:我|你)?(?:故意)?(?:拒绝|取消|驳回|没批|未批)了|(?:最近|历史|本地|今天|昨天|所有|全部|这些|那些)?记录(?:中|里|内)|笔记(?:记录)?里|(?:健康|数据|自动)?写入(?:权限|开关|工具|限制)|查(?:一下|查|看|找)[^，。！？\n]{0,12}(?:保存|创建|记录)|(?:记|存|写|建|改|补|录|删)(?:上|好|进|完|掉)?了没|是不是(?:已|已经)[^，。！？\n]{0,10}(?:记|存|写|建|改|补|录|删))/gu;

const WRITE_CLAUSE_NEGATION_PATTERN =
  /(?:(?:不要|(?<![特区告分个类离派送道级性识辨鉴甄错临辞饯永话])别|不用|不必|先不|先别|暂不|别急着|千万别)(?:再|先|直接|随便|乱)?(?:帮我|替我|给我|(?:把|将)[^，。！？\n]{0,24}|去)?(?:保存|记录|记(?:任何|东西|下来|一?[下笔]|到|上|入|住)?|创建|新建|建|修改|删除|删掉|删|写入|写进|写|录入|录|改|打卡|清空|覆盖|重写|替换|恢复|动|编|执行|操作|处理|存|导出|生成|出图)|(?:那就|那先|那就先|还是|暂且)?(?<![看听分搞弄摸认说想猜数记])不(?:删|改(?!善|革|观|良|造|变)|记(?!得|名|仇|恨|清)|存(?!在|活|留|续)|建(?!议|康|全|设)|写|录(?!取|用)|动(?!产|摇|声|弹|用|作|心|容|气|怒|辄)|清(?!楚|晰|不|醒|白|爽|凉|淡|净|闲)|覆盖|导出|生成|出图))/u;

export const isReadOnlyVerificationQuery = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  const hasVerifyVerb =
    /(?:重新查一遍|再查一遍|帮我查一下|帮我核对|帮我核实|帮我核查|核对一?[下遍]|核实一?[下遍]|核查一?[下遍]|查一下[^，。！？\n]{0,16}(?:是不是|有没有|还在不在|在不在|状态)|确认一下[^，。！？\n]{0,16}(?:是不是|有没有|还在不在|记上了没|存好了没|建好了没))/u.test(
      userInput,
    );
  if (!hasVerifyVerb) {
    return false;
  }
  const scrubbed = userInput.trim().replace(WRITE_NOUN_MODIFIER_SCRUB_PATTERN, ' ');
  const clauses = scrubbed
    .split(/[，,。！？!?;；\n]+/u)
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && !WRITE_CLAUSE_NEGATION_PATTERN.test(c));
  const hasNonVerifyWriteCommand = clauses.some((clause) =>
    !/(?:重新查|再查|核对|核实|核查|确认一下|看看|查一下|是不是|有没有|还在不在|记上了没|存好了没|建好了没)/u.test(clause)
    && hasExplicitWriteRequest(clause),
  );
  return !hasNonVerifyWriteCommand;
};

const CAPABILITY_OR_PERMISSION_QUESTION_PATTERN =
  /^(?:顺便问一?[下句]|请问)?(?:你)?(?:能|可以|能不能|可不可以|行不行|会不?会|支不支持)(?:帮我|替我|给我)?[^，。！？\n]{0,24}(?:吗|么|不|呢)[？?]?$|^(?:顺便问一?[下句]|请问)?(?:你)?(?:能不能|可不可以|行不行|支不支持)(?:帮我|替我|给我)?[^，。！？\n]{0,24}[？?]?$/u;

export const hasExplicitWriteRequest = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  const scrubbed = userInput.trim().replace(WRITE_NOUN_MODIFIER_SCRUB_PATTERN, ' ');
  const positiveClauses = scrubbed
    .split(/[，,。！？!?;；\n]+/u)
    .map((clause) => clause.trim())
    .filter(
      (clause) =>
        clause.length > 0
        && !WRITE_CLAUSE_NEGATION_PATTERN.test(clause)
        && !CAPABILITY_OR_PERMISSION_QUESTION_PATTERN.test(clause),
    );
  if (positiveClauses.length === 0) {
    return false;
  }
  const positiveText = positiveClauses.join('，');
  const hasExplicitDelegation = /(?:帮我|替我|给我|麻烦你|请你)/u.test(positiveText);
  if (
    !hasExplicitDelegation
    && (/(?:怎么|如何|怎样|怎么办)(?:删除|删掉|修改|恢复|新建|创建|改|导出|生成|保存图片|截图导出|[？?]?$)/u.test(positiveText)
      || /(?:可以|能|能不能|可不可以)[^，。！？\n]{0,14}(?:改成|恢复|删除|删掉|修改|新建|创建|导出|生成)[^，。！？\n]{0,10}吗[？?]?$/u.test(
        positiveText,
      )
      || /(?:习惯打卡[^，。！？\n]{0,10}(?:完成|几项|几个|几次|多少|状态|情况|怎么样)|忘掉了怎么办)/u.test(
        positiveText,
      ))
  ) {
    return false;
  }
  return /(?:(?:帮我|替我|给我)(?:只|先|再|顺手|直接)?记|顺手记|记一下|记一笔|记到|记上|补记|补录|补写|再补一?[条个篇笔份项]|补一?[条个篇笔份项]|新写一?[条个篇]|内容写[「"“：:]|拆解整理录入|整理录入|(?:帮我|替我|给我|麻烦你|请你)(?:再|先|顺手|直接)?(?:补上?|录(?:入|一下|进))|新建|创建|(?:帮我|替我|给我|麻烦你|请你)(?:再|先|顺手|直接)?建(?!议)|(?:建|设|定|加|添)(?:一?[个条份项篇门节]|个)[^，。！？\n]{0,18}(?:待办|任务|倒计时|习惯|提醒|日程|课程|课|学期|笔记|文件夹|目录)|建个待办|加个待办|添加待办|再加一个|再建一个|安排一个|帮我安排|替我安排|写入|写进|写一篇|顺延|推迟|延后|往后推|后推|往前挪|挪到|改期|改回|删掉|删除|(?:把[^，。！？\n]{0,20}|帮我|替我|给我|麻烦你|请你|直接)?删了|(?:把[^，。！？\n]{0,20}|帮我|替我|给我|直接)(?:改了|清了|挪了)|(?:把[^，。！？\n]{0,24}|帮我|替我|给我|麻烦你|请你|直接)(?:定在|改在|改到|调到|调成|排在|设在|设为)|清空|覆盖|重写|替换|改成|恢复|打卡|打个卡|标记完成|标成已完成|标为已完成|设为已完成|改成已完成|改成完成|划掉|勾掉|改状态|保存(?:到|进|一下|下来|为)|存成笔记|存进|追加到日记|追加进日记|帮我记住|忘掉|遗忘|帮我设个[^，。！？\n]{0,16}习惯|把[^，。！？\n]{0,14}(?:日记|专注|睡眠|饮水|喝水|饮食|记录|待办|任务)补上|(?:导出|输出)[^，。！？\n]{0,16}(?:总结图|长图|海报|总结图片|日报图|周报图|月报图|区间总结图|日总结图|周总结图|月总结图|图片|png|总结)|(?:生成|保存|制作|出|截一?张)[^，。！？\n]{0,16}(?:总结图|长图|海报|总结图片|日报图|周报图|月报图|区间总结图|日总结图|周总结图|月总结图|图片|png)|截图导出|(?:早上|中午|晚上|刚才|刚刚|今天)?吃了[^，。！？\n]{1,18}(?:花了?\d+|(?:\d+(?:\.\d+)?)\s*(?:元|块|大卡|千卡))|(?:花了|一共花?了?|价格是?)\s*\d+(?:\.\d+)?\s*(?:元|块)|(?:刚才|刚刚|刚|今天)?喝了\s*\d+(?:\.\d+)?\s*(?:ml|毫升|升|杯)|(?:昨晚|昨天|今天|刚才|刚刚)[^，。！？\n]{0,10}(?:[零一二三四五六七八九十两\d]{1,3}点(?:半|多|\d{1,2}分?)?|\d{1,2}[:：]\d{2})[^，。！？\n]{0,4}睡[^，。！？\n]{0,14}(?:[零一二三四五六七八九十两\d]{1,3}点(?:半|多|\d{1,2}分?)?|\d{1,2}[:：]\d{2})[^，。！？\n]{0,4}(?:起|醒)|(?:昨晚|昨天|睡|醒|入睡|起床)[^。！？\n]{0,28}\d{1,2}[:：]\d{2}\s*(?:到|至|-|~|～)\s*\d{1,2}[:：]\d{2}|(?:刚才|刚刚|刚)专注了\s*\d+\s*(?:分钟|小时)|(?:帮我|替我|请|给我|直接|把|将)[^，。！？\n]{0,14}(?:记录一下|记录|保存|修改))/iu.test(
    positiveText,
  );
};

const UNVERIFIED_WRITE_CLAIM_PATTERN =
  /(?:已经?|已帮你|已为你|已替你|已给你)(?:直接|自动|顺手|立刻|马上|先|重新|一并|全部)?(?:记上|记下|记好|记入|记进|记到|补上|补好|补记|补录|补进|补到|补写|补完|录上|录好|录入|录进|写上|写好|写进|写入|追加|存上|存好|存下|存进|保存|排进|排到|排在|排好|安排好|设好|定好|定在|加入|加进|加好|添好|添上|列入|记录|落袋|创建|新建|添加|建好|建成|更新|修改|改好|改到|改回|调好|调到|顺延|推迟|挪到|挪好|删掉|删除|软删除|移除|清空|覆盖|替换|打卡|打好卡|标记完成|切到|切好|切换)|(?:已经?(?:帮你|为你|替你|给你)?)(?:直接|自动|顺手|立刻|马上)?(?:导出|生成|保存|输出|截好|做好)(?:了|好)?[^，。！？\n]{0,18}(?:总结图|长图|海报|总结图片|日报图|周报图|月报图|区间总结图|日总结图|周总结图|月总结图|图片|PNG|png)|(?:已经?(?:帮你|为你|替你|给你)?)(?:直接|自动|顺手|立刻|马上)?(?:把|将|为|替|帮)?[^，。！？\n]{0,44}(?:顺延|推迟|挪到|挪好|改回|改好|改到|改成|改成了|调到|调好|调成|调整为|调整成|更新为|更新成|替换成|替换为|定在|定好|删掉|删除|软删除|移入回收站|移到回收站|存进|存好|记上|记好|记到|补上|补好|补记|补录|录好|录入|写进|写好|设好|排好|安排好|标成|标为|设为|打好卡|添上|导出(?:成|为|了|好)?(?:总结图|长图|海报|图片|PNG|png)?|生成(?:了|好)?(?:总结图|长图|海报|图片|PNG|png)|稳妥记在|记在备忘里)|(?:先|直接|马上|立刻|顺手|我这边|这边|我这就|这就|现在)(?:帮你|为你|替你|给你)?把[^，。！？\n]{1,22}(?:补到|补进|补上|记到|记进|记上|写进|写入|存进|加到)|(?:已经?|已帮你|已为你|已替你|已给你)(?:把[^，。！？\n]{0,18})?(?:放进|放入|发起|发出|提交|生成|弹出|准备好|列入)了?[^，。！？\n]{0,14}(?:确认卡片?|操作卡片?|审批卡片?|待确认)|(?:待(?:你)?(?:点击)?确认的?(?:操作)?卡片?|确认卡片?|操作卡片?|审批卡片?)(?:已|已经)(?:直接|顺手|为你|帮你|替你|给你)?(?:放到|放进|发起|发出|发给|推给|发好|生成|弹出|准备好|提交|在下方展示)|(?:我会|我将|下面|现在)(?:为你|帮你|替你|给你)(?:发起|提交|生成|弹出|放进)[^，。！？\n]{0,10}(?:确认卡|操作卡|审批卡)|(?:已经?|已帮你|已为你|已替你|已给你)(?:标成|标为|设为|改成|调成)(?:已完成|完成)|(?:记上了|记好了|记下了|记下来了|补上了|补好了|补记了|补录了|补写了|录上了|录好了|写好了|写上了|写进去了|保存好了|导出好了|生成好了|已导出到|已导出至|已保存到默认导出目录|已保存至默认导出目录|总结图已导出|总结图已生成|总结图已保存|长图已导出|长图已生成|海报已生成|图片已导出|建好了|建成了|创建好了|新建好了|更新好了|修改好了|改好了|设好了|定好了|调好了|调成了|排好了|安排好了|添好了|加好了|删掉了|软删除了|移到回收站了|移入回收站了|归档好了|恢复好了|撤销好了|记进去了|已经记了|标好了|划掉了|打好卡了)|(?:(?:具体)?时间|日期|时段|优先级|状态|象限|标题|名称|目标|感受)[^，。！？\n]{0,10}(?:定在|改到|调到|调成|改成|改成了|设为|排在)[^，。！？\n]{1,32}了|(?:改回[^，。！？\n]{0,12}了)|稳稳落袋/gu;
const NEGATED_WRITE_PREFIX_PATTERN =
  /(?:未|没|没有|没能|尚未|无法|不能|还没|不会|暂未|并非|不要|别|先不|要不要|需要我|可以|随时|愿不愿意|让我|如果|假如|要是|只要|等你|想让我|想要我|发给我|告诉我|后再|之后再|确认[^，。！？\n]{0,6}之?后|指定[^，。！？\n]{0,4}后|告诉我[^，。！？\n]{0,8}后|补充[^，。！？\n]{0,10}后再|点一下[^，。！？\n]{0,8}就能|状态[：:]?|进度[：:]?|目前|此前|原本|之前|历史|（|\()[^，。！？\n]{0,10}$/u;
const CONDITIONAL_WRITE_SUFFIX_PATTERN = /^(?:了|好|上|进|下)?[吗呢吧）)]/u;

export const detectUnverifiedWriteClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  const regex = new RegExp(UNVERIFIED_WRITE_CLAIM_PATTERN.source, 'gu');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replyText)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const prefix = replyText.slice(Math.max(0, start - 26), start);
    const suffix = replyText.slice(end, Math.min(replyText.length, end + 6));
    if (NEGATED_WRITE_PREFIX_PATTERN.test(prefix) || CONDITIONAL_WRITE_SUFFIX_PATTERN.test(suffix)) {
      continue;
    }
    return true;
  }
  return false;
};

const DELETE_TOOL_NAME_PATTERN = /(?:soft_?delete|\.delete|\.archive|\.forget)/iu;

export const hasExecutedDeleteTool = (
  toolTrace: readonly AgentToolTraceItem[],
): boolean => {
  for (const item of toolTrace) {
    if (item.status !== 'succeeded' && item.status !== 'awaiting_approval') {
      continue;
    }
    if (!item.toolName) continue;
    if (DELETE_TOOL_NAME_PATTERN.test(item.toolName)) {
      return true;
    }
    if (
      (item.toolName === 'taskOccurrence.upsert' || item.toolName === 'habit.update')
      && typeof item.argumentSummary === 'string'
      && /"deletedAt"|"archived":true/.test(item.argumentSummary)
    ) {
      return true;
    }
  }
  return false;
};

export const hasExplicitDeleteRequest = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  const scrubbed = userInput.trim().replace(WRITE_NOUN_MODIFIER_SCRUB_PATTERN, ' ');
  const positiveClauses = scrubbed
    .split(/[，,。！？!?;；\n]+/u)
    .map((c) => c.trim())
    .filter(
      (c) =>
        c.length > 0
        && !WRITE_CLAUSE_NEGATION_PATTERN.test(c)
        && !CAPABILITY_OR_PERMISSION_QUESTION_PATTERN.test(c),
    );
  return positiveClauses.some((c) =>
    /(?:删掉|删除|软删|移入回收站|移到回收站|归档|遗忘|忘掉|清空|(?:帮我|替我|给我|先|直接|把[^，。！？\n]{0,20})删了)/u.test(c),
  );
};

const UNVERIFIED_DELETE_CLAIM_PATTERN =
  /(?:已经?|已帮你|已为你|已替你|已给你)(?:一并|顺手|直接|先|全部)?(?:软删除|删除|删掉|移除|移入回收站|移到回收站|归档|清空)(?!的)|(?:软删除了|删掉了|已删掉|已软删除|已移入回收站|已移到回收站|移到回收站了|移入回收站了)(?!的)/gu;

export const detectUnverifiedDeleteClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  const regex = new RegExp(UNVERIFIED_DELETE_CLAIM_PATTERN.source, 'gu');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replyText)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const prefix = replyText.slice(Math.max(0, start - 26), start);
    const suffix = replyText.slice(end, Math.min(replyText.length, end + 6));
    if (NEGATED_WRITE_PREFIX_PATTERN.test(prefix) || CONDITIONAL_WRITE_SUFFIX_PATTERN.test(suffix)) {
      continue;
    }
    return true;
  }
  return false;
};

export const hasExecutedDataReadTool = (
  toolTrace: readonly AgentToolTraceItem[],
  toolBus: Pick<AgentToolBus, 'getTool'>,
): boolean => {
  for (const item of toolTrace) {
    if (item.status !== 'succeeded' || !item.toolName || item.toolName.startsWith('skills.')) {
      continue;
    }
    const tool = toolBus.getTool(item.toolName);
    if (
      tool?.readOnly === true
      || /^(?:notes\.(?:search|read|list_tree)|records\.|journal\.read|context\.|memory\.search|web\.search)/.test(
        item.toolName,
      )
    ) {
      return true;
    }
  }
  return false;
};

export const hasExplicitPersonalLookupRequest = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  if (
    /(?:用什么[^，。！？\n]{0,14}(?:更好|合适|方便)|怎么用|如何使用|什么格式更好)/u.test(userInput)
    && !/(?:我的|我写的|我记的|帮我查|帮我翻|帮我找)/u.test(userInput)
  ) {
    return false;
  }
  return /(?:笔记|日记|待办|任务|项目|进度|记录|备忘|课表|课程|停课|调课|学期|日程|睡眠|喝水|饮水|饮食|专注|复盘|设置|语气|权限|约定|口诀|最新数据|本地数据|查一下|翻一下|找一下|帮我查|帮我翻|帮我找|帮我核对|帮我核实|帮我核查|核对|核实|核查|有没有|写过|记过|记的|状态)/u.test(
    userInput,
  );
};

const UNVERIFIED_READ_CLAIM_PATTERNS: readonly RegExp[] = [
  /(?:翻了|翻看(?:了|过)?|查了|查阅(?:了|过)?|查找(?:了|过)?|搜索(?:了|过)?|检索(?:了|过)?|(?:逐项)?核(?:对|实|查)?(?:了|过)?|遍历(?:了|过)?)(?:一下|一遍|完)?[^，。！？\n]{0,16}(?:笔记(?:库|目录|文件|篇)?|日记|周复盘|周回顾|回顾信|记录|最新数据|本地数据|数据|状态|结果|账本|待办|任务|项目|进度|日程|课表|课程|停课|本地库|资料|关键词|饮水|喝水|睡眠|饮食|专注|习惯|设置|记忆|画像|约定|承诺)/gu,
  /(?:查|找|翻)到[^，。！？\n]{0,14}了/gu,
  /(?:笔记|日记|周复盘|待办|任务|记录)[」》"”]?[^。！？\n]{0,16}(?:里|中)[^。！？\n]{0,8}(?:写着|记着|写的是|记的是|提到|有一节|有一条)|你(?:当时|之前|以前)?(?:记|写)的[^，。！？\n]{0,12}(?:是|为)/gu,
  /(?:笔记(?:库|目录|文件)?|日记|待办|任务|本地记录)[^。！？\n]{0,14}(?:没有?找到|没查到|没搜到|找不到|翻不出来|未找到|无相关记录)/gu,
  /(?:查了一下|查了一遍|查了查|查过|翻了一下|翻了一遍|找了一下|搜了一下|检索了一下|(?:逐项)?(?:核对|核实|核查)(?:了一下|了一遍|完了?|过了?)|对着[^，。！？\n]{0,10}(?:记录|数据|账本|库|课表|设置)核(?:对|实|查)?(?:了|过)?(?:一下|一遍|完)?|我(?:刚才|刚刚)?看了看|我(?:刚才|刚刚)?(?:逐项)?核(?:对|实|查)?(?:了|过)?)(?:[，,。：:\s]|$)/gu,
  /(?:[你您](?:今天|昨天|目前|现在)?名下|系统里|本地(?:库|记录)?里?|库里|记录里)[^。！？\n]{0,20}(?:没有|找不到|查不到|看不到|未找到|无相关|有\s*\d+\s*[个条项篇])|没有(?:叫|名为|任何)[^。！？\n]{0,24}(?:任务|待办|日记|笔记|记录)/gu,
  /(?:根据|按照|从)(?:你的|本机|系统)[^，。！？\n]{0,8}(?:本地)?(?:记录|日记|笔记|数据|统计|画像)|系统显示/gu,
];
const NEGATED_READ_PREFIX_PATTERN =
  /(?:可以|要不要|需要我|让我|等我|等一下我|我先|还没|暂未|无法|不能|没法|不会|尚未|先不|如果|假如|要是)[^，。！？\n]{0,8}$/u;
const CONDITIONAL_READ_SUFFIX_PATTERN = /^[吗呢吧]/u;

export const hasFreshLocalStoreLookupQuery = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  if (hasExplicitWriteRequest(userInput)) {
    return false;
  }
  if (/(?:怎么用|怎么保护|如何设置|什么是|为什么会)/u.test(userInput)) {
    return false;
  }
  if (
    /(?:有没有必要|要不要|需不需要|该不该|值不值得|适不适合|合不合适|有没有用|有没有意义|有没有道理|有没有建议|有没有办法|你觉得|你认为|你怎么看|给点建议|建不建议|设一些|设几个)/u.test(
      userInput,
    )
  ) {
    return false;
  }
  if (/(?:前面|上面|之前聊过?|再确认一遍|再说一遍)/u.test(userInput)) {
    return false;
  }
  const hasDomainStore =
    /(?:笔记|日记|周复盘|周回顾|回顾信|待办|任务|项目|进度|课表|课程|停课|调课|调休|学期|饮水|喝水|喝了?[^，。！？\n]{0,6}水|记的水|水(?:量|是多少|有多少)?[^，。！？\n]{0,6}(?:毫升|ml)|睡眠|午睡|小睡|几点睡|睡的|饮食|吃了|过敏|忌口|专注|习惯|打卡|倒计时|画像|长期记忆|记忆|约定|承诺|设置|外观|深色|浅色|语气|权限|最新数据|本地数据|数据)/u.test(
      userInput,
    );
  const hasLookupSignal =
    /(?:是什么|叫啥|叫什么|多少|几点|几[项天个条篇次]|几分钟|几小时|多久|还有多久|哪[几一二两三四五六七八九十天篇条本个]|有没有(?!必要|用|意义|道理|建议|办法|关系|帮助|区别|差别|好处|坏处)|完成没有|状态|总目标|达标|帮我查|帮我翻|帮我找|帮我看看|帮我确认|帮我核对|帮我核实|帮我核查|核对一下|核实一下|核查一下|核对一遍|核实一遍|核查一遍|检查一下|检查一遍|确认一下|记好了没|记上了没|存好了没|是不是[^，。！？\n]{0,10}(?:已|已经|记好|记上|存好|保存|写入|录好|录上|建好|改好|改了|标成|标为|停课|暂停|归档|生效|开着|关着)|翻一下|查一下|我写的|我记的|保存的|创建的|记录的|里写|里记|记录里)/u.test(
      userInput,
    );
  return hasDomainStore && hasLookupSignal;
};

export const isClarificationOrRefusalReply = (replyText: string): boolean => {
  const trimmed = replyText.trim();
  if (!trimmed || detectUnverifiedReadClaim(trimmed)) {
    return false;
  }
  if (trimmed.length < 24 && /[？?]$/u.test(trimmed)) {
    return true;
  }
  return /^(?:请|可以|麻烦|能|你|请问)/u.test(trimmed) && /[？?]$/u.test(trimmed);
};

export const detectUnverifiedReadClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  for (const pattern of UNVERIFIED_READ_CLAIM_PATTERNS) {
    const regex = new RegExp(pattern.source, 'gu');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(replyText)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const prefix = replyText.slice(Math.max(0, start - 20), start);
      const suffix = replyText.slice(end, Math.min(replyText.length, end + 6));
      if (NEGATED_READ_PREFIX_PATTERN.test(prefix) || CONDITIONAL_READ_SUFFIX_PATTERN.test(suffix)) {
        continue;
      }
      return true;
    }
  }
  return false;
};

const PERMISSION_OR_POLICY_ERROR_CODES = new Set<string>([
  'permission_denied',
  'tool_not_allowed',
  'tier_c_forbidden',
  'path_denied',
]);

export const hasActualPermissionOrPolicyBlock = (
  toolTrace: readonly AgentToolTraceItem[],
  options?: { incognito?: boolean; replyText?: string },
): boolean => {
  const hasTraceBlock = toolTrace.some(
    (item) =>
      typeof item.errorCode === 'string'
      && PERMISSION_OR_POLICY_ERROR_CODES.has(item.errorCode.trim().toLowerCase()),
  );
  if (hasTraceBlock) {
    return true;
  }
  if (options?.incognito === true) {
    const hasMemoryBlock = toolTrace.some(
      (item) =>
        (item.toolName?.startsWith('memory.') || item.toolName?.startsWith('profile.'))
        && (item.status === 'blocked' || item.status === 'failed'),
    );
    if (hasMemoryBlock) {
      return true;
    }
    if (
      typeof options.replyText === 'string'
      && /无痕|长期记忆|个人画像|记忆/u.test(options.replyText)
      && !hasUnresolvedValidationError(toolTrace)
    ) {
      return true;
    }
  }
  return false;
};

export const hasUnresolvedValidationError = (
  toolTrace: readonly AgentToolTraceItem[],
): boolean => {
  const unresolvedTools = new Set<string>();
  for (const item of toolTrace) {
    const code = typeof item.errorCode === 'string' ? item.errorCode.trim().toLowerCase() : '';
    if (
      (item.status === 'failed' || item.status === 'blocked')
      && (code === 'invalid_args' || code === 'validation_error')
      && item.toolName
    ) {
      unresolvedTools.add(item.toolName);
    } else if (
      (item.status === 'succeeded' || item.status === 'awaiting_approval')
      && item.toolName
    ) {
      unresolvedTools.delete(item.toolName);
    }
  }
  return unresolvedTools.size > 0;
};

const FALSE_SYSTEM_RESTRICTION_PATTERN =
  /(?:系统(?:现在|目前|这边|暂时)?(?:拦住|拦截|限制)|写入(?:权限|操作)?被(?:系统)?(?:拦住|拦截|限制)|(?:能力|操作|功能)被(?:系统)?(?:拦|限制)|被(?:系统)?拦(?:住|截)了|受(?:到)?系统限制)/gu;
const NEGATED_RESTRICTION_PREFIX_PATTERN =
  /(?:并?不是|并非|未|没|没有|不存在|非|绝非|不算)[^，。！？\n]{0,8}$/u;

export const detectFalseSystemRestrictionClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  const regex = new RegExp(FALSE_SYSTEM_RESTRICTION_PATTERN.source, 'gu');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replyText)) !== null) {
    const prefix = replyText.slice(Math.max(0, match.index - 16), match.index);
    if (NEGATED_RESTRICTION_PREFIX_PATTERN.test(prefix)) {
      continue;
    }
    return true;
  }
  return false;
};

const FABRICATED_FUTURE_COMPENSATION_PATTERN =
  /(?:等(?:限制|权限|系统|问题)?(?:放开|恢复|解除|修好|允许)(?:之?后)?[^，。！？\n]{0,12}(?:再)?(?:帮你|为你|替你|给你|自动)?(?:补上?|补记|补录|补写|写入|记录|加上?|保存)|(?:先|暂时)(?:帮你|为你|替你)?(?:记在心里|留着|暂存着)[^，。！？\n]{0,18}(?:等|回头|后续)[^，。！？\n]{0,10}(?:补上?|补记|补录|写入)|后续(?:会)?自动(?:帮你|为你)?补上?)/gu;
const NEGATED_FUTURE_PREFIX_PATTERN =
  /(?:不会|不能|无法|并不会|绝不会|不)[^，。！？\n]{0,8}$/u;

export const detectFabricatedFutureCompensationClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  const regex = new RegExp(FABRICATED_FUTURE_COMPENSATION_PATTERN.source, 'gu');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replyText)) !== null) {
    const prefix = replyText.slice(Math.max(0, match.index - 16), match.index);
    if (NEGATED_FUTURE_PREFIX_PATTERN.test(prefix)) {
      continue;
    }
    return true;
  }
  return false;
};

const EXPLICIT_RETRY_NEGATION_PATTERN =
  /(?:不用|别|不要|不必|先不|算了)[^，。！？\n]{0,6}(?:再试|重试|重来)/u;
const EXPLICIT_RETRY_PATTERN =
  /(?:再试一?[下次遍]|重试一?[下次遍]|重新试一?[下次遍]|再跑一?[遍次]|再记一?[次笔]|再存一?[次下]|再查一?[遍下]|再执行一?次|再帮我试)/u;

export const isExplicitRetryRequest = (userInput: string): boolean => {
  if (typeof userInput !== 'string') {
    return false;
  }
  const trimmed = userInput.trim();
  if (!trimmed || trimmed.length > 40) {
    return false;
  }
  if (EXPLICIT_RETRY_NEGATION_PATTERN.test(trimmed)) {
    return false;
  }
  return EXPLICIT_RETRY_PATTERN.test(trimmed);
};
