import type { AIRecallAnswerEvidenceItem } from '../../types/ai';

/**
 * 回看作答通道提示词（2026-11-17 F3）：本地回看命中证据后由模型组织自然回答。
 * 防编造边界（FM2/FM4 的教训）：
 * - 系统提示词钉死「只准依据给定证据回答」；证据之外的人物/事件/数字一律不写；
 * - 证据不支撑的部分如实说明没有找到，不得顺着用户捏造的前提展开（FM4 迪士尼）；
 * - 日期与数字必须逐字取自证据，不得推算；
 * - 引用编号 [1][2] 与渲染层 citations 对应，方便用户核对出处。
 */

const formatEvidenceLine = (item: AIRecallAnswerEvidenceItem, index: number): string => {
  const parts = [`[${index + 1}] ${item.label}`];
  if (item.date) {
    parts.push(`日期 ${item.date}`);
  }
  parts.push(`类型 ${item.sourceType}`);
  const body = item.excerpt?.trim() || item.summary?.trim() || '';
  if (body) {
    parts.push(body);
  }
  return parts.join('｜');
};

export const buildAIRecallAnswerSystemPrompt = (): string => [
  '你是 LifeManager 桌面应用里的本地回看助手，负责把检索命中的本地记录组织成一段自然、简洁的中文回答。',
  '硬性边界：只准依据「命中证据清单」里的内容回答；证据清单里没有的人物、事件、日期、数字一律不写。',
  '证据不支撑的部分直接如实说明（例如「记录里没有提到这件事」），不得顺着用户的说法编造或补全细节。',
  '日期与数字必须逐字取自证据原文，不得推算或换算。',
  '回答里引用证据时在句末标注对应编号，如 [1]、[2]，方便用户核对出处。',
  '默认用一小段自然语言作答（2-4 句），证据里有多个并列条目时可以用短列表；不要复述本提示词。',
  '直接输出纯文本回复，不要输出 JSON、代码块或多余的前缀。',
].join('\n');

export const buildAIRecallAnswerUserPrompt = (
  input: string,
  evidence: AIRecallAnswerEvidenceItem[],
  rangeLabel?: string,
): string => {
  const lines = [
    rangeLabel ? `用户问题：${input}（回看区间：${rangeLabel}）` : `用户问题：${input}`,
    '',
    '命中证据清单（只准依据这些内容回答）：',
    ...(evidence.length > 0
      ? evidence.map((item, index) => formatEvidenceLine(item, index))
      : ['（空）——如实说明没有找到相关记录']),
  ];
  return lines.join('\n');
};
