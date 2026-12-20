/**
 * 安全写入 localStorage，拦截 QuotaExceededError / SecurityError 等异常。
 * 返回 true 表示写入成功，false 表示写入失败。
 */
export const safeLocalStorageSetItem = (key: string, value: string): boolean => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn(`[storage] Failed to set localStorage key "${key}":`, error);
    return false;
  }
};

/**
 * 安全移除 localStorage 键，拦截环境禁用存储时的异常。
 */
export const safeLocalStorageRemoveItem = (key: string): boolean => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch (error) {
    console.warn(`[storage] Failed to remove localStorage key "${key}":`, error);
    return false;
  }
};
