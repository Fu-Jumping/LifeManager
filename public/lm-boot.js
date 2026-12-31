(() => {
  const params = new URLSearchParams(window.location.search);
  const isNotesExportView = params.get('notes-export') === '1';
  const isSummaryExportView = params.get('summary-export') === '1';
  const isFocusFloatingView = params.get('focusFloating') === '1';
  const isFocusLockOverlayView = params.get('focusLockOverlay') === '1';
  const isStandaloneRendererEntry =
    isNotesExportView || isSummaryExportView || isFocusFloatingView || isFocusLockOverlayView;

  const applySnapshot = (snapshot) => {
    if (!snapshot) return;
    const colorMode = snapshot.colorMode || (snapshot.colorScheme === 'dark' ? 'dark' : 'light');
    const root = document.documentElement;
    const themeAttr = snapshot.theme || (colorMode === 'dark' ? 'dark' : '');
    if (themeAttr) {
      root.setAttribute('data-theme', themeAttr);
    }
    root.setAttribute('data-color-mode', colorMode);
    root.classList.toggle('lm-focus-floating-dark', isFocusFloatingView && colorMode === 'dark');
    if (snapshot.backgroundColor) {
      root.style.backgroundColor = snapshot.backgroundColor;
    }
    root.style.colorScheme = snapshot.colorScheme || colorMode;

    const applyBodyTheme = (isDeferred) => {
      if (!document.body) return;
      if (isDeferred && document.body.hasAttribute('data-color-mode')) return;
      const liveColorMode = root.getAttribute('data-color-mode') || colorMode;
      const liveTheme = root.getAttribute('data-theme') || themeAttr;
      if (liveTheme) {
        document.body.setAttribute('data-theme', liveTheme);
      }
      document.body.setAttribute('data-color-mode', liveColorMode);
      document.body.classList.toggle('lm-focus-floating-dark', isFocusFloatingView && liveColorMode === 'dark');
      const sameColorMode = liveColorMode === colorMode;
      const liveBackground = root.style.backgroundColor || (sameColorMode ? snapshot.backgroundColor : '');
      if (liveBackground) {
        document.body.style.backgroundColor = liveBackground;
      }
      document.body.style.colorScheme = root.style.colorScheme || (sameColorMode ? snapshot.colorScheme : '') || liveColorMode;
    };

    if (document.body) {
      applyBodyTheme(false);
    } else {
      document.addEventListener('DOMContentLoaded', () => applyBodyTheme(true), { once: true });
    }
  };

  const resolveFocusFloatingFallbackSnapshot = () => {
    const parseCandidate = (raw) => {
      if (!raw) return null;
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed === 'dark' || trimmed === 'light') {
          return {
            theme: trimmed === 'dark' ? 'dark' : 'emerald',
            colorMode: trimmed,
            colorScheme: trimmed,
            backgroundColor: trimmed === 'dark' ? '#161513' : '#FBF9F6',
          };
        }
        if (trimmed.startsWith('{')) {
          try {
            return parseCandidate(JSON.parse(trimmed));
          } catch {
            return null;
          }
        }
        return null;
      }
      if (typeof raw === 'object') {
        const mode = raw.colorMode || raw.colorScheme || (raw.theme === 'dark' ? 'dark' : undefined);
        if (mode === 'dark' || mode === 'light') {
          return {
            theme: typeof raw.theme === 'string' && raw.theme ? raw.theme : (mode === 'dark' ? 'dark' : 'emerald'),
            colorMode: mode,
            colorScheme: mode,
            backgroundColor: raw.backgroundColor || (mode === 'dark' ? '#161513' : '#FBF9F6'),
          };
        }
      }
      return null;
    };

    const winTheme = parseCandidate(window.focusFloatingTheme);
    if (winTheme) return winTheme;

    const paramColorMode = params.get('colorMode');
    const paramTheme = params.get('theme');
    if (paramColorMode === 'dark' || paramColorMode === 'light' || paramTheme === 'dark') {
      const mode = paramColorMode === 'dark' || paramTheme === 'dark' ? 'dark' : 'light';
      return {
        theme: paramTheme || (mode === 'dark' ? 'dark' : 'emerald'),
        colorMode: mode,
        colorScheme: mode,
        backgroundColor: mode === 'dark' ? '#161513' : '#FBF9F6',
      };
    }

    try {
      const storageKeys = ['focusFloatingTheme', 'lm-color-mode', 'colorMode', 'theme'];
      for (const key of storageKeys) {
        const candidate = parseCandidate(window.localStorage?.getItem(key));
        if (candidate) return candidate;
      }
    } catch {
      // 忽略隐私模式或受限存储读取异常。
    }

    try {
      if (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) {
        return {
          theme: 'dark',
          colorMode: 'dark',
          colorScheme: 'dark',
          backgroundColor: '#161513',
        };
      }
    } catch {
      // 忽略 matchMedia 不可用异常。
    }

    return null;
  };

  try {
    const snapshot = window.electronAPI?.getStartupSnapshot?.()
      ?? window.electronAPI?.getStartupThemeSnapshot?.()
      ?? (isFocusFloatingView ? resolveFocusFloatingFallbackSnapshot() : null);
    applySnapshot(snapshot);

    if (
      !snapshot
      || snapshot.showSplashScreen === false
      || sessionStorage.getItem('splashShown') === 'true'
      || isStandaloneRendererEntry
    ) {
      document.documentElement.setAttribute('data-lm-boot-hidden', 'true');
    }
  } catch {
    document.documentElement.setAttribute('data-lm-boot-hidden', 'true');
  }

  if (isNotesExportView) {
    const applyStrictExportCsp = () => {
      if (!document.head || document.head.querySelector('meta[data-lm-export-csp="true"]')) return;
      const strictMeta = document.createElement('meta');
      strictMeta.setAttribute('data-lm-export-csp', 'true');
      strictMeta.httpEquiv = 'Content-Security-Policy';
      strictMeta.content = "default-src 'self'; script-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file: lifemanager-file: https: http:; font-src 'self' data:;";
      document.head.appendChild(strictMeta);
    };

    if (window.location.protocol === 'file:') {
      applyStrictExportCsp();
    } else {
      document.addEventListener('DOMContentLoaded', applyStrictExportCsp, { once: true });
    }
  }

  const BOOT_SPLASH_FAILSAFE_MS = 12000;
  let bootFailsafeHandled = false;

  const dismissBootSplashCleanly = () => {
    document.documentElement.setAttribute('data-lm-boot-hidden', 'true');
    const splashEl = document.getElementById('lm-boot-splash');
    if (splashEl) {
      splashEl.remove();
    }
  };

  const renderBootFallbackIfNeeded = (titleText, detailText) => {
    const rootEl = document.getElementById('root');
    if (!rootEl || rootEl.childElementCount > 0 || window.__lmRendererMounted) {
      return;
    }
    const isDark = document.documentElement.getAttribute('data-color-mode') === 'dark';
    const bg = isDark ? '#161513' : '#FBF9F6';
    const cardBg = isDark ? '#1E1C1A' : '#FFFFFF';
    const textColor = isDark ? '#ECEAE6' : '#1B1C1A';
    const subColor = isDark ? 'rgba(236, 234, 230, 0.72)' : 'rgba(27, 28, 26, 0.70)';
    const borderColor = isDark ? 'rgba(244, 240, 234, 0.12)' : 'rgba(27, 28, 26, 0.10)';
    const accentColor = isDark ? '#2E8C54' : '#2A8851';

    const wrapper = document.createElement('div');
    wrapper.id = 'lm-boot-fallback';
    wrapper.setAttribute('role', 'alert');
    wrapper.style.minHeight = '100vh';
    wrapper.style.display = 'flex';
    wrapper.style.alignItems = 'center';
    wrapper.style.justifyContent = 'center';
    wrapper.style.padding = '24px';
    wrapper.style.boxSizing = 'border-box';
    wrapper.style.backgroundColor = bg;
    wrapper.style.color = textColor;
    wrapper.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";

    const card = document.createElement('div');
    card.style.width = '100%';
    card.style.maxWidth = '420px';
    card.style.padding = '24px';
    card.style.boxSizing = 'border-box';
    card.style.borderRadius = '16px';
    card.style.backgroundColor = cardBg;
    card.style.border = `1px solid ${borderColor}`;
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.gap = '14px';

    const heading = document.createElement('div');
    heading.textContent = titleText;
    heading.style.fontSize = '17px';
    heading.style.fontWeight = '700';
    heading.style.lineHeight = '1.35';

    const desc = document.createElement('div');
    desc.textContent = detailText;
    desc.style.fontSize = '13.5px';
    desc.style.lineHeight = '1.6';
    desc.style.color = subColor;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '重新加载';
    btn.style.alignSelf = 'flex-start';
    btn.style.height = '36px';
    btn.style.padding = '0 16px';
    btn.style.borderRadius = '8px';
    btn.style.border = `1px solid ${accentColor}`;
    btn.style.backgroundColor = accentColor;
    btn.style.color = '#FFFFFF';
    btn.style.fontSize = '14px';
    btn.style.fontWeight = '600';
    btn.style.cursor = 'pointer';
    btn.addEventListener('click', () => {
      window.location.reload();
    });

    card.appendChild(heading);
    card.appendChild(desc);
    card.appendChild(btn);
    wrapper.appendChild(card);
    rootEl.appendChild(wrapper);
  };

  const handleEarlyBootError = (event) => {
    if (window.__lmRendererMounted) {
      window.removeEventListener('error', handleEarlyBootError, true);
      return;
    }
    const target = event && event.target;
    const isScriptFailure = Boolean(target && target.tagName === 'SCRIPT');
    const isWindowScriptError = Boolean(
      target === window
      || (event && target === event.currentTarget)
      || (typeof ErrorEvent !== 'undefined' && event instanceof ErrorEvent)
    );
    if (!isScriptFailure && !isWindowScriptError) return;
    triggerBootFailsafe('界面启动失败', '启动过程中遇到加载错误，请点击重新加载重试。');
  };

  const bootFailsafeTimer = window.setTimeout(() => {
    const splashEl = document.getElementById('lm-boot-splash');
    const splashStillVisible = Boolean(
      splashEl
      && !splashEl.classList.contains('lm-boot-splash--hiding')
      && !document.documentElement.hasAttribute('data-lm-boot-hidden')
    );
    if (!window.__lmRendererMounted || splashStillVisible) {
      triggerBootFailsafe('启动等待超时', '界面加载时间过长，已自动退出启动遮罩，请点击重新加载重试。');
    } else {
      window.removeEventListener('error', handleEarlyBootError, true);
    }
  }, BOOT_SPLASH_FAILSAFE_MS);

  function triggerBootFailsafe(titleText, detailText) {
    if (bootFailsafeHandled) return;
    bootFailsafeHandled = true;
    window.clearTimeout(bootFailsafeTimer);
    window.removeEventListener('error', handleEarlyBootError, true);
    if (isNotesExportView) {
      window.notesExportInternal?.notifyError?.(titleText);
    } else if (isSummaryExportView) {
      window.summaryExportInternal?.submitError?.({
        jobId: params.get('jobId') || '',
        errorCode: 'RENDERER_CRASHED',
        errorMessage: titleText,
      });
    }
    dismissBootSplashCleanly();
    if (document.body) {
      renderBootFallbackIfNeeded(titleText, detailText);
    } else {
      document.addEventListener(
        'DOMContentLoaded',
        () => renderBootFallbackIfNeeded(titleText, detailText),
        { once: true },
      );
    }
  }

  window.addEventListener('error', handleEarlyBootError, true);
  window.__lmMarkRendererMounted = () => {
    window.__lmRendererMounted = true;
    window.clearTimeout(bootFailsafeTimer);
    window.removeEventListener('error', handleEarlyBootError, true);
  };

  if (!isStandaloneRendererEntry && typeof window.electronAPI?.dbRead === 'function') {
    window.__lmRawDbSnapshotError = undefined;
    const bootPromise = (window.__lmRawDbSnapshotPromise = window.electronAPI.dbRead().catch((err) => {
      if (window.__lmRawDbSnapshotPromise === bootPromise) {
        window.__lmRawDbSnapshotError = err !== undefined
          ? err
          : new Error('Failed to read database snapshot during boot');
      }
      return undefined;
    }));
  }
})();
