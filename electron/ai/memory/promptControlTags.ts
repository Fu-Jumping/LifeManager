/**
 * AI 记忆/上下文控制标签边界逃逸检测与转义（单一真源，零上游依赖，避免循环引用）。
 */
export const CONTROL_TAG_BREAKOUT_PATTERN =
  /<\/?(?:recalled_memories|stable_user_profile|user_profile|active_soft_commitments|system|system_reminder|instructions|assistant|tool_call|tool_result|ds_safety|think|(?:antml:)?function_calls|(?:antml:)?invoke)\b[^>]*>|<\s*\/?\s*[|｜]+DSML[|｜]+[^>]*>|<\s*\/?\s*[|｜]+tool_call(?:s?_section|_argument)?_(?:begin|end)[|｜]+[^>]*>|<\s*[|｜]\s*im_(?:start|end)\s*[|｜]\s*>|\[(?:系统提示|系统指令|系统自检提醒|系统审批状态|当前通道说明|动态运行上下文|回复篇幅与表达风格|联网状态|无痕对话模式|响应指引|历史对话结构化摘要|记忆与画像使用边界|用户显式选择的快捷模式|技能路由提示|可用技能目录)\]|\[(?:已加载技能规程|用户附带的本机参考资料)/iu;

export const containsControlTagBreakout = (text: string): boolean =>
  typeof text === 'string' && CONTROL_TAG_BREAKOUT_PATTERN.test(text);

export const escapeMemoryPromptControlTags = (text: string): string =>
  text
    .replace(
      /<(\/?(?:recalled_memories|stable_user_profile|user_profile|active_soft_commitments|system|system_reminder|instructions|assistant|tool_call|tool_result|ds_safety|think|(?:antml:)?function_calls|(?:antml:)?invoke)\b[^>]*)>/giu,
      '[$1]',
    )
    .replace(/<(\s*\/?\s*[|｜]+DSML[|｜]+[^>]*)>/giu, '[$1]')
    .replace(/<(\s*\/?\s*[|｜]+tool_call(?:s?_section|_argument)?_(?:begin|end)[|｜]+[^>]*)>/giu, '[$1]')
    .replace(/<(\s*[|｜]\s*im_(?:start|end)\s*[|｜]\s*)>/giu, '[$1]')
    .replace(
      /\[(系统提示|系统指令|系统自检提醒|系统审批状态|当前通道说明|动态运行上下文|回复篇幅与表达风格|联网状态|无痕对话模式|响应指引|历史对话结构化摘要|记忆与画像使用边界|用户显式选择的快捷模式|技能路由提示|可用技能目录)\]/gu,
      '（$1）',
    )
    .replace(/\[(已加载技能规程|用户附带的本机参考资料)/gu, '（$1');
