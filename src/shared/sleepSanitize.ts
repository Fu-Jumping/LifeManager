/**
 * 睡眠记录文本与时长清洗共用工具（LM-069 / LM-071 / LM-077）：
 * - 不使用控制字符正则，以码点判定剔除空字符、控制字符与 Unicode 双向控制符
 * - 统一备注上限 200 字符、主睡眠时长上限 1440 分钟、入睡耗时严格小于时长
 */
export const MAX_SLEEP_MEMO_LENGTH = 200;
export const MAX_SLEEP_DURATION_MINUTES = 1440;

const isUnsafeMemoCodePoint = (code: number): boolean => (
  code <= 0x1f
  || code === 0x7f
  || code === 0x200e
  || code === 0x200f
  || (code >= 0x202a && code <= 0x202e)
  || (code >= 0x2066 && code <= 0x2069)
);

export const sanitizeSleepMemo = (
  raw: unknown,
  maxLength: number = MAX_SLEEP_MEMO_LENGTH,
): string | undefined => {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const safeChars: string[] = [];
  for (const ch of raw) {
    const code = ch.codePointAt(0);
    if (code !== undefined && !isUnsafeMemoCodePoint(code)) {
      safeChars.push(ch);
    }
  }
  const trimmed = safeChars.join('').trim();
  if (!trimmed) {
    return undefined;
  }
  const codePoints = Array.from(trimmed);
  if (codePoints.length <= maxLength) {
    return trimmed;
  }
  return codePoints.slice(0, maxLength).join('').trimEnd() || undefined;
};

export const sanitizeSleepDurationMinutes = (
  raw: unknown,
): number => {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return 0;
  }
  return Math.min(MAX_SLEEP_DURATION_MINUTES, Math.round(raw));
};

export const sanitizeSleepLatencyForDuration = (
  raw: unknown,
  duration: number,
): number | undefined => {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return undefined;
  }
  const floored = Math.max(0, Math.min(MAX_SLEEP_DURATION_MINUTES - 1, Math.round(raw)));
  if (Number.isFinite(duration) && duration > 0 && floored >= duration) {
    return Math.max(0, Math.round(duration) - 1);
  }
  return floored;
};

export const sanitizeScale1To5Int = (raw: unknown): 1 | 2 | 3 | 4 | 5 | undefined => {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return undefined;
  }
  if (raw < 1 || raw > 5) {
    return undefined;
  }
  return raw as 1 | 2 | 3 | 4 | 5;
};
