import {
  buildBlockedPageUrl,
  buildSessionRules,
  evaluateUrlAgainstLockState,
} from './ruleBuilder.js';

export const PREFERRED_PORTS = [47831, 47832, 47833, 47834, 47835];
export const POLL_INTERVAL_MS = 5000;
export const REQUEST_TIMEOUT_MS = 2500;
export const DEAD_MAN_MAX_FAILURES = 3;
export const DEAD_MAN_TIMEOUT_MS = 45000;
export const KEEPALIVE_ALARM_NAME = 'lifemanager-focus-guard-keepalive';
export const KEEPALIVE_ALARM_PERIOD_MINUTES = 0.5;
export const NAV_HEARTBEAT_MIN_GAP_MS = 2000;
export const SESSION_STATE_KEY = 'guardSessionState';

const BRIDGE_HEADER_NAME = 'x-lifemanager-bridge';
const BRIDGE_HEADER_VALUE = 'focus-lock';
const RETRYING_ERROR_TEXT = '主程序暂时失联，正在重试（超过 45 秒将自动解除拦截）';
const DISCONNECTED_ERROR_TEXT = '未检测到 青竹 运行，网站拦截已自动解除';
const MAX_RESTART_WALL_JUMP_MS = 24 * 60 * 60 * 1000;

const parseValidPort = (raw) => {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1 && raw <= 65535 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[1-9]\d{0,4}$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isInteger(num) && num >= 1 && num <= 65535 ? num : null;
  }
  return null;
};

const isHttpUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string') return false;
  return rawUrl.startsWith('http://') || rawUrl.startsWith('https://');
};

const stripCountdownParamsFromUrl = (rawUrl) => {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('remainingSeconds');
    parsed.searchParams.delete('displayTime');
    parsed.searchParams.delete('focusMode');
    parsed.searchParams.delete('focusStatus');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
};

export const computeRulesSignature = (rules) => {
  if (!Array.isArray(rules) || rules.length === 0) {
    return 'EMPTY';
  }
  const normalized = rules.map((rule) => {
    if (rule?.action?.type === 'redirect' && rule.action.redirect?.url) {
      return {
        ...rule,
        action: {
          ...rule.action,
          redirect: {
            ...rule.action.redirect,
            url: stripCountdownParamsFromUrl(rule.action.redirect.url),
          },
        },
      };
    }
    return rule;
  });
  return JSON.stringify(normalized);
};

export const createFocusGuardBackground = ({
  chromeApi = globalThis.chrome,
  fetchImpl = globalThis.fetch,
  now,
  monoNow,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
  setTimeoutFn = globalThis.setTimeout,
  clearTimeoutFn = globalThis.clearTimeout,
} = {}) => {
  const wallNow = now ?? (() => Date.now());
  const monotonicNow = monoNow ?? (now
    ? wallNow
    : () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now()));
  const sessionState = {
    consecutiveFailures: 0,
    lastSuccessAtMs: 0,
    activeRuleCount: 0,
    lastRulesSig: '',
    lastLockState: null,
  };

  let sessionLoadPromise = null;
  let alarmEnsurePromise = null;
  let intervalId = null;
  let inFlightPoll = null;
  let queuedPoll = null;
  let lastSuccessMonoMs = 0;
  let lastNavHeartbeatMonoMs = -Infinity;
  let listenersRegistered = false;
  const recentRedirects = new Map();

  const getElapsedSinceLastSuccessMs = () => {
    if (lastSuccessMonoMs > 0) {
      return Math.max(0, monotonicNow() - lastSuccessMonoMs);
    }
    if (sessionState.lastSuccessAtMs > 0) {
      const wallDelta = wallNow() - sessionState.lastSuccessAtMs;
      if (wallDelta >= 0 && wallDelta <= MAX_RESTART_WALL_JUMP_MS) {
        return wallDelta;
      }
    }
    return 0;
  };

  const isHeartbeatCacheExpired = () =>
    (lastSuccessMonoMs > 0 || sessionState.lastSuccessAtMs > 0)
    && getElapsedSinceLastSuccessMs() >= DEAD_MAN_TIMEOUT_MS;

  const isHeartbeatCacheUnverifiedAfterRestart = () => {
    if (lastSuccessMonoMs > 0) {
      return false;
    }
    if (sessionState.lastSuccessAtMs <= 0) {
      return true;
    }
    const wallDelta = wallNow() - sessionState.lastSuccessAtMs;
    return wallDelta < 0 || wallDelta > MAX_RESTART_WALL_JUMP_MS;
  };

  const ensureSessionStateLoaded = async () => {
    if (sessionLoadPromise) {
      return sessionLoadPromise;
    }
    sessionLoadPromise = (async () => {
      try {
        const sessionStorage = chromeApi?.storage?.session;
        if (!sessionStorage?.get) return;
        const stored = await sessionStorage.get([SESSION_STATE_KEY]);
        const saved = stored?.[SESSION_STATE_KEY];
        if (!saved || typeof saved !== 'object') return;
        if (typeof saved.consecutiveFailures === 'number' && Number.isFinite(saved.consecutiveFailures)) {
          sessionState.consecutiveFailures = Math.max(0, Math.floor(saved.consecutiveFailures));
        }
        if (typeof saved.lastSuccessAtMs === 'number' && Number.isFinite(saved.lastSuccessAtMs)) {
          sessionState.lastSuccessAtMs = Math.max(0, saved.lastSuccessAtMs);
        }
        if (typeof saved.activeRuleCount === 'number' && Number.isFinite(saved.activeRuleCount)) {
          sessionState.activeRuleCount = Math.max(0, Math.floor(saved.activeRuleCount));
        }
        if (typeof saved.lastRulesSig === 'string') {
          sessionState.lastRulesSig = saved.lastRulesSig;
        }
        if (saved.lastLockState && typeof saved.lastLockState === 'object') {
          sessionState.lastLockState = saved.lastLockState;
        }
      } catch (err) {
        console.warn('[LifeManager Focus Guard] Failed to load session state, using memory fallback:', err);
      }
    })();
    return sessionLoadPromise;
  };

  const persistSessionState = async () => {
    try {
      const sessionStorage = chromeApi?.storage?.session;
      if (!sessionStorage?.set) return;
      await sessionStorage.set({
        [SESSION_STATE_KEY]: {
          consecutiveFailures: sessionState.consecutiveFailures,
          lastSuccessAtMs: sessionState.lastSuccessAtMs,
          activeRuleCount: sessionState.activeRuleCount,
          lastRulesSig: sessionState.lastRulesSig,
          lastLockState: sessionState.lastLockState,
        },
      });
    } catch (err) {
      console.warn('[LifeManager Focus Guard] Failed to persist session state:', err);
    }
  };

  const getIncognitoAllowed = async () => {
    try {
      if (!chromeApi?.extension?.isAllowedIncognitoAccess) {
        return null;
      }
      return await new Promise((resolve) => {
        chromeApi.extension.isAllowedIncognitoAccess((allowed) => resolve(Boolean(allowed)));
      });
    } catch {
      return null;
    }
  };

  const clearAllSessionRules = async () => {
    try {
      const existing = await chromeApi.declarativeNetRequest.getSessionRules();
      const ids = existing.map((rule) => rule.id);
      if (ids.length > 0) {
        await chromeApi.declarativeNetRequest.updateSessionRules({
          removeRuleIds: ids,
        });
      }
      sessionState.activeRuleCount = 0;
      sessionState.lastRulesSig = 'EMPTY';
      await persistSessionState();
      return true;
    } catch (err) {
      console.warn('[LifeManager Focus Guard] Failed to clear session rules:', err);
      sessionState.lastRulesSig = '';
      await persistSessionState();
      return false;
    }
  };

  const applyRulesFromState = async (state) => {
    const blockedPageUrl = chromeApi.runtime.getURL('blocked.html');
    const dnrApi = chromeApi?.declarativeNetRequest;
    const nextRules = buildSessionRules(state, blockedPageUrl, {
      maxSessionRules: dnrApi?.MAX_NUMBER_OF_SESSION_RULES,
      maxRegexRules: dnrApi?.MAX_NUMBER_OF_REGEX_RULES,
    });
    const nextSig = computeRulesSignature(nextRules);

    if (sessionState.lastRulesSig !== '' && nextSig === sessionState.lastRulesSig) {
      return { count: sessionState.activeRuleCount, updated: false, error: null };
    }

    try {
      const existing = await chromeApi.declarativeNetRequest.getSessionRules();
      const removeRuleIds = existing.map((rule) => rule.id);
      if (removeRuleIds.length > 0 || nextRules.length > 0) {
        await chromeApi.declarativeNetRequest.updateSessionRules({
          removeRuleIds,
          addRules: nextRules,
        });
      }
      sessionState.activeRuleCount = nextRules.length;
      sessionState.lastRulesSig = nextSig;
      await persistSessionState();
      return { count: nextRules.length, updated: true, error: null };
    } catch (err) {
      console.warn('[LifeManager Focus Guard] Failed to apply session rules:', err);
      sessionState.lastRulesSig = '';
      await persistSessionState();
      return { count: sessionState.activeRuleCount, updated: false, error: String(err) };
    }
  };

  const saveStatus = async (patch) => {
    await chromeApi.storage.local.set({
      guardStatus: {
        updatedAtMs: wallNow(),
        ...patch,
      },
    });
  };

  const buildRedirectUrlForDecision = (lockState, decision) => {
    const blockedPageUrl = chromeApi.runtime.getURL('blocked.html');
    const listMode = lockState.siteListMode === 'whitelist' ? 'whitelist' : 'blacklist';
    const matchedRule = decision.matchedRule;
    const displayRule = matchedRule
      ? (
        (typeof matchedRule.label === 'string' && matchedRule.label.trim())
        || (typeof matchedRule.pattern === 'string' && matchedRule.pattern.trim())
        || ''
      )
      : '';
    const focusLabel = typeof lockState.focusLabel === 'string' && lockState.focusLabel.trim()
      ? lockState.focusLabel.trim()
      : '专注进行中';
    const params = {
      mode: listMode,
      label: focusLabel,
    };
    if (listMode === 'blacklist' && displayRule) {
      params.rule = displayRule;
    }
    if (
      typeof lockState.remainingSeconds === 'number'
      && Number.isFinite(lockState.remainingSeconds)
      && lockState.remainingSeconds >= 0
    ) {
      params.remainingSeconds = Math.floor(lockState.remainingSeconds);
    }
    if (typeof lockState.displayTime === 'string' && lockState.displayTime.trim()) {
      params.displayTime = lockState.displayTime.trim();
    }
    if (typeof lockState.focusMode === 'string' && lockState.focusMode.trim()) {
      params.focusMode = lockState.focusMode.trim();
    }
    if (typeof lockState.focusStatus === 'string' && lockState.focusStatus.trim()) {
      params.focusStatus = lockState.focusStatus.trim();
    }
    return buildBlockedPageUrl(blockedPageUrl, params);
  };

  const enforceTabUrl = async (tabId, rawUrl, lockState) => {
    if (
      typeof tabId !== 'number'
      || tabId < 0
      || typeof rawUrl !== 'string'
      || !lockState
      || !lockState.enforcing
      || lockState.mode === 'off'
    ) {
      return false;
    }

    const blockedPageUrl = chromeApi.runtime.getURL('blocked.html');
    if (rawUrl.startsWith(blockedPageUrl)) {
      return false;
    }

    const decision = evaluateUrlAgainstLockState(rawUrl, lockState);
    if (!decision.blocked) {
      return false;
    }

    const currentMono = monotonicNow();
    const dedupKey = `${tabId}:${rawUrl}`;
    const lastRedirectMs = recentRedirects.get(dedupKey);
    if (typeof lastRedirectMs === 'number' && currentMono - lastRedirectMs < 500) {
      return false;
    }
    recentRedirects.set(dedupKey, currentMono);
    if (recentRedirects.size > 64) {
      for (const [key, ts] of recentRedirects.entries()) {
        if (currentMono - ts >= 1000) {
          recentRedirects.delete(key);
        }
      }
    }

    const redirectUrl = buildRedirectUrlForDecision(lockState, decision);
    try {
      if (chromeApi?.tabs?.update) {
        await chromeApi.tabs.update(tabId, { url: redirectUrl });
        return true;
      }
    } catch (err) {
      console.warn('[LifeManager Focus Guard] Failed to redirect blocked tab:', err);
    }
    return false;
  };

  const scanAndEnforceOpenTabs = async (lockState) => {
    if (!lockState?.enforcing || lockState.mode === 'off' || !chromeApi?.tabs?.query) {
      return 0;
    }
    try {
      const tabs = await chromeApi.tabs.query({});
      if (!Array.isArray(tabs) || tabs.length === 0) {
        return 0;
      }
      const results = await Promise.allSettled(
        tabs.map((tab) => {
          const targetUrl = typeof tab?.url === 'string' && tab.url
            ? tab.url
            : (typeof tab?.pendingUrl === 'string' ? tab.pendingUrl : '');
          if (typeof tab?.id !== 'number' || !targetUrl) {
            return Promise.resolve(false);
          }
          return enforceTabUrl(tab.id, targetUrl, lockState);
        }),
      );
      return results.filter((item) => item.status === 'fulfilled' && item.value === true).length;
    } catch (err) {
      console.warn('[LifeManager Focus Guard] Failed to scan open tabs:', err);
      return 0;
    }
  };

  const probeBridgeOnPort = async (port) => {
    const controller = new AbortController();
    const timer = setTimeoutFn(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/v1/focus-lock/ping`, {
        method: 'GET',
        signal: controller.signal,
      });
      const bridgeHeader = response.headers?.get?.(BRIDGE_HEADER_NAME) ?? null;
      const isBridgeHeaderMatch = typeof bridgeHeader === 'string'
        && bridgeHeader.toLowerCase() === BRIDGE_HEADER_VALUE;
      if (!response.ok || !isBridgeHeaderMatch) {
        return false;
      }
      const data = await response.json().catch(() => null);
      return Boolean(data && data.ok === true && data.service === 'lifemanager-focus-lock');
    } catch {
      return false;
    } finally {
      clearTimeoutFn(timer);
    }
  };

  const tryHeartbeatOnPort = async (port, token, payload) => {
    // SEC-02: 发送明文配对码前先用无鉴权探针确认本机端口确实属于青竹桌面端。
    const verifiedBridge = await probeBridgeOnPort(port);
    if (!verifiedBridge) {
      return { kind: 'unreachable' };
    }

    const controller = new AbortController();
    const timer = setTimeoutFn(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/v1/focus-lock/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const bridgeHeader = response.headers?.get?.(BRIDGE_HEADER_NAME) ?? null;
      const isBridgeHeaderMatch = typeof bridgeHeader === 'string'
        && bridgeHeader.toLowerCase() === BRIDGE_HEADER_VALUE;

      if (response.status === 401 || response.status === 403) {
        let errorBody = null;
        try {
          errorBody = await response.json();
        } catch {
          errorBody = null;
        }
        const confirmedLifeManager = isBridgeHeaderMatch || Boolean(
          errorBody
          && errorBody.ok === false
          && (errorBody.errorCode === 'INVALID_TOKEN' || errorBody.errorCode === 'FORBIDDEN_ORIGIN'),
        );
        return {
          kind: 'auth_error',
          status: response.status,
          errorCode:
            errorBody && typeof errorBody.errorCode === 'string'
              ? errorBody.errorCode
              : null,
          confirmedLifeManager,
        };
      }

      if (!response.ok) {
        return { kind: 'network_error' };
      }

      const data = await response.json();
      if (!data || data.ok !== true || !data.state || typeof data.state !== 'object') {
        return { kind: 'network_error' };
      }
      return { kind: 'ok', port, data };
    } catch {
      return { kind: 'network_error' };
    } finally {
      clearTimeoutFn(timer);
    }
  };

  const executePollOnce = async () => {
    await ensureSessionStateLoaded();

    const stored = await chromeApi.storage.local.get(['pairingToken', 'lastPort', 'customPort']);
    const token = typeof stored.pairingToken === 'string' ? stored.pairingToken.trim() : '';
    const customPort = parseValidPort(stored.customPort);
    const lastPort = parseValidPort(stored.lastPort);
    const incognitoAllowed = await getIncognitoAllowed();

    if (!token) {
      sessionState.consecutiveFailures = 0;
      sessionState.lastSuccessAtMs = 0;
      lastSuccessMonoMs = 0;
      sessionState.lastLockState = null;
      const cleared = await clearAllSessionRules();
      await saveStatus({
        state: 'unpaired',
        connected: false,
        enforcing: !cleared && sessionState.activeRuleCount > 0,
        mode: 'off',
        phase: 'inactive',
        focusMode: '',
        focusStatus: '',
        focusLabel: '',
        displayTime: '',
        remainingSeconds: 0,
        incognitoAllowed,
        activeRuleCount: cleared ? 0 : sessionState.activeRuleCount,
        lastError: cleared ? null : '清空旧拦截规则失败，将在下次轮询自动重试。',
      });
      return;
    }

    if (!/^[!-~]+$/.test(token)) {
      sessionState.consecutiveFailures = DEAD_MAN_MAX_FAILURES;
      sessionState.lastSuccessAtMs = 0;
      lastSuccessMonoMs = 0;
      sessionState.lastLockState = null;
      const cleared = await clearAllSessionRules();
      await saveStatus({
        state: 'invalid_token',
        connected: false,
        enforcing: !cleared && sessionState.activeRuleCount > 0,
        mode: 'off',
        phase: 'inactive',
        focusMode: '',
        focusStatus: '',
        focusLabel: '',
        displayTime: '',
        remainingSeconds: 0,
        incognitoAllowed,
        activeRuleCount: cleared ? 0 : sessionState.activeRuleCount,
        lastError: '配对码格式无效，请仅粘贴 青竹 生成的英文/数字配对码。',
      });
      return;
    }

    const portsToTry = [];
    if (customPort !== null) {
      portsToTry.push(customPort);
    }
    if (lastPort !== null && !portsToTry.includes(lastPort)) {
      portsToTry.push(lastPort);
    }
    for (const port of PREFERRED_PORTS) {
      if (!portsToTry.includes(port)) {
        portsToTry.push(port);
      }
    }

    const version = chromeApi.runtime.getManifest().version;
    const sentRuleCount = sessionState.activeRuleCount;
    const heartbeatBody = {
      extensionVersion: version,
      incognitoAllowed,
      activeRuleCount: sentRuleCount,
    };

    const handleHeartbeatSuccess = async (port, result) => {
      const wasEnforcing = Boolean(sessionState.lastLockState?.enforcing);
      const lockState = result.data.state;
      sessionState.consecutiveFailures = 0;
      sessionState.lastSuccessAtMs = wallNow();
      lastSuccessMonoMs = monotonicNow();
      sessionState.lastLockState = lockState;
      await persistSessionState();

      const ruleApply = await applyRulesFromState(lockState);
      if (Boolean(lockState.enforcing) && (!wasEnforcing || ruleApply.updated)) {
        await scanAndEnforceOpenTabs(lockState);
      }

      // 规则数变化后立刻补发一次心跳上报最新 activeRuleCount，避免桌面端滞后一拍（5s）。
      if (ruleApply.count !== sentRuleCount) {
        await tryHeartbeatOnPort(port, token, {
          extensionVersion: version,
          incognitoAllowed,
          activeRuleCount: ruleApply.count,
        });
      }

      await chromeApi.storage.local.set({ lastPort: port });
      await saveStatus({
        state: 'connected',
        connected: true,
        port,
        enforcing: Boolean(lockState.enforcing),
        mode: lockState.mode || 'off',
        phase: lockState.phase || 'inactive',
        focusMode: lockState.focusMode || '',
        focusStatus: lockState.focusStatus || '',
        focusLabel: lockState.focusLabel || '',
        displayTime: lockState.displayTime || '',
        remainingSeconds:
          typeof lockState.remainingSeconds === 'number' && Number.isFinite(lockState.remainingSeconds)
            ? Math.max(0, Math.floor(lockState.remainingSeconds))
            : 0,
        incognitoAllowed,
        activeRuleCount: ruleApply.count,
        lastError: ruleApply.error ? '规则同步出现异常，将在下次心跳重试。' : null,
      });
    };

    let confirmedAuthFailed = false;
    let confirmedForbiddenOrigin = false;
    const recordConfirmedAuthError = (result) => {
      confirmedAuthFailed = true;
      if (result.errorCode === 'FORBIDDEN_ORIGIN' || result.status === 403) {
        confirmedForbiddenOrigin = true;
      }
    };
    if (portsToTry.length > 0) {
      const primaryPort = portsToTry[0];
      const primaryResult = await tryHeartbeatOnPort(primaryPort, token, heartbeatBody);
      if (primaryResult.kind === 'ok') {
        await handleHeartbeatSuccess(primaryPort, primaryResult);
        return;
      }
      if (primaryResult.kind === 'auth_error' && primaryResult.confirmedLifeManager) {
        recordConfirmedAuthError(primaryResult);
      }

      const fallbackPorts = portsToTry.slice(1);
      if (fallbackPorts.length > 0) {
        const fallbackResults = await Promise.all(
          fallbackPorts.map(async (port) => ({
            port,
            result: await tryHeartbeatOnPort(port, token, heartbeatBody),
          })),
        );
        for (const { port, result } of fallbackResults) {
          if (result.kind === 'ok') {
            await handleHeartbeatSuccess(port, result);
            return;
          }
          if (result.kind === 'auth_error' && result.confirmedLifeManager) {
            recordConfirmedAuthError(result);
          }
        }
      }
    }

    if (confirmedAuthFailed) {
      sessionState.consecutiveFailures = DEAD_MAN_MAX_FAILURES;
      sessionState.lastSuccessAtMs = 0;
      lastSuccessMonoMs = 0;
      sessionState.lastLockState = null;
      const cleared = await clearAllSessionRules();
      await saveStatus({
        state: 'invalid_token',
        connected: false,
        enforcing: !cleared && sessionState.activeRuleCount > 0,
        mode: 'off',
        phase: 'inactive',
        focusMode: '',
        focusStatus: '',
        focusLabel: '',
        displayTime: '',
        remainingSeconds: 0,
        incognitoAllowed,
        activeRuleCount: cleared ? 0 : sessionState.activeRuleCount,
        lastError: confirmedForbiddenOrigin
          ? '该配对码已绑定到另一份浏览器扩展，请先在 青竹 设置中点击「重置配对码」，再重新粘贴连接。'
          : '配对码无效或已在 青竹 中重置，请重新复制粘贴配对码。',
      });
      return;
    }

    // TM-05: 死人开关（Dead Man's Switch）：第 1~2 次失败保留规则并报告 retrying；
    // SW 存活期优先使用单调时钟，跨 SW 重启结合失败次数与墙钟回拨/超大跳变防护；
    // 满 3 次或距上次成功超过 45 秒时立刻清空全部规则并置为 disconnected。
    const hadActiveProtection = sessionState.activeRuleCount > 0 || sessionState.lastSuccessAtMs > 0;
    sessionState.consecutiveFailures += 1;
    const shouldClearRules = !hadActiveProtection
      || sessionState.consecutiveFailures >= DEAD_MAN_MAX_FAILURES
      || isHeartbeatCacheExpired();

    if (!shouldClearRules) {
      await persistSessionState();
      await saveStatus({
        state: 'retrying',
        connected: false,
        enforcing: Boolean(sessionState.lastLockState?.enforcing && sessionState.activeRuleCount > 0),
        mode: sessionState.lastLockState?.mode || 'off',
        phase: sessionState.lastLockState?.phase || 'inactive',
        focusMode: sessionState.lastLockState?.focusMode || '',
        focusStatus: sessionState.lastLockState?.focusStatus || '',
        focusLabel: sessionState.lastLockState?.focusLabel || '',
        displayTime: sessionState.lastLockState?.displayTime || '',
        remainingSeconds:
          typeof sessionState.lastLockState?.remainingSeconds === 'number'
            ? Math.max(0, Math.floor(sessionState.lastLockState.remainingSeconds))
            : 0,
        incognitoAllowed,
        activeRuleCount: sessionState.activeRuleCount,
        consecutiveFailures: sessionState.consecutiveFailures,
        lastError: RETRYING_ERROR_TEXT,
      });
      return;
    }

    sessionState.lastLockState = null;
    sessionState.lastSuccessAtMs = 0;
    lastSuccessMonoMs = 0;
    const cleared = await clearAllSessionRules();
    await saveStatus({
      state: 'disconnected',
      connected: false,
      enforcing: !cleared && sessionState.activeRuleCount > 0,
      mode: 'off',
      phase: 'inactive',
      focusMode: '',
      focusStatus: '',
      focusLabel: '',
      displayTime: '',
      remainingSeconds: 0,
      incognitoAllowed,
      activeRuleCount: cleared ? 0 : sessionState.activeRuleCount,
      lastError: cleared
        ? DISCONNECTED_ERROR_TEXT
        : '未检测到 青竹 运行，但清空拦截规则失败，将在下次轮询重试。',
    });
  };

  const schedulePoll = ({ forceNew = false } = {}) => {
    if (!inFlightPoll) {
      const run = executePollOnce().finally(() => {
        inFlightPoll = null;
        if (queuedPoll) {
          const next = queuedPoll;
          queuedPoll = null;
          const rerun = schedulePoll({ forceNew: false });
          rerun.then(next.resolve, next.reject);
        }
      });
      inFlightPoll = run;
      return run;
    }

    if (!forceNew) {
      return inFlightPoll;
    }

    if (!queuedPoll) {
      let resolveFn;
      let rejectFn;
      const promise = new Promise((resolve, reject) => {
        resolveFn = resolve;
        rejectFn = reject;
      });
      queuedPoll = { promise, resolve: resolveFn, reject: rejectFn };
    }
    return queuedPoll.promise;
  };

  const triggerNavigationHeartbeat = (url) => {
    if (url !== undefined && !isHttpUrl(url)) {
      return;
    }
    const currentMono = monotonicNow();
    if (currentMono - lastNavHeartbeatMonoMs < NAV_HEARTBEAT_MIN_GAP_MS) {
      return;
    }
    if (lastSuccessMonoMs > 0 && currentMono - lastSuccessMonoMs < NAV_HEARTBEAT_MIN_GAP_MS) {
      return;
    }
    lastNavHeartbeatMonoMs = currentMono;
    void schedulePoll({ forceNew: false });
  };

  const handleSpaNavigation = async (tabId, url) => {
    if (!isHttpUrl(url)) return;
    await ensureSessionStateLoaded();
    if (!sessionState.lastLockState?.enforcing) return;
    if (isHeartbeatCacheExpired() || isHeartbeatCacheUnverifiedAfterRestart()) {
      // 超过 45 秒未收到主程序心跳，或 SW 重启后缺少/越界墙钟基准时先检活，避免按过期缓存误拦截 SPA 站内跳转
      await schedulePoll({ forceNew: false });
      if (
        !sessionState.lastLockState?.enforcing
        || lastSuccessMonoMs <= 0
        || isHeartbeatCacheExpired()
      ) {
        return;
      }
      if (typeof chromeApi?.tabs?.get === 'function') {
        try {
          const liveTab = await chromeApi.tabs.get(tabId);
          const liveUrl = typeof liveTab?.url === 'string' && liveTab.url
            ? liveTab.url
            : (typeof liveTab?.pendingUrl === 'string' ? liveTab.pendingUrl : '');
          if (!liveUrl || liveUrl !== url) {
            return;
          }
        } catch {
          return;
        }
      }
    }
    await enforceTabUrl(tabId, url, sessionState.lastLockState);
  };

  const ensureKeepAliveAlarm = async () => {
    if (!chromeApi?.alarms) return;
    if (alarmEnsurePromise) {
      return alarmEnsurePromise;
    }
    alarmEnsurePromise = (async () => {
      try {
        const existing = chromeApi.alarms.get
          ? await chromeApi.alarms.get(KEEPALIVE_ALARM_NAME)
          : null;
        if (!existing || existing.periodInMinutes !== KEEPALIVE_ALARM_PERIOD_MINUTES) {
          await Promise.resolve(
            chromeApi.alarms.create(KEEPALIVE_ALARM_NAME, {
              periodInMinutes: KEEPALIVE_ALARM_PERIOD_MINUTES,
            }),
          );
        }
      } catch {
        try {
          await Promise.resolve(
            chromeApi.alarms.create(KEEPALIVE_ALARM_NAME, {
              periodInMinutes: KEEPALIVE_ALARM_PERIOD_MINUTES,
            }),
          );
        } catch {
          // Ignore alarm creation error in restricted test/browser contexts
        }
      } finally {
        alarmEnsurePromise = null;
      }
    })();
    return alarmEnsurePromise;
  };

  const ensurePollingLoop = () => {
    void ensureKeepAliveAlarm();
    if (intervalId === null) {
      intervalId = setIntervalFn(() => {
        void schedulePoll({ forceNew: false });
      }, POLL_INTERVAL_MS);
    }
  };

  const handleRuntimeMessage = (message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    if (message.type === 'SAVE_TOKEN') {
      const token = typeof message.token === 'string' ? message.token.trim() : '';
      if (token !== '' && !/^[!-~]+$/.test(token)) {
        sendResponse({
          ok: false,
          error: '配对码格式无效，请仅粘贴 青竹 生成的英文/数字配对码。',
        });
        return true;
      }
      const storagePatch = { pairingToken: token };
      if ('customPort' in message) {
        storagePatch.customPort = parseValidPort(message.customPort);
      }
      void chromeApi.storage.local.set(storagePatch)
        .then(() => schedulePoll({ forceNew: true }))
        .then(() => chromeApi.storage.local.get(['guardStatus']))
        .then((res) => sendResponse({ ok: true, guardStatus: res.guardStatus || null }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message.type === 'SYNC_NOW') {
      void schedulePoll({ forceNew: true })
        .then(() => chromeApi.storage.local.get(['guardStatus']))
        .then((res) => sendResponse({ ok: true, guardStatus: res.guardStatus || null }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    return false;
  };

  const registerListeners = () => {
    if (listenersRegistered) return;
    listenersRegistered = true;

    chromeApi?.runtime?.onInstalled?.addListener?.(() => {
      ensurePollingLoop();
      void schedulePoll({ forceNew: false });
    });

    chromeApi?.runtime?.onStartup?.addListener?.(() => {
      ensurePollingLoop();
      void schedulePoll({ forceNew: false });
    });

    chromeApi?.alarms?.onAlarm?.addListener?.((alarm) => {
      if (alarm?.name === KEEPALIVE_ALARM_NAME) {
        ensurePollingLoop();
        void schedulePoll({ forceNew: false });
      }
    });

    chromeApi?.runtime?.onMessage?.addListener?.(handleRuntimeMessage);

    chromeApi?.webNavigation?.onHistoryStateUpdated?.addListener?.((details) => {
      if (!details || details.frameId !== 0 || typeof details.tabId !== 'number' || typeof details.url !== 'string') {
        return;
      }
      void handleSpaNavigation(details.tabId, details.url);
      triggerNavigationHeartbeat(details.url);
    });

    chromeApi?.webNavigation?.onBeforeNavigate?.addListener?.((details) => {
      if (!details || details.frameId !== 0 || typeof details.url !== 'string') {
        return;
      }
      triggerNavigationHeartbeat(details.url);
    });

    chromeApi?.tabs?.onUpdated?.addListener?.((tabId, changeInfo) => {
      if (typeof changeInfo?.url !== 'string') {
        return;
      }
      void handleSpaNavigation(tabId, changeInfo.url);
      triggerNavigationHeartbeat(changeInfo.url);
    });

    chromeApi?.tabs?.onActivated?.addListener?.(() => {
      triggerNavigationHeartbeat();
    });
  };

  const start = ({ skipInitialPoll = false } = {}) => {
    registerListeners();
    ensurePollingLoop();
    if (!skipInitialPoll) {
      void schedulePoll({ forceNew: false });
    }
  };

  const stop = () => {
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
  };

  return {
    start,
    stop,
    pollOnce: (options) => schedulePoll(options),
    ensureKeepAliveAlarm,
    applyRulesFromState,
    scanAndEnforceOpenTabs,
    enforceTabUrl,
    handleRuntimeMessage,
    getSessionStateSnapshot: () => ({ ...sessionState }),
  };
};

if (typeof chrome !== 'undefined' && !globalThis.__LM_FOCUS_GUARD_MANUAL_INIT__) {
  const runtime = createFocusGuardBackground();
  runtime.start();
}
