import type { AgentEmotionLevel } from '../../../src/types/aiAgent';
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
 * 识别用户在 distressed 情绪句中是否仍包含明确的记事/改期/删除/写入请求。
 * 若有明确写入意图，则不强制锁死到只读 `emotional-support`，交由大模型结合精简技能目录自然处理。
 */
const EXPLICIT_WRITE_OR_CAPTURE_PATTERN =
  /(?:(?<![不别没无])(?:记一下|记一笔|记进|记到|记上|追加进|补记|补录|写进日记|补充进日记|打卡|归档|存入笔记|存为笔记|存成(?:一篇)?(?:本地|Markdown\s*)?笔记|写入.{0,6}笔记|追加.{0,6}笔记|保存.{0,6}笔记|新建|创建|添加|建一个|建个|修改|改一下|改动|改掉|改成|改到|改期|顺延|推迟|延后|挪到|删除|删掉|删了|移除|撤销|恢复|忘掉|遗忘|标记完成|标为完成|标成已完成|开始.{0,4}专注|启动.{0,4}专注|暂停.{0,4}专注|继续.{0,4}专注|结束.{0,4}专注|停止.{0,4}专注|打开悬浮窗|关闭悬浮窗|加入.{0,4}收藏|停课|调课|拆成|拆解))/iu;

const EXPLICIT_RECORD_CAPTURE_PATTERN =
  /(?:(?:刚|刚刚|刚才|中午|早上|晚上|今天|昨晚)?(?:喝了|饮水)\s*\d+\s*(?:ml|毫升)|(?:刚|刚刚|刚才|中午|早上|晚上|今天)?吃了.{1,16}|(?:昨晚|昨天晚上|今天凌晨)\s*\d{1,2}(?:[:：]\d{2}|点半?|点)\s*睡)/iu;

const NEGATED_WRITE_PATTERN =
  /(?:不要|不用|别|不想|勿)(?:再)?(?:给我|帮我)?(?:记|写|新建|创建|列|改|删|排|存)/u;

const hasExplicitWriteOrCaptureRequest = (text: string): boolean => {
  if (EXPLICIT_RECORD_CAPTURE_PATTERN.test(text)) {
    return true;
  }
  if (!EXPLICIT_WRITE_OR_CAPTURE_PATTERN.test(text)) {
    return false;
  }
  return !NEGATED_WRITE_PATTERN.test(text);
};

/**
 * 极简、非侵入式技能路由提示器：
 * - `crisis`：零技能、零工具安全陪伴；
 * - 显式「存为笔记」UI 前缀：定向引导 `notes-knowledge-curator`；
 * - `distressed` 且无明确写入/记事诉求：激活只读 `emotional-support` 情绪守护；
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
    if (hasExplicitWriteOrCaptureRequest(text)) {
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
  const displayMode = modeLabel?.trim() || skillTitle;
  const refHint = references.length > 0
    ? `如需读取该模式配套参考模板，可调用 \`skills.read_reference({ skillName: "${skillName}", fileName })\`（可用：${references.join(', ')}）。`
    : '本模式无额外参考模板。';
  const lines = [
    '[用户显式选择的快捷模式]',
    `- 模式名称：${displayMode}（对应已预激活技能 \`${skillName}\`，标题：${skillTitle}）`,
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
  }

  const trimmedBody = body.trim();
  if (trimmedBody) {
    lines.push('', `[已加载技能规程：${skillName}]`, trimmedBody);
  }

  return lines.join('\n');
};
