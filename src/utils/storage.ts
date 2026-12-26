/**
 * 安全读取 localStorage，拦截环境禁用存储时的 SecurityError 等异常。
 */
export const safeLocalStorageGetItem = (key: string): string | null => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage.getItem(key);
  } catch (error) {
    console.warn(`[storage] Failed to get localStorage key "${key}":`, error);
    return null;
  }
};

/**
 * 安全写入 localStorage，拦截 QuotaExceededError / SecurityError 等异常。
 * 返回 true 表示写入成功，false 表示写入失败。
 */
export const safeLocalStorageSetItem = (key: string, value: string): boolean => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false;
    }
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
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false;
    }
    window.localStorage.removeItem(key);
    return true;
  } catch (error) {
    console.warn(`[storage] Failed to remove localStorage key "${key}":`, error);
    return false;
  }
};

/**
 * 安全读取 sessionStorage，拦截环境禁用存储时的 SecurityError 等异常。
 */
export const safeSessionStorageGetItem = (key: string): string | null => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return null;
    }
    return window.sessionStorage.getItem(key);
  } catch (error) {
    console.warn(`[storage] Failed to get sessionStorage key "${key}":`, error);
    return null;
  }
};

/**
 * 安全写入 sessionStorage，拦截 QuotaExceededError / SecurityError 等异常。
 * 返回 true 表示写入成功，false 表示写入失败。
 */
export const safeSessionStorageSetItem = (key: string, value: string): boolean => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return false;
    }
    window.sessionStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn(`[storage] Failed to set sessionStorage key "${key}":`, error);
    return false;
  }
};

/**
 * 安全移除 sessionStorage 键，拦截环境禁用存储时的异常。
 */
export const safeSessionStorageRemoveItem = (key: string): boolean => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return false;
    }
    window.sessionStorage.removeItem(key);
    return true;
  } catch (error) {
    console.warn(`[storage] Failed to remove sessionStorage key "${key}":`, error);
    return false;
  }
};
