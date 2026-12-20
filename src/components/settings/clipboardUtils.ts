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
      const ok = document.execCommand('copy');
      if (ok) {
        return;
      }
    } finally {
      document.body.removeChild(textarea);
    }
  }

  if (clipboardError instanceof Error) {
    throw clipboardError;
  }
  throw new Error('自动复制失败，请手动复制上方配置');
}
