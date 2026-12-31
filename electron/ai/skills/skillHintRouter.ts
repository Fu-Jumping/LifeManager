import type { AgentEmotionLevel } from '../../../src/types/aiAgent';
import { truncateUtf16Safe } from '../../../src/shared/textTruncate';
import { hasExplicitWriteRequest } from '../agent/agentLoop';
import { escapeMemoryPromptControlTags } from '../memory/promptControlTags';
import type { SkillCatalog } from './skillTypes';

export interface SuggestSkillsInput {
  input: string;
  emotionLevel: AgentEmotionLevel;
  catalog: SkillCatalog;
}

const OVERLAY_EMOTION_SKILL = 'emotional-support';
const SAVE_TO_NOTE_PREFIX_PATTERN =
  /^请将以下内容整理(?:为\s*Markdown\s*笔记|并存成一篇本地笔记)/u;

/**
 * 极简、非侵入式技能路由提示器：
 * - `crisis`：零技能、零工具安全陪伴；
 * - 显式「存为笔记」UI 前缀：定向引导 `notes-knowledge-curator`；
 * - `distressed` 且无明确写入/记事诉求（复用 `agentLoop.hasExplicitWriteRequest` 单一真源）：激活只读 `emotional-support` 情绪守护；
 * - 其他常规轮次返回 `[]`，由大模型基于精简 Level 1 技能目录（6 套）自主判断按需加载。
 */
export const suggestSkillsForTurn = ({
  input,
  emotionLevel,
  catalog,
}: SuggestSkillsInput): string[] => {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) {
    return [];
  }

  if (emotionLevel === 'crisis') {
    return [];
  }

  if (SAVE_TO_NOTE_PREFIX_PATTERN.test(text)) {
    return catalog.byName.has('notes-knowledge-curator') ? ['notes-knowledge-curator'] : [];
  }

  if (emotionLevel === 'distressed') {
    if (hasExplicitWriteRequest(text)) {
      return [];
    }
    return catalog.byName.has(OVERLAY_EMOTION_SKILL) ? [OVERLAY_EMOTION_SKILL] : [];
  }

  return [];
};

/**
 * 格式化紧邻用户最新输入的技能加载提示，仅作尾部动态注入以激活按需读取技能规程。
 */
export const formatSkillRoutingTailHint = (skillNames: readonly string[]): string => {
  if (!Array.isArray(skillNames) || skillNames.length === 0) {
    return '';
  }

  const quoted = skillNames.map((name) => `\`${name}\``).join('、');
  const calls = skillNames
    .map((name) => `\`skills.load({ name: "${name}" })\``)
    .join(' 和 ');

  return [
    '[技能路由提示]',
    `本轮需求匹配内置技能 ${quoted}。请在调用其他业务工具或输出正文之前，第一步先调用 ${calls} 读取完整执行规程并遵守其中的工作流程与安全约束，严禁跳过。`,
  ].join('\n');
};

export interface FormatExplicitSkillTailContextParams {
  skillName: string;
  skillTitle: string;
  modeLabel?: string;
  body: string;
  references: readonly string[];
  hasUserSupplement: boolean;
  readOnlyMode: boolean;
}

/**
 * 格式化用户显式选中快捷模式时的用户轮次尾部块（严禁修改静态 systemPrompt）。
 * 显式预加载并激活技能正文，明确用户补充内容优先级与只读模式边界。
 */
export const formatExplicitSkillTailContext = ({
  skillName,
  skillTitle,
  modeLabel,
  body,
  references,
  hasUserSupplement,
  readOnlyMode,
}: FormatExplicitSkillTailContextParams): string => {
  const sanitizeModeText = (raw: string | undefined, maxLen = 80): string => {
    if (typeof raw !== 'string') return '';
    const singleLine = raw.replace(/[\r\n]+/g, ' ').trim();
    return singleLine ? escapeMemoryPromptControlTags(truncateUtf16Safe(singleLine, maxLen, '')) : '';
  };
  const safeSkillTitle = sanitizeModeText(skillTitle, 80) || skillName;
  const displayMode = sanitizeModeText(modeLabel, 80) || safeSkillTitle;
  const refHint = references.length > 0
    ? `如需读取该模式配套参考模板，可调用 \`skills.read_reference({ skillName: "${skillName}", fileName })\`（可用：${references.join(', ')}）。`
    : '本模式无额外参考模板。';
  const lines = [
    '[用户显式选择的快捷模式]',
    `- 模式名称：${displayMode}（对应已预激活技能 \`${skillName}\`，标题：${safeSkillTitle}）`,
    `- 预激活状态：该技能规程与权限边界已在当前回合正式生效，本轮无需再重复调用 \`skills.load({ name: "${skillName}" })\`。${refHint}`,
  ];

  if (hasUserSupplement) {
    lines.push(
      '- 【补充内容优先原则】：用户在当前模式中补充了具体要求。用户补充的时间区间、关注主题、排除维度、目标对象或约束条件优先于技能默认范围与默认维度；严禁机械套用默认模板或硬提用户要求排除的内容。',
    );
    if (readOnlyMode) {
      lines.push(
        '- 【只读边界提示】：若用户补充内容顺带要求创建、修改、删除记录或联网搜索，请先高质量完成相关本地记录的只读回看与梳理，并在回复末尾用一句自然中文温和提示：当前处于只读不联网的本地回看模式，本轮没有改动你的记录也没有联网；该模式仅对本轮生效，下一句回到普通聊天直接告诉我即可执行。',
      );
    }
  } else {
    lines.push(
      '- 【默认启动说明】：用户未额外补充条件，直接按该模式默认方式启动；请严格按照下方规程的标准流程与默认时间范围完成处理。',
    );
  }

  if (readOnlyMode) {
    lines.push(
      '- 【权限约束】：当前模式严格只读且不联网，所有写入类与联网类工具已在运行期被当前模式主动禁用；严禁声称已修改数据或已联网查询。若用户要求联网查询，请明确说明是当前「本地回看」模式主动限制不联网（与联网开关是否打开无关），绝不要误导用户说「联网搜索未开启」。',
    );
  } else {
    lines.push(
      '- 【权限边界】：当前模式支持正常调用本轮已挂载的只读与写入工具（不受前序只读回看轮次限制）；明确可落库项请立即调用对应工具写入，严禁口头宣称“已建好”或误判为无写入权限。',
    );
  }

  const trimmedBody = body.trim();
  if (trimmedBody) {
    lines.push('', `[已加载技能规程：${skillName}]`, trimmedBody);
  }

  return lines.join('\n');
};
