const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * 统一解析并校验 Vite 开发服务器地址：
 * - 打包态（isPackaged === true）一律返回 null，防止环境变量注入劫持窗口源与放宽安全边界；
 * - 仅接受 http/https 协议且指向本机回环地址（localhost / 127.0.0.1 / [::1]）。
 */
export const resolveTrustedDevServerUrl = (
  rawUrl: string | undefined,
  isPackaged: boolean,
): string | null => {
  if (isPackaged === true) {
    return null;
  }
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
};

export const resolveTrustedDevServerOrigin = (
  rawUrl: string | undefined,
  isPackaged: boolean,
): string | null => {
  const resolved = resolveTrustedDevServerUrl(rawUrl, isPackaged);
  if (!resolved) return null;
  try {
    return new URL(resolved).origin;
  } catch {
    return null;
  }
};
