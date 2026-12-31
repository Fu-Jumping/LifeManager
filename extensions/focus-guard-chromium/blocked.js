const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') || 'blacklist';
const rule = params.get('rule') || '';
const label = params.get('label') || '专注进行中';
const rawRemainingParam = params.get('remainingSeconds');
const rawDisplayTimeParam = params.get('displayTime') || '';
const rawFocusModeParam = params.get('focusMode') || '';
const rawFocusStatusParam = params.get('focusStatus') || '';

const badgeEl = document.querySelector('.badge');
const focusLabelEl = document.getElementById('focus-label');
const reasonTextEl = document.getElementById('reason-text');
const ruleRowEl = document.getElementById('rule-row');
const ruleValueEl = document.getElementById('rule-value');
const countdownBoxEl = document.getElementById('countdown-box');
const countdownLabelEl = document.getElementById('countdown-label');
const countdownValueEl = document.getElementById('countdown-value');

const STALE_STATUS_SYNC_THRESHOLD_MS = 45_000;
const MAX_STATUS_CLOCK_DRIFT_MS = 24 * 60 * 60 * 1000;
const SYNC_REQUEST_MIN_GAP_MS = 3_000;

const defaultTitle = document.title || '专注锁定中 · 青竹';
const defaultBadgeText = badgeEl?.textContent || '青竹 专注锁定生效中';
let lockedReasonText = reasonTextEl?.textContent || '该网站当前位于专注锁定规则内，暂时无法访问。';
let lockedRuleRowVisible = true;
let lastSyncRequestMonoMs = -Infinity;

const getMonotonicMs = () => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);

const requestStatusSync = () => {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return;
  }
  const nowMono = getMonotonicMs();
  if (nowMono - lastSyncRequestMonoMs < SYNC_REQUEST_MIN_GAP_MS) {
    return;
  }
  lastSyncRequestMonoMs = nowMono;
  try {
    chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, () => {
      void chrome.runtime?.lastError;
    });
  } catch {
    // 忽略扩展上下文不可用异常
  }
};

const formatDuration = (totalSeconds, isStopwatch = false) => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (!isStopwatch && safe <= 0) {
    return '本轮即将完成';
  }
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
};

const parseDisplayTimeSeconds = (displayTime) => {
  if (typeof displayTime !== 'string') return null;
  const trimmed = displayTime.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':').map((part) => Number(part));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
};

const parseInitialTimerSeconds = () => {
  if (rawRemainingParam !== null && rawRemainingParam.trim() !== '') {
    const parsed = Number(rawRemainingParam);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return parseDisplayTimeSeconds(rawDisplayTimeParam);
};

let activeTimer = null;
let countdownTimerId = null;

const stopCountdownTimer = () => {
  if (countdownTimerId !== null) {
    window.clearInterval(countdownTimerId);
    countdownTimerId = null;
  }
};

const renderTimerTick = () => {
  if (!countdownBoxEl || !countdownValueEl || !activeTimer) {
    return;
  }
  const isStopwatch = activeTimer.focusMode === 'stopwatch';
  const isPaused = activeTimer.focusStatus === 'paused';
  const elapsedSec = isPaused
    ? 0
    : Math.max(0, Math.floor((getMonotonicMs() - activeTimer.anchorMonoMs) / 1000));

  countdownBoxEl.hidden = false;
  if (isPaused) {
    if (countdownLabelEl) {
      countdownLabelEl.textContent = '专注已暂停';
    }
    countdownValueEl.textContent = `${formatDuration(activeTimer.baseSeconds, true)}（已暂停）`;
    stopCountdownTimer();
    return;
  }

  if (isStopwatch) {
    if (countdownLabelEl) {
      countdownLabelEl.textContent = '本轮已专注时间';
    }
    countdownValueEl.textContent = formatDuration(activeTimer.baseSeconds + elapsedSec, true);
    return;
  }

  if (countdownLabelEl) {
    countdownLabelEl.textContent = '本轮剩余专注时间';
  }
  const remaining = Math.max(0, activeTimer.baseSeconds - elapsedSec);
  countdownValueEl.textContent = formatDuration(remaining, false);
  if (remaining <= 0) {
    stopCountdownTimer();
    requestStatusSync();
  }
};

const startTimerDisplay = (seconds, focusMode, focusStatus) => {
  if (!countdownBoxEl || !countdownValueEl) return;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return;
  activeTimer = {
    baseSeconds: Math.floor(seconds),
    anchorMonoMs: getMonotonicMs(),
    focusMode: focusMode || '',
    focusStatus: focusStatus || 'running',
  };
  renderTimerTick();
  stopCountdownTimer();
  const shouldTick = activeTimer.focusStatus !== 'paused'
    && (activeTimer.focusMode === 'stopwatch' || activeTimer.baseSeconds > 0);
  if (shouldTick) {
    countdownTimerId = window.setInterval(renderTimerTick, 1000);
  }
};

const renderFallbackFromUrlParams = () => {
  const initialSeconds = parseInitialTimerSeconds();
  if (initialSeconds !== null) {
    startTimerDisplay(initialSeconds, rawFocusModeParam, rawFocusStatusParam || 'running');
  } else if (rawDisplayTimeParam.trim() && countdownBoxEl && countdownValueEl) {
    countdownBoxEl.hidden = false;
    if (countdownLabelEl) {
      countdownLabelEl.textContent = rawFocusModeParam === 'stopwatch' ? '本轮已专注时间' : '本轮剩余专注时间';
    }
    countdownValueEl.textContent = rawDisplayTimeParam.trim();
  }
};

const applyLiveGuardStatus = (status) => {
  if (!status || typeof status !== 'object') return false;
  if (status.enforcing === false) {
    stopCountdownTimer();
    activeTimer = null;
    document.title = '专注锁定已解除 · 青竹';
    if (badgeEl) {
      badgeEl.textContent = '专注锁定已解除';
    }
    if (focusLabelEl) {
      focusLabelEl.textContent = '专注锁定已解除';
    }
    if (reasonTextEl) {
      reasonTextEl.textContent = '当前专注锁定已解除，你可以返回原页面继续浏览。';
    }
    if (ruleRowEl) {
      ruleRowEl.style.display = 'none';
    }
    if (countdownBoxEl && countdownValueEl) {
      countdownBoxEl.hidden = false;
      if (countdownLabelEl) {
        countdownLabelEl.textContent = '专注状态';
      }
      countdownValueEl.textContent = '已解除';
    }
    return true;
  }

  if (status.enforcing !== true) return false;

  document.title = defaultTitle;
  if (badgeEl) {
    badgeEl.textContent = defaultBadgeText;
  }
  if (reasonTextEl) {
    reasonTextEl.textContent = lockedReasonText;
  }
  if (ruleRowEl) {
    ruleRowEl.style.display = lockedRuleRowVisible ? '' : 'none';
  }
  if (focusLabelEl) {
    const liveFocusLabel = typeof status.focusLabel === 'string' ? status.focusLabel.trim() : '';
    focusLabelEl.textContent = liveFocusLabel || label;
  }
  let baseSeconds = null;
  if (typeof status.remainingSeconds === 'number' && Number.isFinite(status.remainingSeconds) && status.remainingSeconds >= 0) {
    baseSeconds = status.remainingSeconds;
  } else if (typeof status.displayTime === 'string') {
    baseSeconds = parseDisplayTimeSeconds(status.displayTime);
  }
  if (baseSeconds === null) {
    if (countdownBoxEl && countdownValueEl && !activeTimer) {
      countdownBoxEl.hidden = true;
      countdownValueEl.textContent = '';
    }
    return false;
  }

  const focusMode = typeof status.focusMode === 'string' ? status.focusMode : '';
  const focusStatus = typeof status.focusStatus === 'string' ? status.focusStatus : 'running';
  let elapsedSec = 0;
  if (typeof status.updatedAtMs === 'number' && Number.isFinite(status.updatedAtMs)) {
    const rawDeltaMs = Date.now() - status.updatedAtMs;
    if (rawDeltaMs < 0 || rawDeltaMs > MAX_STATUS_CLOCK_DRIFT_MS) {
      // 系统时钟跳变或超长休眠恢复的陈旧快照：避免直接算错倒计时，并立刻触发后台检活
      requestStatusSync();
    } else {
      if (rawDeltaMs >= STALE_STATUS_SYNC_THRESHOLD_MS) {
        requestStatusSync();
      }
      if (focusStatus !== 'paused') {
        elapsedSec = Math.floor(rawDeltaMs / 1000);
      }
    }
  }
  const adjustedSeconds = focusMode === 'stopwatch'
    ? Math.max(0, Math.floor(baseSeconds) + elapsedSec)
    : Math.max(0, Math.floor(baseSeconds) - elapsedSec);
  startTimerDisplay(adjustedSeconds, focusMode, focusStatus);
  return true;
};

if (focusLabelEl) {
  focusLabelEl.textContent = label;
}

if (mode === 'whitelist') {
  lockedReasonText = '当前已开启「网站白名单模式」，仅允许访问白名单与学习例外中的网站。';
  if (reasonTextEl) {
    reasonTextEl.textContent = lockedReasonText;
  }
  if (ruleValueEl) {
    ruleValueEl.textContent = '不在白名单内';
  }
} else if (rule) {
  if (ruleValueEl) {
    ruleValueEl.textContent = rule;
  }
} else if (ruleRowEl) {
  lockedRuleRowVisible = false;
  ruleRowEl.style.display = 'none';
}

// TM-66: 优先异步读取最新 guardStatus 后渲染首帧，仅在无扩展环境或存储为空时回退 URL 参数，避免闪跳陈旧值
let hasLiveStatusApplied = false;
if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
  try {
    void Promise.resolve(chrome.storage.local.get(['guardStatus']))
      .then((res) => {
        if (!hasLiveStatusApplied) {
          const applied = applyLiveGuardStatus(res?.guardStatus);
          if (applied) {
            hasLiveStatusApplied = true;
          } else {
            renderFallbackFromUrlParams();
          }
        }
      })
      .catch(() => {
        if (!hasLiveStatusApplied) {
          renderFallbackFromUrlParams();
        }
      });
    chrome.storage.onChanged?.addListener?.((changes, areaName) => {
      if (areaName === 'local' && changes.guardStatus?.newValue) {
        if (applyLiveGuardStatus(changes.guardStatus.newValue)) {
          hasLiveStatusApplied = true;
        }
      }
    });
  } catch {
    renderFallbackFromUrlParams();
  }
} else {
  renderFallbackFromUrlParams();
}

document.getElementById('btn-back')?.addEventListener('click', () => {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    window.close();
  }
});

document.getElementById('btn-close')?.addEventListener('click', () => {
  window.close();
});

window.addEventListener('pagehide', stopCountdownTimer);
window.addEventListener('beforeunload', stopCountdownTimer);
