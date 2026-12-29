const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') || 'blacklist';
const rule = params.get('rule') || '';
const label = params.get('label') || '专注进行中';
const rawRemainingParam = params.get('remainingSeconds');
const rawDisplayTimeParam = params.get('displayTime') || '';

const focusLabelEl = document.getElementById('focus-label');
const reasonTextEl = document.getElementById('reason-text');
const ruleRowEl = document.getElementById('rule-row');
const ruleValueEl = document.getElementById('rule-value');
const countdownBoxEl = document.getElementById('countdown-box');
const countdownValueEl = document.getElementById('countdown-value');

const formatCountdown = (totalSeconds) => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe <= 0) {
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

const parseInitialRemainingSeconds = () => {
  if (rawRemainingParam !== null && rawRemainingParam.trim() !== '') {
    const parsed = Number(rawRemainingParam);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return parseDisplayTimeSeconds(rawDisplayTimeParam);
};

let countdownTargetEndMs = null;
let countdownTimerId = null;

const stopCountdownTimer = () => {
  if (countdownTimerId !== null) {
    window.clearInterval(countdownTimerId);
    countdownTimerId = null;
  }
};

const renderCountdownTick = () => {
  if (!countdownBoxEl || !countdownValueEl || countdownTargetEndMs === null) {
    return;
  }
  const remaining = Math.max(0, Math.ceil((countdownTargetEndMs - Date.now()) / 1000));
  countdownBoxEl.hidden = false;
  countdownValueEl.textContent = formatCountdown(remaining);
  if (remaining <= 0) {
    stopCountdownTimer();
  }
};

const startCountdownFromSeconds = (seconds) => {
  if (!countdownBoxEl || !countdownValueEl) return;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return;
  countdownTargetEndMs = Date.now() + Math.floor(seconds) * 1000;
  renderCountdownTick();
  stopCountdownTimer();
  if (Math.floor(seconds) > 0) {
    countdownTimerId = window.setInterval(renderCountdownTick, 1000);
  }
};

const applyLiveGuardStatus = (status) => {
  if (!status || typeof status !== 'object') return;
  if (status.enforcing === false) {
    stopCountdownTimer();
    countdownTargetEndMs = null;
    if (focusLabelEl) {
      focusLabelEl.textContent = '专注锁定已解除';
    }
    if (reasonTextEl) {
      reasonTextEl.textContent = '当前专注锁定已解除，你可以返回原页面继续浏览。';
    }
    if (countdownBoxEl && countdownValueEl) {
      countdownBoxEl.hidden = false;
      countdownValueEl.textContent = '已解除';
    }
    return;
  }
  if (typeof status.focusLabel === 'string' && status.focusLabel.trim() && focusLabelEl) {
    focusLabelEl.textContent = status.focusLabel.trim();
  }
  if (!status.enforcing) return;
  let baseSeconds = null;
  if (typeof status.remainingSeconds === 'number' && Number.isFinite(status.remainingSeconds) && status.remainingSeconds >= 0) {
    baseSeconds = status.remainingSeconds;
  } else if (typeof status.displayTime === 'string') {
    baseSeconds = parseDisplayTimeSeconds(status.displayTime);
  }
  if (baseSeconds === null) return;
  const elapsedSec = typeof status.updatedAtMs === 'number' && Number.isFinite(status.updatedAtMs)
    ? Math.max(0, Math.floor((Date.now() - status.updatedAtMs) / 1000))
    : 0;
  startCountdownFromSeconds(Math.max(0, baseSeconds - elapsedSec));
};

if (focusLabelEl) {
  focusLabelEl.textContent = label;
}

if (mode === 'whitelist') {
  if (reasonTextEl) {
    reasonTextEl.textContent = '当前已开启「网站白名单模式」，仅允许访问白名单与学习例外中的网站。';
  }
  if (ruleValueEl) {
    ruleValueEl.textContent = '不在白名单内';
  }
} else if (rule) {
  if (ruleValueEl) {
    ruleValueEl.textContent = rule;
  }
} else if (ruleRowEl) {
  ruleRowEl.style.display = 'none';
}

const initialRemaining = parseInitialRemainingSeconds();
if (initialRemaining !== null) {
  startCountdownFromSeconds(initialRemaining);
} else if (rawDisplayTimeParam.trim() && countdownBoxEl && countdownValueEl) {
  countdownBoxEl.hidden = false;
  countdownValueEl.textContent = rawDisplayTimeParam.trim();
}

// 同步扩展最新倒计时（修正 DNR 缓存重定向 URL 中较早写入的倒计时）
if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
  try {
    void Promise.resolve(chrome.storage.local.get(['guardStatus']))
      .then((res) => applyLiveGuardStatus(res?.guardStatus))
      .catch(() => undefined);
    chrome.storage.onChanged?.addListener?.((changes, areaName) => {
      if (areaName === 'local' && changes.guardStatus?.newValue) {
        applyLiveGuardStatus(changes.guardStatus.newValue);
      }
    });
  } catch {
    // 非扩展环境或受限上下文下退回纯 URL 参数本地倒计时
  }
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
