/**
 * 将 ISO 时间戳格式化为便于阅读的本地 `YYYY-MM-DD HH:mm`；无法解析时原样返回。
 */
export function formatReadableTimestamp(raw: string): string {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return raw;
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
