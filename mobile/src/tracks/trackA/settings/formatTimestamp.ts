/**
 * 将 ISO 时间戳格式化为便于阅读的本地 `YYYY-MM-DD HH:mm`；无法解析时原样返回。
 */
export function formatReadableTimestamp(raw: string): string {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed)) {
    return raw;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return raw;
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
