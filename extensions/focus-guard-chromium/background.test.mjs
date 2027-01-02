// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  KEEPALIVE_ALARM_NAME,
  KEEPALIVE_ALARM_PERIOD_MINUTES,
  SESSION_STATE_KEY,
  createFocusGuardBackground,
} from './background.js';

const BLOCKED_BASE_URL = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/blocked.html';

const createMockChrome = ({
  localStore = {},
  sessionStore = {},
  initialSessionRules = [],
  tabs = [],
  existingAlarms = {},
  incognitoAllowed = true,
  failUpdateSessionRules = false,
} = {}) => {
  const localData = { ...localStore };
  const sessionData = { ...sessionStore };
  let sessionRules = [...initialSessionRules];
  const alarmsMap = new Map(Object.entries(existingAlarms));

  const listeners = {
    onInstalled: [],
    onStartup: [],
    onAlarm: [],
    onMessage: [],
    onHistoryStateUpdated: [],
    onBeforeNavigate: [],
    onTabUpdated: [],
    onTabActivated: [],
  };

  const makeArea = (backing) => ({
    get: vi.fn(async (keys) => {
      if (!keys) return { ...backing };
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (k in backing) out[k] = backing[k];
      }
      return out;
    }),
    set: vi.fn(async (patch) => {
      Object.assign(backing, patch);
    }),
  });

  const updateSessionRules = vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
    if (failUpdateSessionRules) {
      throw new Error('DNR updateSessionRules failure');
    }
    const removeSet = new Set(removeRuleIds);
    sessionRules = sessionRules.filter((r) => !removeSet.has(r.id)).concat(addRules);
  });

  const getSessionRules = vi.fn(async () => [...sessionRules]);
  const tabsQuery = vi.fn(async () => tabs.map((t) => ({ ...t })));
  const tabsUpdate = vi.fn(async (tabId, props) => {
    const found = tabs.find((t) => t.id === tabId);
    if (found && props.url) found.url = props.url;
    return found || { id: tabId, ...props };
  });

  const alarmsGet = vi.fn(async (name) => alarmsMap.get(name));
  const alarmsCreate = vi.fn((name, info) => {
    alarmsMap.set(name, { name, ...info });
  });

  const chromeApi = {
    storage: {
      local: makeArea(localData),
      session: makeArea(sessionData),
    },
    declarativeNetRequest: {
      getSessionRules,
      updateSessionRules,
    },
    runtime: {
      getURL: vi.fn((rel) => `chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/${rel}`),
      getManifest: vi.fn(() => ({ version: '1.0.0' })),
      onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
      onStartup: { addListener: (fn) => listeners.onStartup.push(fn) },
      onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
    },
    extension: {
      isAllowedIncognitoAccess: vi.fn((cb) => cb(incognitoAllowed)),
    },
    alarms: {
      get: alarmsGet,
      create: alarmsCreate,
      onAlarm: { addListener: (fn) => listeners.onAlarm.push(fn) },
    },
    tabs: {
      query: tabsQuery,
      update: tabsUpdate,
      onUpdated: { addListener: (fn) => listeners.onTabUpdated.push(fn) },
      onActivated: { addListener: (fn) => listeners.onTabActivated.push(fn) },
    },
    webNavigation: {
      onHistoryStateUpdated: { addListener: (fn) => listeners.onHistoryStateUpdated.push(fn) },
      onBeforeNavigate: { addListener: (fn) => listeners.onBeforeNavigate.push(fn) },
    },
  };

  return {
    chromeApi,
    localData,
    sessionData,
    listeners,
    getCurrentRules: () => [...sessionRules],
    spies: {
      updateSessionRules,
      getSessionRules,
      tabsQuery,
      tabsUpdate,
      alarmsGet,
      alarmsCreate,
    },
  };
};

const makeJsonResponse = (status, body, headers = {}) => {
  const headerMap = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) ?? null,
    },
    json: async () => body,
  };
};

const makeEnforcingState = (overrides = {}) => ({
  active: true,
  enforcing: true,
  phase: 'locked',
  mode: 'work-focus',
  focusLabel: '高数冲刺',
  displayTime: '24:30',
  remainingSeconds: 1470,
  siteListMode: 'blacklist',
  siteRules: [
    { id: 'site:bilibili.com', pattern: 'bilibili.com', label: 'B 站', enabled: true },
    { id: 'site:youtube.com', pattern: 'youtube.com', label: 'YouTube', enabled: true },
  ],
  siteAllowExceptions: [
    { id: 'allow:bili', pattern: 'bilibili.com/video/BV1study', enabled: true },
    { id: 'allow:yt', pattern: 'youtube.com/watch?v=AbCdEf', enabled: true },
  ],
  ...overrides,
});

describe('focus-guard-chromium background', () => {
  const cleanups = [];

  const makePingOkResponse = () =>
    makeJsonResponse(
      200,
      { ok: true, service: 'lifemanager-focus-lock' },
      { 'X-LifeManager-Bridge': 'focus-lock' },
    );

  const isPingUrl = (url) => String(url).includes('/v1/focus-lock/ping');

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()();
    }
  });

  it('死人开关在第 1~2 次失联时保留规则并报告 retrying，满 3 次或超 45 秒才清空规则并置为 disconnected', async () => {
    let currentTime = 100_000;
    let bridgeAlive = true;
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_valid_token_1234' },
    });

    const fetchImpl = vi.fn(async (url) => {
      if (bridgeAlive && String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => currentTime,
    });
    cleanups.push(() => bg.stop());

    // 首次心跳成功，下发 DNR 规则
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('connected');
    expect(mock.localData.guardStatus.enforcing).toBe(true);
    expect(mock.getCurrentRules().length).toBeGreaterThan(0);
    const activeRuleCountBeforeDrop = mock.getCurrentRules().length;

    // 主程序失联：第 1 次失败（+5s）-> retrying，规则不清空
    bridgeAlive = false;
    currentTime += 5000;
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('retrying');
    expect(mock.localData.guardStatus.enforcing).toBe(true);
    expect(mock.localData.guardStatus.activeRuleCount).toBe(activeRuleCountBeforeDrop);
    expect(mock.localData.guardStatus.lastError).toBe('主程序暂时失联，正在重试（超过 45 秒将自动解除拦截）');
    expect(mock.getCurrentRules().length).toBe(activeRuleCountBeforeDrop);

    // 第 2 次失败（+10s）-> 仍为 retrying，规则不清空
    currentTime += 5000;
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('retrying');
    expect(mock.getCurrentRules().length).toBe(activeRuleCountBeforeDrop);

    // 第 3 次失败（+15s）-> 清空规则并置为 disconnected
    currentTime += 5000;
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('disconnected');
    expect(mock.localData.guardStatus.enforcing).toBe(false);
    expect(mock.localData.guardStatus.activeRuleCount).toBe(0);
    expect(mock.localData.guardStatus.lastError).toBe('未检测到 青竹 运行，网站拦截已自动解除');
    expect(mock.getCurrentRules()).toEqual([]);
  });

  it('SW 重启后从 chrome.storage.session 恢复状态不误清规则，且规则未变时不重复重建 DNR', async () => {
    let currentTime = 200_000;
    let remainingSeconds = 1500;
    let bridgeAlive = true;

    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_valid_token_5678' },
    });

    const fetchImpl = vi.fn(async (url) => {
      if (bridgeAlive && String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          {
            ok: true,
            state: makeEnforcingState({
              remainingSeconds,
              displayTime: `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`,
            }),
          },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    // 第 1 个 SW 实例建立连接并写入 session storage
    const sw1 = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => currentTime,
    });
    cleanups.push(() => sw1.stop());
    await sw1.pollOnce();

    expect(mock.spies.updateSessionRules).toHaveBeenCalledTimes(1);
    expect(mock.sessionData[SESSION_STATE_KEY]).toMatchObject({
      consecutiveFailures: 0,
      lastSuccessAtMs: 200_000,
      activeRuleCount: mock.getCurrentRules().length,
    });

    // 同规则下仅倒计时递减：签名去重生效，不重复调用 updateSessionRules
    currentTime += 5000;
    remainingSeconds = 1495;
    await sw1.pollOnce();
    expect(mock.spies.updateSessionRules).toHaveBeenCalledTimes(1);

    // 模拟 MV3 SW 休眠后冷启动（全新实例共享同一 session/local storage 与现有 DNR 规则）
    const sw2 = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => currentTime,
    });
    cleanups.push(() => sw2.stop());

    // 冷启动后 4 秒内偶发一次网络超时：恢复了 lastSuccessAtMs，不误清规则
    bridgeAlive = false;
    currentTime += 4000;
    await sw2.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('retrying');
    expect(mock.getCurrentRules().length).toBeGreaterThan(0);

    // 网络恢复后再次心跳：规则签名一致，不触发无谓 DNR 重建
    bridgeAlive = true;
    currentTime += 3000;
    remainingSeconds = 1488;
    await sw2.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('connected');
    expect(mock.spies.updateSessionRules).toHaveBeenCalledTimes(1);
  });

  it('pollInFlight 串行队列确保 SAVE_TOKEN 带着新配对码与自定义端口跑完新一轮请求后才返回状态', async () => {
    let releaseFirstPoll;
    const firstPollBlocker = new Promise((resolve) => {
      releaseFirstPoll = resolve;
    });

    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_old_token' },
    });

    const observedAuthHeaders = [];
    const observedPorts = [];

    const fetchImpl = vi.fn(async (url, init) => {
      const port = Number(new URL(url).port);
      if (isPingUrl(url)) {
        if (port === 54321 || port === 47831) return makePingOkResponse();
        throw new Error('ECONNREFUSED');
      }
      const auth = init?.headers?.Authorization || '';
      observedAuthHeaders.push(auth);
      observedPorts.push(port);

      if (auth === 'Bearer lmfg_old_token') {
        await firstPollBlocker;
        return makeJsonResponse(
          401,
          { ok: false, errorCode: 'INVALID_TOKEN' },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      if (auth === 'Bearer lmfg_new_token' && port === 54321) {
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 300_000,
    });
    cleanups.push(() => bg.stop());

    // 启动首轮旧 token 轮询并挂起在 fetch 上
    const firstPollPromise = bg.pollOnce();

    // 首轮尚未返回时，弹窗提交新 token + 自定义端口 54321
    const saveResponsePromise = new Promise((resolve) => {
      const asyncFlag = bg.handleRuntimeMessage(
        { type: 'SAVE_TOKEN', token: 'lmfg_new_token', customPort: 54321 },
        {},
        resolve,
      );
      expect(asyncFlag).toBe(true);
    });

    // 放行首轮旧 token 请求
    releaseFirstPoll();
    await firstPollPromise;
    const saveResponse = await saveResponsePromise;

    expect(saveResponse.ok).toBe(true);
    expect(saveResponse.guardStatus.state).toBe('connected');
    expect(saveResponse.guardStatus.port).toBe(54321);
    expect(observedAuthHeaders).toContain('Bearer lmfg_new_token');
    expect(observedPorts).toContain(54321);
  });

  it('扫描端口遇到非 LifeManager 服务返回 401/403 不中断，继续命中后续 LifeManager 端口', async () => {
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_good_token' },
    });

    const fetchImpl = vi.fn(async (url) => {
      const port = Number(new URL(url).port);
      if (port === 47831) {
        if (isPingUrl(url)) {
          return makeJsonResponse(404, { error: 'Not LifeManager' });
        }
        // 其他无关本地服务占用了 47831 并返回 401（无 LifeManager 响应头与错误码）
        return makeJsonResponse(401, { error: 'Unauthorized from another app' });
      }
      if (port === 47832) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState({ enforcing: false, mode: 'off' }) },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 400_000,
    });
    cleanups.push(() => bg.stop());

    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('connected');
    expect(mock.localData.guardStatus.port).toBe(47832);
    expect(mock.localData.lastPort).toBe(47832);
  });

  it('锁定生效时重定向已打开的受限标签页，并实时拦截 SPA History 与 tabs.onUpdated 站内跳转', async () => {
    let currentTime = 500_000;
    const tabs = [
      { id: 1, url: 'https://www.bilibili.com/' },
      { id: 2, url: 'https://www.bilibili.com/video/BV1study?p=1' },
      { id: 3, url: 'https://docs.python.org/3/' },
      { id: 4, url: 'https://www.youtube.com/watch?v=AbCdEf' },
    ];
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_spa_token' },
      tabs,
    });

    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState({ remainingSeconds: 900, displayTime: '15:00' }) },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => currentTime,
    });
    cleanups.push(() => bg.stop());
    bg.start({ skipInitialPoll: true });

    // 1. 锁定开始：仅重定向已打开且被拦的 tab 1，放行学习例外 tab 2 / 4 与正常站点 tab 3
    await bg.pollOnce();
    expect(mock.spies.tabsUpdate).toHaveBeenCalledTimes(1);
    expect(mock.spies.tabsUpdate).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        url: expect.stringContaining(`${BLOCKED_BASE_URL}?`),
      }),
    );
    const redirectedUrl1 = new URL(mock.spies.tabsUpdate.mock.calls[0][1].url);
    expect(redirectedUrl1.searchParams.get('remainingSeconds')).toBe('900');
    expect(redirectedUrl1.searchParams.get('displayTime')).toBe('15:00');
    expect(redirectedUrl1.searchParams.get('rule')).toBe('B 站');

    // 2. B 站学习例外标签页内发生 SPA history.pushState 跳转到娱乐视频 -> 立即拦截
    currentTime += 1000;
    for (const listener of mock.listeners.onHistoryStateUpdated) {
      listener({ frameId: 0, tabId: 2, url: 'https://www.bilibili.com/video/BV1entertainment' });
    }
    await vi.waitFor(() => {
      expect(mock.spies.tabsUpdate).toHaveBeenCalledWith(
        2,
        expect.objectContaining({ url: expect.stringContaining(`${BLOCKED_BASE_URL}?`) }),
      );
    });

    // 3. YouTube 学习例外标签页通过 tabs.onUpdated 跳转到其他视频 -> 立即拦截
    currentTime += 1000;
    for (const listener of mock.listeners.onTabUpdated) {
      listener(4, { url: 'https://www.youtube.com/watch?v=Distract999' });
    }
    await vi.waitFor(() => {
      expect(mock.spies.tabsUpdate).toHaveBeenCalledWith(
        4,
        expect.objectContaining({ url: expect.stringContaining(`${BLOCKED_BASE_URL}?`) }),
      );
    });
  });

  it('alarms 使用 0.5 分钟最小周期且不重置已有闹钟；休眠超 45 秒后导航事件立即触发检活放行', async () => {
    let currentTime = 600_000;
    let bridgeAlive = true;
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_alarm_token' },
    });

    const fetchImpl = vi.fn(async (url) => {
      if (bridgeAlive && String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => currentTime,
    });
    cleanups.push(() => bg.stop());

    bg.start({ skipInitialPoll: true });
    await bg.ensureKeepAliveAlarm();
    expect(mock.spies.alarmsCreate).toHaveBeenCalledTimes(1);
    expect(mock.spies.alarmsCreate).toHaveBeenCalledWith(KEEPALIVE_ALARM_NAME, {
      periodInMinutes: KEEPALIVE_ALARM_PERIOD_MINUTES,
    });

    // 再次检查时已有同周期闹钟，不得重复 create 重置倒计时
    await bg.ensureKeepAliveAlarm();
    expect(mock.spies.alarmsCreate).toHaveBeenCalledTimes(1);

    // 连接锁定后，主程序退出并经过 50 秒，用户导航打开网页 -> 立即触发心跳并清规则放行
    await bg.pollOnce();
    expect(mock.getCurrentRules().length).toBeGreaterThan(0);

    bridgeAlive = false;
    currentTime += 50_000;
    for (const listener of mock.listeners.onBeforeNavigate) {
      listener({ frameId: 0, tabId: 9, url: 'https://www.bilibili.com/' });
    }

    await vi.waitFor(() => {
      expect(mock.localData.guardStatus.state).toBe('disconnected');
      expect(mock.getCurrentRules()).toEqual([]);
    });
  });

  it('DNR updateSessionRules 异常被 try/catch 隔离，不拖垮 lastPort 与 guardStatus 状态同步', async () => {
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_dnr_err_token' },
      failUpdateSessionRules: true,
    });

    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    cleanups.push(() => warnSpy.mockRestore());

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 700_000,
    });
    cleanups.push(() => bg.stop());

    await expect(bg.pollOnce()).resolves.toBeUndefined();
    expect(mock.localData.lastPort).toBe(47831);
    expect(mock.localData.guardStatus.state).toBe('connected');
    expect(mock.localData.guardStatus.connected).toBe(true);
  });

  it('EXT-13: 规则数变化后立刻补发一次心跳上报最新 activeRuleCount，避免滞后 5 秒', async () => {
    const reportedCounts = [];
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_fresh_count_token' },
    });

    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        const body = JSON.parse(String(init?.body || '{}'));
        reportedCounts.push(body.activeRuleCount);
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 800_000,
    });
    cleanups.push(() => bg.stop());

    await bg.pollOnce();
    const expectedRuleCount = mock.getCurrentRules().length;
    expect(expectedRuleCount).toBeGreaterThan(0);
    expect(reportedCounts).toEqual([0, expectedRuleCount]);
  });

  it('TM-04 & TM-05: 透传 focusMode/focusStatus 并在 SW 存活期内免疫墙钟跳变与回拨', async () => {
    let wallNowMs = 900_000;
    let monoNowMs = 1_000;
    let bridgeAlive = true;
    const tabs = [{ id: 10, url: 'https://www.bilibili.com/' }];
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_tm04_tm05_token' },
      tabs,
    });

    const fetchImpl = vi.fn(async (url) => {
      if (bridgeAlive && String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          {
            ok: true,
            state: makeEnforcingState({
              focusMode: 'stopwatch',
              focusStatus: 'paused',
              remainingSeconds: 95,
              displayTime: '01:35',
            }),
          },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => wallNowMs,
      monoNow: () => monoNowMs,
    });
    cleanups.push(() => bg.stop());

    await bg.pollOnce();
    expect(mock.localData.guardStatus.focusMode).toBe('stopwatch');
    expect(mock.localData.guardStatus.focusStatus).toBe('paused');
    const redirectedUrl = new URL(mock.spies.tabsUpdate.mock.calls[0][1].url);
    expect(redirectedUrl.searchParams.get('focusMode')).toBe('stopwatch');
    expect(redirectedUrl.searchParams.get('focusStatus')).toBe('paused');

    // 墙钟前跳 120s 但单调时钟仅推进 5s：第 1 次失败不得因墙钟跳变立即清空规则
    bridgeAlive = false;
    wallNowMs += 120_000;
    monoNowMs += 5_000;
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('retrying');
    expect(mock.getCurrentRules().length).toBeGreaterThan(0);

    // 墙钟回拨 600s 但单调时钟累计推进 46s：必须按单调时钟及时解除规则
    wallNowMs -= 600_000;
    monoNowMs += 41_000;
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('disconnected');
    expect(mock.getCurrentRules()).toEqual([]);
  });

  it('超过 45 秒失联后 SPA 站内跳转先检活：主程序已退出时不误拦截并清空规则，主程序仍在线时继续拦截', async () => {
    let currentTime = 1_000_000;
    let monoTime = 1_000;
    let bridgeAlive = true;
    const tabs = [
      { id: 2, url: 'https://www.bilibili.com/video/BV1study?p=1' },
    ];
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_spa_deadman_token' },
      tabs,
    });

    const fetchImpl = vi.fn(async (url) => {
      if (bridgeAlive && String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => currentTime,
      monoNow: () => monoTime,
    });
    cleanups.push(() => bg.stop());
    bg.start({ skipInitialPoll: true });

    await bg.pollOnce();
    expect(mock.getCurrentRules().length).toBeGreaterThan(0);

    // 场景 1：主程序仍在线，但经过 50 秒未轮询后触发 SPA 跳转 -> 刷新心跳并继续拦截
    currentTime += 50_000;
    monoTime += 50_000;
    for (const listener of mock.listeners.onHistoryStateUpdated) {
      listener({ frameId: 0, tabId: 2, url: 'https://www.bilibili.com/video/BV1distract1' });
    }
    await vi.waitFor(() => {
      expect(mock.spies.tabsUpdate).toHaveBeenCalledTimes(1);
    });
    expect(mock.spies.tabsUpdate).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ url: expect.stringContaining(`${BLOCKED_BASE_URL}?`) }),
    );

    // 场景 2：主程序已退出且超过 50 秒未收到心跳后触发 SPA 跳转 -> 先检活并放行，不再按过期缓存重定向
    bridgeAlive = false;
    currentTime += 50_000;
    monoTime += 50_000;
    mock.spies.tabsUpdate.mockClear();
    for (const listener of mock.listeners.onHistoryStateUpdated) {
      listener({ frameId: 0, tabId: 2, url: 'https://www.bilibili.com/video/BV1distract2' });
    }
    await vi.waitFor(() => {
      expect(mock.localData.guardStatus.state).toBe('disconnected');
      expect(mock.getCurrentRules()).toEqual([]);
    });
    expect(mock.spies.tabsUpdate).not.toHaveBeenCalled();
  });

  it('SW 冷启动遇到超 24h 墙钟跳变/回拨时强制先检活再决定 SPA 拦截，且检活期间标签页已切走至允许站点时不劫持跳转', async () => {
    // 场景 1：SW 重启后（lastSuccessMonoMs=0）距上次心跳已超 25 小时且主程序已离线 -> 强制检活且不得按陈旧缓存拦截
    const staleWallMs = 1_000_000;
    const wokeWallMs = staleWallMs + 25 * 60 * 60 * 1000;
    const mockStale = createMockChrome({
      localStore: { pairingToken: 'lmfg_sw_restart_stale_token' },
      sessionStore: {
        [SESSION_STATE_KEY]: {
          consecutiveFailures: 0,
          lastSuccessAtMs: staleWallMs,
          activeRuleCount: 5,
          lastRulesSig: 'sig-old',
          lastLockState: makeEnforcingState(),
        },
      },
    });
    const deadFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const bgStale = createFocusGuardBackground({
      chromeApi: mockStale.chromeApi,
      fetchImpl: deadFetch,
      now: () => wokeWallMs,
      monoNow: () => 500,
    });
    cleanups.push(() => bgStale.stop());
    bgStale.start({ skipInitialPoll: true });

    for (const listener of mockStale.listeners.onHistoryStateUpdated) {
      listener({ frameId: 0, tabId: 3, url: 'https://www.bilibili.com/video/BV1distract' });
    }
    await vi.waitFor(() => {
      expect(deadFetch).toHaveBeenCalled();
    });
    await Promise.resolve();
    expect(mockStale.spies.tabsUpdate).not.toHaveBeenCalled();

    // 场景 2：超过 45 秒失联后 SPA 跳转触发异步检活；检活期间标签页已切到允许页面 -> 不得劫持当前允许页
    let nowMs = 2_000_000;
    let monoMs = 1_000;
    let releaseHeartbeat;
    const tabs = [{ id: 8, url: 'https://www.bilibili.com/video/BV1distract' }];
    const mockRace = createMockChrome({
      localStore: { pairingToken: 'lmfg_spa_race_token' },
      tabs,
    });
    mockRace.chromeApi.tabs.get = vi.fn(async (tabId) => tabs.find((t) => t.id === tabId));

    let pollCount = 0;
    const delayedFetch = vi.fn(async (url) => {
      if (!String(url).includes(':47831/')) {
        throw new Error('ECONNREFUSED');
      }
      if (isPingUrl(url)) return makePingOkResponse();
      pollCount += 1;
      if (pollCount === 3) {
        await new Promise((resolve) => {
          releaseHeartbeat = resolve;
        });
      }
      return makeJsonResponse(
        200,
        { ok: true, state: makeEnforcingState() },
        { 'X-LifeManager-Bridge': 'focus-lock' },
      );
    });

    const bgRace = createFocusGuardBackground({
      chromeApi: mockRace.chromeApi,
      fetchImpl: delayedFetch,
      now: () => nowMs,
      monoNow: () => monoMs,
    });
    cleanups.push(() => bgRace.stop());
    bgRace.start({ skipInitialPoll: true });

    await bgRace.pollOnce();
    mockRace.spies.tabsUpdate.mockClear();

    // 50 秒后触发 SPA 跳转进入阻塞检活，此时用户在检活完成前切到了允许的文档页
    nowMs += 50_000;
    monoMs += 50_000;
    for (const listener of mockRace.listeners.onHistoryStateUpdated) {
      listener({ frameId: 0, tabId: 8, url: 'https://www.bilibili.com/video/BV1distract' });
    }
    await vi.waitFor(() => {
      expect(typeof releaseHeartbeat).toBe('function');
    });
    tabs[0].url = 'https://docs.python.org/3/';
    releaseHeartbeat();
    await vi.waitFor(() => {
      expect(mockRace.chromeApi.tabs.get).toHaveBeenCalledWith(8);
    });
    await Promise.resolve();
    expect(mockRace.spies.tabsUpdate).not.toHaveBeenCalled();

    // 场景 3：SAVE_TOKEN 拒绝前导零自定义端口字符串（例如 "0080"）并置为 null
    const saveRes = await new Promise((resolve) => {
      bgRace.handleRuntimeMessage(
        { type: 'SAVE_TOKEN', token: 'lmfg_spa_race_token', customPort: '0080' },
        {},
        resolve,
      );
    });
    expect(saveRes.ok).toBe(true);
    expect(mockRace.localData.customPort).toBeNull();
  });

  it('清空 DNR 规则失败时如实保留 activeRuleCount 并在下次轮询重试，且捕获异步 alarms.create 异常', async () => {
    let failClear = false;
    let bridgeAlive = true;
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_clear_fail_token' },
    });
    const baseUpdate = mock.chromeApi.declarativeNetRequest.updateSessionRules;
    mock.chromeApi.declarativeNetRequest.updateSessionRules = vi.fn(async (opts) => {
      if (failClear && (!opts.addRules || opts.addRules.length === 0)) {
        throw new Error('DNR clear transient error');
      }
      return baseUpdate(opts);
    });
    mock.chromeApi.alarms.create = vi.fn(async () => {
      throw new Error('alarm quota error');
    });

    const fetchImpl = vi.fn(async (url) => {
      if (bridgeAlive && String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          200,
          { ok: true, state: makeEnforcingState() },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    cleanups.push(() => warnSpy.mockRestore());

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 3_000_000,
    });
    cleanups.push(() => bg.stop());

    await expect(bg.ensureKeepAliveAlarm()).resolves.toBeUndefined();
    await bg.pollOnce();
    const initialCount = mock.getCurrentRules().length;
    expect(initialCount).toBeGreaterThan(0);

    // 断连满 3 次且清空规则失败 -> 不得谎报 activeRuleCount=0
    bridgeAlive = false;
    failClear = true;
    await bg.pollOnce();
    await bg.pollOnce();
    await bg.pollOnce();
    expect(mock.localData.guardStatus.state).toBe('disconnected');
    expect(mock.localData.guardStatus.activeRuleCount).toBe(initialCount);
    expect(mock.localData.guardStatus.enforcing).toBe(true);
    expect(mock.localData.guardStatus.lastError).toContain('清空拦截规则失败');

    // 下次轮询 DNR 恢复 -> 彻底清空并置回 activeRuleCount=0
    failClear = false;
    await bg.pollOnce();
    expect(mock.localData.guardStatus.activeRuleCount).toBe(0);
    expect(mock.localData.guardStatus.enforcing).toBe(false);
    expect(mock.getCurrentRules()).toEqual([]);
  });

  it('AUD-020: never sends Bearer pairing token to a port that fails /v1/focus-lock/ping header verification', async () => {
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_secret_token_never_leak' },
    });
    const leakedAuthUrls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      if (init?.headers?.Authorization) {
        leakedAuthUrls.push(String(url));
      }
      if (isPingUrl(url)) {
        return makeJsonResponse(200, { ok: true, service: 'lifemanager-focus-lock' });
      }
      return makeJsonResponse(200, { ok: true });
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 950_000,
    });
    cleanups.push(() => bg.stop());

    await bg.pollOnce();
    expect(leakedAuthUrls).toEqual([]);
    expect(mock.localData.guardStatus.connected).toBe(false);
  });

  it('G13-03: 403 FORBIDDEN_ORIGIN 清空规则并给出重置配对码的准确提示而非误报无效配对码', async () => {
    const mock = createMockChrome({
      localStore: { pairingToken: 'lmfg_bound_to_other_ext' },
    });
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes(':47831/')) {
        if (isPingUrl(url)) return makePingOkResponse();
        return makeJsonResponse(
          403,
          { ok: false, errorCode: 'FORBIDDEN_ORIGIN', errorMessage: 'Origin does not match.' },
          { 'X-LifeManager-Bridge': 'focus-lock' },
        );
      }
      throw new Error('ECONNREFUSED');
    });

    const bg = createFocusGuardBackground({
      chromeApi: mock.chromeApi,
      fetchImpl,
      now: () => 960_000,
    });
    cleanups.push(() => bg.stop());

    await bg.pollOnce();
    expect(mock.localData.guardStatus.connected).toBe(false);
    expect(mock.localData.guardStatus.state).toBe('invalid_token');
    expect(mock.localData.guardStatus.lastError).toContain('另一份浏览器扩展');
    expect(mock.localData.guardStatus.lastError).toContain('重置配对码');
    expect(mock.getCurrentRules()).toEqual([]);
  });
});
