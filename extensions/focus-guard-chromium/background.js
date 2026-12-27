import { buildSessionRules } from './ruleBuilder.js';

const PREFERRED_PORTS = [47831, 47832, 47833, 47834, 47835];
const POLL_INTERVAL_MS = 5000;
const REQUEST_TIMEOUT_MS = 2500;
const DEAD_MAN_MAX_FAILURES = 3;
const DEAD_MAN_TIMEOUT_MS = 15000;
const KEEPALIVE_ALARM_NAME = 'lifemanager-focus-guard-keepalive';

let consecutiveFailures = 0;
let lastSuccessAtMs = 0;
let activeRuleCount = 0;
let pollInFlight = false;
let intervalId = null;

const getIncognitoAllowed = async () => {
  try {
    return await new Promise((resolve) => {
      chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(Boolean(allowed)));
    });
  } catch {
    return null;
  }
};

const clearAllSessionRules = async () => {
  try {
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    const ids = existing.map((rule) => rule.id);
    if (ids.length > 0) {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: ids,
      });
    }
    activeRuleCount = 0;
  } catch (err) {
    console.warn('[LifeManager Focus Guard] Failed to clear session rules:', err);
  }
};

const applyRulesFromState = async (state) => {
  const blockedPageUrl = chrome.runtime.getURL('blocked.html');
  const nextRules = buildSessionRules(state, blockedPageUrl);
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds,
    addRules: nextRules,
  });
  activeRuleCount = nextRules.length;
  return nextRules.length;
};

const saveStatus = async (patch) => {
  await chrome.storage.local.set({
    guardStatus: {
      updatedAtMs: Date.now(),
      ...patch,
    },
  });
};

const tryHeartbeatOnPort = async (port, token, payload) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/focus-lock/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      return { kind: 'auth_error', status: response.status };
    }
    if (!response.ok) {
      return { kind: 'network_error' };
    }
    const data = await response.json();
    if (!data || data.ok !== true) {
      return { kind: 'network_error' };
    }
    return { kind: 'ok', port, data };
  } catch {
    return { kind: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
};

const pollOnce = async () => {
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    const stored = await chrome.storage.local.get(['pairingToken', 'lastPort']);
    const token = typeof stored.pairingToken === 'string' ? stored.pairingToken.trim() : '';
    const incognitoAllowed = await getIncognitoAllowed();

    if (!token) {
      await clearAllSessionRules();
      await saveStatus({
        state: 'unpaired',
        connected: false,
        enforcing: false,
        incognitoAllowed,
        activeRuleCount: 0,
        lastError: null,
      });
      return;
    }

    const portsToTry = [];
    if (typeof stored.lastPort === 'number' && stored.lastPort > 0) {
      portsToTry.push(stored.lastPort);
    }
    for (const p of PREFERRED_PORTS) {
      if (!portsToTry.includes(p)) {
        portsToTry.push(p);
      }
    }

    const version = chrome.runtime.getManifest().version;
    const heartbeatBody = {
      extensionVersion: version,
      incognitoAllowed,
      activeRuleCount,
    };

    let authFailed = false;
    for (const port of portsToTry) {
      const result = await tryHeartbeatOnPort(port, token, heartbeatBody);
      if (result.kind === 'ok') {
        consecutiveFailures = 0;
        lastSuccessAtMs = Date.now();
        const lockState = result.data.state || {};
        const count = await applyRulesFromState(lockState);
        await chrome.storage.local.set({ lastPort: port });
        await saveStatus({
          state: 'connected',
          connected: true,
          port,
          enforcing: Boolean(lockState.enforcing),
          mode: lockState.mode || 'off',
          phase: lockState.phase || 'inactive',
          focusLabel: lockState.focusLabel || '',
          displayTime: lockState.displayTime || '',
          incognitoAllowed,
          activeRuleCount: count,
          lastError: null,
        });
        return;
      }
      if (result.kind === 'auth_error') {
        authFailed = true;
        break;
      }
    }

    if (authFailed) {
      consecutiveFailures = DEAD_MAN_MAX_FAILURES;
      await clearAllSessionRules();
      await saveStatus({
        state: 'invalid_token',
        connected: false,
        enforcing: false,
        incognitoAllowed,
        activeRuleCount: 0,
        lastError: '配对码无效或已在 LifeManager 中重置，请重新复制粘贴配对码。',
      });
      return;
    }

    // 死人开关（Dead Man's Switch）：主软件退出、崩溃或断联满 15 秒（3 次心跳失败）立即自动清空拦截规则
    consecutiveFailures += 1;
    const elapsedSinceSuccess = lastSuccessAtMs > 0 ? Date.now() - lastSuccessAtMs : DEAD_MAN_TIMEOUT_MS;
    if (consecutiveFailures >= DEAD_MAN_MAX_FAILURES || elapsedSinceSuccess >= DEAD_MAN_TIMEOUT_MS) {
      await clearAllSessionRules();
    }

    await saveStatus({
      state: 'disconnected',
      connected: false,
      enforcing: false,
      incognitoAllowed,
      activeRuleCount,
      lastError: '未检测到 LifeManager 桌面端运行，网站拦截已自动解除。',
    });
  } finally {
    pollInFlight = false;
  }
};

const ensurePollingLoop = () => {
  chrome.alarms.create(KEEPALIVE_ALARM_NAME, { periodInMinutes: 1 });
  if (intervalId === null) {
    intervalId = setInterval(() => {
      void pollOnce();
    }, POLL_INTERVAL_MS);
  }
};

chrome.runtime.onInstalled.addListener(() => {
  ensurePollingLoop();
  void pollOnce();
});

chrome.runtime.onStartup.addListener(() => {
  ensurePollingLoop();
  void pollOnce();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM_NAME) {
    ensurePollingLoop();
    void pollOnce();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  if (message.type === 'SAVE_TOKEN') {
    const token = typeof message.token === 'string' ? message.token.trim() : '';
    void chrome.storage.local.set({ pairingToken: token })
      .then(() => pollOnce())
      .then(() => chrome.storage.local.get(['guardStatus']))
      .then((res) => sendResponse({ ok: true, guardStatus: res.guardStatus || null }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  if (message.type === 'SYNC_NOW') {
    void pollOnce()
      .then(() => chrome.storage.local.get(['guardStatus']))
      .then((res) => sendResponse({ ok: true, guardStatus: res.guardStatus || null }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  return false;
});

ensurePollingLoop();
void pollOnce();
