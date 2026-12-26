/**
 * 安全的跨环境文本复制：优先调用 Clipboard API，失败（如窗口失焦/权限被拒）时
 * 回退到 document.execCommand('copy') 并核对返回值，保证 textarea 总会移除。
 */
export async function copyTextSafely(text: string): Promise<void> {
  let clipboardError: unknown = null;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      clipboardError = error;
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    const previousActiveElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, text.length);
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (execError) {
        if (!clipboardError) {
          clipboardError = execError;
        }
      }
      if (ok) {
        return;
      }
    } finally {
      document.body.removeChild(textarea);
      try {
        previousActiveElement?.focus?.({ preventScroll: true });
      } catch {
        // Ignore focus restoration errors.
      }
    }
  }

  if (clipboardError instanceof Error) {
    throw clipboardError;
  }
  throw new Error('自动复制失败，请手动复制');
}

export async function tryCopyTextSafely(text: string): Promise<boolean> {
  try {
    await copyTextSafely(text);
    return true;
  } catch {
    return false;
  }
}
