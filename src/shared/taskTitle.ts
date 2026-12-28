/**
 * 任务标题统一清洗规则（LM-059）：
 * - 剔除空字符、控制字符（\x00-\x1F、\x7F）以及 Unicode 双向控制符（\u202A-\u202E、\u2066-\u2069、\u200E、\u200F）
 * - 保留完整 UTF-16 代理对，按码点安全截断到上限长度
 */
export const MAX_TASK_TITLE_LENGTH = 200;

const isUnsafeTitleCodePoint = (code: number): boolean => (
  code <= 0x1f
  || code === 0x7f
  || code === 0x200e
  || code === 0x200f
  || (code >= 0x202a && code <= 0x202e)
  || (code >= 0x2066 && code <= 0x2069)
);

export const sanitizeTaskTitle = (
  rawTitle: string,
  maxLength: number = MAX_TASK_TITLE_LENGTH,
): string => {
  if (typeof rawTitle !== 'string') {
    return '';
  }
  const safeCodePoints: string[] = [];
  for (const ch of rawTitle) {
    const code = ch.codePointAt(0);
    if (code !== undefined && !isUnsafeTitleCodePoint(code)) {
      safeCodePoints.push(ch);
    }
  }
  const stripped = safeCodePoints.join('').trim();
  if (!stripped) {
    return '';
  }
  const trimmedCodePoints = Array.from(stripped);
  if (trimmedCodePoints.length <= maxLength) {
    return stripped;
  }
  return trimmedCodePoints.slice(0, maxLength).join('').trimEnd();
};
