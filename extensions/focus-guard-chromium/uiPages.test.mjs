import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { readFileSync } = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
const { dirname, join } = await import(/* @vite-ignore */ ['node', 'path'].join(':'));
const { fileURLToPath } = await import(/* @vite-ignore */ ['node', 'url'].join(':'));

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const extractBodyHtml = (htmlFile) => {
  const raw = readFileSync(join(__dirname, htmlFile), 'utf8');
  const match = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(raw);
  return (match ? match[1] : raw).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
};

const blockedHtml = extractBodyHtml('blocked.html');
const blockedJs = readFileSync(join(__dirname, 'blocked.js'), 'utf8');
const popupHtml = extractBodyHtml('popup.html');
const popupJs = readFileSync(join(__dirname, 'popup.js'), 'utf8');

describe('focus-guard-chromium blocked.js & popup.js', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
  });

  afterEach(() => {
    globalThis.window?.dispatchEvent?.(new globalThis.Event('pagehide'));
    if (globalThis.document?.body) {
      globalThis.document.body.innerHTML = '';
    }
    delete globalThis.chrome;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('blocked.js restores locked UI after break-paused resumes, syncs when countdown hits 0 or cache is stale, and clamps clock drift', async () => {
    const storageListeners = [];
    const sendMessage = vi.fn((_payload, cb) => {
      cb?.({ ok: true });
    });
    const nowMs = Date.now();
    const guardStatus = {
      enforcing: true,
      focusMode: 'pomodoro',
      focusStatus: 'running',
      focusLabel: '高数冲刺',
      remainingSeconds: 2,
      updatedAtMs: nowMs - 60_000, // 超过 45 秒陈旧缓存 -> 初始化应主动检活
    };

    globalThis.window.history.replaceState(
      {},
      '',
      '/blocked.html?mode=blacklist&rule=B%E7%AB%99&label=%E9%AB%98%E6%95%B0&remainingSeconds=2',
    );
    globalThis.document.title = '专注锁定中 · 青竹';
    globalThis.document.body.innerHTML = blockedHtml;
    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(async () => ({ guardStatus })),
        },
        onChanged: {
          addListener: vi.fn((fn) => storageListeners.push(fn)),
        },
      },
      runtime: {
        sendMessage,
        lastError: null,
      },
    };

    new Function(blockedJs)();
    await Promise.resolve();
    await Promise.resolve();

    // 陈旧缓存会触发一次主动 SYNC_NOW
    expect(sendMessage).toHaveBeenCalledWith({ type: 'SYNC_NOW' }, expect.any(Function));

    // 进入番茄休息暂解（enforcing: false）-> 切换为已解除文案
    for (const listener of storageListeners) {
      listener({ guardStatus: { newValue: { enforcing: false } } }, 'local');
    }
    expect(globalThis.document.querySelector('.badge')?.textContent).toBe('专注锁定已解除');
    expect(globalThis.document.getElementById('reason-text')?.textContent).toContain('专注锁定已解除');
    expect(globalThis.document.getElementById('rule-row')?.style.display).toBe('none');

    // 残缺状态对象（enforcing 缺失）不得把已解除页面误改回锁定文案
    for (const listener of storageListeners) {
      listener({ guardStatus: { newValue: { state: 'retrying' } } }, 'local');
    }
    expect(globalThis.document.querySelector('.badge')?.textContent).toBe('专注锁定已解除');
    expect(globalThis.document.getElementById('focus-label')?.textContent).toBe('专注锁定已解除');

    // 复锁但 focusLabel 为空且缺少倒计时字段时，必须恢复初始任务标签并隐藏残留的“已解除”倒计时
    for (const listener of storageListeners) {
      listener(
        {
          guardStatus: {
            newValue: {
              enforcing: true,
              focusLabel: '   ',
            },
          },
        },
        'local',
      );
    }
    expect(globalThis.document.querySelector('.badge')?.textContent).toBe('青竹 专注锁定生效中');
    expect(globalThis.document.getElementById('focus-label')?.textContent).toBe('高数');
    expect(globalThis.document.getElementById('countdown-box')?.hidden).toBe(true);
    expect(globalThis.document.getElementById('countdown-value')?.textContent).toBe('');

    // 下一轮复锁（enforcing: true）-> 必须完整恢复锁定态徽章、标题、原因和命中规则行
    for (const listener of storageListeners) {
      listener(
        {
          guardStatus: {
            newValue: {
              enforcing: true,
              focusMode: 'pomodoro',
              focusStatus: 'running',
              focusLabel: '英语精读',
              remainingSeconds: 4,
              updatedAtMs: Date.now(),
            },
          },
        },
        'local',
      );
    }
    expect(globalThis.document.querySelector('.badge')?.textContent).toBe('青竹 专注锁定生效中');
    expect(globalThis.document.getElementById('reason-text')?.textContent).toContain('暂时无法访问');
    expect(globalThis.document.getElementById('focus-label')?.textContent).toBe('英语精读');
    expect(globalThis.document.getElementById('rule-row')?.style.display).toBe('');

    // 倒计时归零后触发一次 SYNC_NOW 以便及时解除页面
    sendMessage.mockClear();
    vi.advanceTimersByTime(4_500);
    expect(globalThis.document.getElementById('countdown-value')?.textContent).toBe('本轮即将完成');
    expect(sendMessage).toHaveBeenCalledWith({ type: 'SYNC_NOW' }, expect.any(Function));

    // 超出 24h 时钟偏移（updatedAtMs 严重偏离）不得把 25 分钟倒计时错误归零
    for (const listener of storageListeners) {
      listener(
        {
          guardStatus: {
            newValue: {
              enforcing: true,
              focusMode: 'pomodoro',
              focusStatus: 'running',
              focusLabel: '时钟偏移测试',
              remainingSeconds: 1500,
              updatedAtMs: Date.now() - 30 * 60 * 60 * 1000,
            },
          },
        },
        'local',
      );
    }
    expect(globalThis.document.getElementById('countdown-value')?.textContent).toBe('25:00');
  });

  it('popup.js prevents stale hydrate SYNC_NOW from overwriting newer SAVE_TOKEN, preserves user edits, and rejects leading-zero port', async () => {
    let resolveHydrateSync;
    let resolveStorageGet;
    const sentMessages = [];

    globalThis.document.body.innerHTML = popupHtml;
    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(
            () => new Promise((resolve) => {
              resolveStorageGet = resolve;
            }),
          ),
        },
        onChanged: {
          addListener: vi.fn(),
        },
      },
      runtime: {
        sendMessage: vi.fn((payload, cb) => {
          sentMessages.push(payload);
          if (payload.type === 'SYNC_NOW') {
            resolveHydrateSync = () => cb({ ok: false, error: '旧同步超时错误' });
            return;
          }
          if (payload.type === 'SAVE_TOKEN') {
            cb({
              ok: true,
              guardStatus: {
                state: 'connected',
                connected: true,
                port: 47831,
                enforcing: false,
                activeRuleCount: 0,
                lastError: null,
              },
            });
          }
        }),
        lastError: null,
      },
    };

    new Function(popupJs)();

    const tokenInput = globalThis.document.getElementById('token-input');
    const portInput = globalThis.document.getElementById('custom-port-input');
    const form = globalThis.document.getElementById('token-form');
    const errorBox = globalThis.document.getElementById('error-box');

    // 用户在 storage.local.get 返回前已经输入了新配对码 -> hydrate 不得覆写用户输入
    tokenInput.value = 'lmfg_user_typed_new';
    tokenInput.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
    resolveStorageGet({
      pairingToken: 'lmfg_old_stored',
      customPort: 47835,
      guardStatus: null,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(tokenInput.value).toBe('lmfg_user_typed_new');

    // 前导零端口 "0080" 必须被校验拦截
    portInput.value = '0080';
    portInput.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
    form.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    expect(errorBox.hidden).toBe(false);
    expect(errorBox.textContent).toContain('1–65535');

    // 提交合法配对码与端口成功后，迟到的 hydrate SYNC_NOW 报错不得覆盖成功状态
    portInput.value = '47831';
    form.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(globalThis.document.getElementById('status-pill')?.textContent).toBe('已连接 · :47831');
    expect(errorBox.hidden).toBe(true);

    resolveHydrateSync?.();
    await Promise.resolve();
    expect(globalThis.document.getElementById('status-pill')?.textContent).toBe('已连接 · :47831');
    expect(errorBox.hidden).toBe(true);
    expect(sentMessages.filter((m) => m.type === 'SAVE_TOKEN')).toHaveLength(1);
  });
});
