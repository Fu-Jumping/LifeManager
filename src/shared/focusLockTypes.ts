export type FocusLockMode = 'off' | 'offscreen' | 'work-focus';
export type FocusLockListMode = 'blacklist' | 'whitelist';
export type FocusLockEmergencyUnlockMode = 'cooldown_reason' | 'hold_5s';
export type FocusLockRuntimePhase = 'inactive' | 'grace' | 'locked' | 'break-paused';

export type FocusLockGateAction =
  | 'quit'
  | 'window-close'
  | 'window-minimize'
  | 'exit-fullscreen'
  | 'open-external'
  | 'open-page'
  | 'open-settings'
  | 'ai-focus-control'
  | 'cli-focus-control'
  | 'backup-restore'
  | 'update-install'
  | 'focus-stop'
  | 'focus-pause'
  | 'focus-reset';

export interface FocusLockAppRule {
  id: string;
  /**
   * 进程名 / 可执行文件名 / 完整路径 / macOS `.app` 名称或 Bundle ID
   * （匹配时自动剥离首尾引号、忽略大小写并剥离 `.exe` 与 `.app` 后缀；
   * 例如 `WeChat.exe` 可同时兼容 Windows 的 `WeChat.exe` 与 macOS 的 `WeChat.app`）
   */
  name: string;
  /** 界面展示名（可选） */
  label?: string;
  enabled: boolean;
}

export interface FocusLockSiteRule {
  id: string;
  /** 域名、路径前缀或带查询参数前缀（如 bilibili.com、bilibili.com/video/BV1xx、youtube.com/watch?v=AbCdEf） */
  pattern: string;
  label?: string;
  enabled: boolean;
}

export interface FocusLockSettings {
  defaultMode: FocusLockMode;
  emergencyUnlockMode: FocusLockEmergencyUnlockMode;
  /** 严格冷静解锁等待秒数（默认 60s） */
  cooldownSeconds: number;
  /** 严格冷静解锁最少输入字数（默认 12 字） */
  minReasonLength: number;
  /** 轻门槛长按解锁所需秒数（默认 5s） */
  holdSeconds: number;
  /** 首分钟无责反悔期秒数（默认 60s） */
  gracePeriodSeconds: number;
  /** 番茄钟短休/长休期间自动暂时解锁（默认 true） */
  pauseDuringBreak: boolean;
  appListMode: FocusLockListMode;
  /** 命中受限软件时除遮罩外是否顺手最小化退回任务栏（默认 true） */
  minimizeBlockedApp: boolean;
  appRules: FocusLockAppRule[];
  siteListMode: FocusLockListMode;
  siteRules: FocusLockSiteRule[];
  /** 学习例外路径（优先级高于黑名单，例如放行 bilibili.com/video/BV...） */
  siteAllowExceptions: FocusLockSiteRule[];
}

export type FocusLockSettingsPatch = Partial<FocusLockSettings>;

export interface FocusLockBlockedAppEvent {
  appName: string;
  processName: string;
  windowTitle?: string;
  detectedAtMs: number;
  minimized: boolean;
}

export interface FocusLockEarlyExitEntry {
  id: string;
  exitedAtIso: string;
  mode: Exclude<FocusLockMode, 'off'>;
  method: 'grace' | FocusLockEmergencyUnlockMode;
  reason: string;
  focusedSeconds: number;
  selectionLabel?: string;
}

export interface FocusLockExtensionStatus {
  connected: boolean;
  lastHeartbeatAtMs: number | null;
  extensionVersion?: string;
  incognitoAllowed?: boolean | null;
  activeRuleCount?: number;
  bridgePort: number | null;
}

export interface FocusLockSnapshot {
  /** 本次专注是否挂载了锁定模式（休息暂解期间仍为 true，便于恢复专注时自动复锁） */
  active: boolean;
  /** 当前瞬间是否正在强制执行锁定（inactive / break-paused 时为 false） */
  enforcing: boolean;
  phase: FocusLockRuntimePhase;
  mode: FocusLockMode;
  startedAtMs: number | null;
  graceEndsAtMs: number | null;
  graceRemainingSeconds: number;
  emergencyUnlockMode: FocusLockEmergencyUnlockMode;
  cooldownSeconds: number;
  minReasonLength: number;
  holdSeconds: number;
  blockedAppPrompt: FocusLockBlockedAppEvent | null;
  blockedHitCount: number;
  extensionStatus: FocusLockExtensionStatus;
  seq: number;
}

export interface FocusLockGateDecision {
  allowed: boolean;
  reason?: string;
}

export interface FocusLockUnlockChallenge {
  challengeId: string;
  method: 'grace' | FocusLockEmergencyUnlockMode;
  issuedAtMs: number;
  requiredDurationMs: number;
  minReasonLength: number;
}

export interface FocusLockUnlockRequest {
  method: 'grace' | FocusLockEmergencyUnlockMode;
  /** 主进程签发的解锁挑战会话 ID（cooldown_reason 与 hold_5s 必传，由主进程以单调时钟校验实际耗时） */
  challengeId?: string;
  reason?: string;
  stopFocusAfterUnlock?: boolean;
  saveFocus?: boolean;
}

export interface FocusLockRecoveryNotice {
  selectionLabel?: string;
  focusedMinutes: number;
  recoveredAtIso: string;
  status?: 'persisted' | 'deferred' | 'failed';
}

export interface FocusLockUnlockResult {
  ok: boolean;
  error?: string;
  snapshot: FocusLockSnapshot;
  entry?: FocusLockEarlyExitEntry;
}

export interface FocusLockExtensionPairingInfo {
  token: string;
  port: number | null;
  preferredPorts: readonly number[];
  connected: boolean;
  extensionStatus: FocusLockExtensionStatus;
}

export interface FocusLockExtensionExportResult {
  ok: boolean;
  canceled?: boolean;
  exportedDir?: string;
  error?: string;
}

export const FOCUS_LOCK_PREFERRED_BRIDGE_PORTS = [47831, 47832, 47833, 47834, 47835] as const;
export const FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS = 45_000;
export const FOCUS_LOCK_MAX_RULES = 200;
export const FOCUS_LOCK_MAX_EARLY_EXIT_LOGS = 50;

export const SYSTEM_EXEMPT_PROCESS_NAMES: ReadonlySet<string> = new Set([
  // 青竹 / 历史 LifeManager 自身标识（开发态 Electron 进程树由 activeAppMonitor 按 PID/路径精确豁免，严禁将通用 'electron' 列入免拦表）
  'qingzhu',
  '青竹',
  'cn.qingzhuapp.desktop',
  'lifemanager',
  'com.lifemanager.app',
  // Windows 系统外壳、输入法、登录凭据与系统交互组件
  'explorer',
  'dwm',
  'searchhost',
  'searchapp',
  'searchui',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'taskmgr',
  'lockapp',
  'winlogon',
  'csrss',
  'ctfmon',
  'textinputhost',
  'applicationframehost',
  'systemsettings',
  'sihost',
  'credentialuibroker',
  'consent',
  'pickerhost',
  'screenclippinghost',
  'snippingtool',
  'shellhost',
  'runtimebroker',
  'smartscreen',
  'conhost',
  'openwith',
  // macOS 系统外壳、权限认证与系统交互组件
  'finder',
  'com.apple.finder',
  'loginwindow',
  'com.apple.loginwindow',
  'com.apple.systempreferences',
  'dock',
  'com.apple.dock',
  'spotlight',
  'com.apple.spotlight',
  'windowserver',
  'activity monitor',
  'com.apple.activitymonitor',
  'securityagent',
  'com.apple.securityagent',
  'controlcenter',
  'com.apple.controlcenter',
  'notificationcenter',
  'com.apple.notificationcenterui',
  'coreautha',
  'com.apple.coreautha',
  'systemuiserver',
  'com.apple.systemuiserver',
  'usernotificationcenter',
  'com.apple.usernotificationcenter',
  'screencaptureui',
  'com.apple.screencaptureui',
  'coreservicesuiagent',
  'com.apple.coreservices.uiagent',
]);

export interface FocusLockAppPreset {
  /** 规则进程标识（自动跨平台忽略大小写与 `.exe` / `.app` 后缀） */
  name: string;
  label: string;
  /** 跨平台进程说明（可选） */
  platformHint?: string;
}

/**
 * 常见干扰软件预设（保留 Windows 常见 `.exe` 写法以兼容历史配置；
 * `normalizeProcessIdentifier` 会自动剥离 `.exe` 与 `.app`，可跨平台匹配同名 macOS 应用）。
 */
export const FOCUS_LOCK_APP_PRESETS: ReadonlyArray<FocusLockAppPreset> = [
  { name: 'Weixin.exe', label: '微信（新版）', platformHint: 'Windows 新版微信（macOS 微信可用 WeChat.exe 或 com.tencent.xinWeChat）' },
  { name: 'WeChat.exe', label: '微信（旧版）', platformHint: '兼容 Windows WeChat.exe 与 macOS WeChat.app' },
  { name: 'QQ.exe', label: 'QQ', platformHint: '兼容 Windows QQ.exe 与 macOS QQ.app' },
  { name: 'steam.exe', label: 'Steam', platformHint: '兼容 Windows steam.exe 与 macOS Steam.app' },
  { name: 'Discord.exe', label: 'Discord', platformHint: '兼容 Windows Discord.exe 与 macOS Discord.app' },
  { name: 'Telegram.exe', label: 'Telegram', platformHint: '兼容 Windows Telegram.exe 与 macOS Telegram.app' },
  { name: 'Douyin.exe', label: '抖音桌面版', platformHint: '兼容 Windows Douyin.exe 与 macOS Douyin.app' },
  { name: 'bilibili.exe', label: '哔哩哔哩桌面版', platformHint: '兼容 Windows bilibili.exe 与 macOS bilibili.app' },
  { name: 'CloudMusic.exe', label: '网易云音乐', platformHint: 'Windows 为 CloudMusic.exe（macOS 可额外添加 NeteaseMusic）' },
];

export const FOCUS_LOCK_SITE_PRESETS: ReadonlyArray<{ pattern: string; label: string }> = [
  { pattern: 'bilibili.com', label: 'B 站（哔哩哔哩）' },
  { pattern: 'weibo.com', label: '微博' },
  { pattern: 'xiaohongshu.com', label: '小红书' },
  { pattern: 'douyin.com', label: '抖音网页版' },
  { pattern: 'zhihu.com', label: '知乎' },
  { pattern: 'youtube.com', label: 'YouTube' },
  { pattern: 'x.com', label: 'X / Twitter' },
  { pattern: 'reddit.com', label: 'Reddit' },
];

export const DEFAULT_FOCUS_LOCK_SETTINGS: FocusLockSettings = {
  defaultMode: 'off',
  emergencyUnlockMode: 'cooldown_reason',
  cooldownSeconds: 60,
  minReasonLength: 12,
  holdSeconds: 5,
  gracePeriodSeconds: 60,
  pauseDuringBreak: true,
  appListMode: 'blacklist',
  minimizeBlockedApp: true,
  appRules: [],
  siteListMode: 'blacklist',
  siteRules: [],
  siteAllowExceptions: [],
};

const VALID_LOCK_MODES = new Set<FocusLockMode>(['off', 'offscreen', 'work-focus']);
const VALID_LIST_MODES = new Set<FocusLockListMode>(['blacklist', 'whitelist']);
const VALID_UNLOCK_MODES = new Set<FocusLockEmergencyUnlockMode>(['cooldown_reason', 'hold_5s']);

const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
};

const REVERSE_DNS_BUNDLE_ID_RE = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+){2,}$/;
const SITE_PATTERN_ILLEGAL_RE = /[|^*\s]/;

const hasControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

export const normalizeProcessIdentifier = (raw: string): string => {
  if (typeof raw !== 'string') return '';
  const unquoted = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!unquoted) return '';
  const withoutTrailingSlash = unquoted.replace(/[\\/]+$/, '');
  if (!withoutTrailingSlash) return '';
  const hasPathSeparator = /[\\/]/.test(withoutTrailingSlash);
  const basename = withoutTrailingSlash.replace(/^.*[\\/]/, '').trim().toLowerCase();
  if (!basename) return '';
  if (basename.endsWith('.exe')) {
    return basename.slice(0, -4);
  }
  if (
    basename.endsWith('.app')
    && (hasPathSeparator || !REVERSE_DNS_BUNDLE_ID_RE.test(basename))
  ) {
    return basename.slice(0, -4);
  }
  return basename;
};

export const isSystemExemptProcess = (rawProcessName: string, rawAppName?: string): boolean => {
  const procNorm = normalizeProcessIdentifier(rawProcessName);
  if (procNorm && SYSTEM_EXEMPT_PROCESS_NAMES.has(procNorm)) {
    return true;
  }
  if (rawAppName) {
    const appNorm = normalizeProcessIdentifier(rawAppName);
    if (appNorm && SYSTEM_EXEMPT_PROCESS_NAMES.has(appNorm)) {
      return true;
    }
  }
  return false;
};

const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const ALL_NUMERIC_HOST_RE = /^\d+(?:\.\d+)*$/;
const PORT_SUFFIX_RE = /^:([1-9]\d{0,4})$/;

const isValidPortSuffix = (portSuffix: string): boolean => {
  if (!portSuffix) return true;
  const match = PORT_SUFFIX_RE.exec(portSuffix);
  if (!match) return false;
  const portNum = Number(match[1]);
  return Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
};

const splitHostAndPort = (rawHost: string): { hostname: string; portSuffix: string } | null => {
  if (!rawHost) return null;
  if (rawHost.startsWith('[')) {
    const closeIdx = rawHost.indexOf(']');
    if (closeIdx === -1) return null;
    const hostname = rawHost.slice(0, closeIdx + 1);
    const portSuffix = rawHost.slice(closeIdx + 1);
    if (!isValidPortSuffix(portSuffix)) return null;
    return { hostname, portSuffix };
  }
  const colonIdx = rawHost.indexOf(':');
  if (colonIdx === -1) {
    return { hostname: rawHost, portSuffix: '' };
  }
  if (rawHost.indexOf(':', colonIdx + 1) !== -1) {
    return null;
  }
  const hostname = rawHost.slice(0, colonIdx);
  const portSuffix = rawHost.slice(colonIdx);
  if (!isValidPortSuffix(portSuffix)) return null;
  return { hostname, portSuffix };
};

const stripLeadingWwwHostname = (hostname: string): string => {
  const lower = hostname.toLowerCase();
  if (lower.startsWith('www.') && lower.indexOf('.', 4) !== -1) {
    return lower.slice(4);
  }
  return lower;
};

const isValidIpv4Literal = (hostname: string): boolean => {
  if (!IPV4_LITERAL_RE.test(hostname)) return false;
  return hostname.split('.').every((part) => {
    const num = Number(part);
    return Number.isInteger(num) && num >= 0 && num <= 255 && String(num) === part;
  });
};

const parseCanonicalIpv6Literal = (hostname: string): string | null => {
  if (!hostname.startsWith('[') || !hostname.endsWith(']') || hostname.length <= 2) {
    return null;
  }
  try {
    const parsed = new URL(`https://${hostname}`);
    return parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
      ? parsed.hostname
      : null;
  } catch {
    return null;
  }
};

export const isAllowedSiteHostname = (hostname: string): boolean => {
  if (!hostname || hostname.startsWith('.') || hostname.endsWith('.')) {
    return false;
  }
  if (/[@\\/?#]/.test(hostname)) {
    return false;
  }
  if (hostname === 'localhost') {
    return true;
  }
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return parseCanonicalIpv6Literal(hostname) !== null;
  }
  if (IPV4_LITERAL_RE.test(hostname) || ALL_NUMERIC_HOST_RE.test(hostname)) {
    return isValidIpv4Literal(hostname);
  }
  const labels = hostname.split('.');
  if (labels.length < 2 || !labels.every((label) => label.length > 0)) {
    return false;
  }
  try {
    const parsed = new URL(`https://${hostname}`);
    return (
      !parsed.username
      && !parsed.password
      && parsed.pathname === '/'
      && Boolean(parsed.hostname)
      && !parsed.hostname.startsWith('.')
      && !parsed.hostname.endsWith('.')
    );
  } catch {
    return false;
  }
};

export const normalizeSitePattern = (raw: string): string => {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (!value || hasControlChar(value)) return '';
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  value = value.replace(/#.*$/, '');
  if (!value || SITE_PATTERN_ILLEGAL_RE.test(value)) return '';

  const queryIndex = value.indexOf('?');
  const beforeQuery = queryIndex === -1 ? value : value.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : value.slice(queryIndex);

  const slashIndex = beforeQuery.indexOf('/');
  const rawHost = slashIndex === -1 ? beforeQuery : beforeQuery.slice(0, slashIndex);
  const rawPath = slashIndex === -1 ? '' : beforeQuery.slice(slashIndex);

  const parts = splitHostAndPort(rawHost.toLowerCase());
  if (!parts) {
    return '';
  }
  const rawHostname = stripLeadingWwwHostname(parts.hostname);
  const canonicalIpv6 = rawHostname.startsWith('[') ? parseCanonicalIpv6Literal(rawHostname) : null;
  const hostname = canonicalIpv6 ?? rawHostname;
  if (!isAllowedSiteHostname(hostname)) {
    return '';
  }
  const host = `${hostname}${parts.portSuffix}`;

  const cleanPath = rawPath.replace(/\/+$/, '');
  const query = rawQuery === '?' ? '' : rawQuery;

  if (query) {
    return `${host}${cleanPath || '/'}${query}`;
  }
  return `${host}${cleanPath}`;
};

const normalizeAppRules = (raw: unknown): FocusLockAppRule[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: FocusLockAppRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<FocusLockAppRule>;
    const rawName = typeof rec.name === 'string'
      ? rec.name.trim().replace(/^["']+|["']+$/g, '').trim()
      : '';
    const key = normalizeProcessIdentifier(rawName);
    if (!key || isSystemExemptProcess(rawName) || seen.has(key)) {
      continue;
    }
    seen.add(key);
    const id = typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim()
      : `app:${key}`;
    const label = typeof rec.label === 'string' && rec.label.trim()
      ? rec.label.trim().slice(0, 48)
      : undefined;
    result.push({
      id,
      name: rawName.slice(0, 128),
      ...(label ? { label } : {}),
      enabled: rec.enabled !== false,
    });
    if (result.length >= FOCUS_LOCK_MAX_RULES) break;
  }
  return result;
};

const normalizeSiteRules = (raw: unknown, idPrefix: string): FocusLockSiteRule[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: FocusLockSiteRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<FocusLockSiteRule>;
    const rawPattern = typeof rec.pattern === 'string' ? rec.pattern : '';
    const pattern = normalizeSitePattern(rawPattern).slice(0, 256);
    if (!pattern || seen.has(pattern)) {
      continue;
    }
    seen.add(pattern);
    const id = typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim()
      : `${idPrefix}:${pattern}`;
    const label = typeof rec.label === 'string' && rec.label.trim()
      ? rec.label.trim().slice(0, 48)
      : undefined;
    result.push({
      id,
      pattern,
      ...(label ? { label } : {}),
      enabled: rec.enabled !== false,
    });
    if (result.length >= FOCUS_LOCK_MAX_RULES) break;
  }
  return result;
};

export const normalizeFocusLockSettings = (
  input?: Partial<FocusLockSettings> | null,
  base: FocusLockSettings = DEFAULT_FOCUS_LOCK_SETTINGS,
): FocusLockSettings => {
  const safeBase = base ?? DEFAULT_FOCUS_LOCK_SETTINGS;
  const src = input && typeof input === 'object' ? input : {};
  return {
    defaultMode: VALID_LOCK_MODES.has(src.defaultMode as FocusLockMode)
      ? (src.defaultMode as FocusLockMode)
      : (VALID_LOCK_MODES.has(safeBase.defaultMode) ? safeBase.defaultMode : DEFAULT_FOCUS_LOCK_SETTINGS.defaultMode),
    emergencyUnlockMode: VALID_UNLOCK_MODES.has(src.emergencyUnlockMode as FocusLockEmergencyUnlockMode)
      ? (src.emergencyUnlockMode as FocusLockEmergencyUnlockMode)
      : (VALID_UNLOCK_MODES.has(safeBase.emergencyUnlockMode)
        ? safeBase.emergencyUnlockMode
        : DEFAULT_FOCUS_LOCK_SETTINGS.emergencyUnlockMode),
    cooldownSeconds: clampInt(src.cooldownSeconds, safeBase.cooldownSeconds, 15, 300),
    minReasonLength: clampInt(src.minReasonLength, safeBase.minReasonLength, 6, 120),
    holdSeconds: clampInt(src.holdSeconds, safeBase.holdSeconds, 3, 15),
    gracePeriodSeconds: clampInt(src.gracePeriodSeconds, safeBase.gracePeriodSeconds, 30, 120),
    pauseDuringBreak: typeof src.pauseDuringBreak === 'boolean'
      ? src.pauseDuringBreak
      : Boolean(safeBase.pauseDuringBreak),
    appListMode: VALID_LIST_MODES.has(src.appListMode as FocusLockListMode)
      ? (src.appListMode as FocusLockListMode)
      : (VALID_LIST_MODES.has(safeBase.appListMode) ? safeBase.appListMode : 'blacklist'),
    minimizeBlockedApp: typeof src.minimizeBlockedApp === 'boolean'
      ? src.minimizeBlockedApp
      : Boolean(safeBase.minimizeBlockedApp),
    appRules: src.appRules !== undefined
      ? normalizeAppRules(src.appRules)
      : normalizeAppRules(safeBase.appRules),
    siteListMode: VALID_LIST_MODES.has(src.siteListMode as FocusLockListMode)
      ? (src.siteListMode as FocusLockListMode)
      : (VALID_LIST_MODES.has(safeBase.siteListMode) ? safeBase.siteListMode : 'blacklist'),
    siteRules: src.siteRules !== undefined
      ? normalizeSiteRules(src.siteRules, 'site')
      : normalizeSiteRules(safeBase.siteRules, 'site'),
    siteAllowExceptions: src.siteAllowExceptions !== undefined
      ? normalizeSiteRules(src.siteAllowExceptions, 'allow')
      : normalizeSiteRules(safeBase.siteAllowExceptions, 'allow'),
  };
};

export const shouldBlockDesktopApp = (
  processName: string,
  settings: Pick<FocusLockSettings, 'appListMode' | 'appRules'>,
  appName?: string,
): boolean => {
  if (isSystemExemptProcess(processName, appName)) {
    return false;
  }
  const targetProc = normalizeProcessIdentifier(processName);
  const targetApp = appName ? normalizeProcessIdentifier(appName) : '';
  if (!targetProc && !targetApp) {
    return false;
  }

  const enabledRules = settings.appRules.filter((rule) => rule.enabled);
  const matched = enabledRules.some((rule) => {
    const ruleKey = normalizeProcessIdentifier(rule.name);
    if (!ruleKey) return false;
    return targetProc === ruleKey || (targetApp.length > 0 && targetApp === ruleKey);
  });

  if (settings.appListMode === 'whitelist') {
    if (enabledRules.length === 0) {
      return false;
    }
    return !matched;
  }
  return matched;
};

export const createInactiveFocusLockSnapshot = (
  settings: FocusLockSettings = DEFAULT_FOCUS_LOCK_SETTINGS,
  extensionStatus?: Partial<FocusLockExtensionStatus>,
  seq = 0,
): FocusLockSnapshot => ({
  active: false,
  enforcing: false,
  phase: 'inactive',
  mode: 'off',
  startedAtMs: null,
  graceEndsAtMs: null,
  graceRemainingSeconds: 0,
  emergencyUnlockMode: settings.emergencyUnlockMode,
  cooldownSeconds: settings.cooldownSeconds,
  minReasonLength: settings.minReasonLength,
  holdSeconds: settings.holdSeconds,
  blockedAppPrompt: null,
  blockedHitCount: 0,
  extensionStatus: {
    connected: Boolean(extensionStatus?.connected),
    lastHeartbeatAtMs: extensionStatus?.lastHeartbeatAtMs ?? null,
    extensionVersion: extensionStatus?.extensionVersion,
    incognitoAllowed: extensionStatus?.incognitoAllowed ?? null,
    activeRuleCount: extensionStatus?.activeRuleCount ?? 0,
    bridgePort: extensionStatus?.bridgePort ?? null,
  },
  seq,
});
