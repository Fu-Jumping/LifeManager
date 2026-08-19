const BOOT_SPLASH_RELEASE_MS = 250;

export const releaseBootSplash = (): void => {
  if (typeof document === 'undefined') return;

  const bootSplash = document.getElementById('lm-boot-splash');
  if (!bootSplash) return;

  bootSplash.classList.add('lm-boot-splash--hiding');
  window.setTimeout(() => {
    bootSplash.remove();
  }, BOOT_SPLASH_RELEASE_MS);
};
