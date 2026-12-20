/**
 * 按 UTF-16 代码单元安全截断字符串，避免拆散 Emoji 等代理对产生孤立半字符（\uFFFD / HTTP 400）。
 */
export const truncateUtf16Safe = (
  text: string,
  maxUnits: number,
  suffix = '',
): string => {
  if (typeof text !== 'string' || !text) {
    return '';
  }
  const limit = Number.isFinite(maxUnits) ? Math.max(0, Math.floor(maxUnits)) : 0;
  if (text.length <= limit) {
    return text;
  }
  let cut = limit;
  if (cut > 0) {
    const lastCode = text.charCodeAt(cut - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      cut -= 1;
    }
  }
  return `${text.slice(0, cut)}${suffix}`;
};
