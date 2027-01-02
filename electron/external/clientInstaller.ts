import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  EXTERNAL_CLIENT_CONFIG_TARGET_IDS,
  type BridgeClientPolicy,
  type BridgeScope,
  type ExternalAgentDiagnosticCheckItem,
  type ExternalAgentDiagnosticsResult,
  type ExternalClientConfigTargetId,
  type ExternalClientDetectedTarget,
  type ExternalClientId,
  type ExternalClientInstallPlan,
  type ExternalClientInstallResult,
  type ExternalClientInstallStatus,
  type ExternalRuntimeEnvironmentInfo,
} from '../../src/shared/externalAgentTypes';
import { atomicWriteFileSafe } from './atomicFile';
import { generateClientConfig } from './clientConfigs';
import { resolveCliEntryPath } from './cliPaths';
import { formatUrlHost } from './mcpStdioProxy';

export interface ExternalClientInstallerEnvOptions {
  homeDir?: string;
  appDataDir?: string;
  platform?: NodeJS.Platform;
  isPackaged?: boolean;
  execPath?: string;
  cliEntryPath?: string;
  userDataDir?: string;
  probeNodeVersion?: () => string | null;
  now?: () => Date;
  fileExists?: (targetPath: string) => boolean;
}

export interface ExternalDiagnosticsOptions extends ExternalClientInstallerEnvOptions {
  bridgePort: number | null;
  bridgeHost?: string;
  bridgeToken?: string | null;
  bridgeRunning?: boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

interface TargetSpec {
  targetId: ExternalClientConfigTargetId;
  clientId: ExternalClientId;
  displayName: string;
  shortName: string;
  format: 'json' | 'toml';
  configPath: string;
  configDir: string;
  markerDirs: string[];
  alternatePaths?: string[];
}

const DIAGNOSTIC_TIMEOUT_MS = 3_500;
const DEFAULT_SCOPE: BridgeScope = 'write_r2_trusted_snapshot';

const STATUS_LABELS: Record<ExternalClientInstallStatus, string> = {
  configured: '已就绪',
  stale_path: '需修复',
  not_configured: '未配置',
  not_installed: '未检测到',
  parse_error: '格式异常',
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isValidTargetId = (value: string): value is ExternalClientConfigTargetId =>
  (EXTERNAL_CLIENT_CONFIG_TARGET_IDS as readonly string[]).includes(value);

/**
 * 将具体的配置文件目标标识映射为权限策略所属的外部客户端标识。
 */
export const resolveClientIdForTarget = (
  targetId: ExternalClientConfigTargetId,
): ExternalClientId => {
  if (!isValidTargetId(targetId)) {
    throw new Error(`不支持的外部客户端配置目标: ${String(targetId)}`);
  }
  if (targetId === 'claude_code' || targetId === 'claude_desktop') {
    return 'claude';
  }
  return targetId;
};

const getPathApi = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix);

const normalizeForCompare = (rawPath: string, platform: NodeJS.Platform): string => {
  const api = getPathApi(platform);
  const resolved = api.resolve(rawPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const isAbsoluteForPlatform = (rawPath: string, platform: NodeJS.Platform): boolean => {
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  return platform === 'win32'
    ? path.win32.isAbsolute(trimmed)
    : path.posix.isAbsolute(trimmed);
};

const formatBackupTimestamp = (date: Date): string => {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const sec = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}-${hh}${min}${sec}`;
};

const defaultProbeNodeVersion = (): string | null => {
  try {
    const res = spawnSync('node', ['--version'], {
      encoding: 'utf8',
      timeout: 2_500,
      windowsHide: true,
    });
    if (res.status !== 0 || typeof res.stdout !== 'string') {
      return null;
    }
    const trimmed = res.stdout.trim();
    return trimmed || null;
  } catch {
    return null;
  }
};

const parseNodeMajor = (versionText: string | null | undefined): number | null => {
  if (!versionText) return null;
  const match = versionText.trim().match(/^v?(\d+)(?:\.\d+)?(?:\.\d+)?/);
  if (!match) return null;
  const major = Number.parseInt(match[1]!, 10);
  return Number.isFinite(major) ? major : null;
};

/**
 * 解析外部 CLI 入口运行时：
 * - 打包态强制使用青竹自带可执行文件 + ELECTRON_RUN_AS_NODE=1，避免普通用户缺少 Node.js 或 macOS 丢失 PATH；
 * - 开发态优先探测系统 Node.js >= 20，缺失或过旧时自动改用 Electron 自带运行时。
 */
export const resolveExternalCliRuntime = (
  options: ExternalClientInstallerEnvOptions = {},
): ExternalRuntimeEnvironmentInfo => {
  const isPackaged = Boolean(options.isPackaged);
  const execPath = options.execPath?.trim() || process.execPath;
  const cliEntryPath = options.cliEntryPath?.trim() || resolveCliEntryPath(import.meta.url);
  const fileExists = options.fileExists ?? fs.existsSync;
  const cliEntryExists = fileExists(cliEntryPath);
  const executableExists = Boolean(execPath) && fileExists(execPath);

  if (isPackaged) {
    if (executableExists) {
      return {
        mode: 'electron_node',
        command: execPath,
        env: { ELECTRON_RUN_AS_NODE: '1' },
        cliEntryPath,
        cliEntryExists,
        executableExists: true,
        nodeVersion: null,
        detail: cliEntryExists
          ? '使用青竹自带运行时，无需另外安装 Node.js'
          : '青竹运行时可用，但缺少命令行入口文件 bin/lm.mjs，请重新安装青竹',
      };
    }
    return {
      mode: 'missing',
      command: execPath,
      env: { ELECTRON_RUN_AS_NODE: '1' },
      cliEntryPath,
      cliEntryExists,
      executableExists: false,
      nodeVersion: null,
      detail: '未找到青竹主程序可执行文件，请重新安装青竹',
    };
  }

  const probe = options.probeNodeVersion ?? defaultProbeNodeVersion;
  const nodeVersion = probe();
  const major = parseNodeMajor(nodeVersion);
  if (major !== null && major >= 20) {
    return {
      mode: 'system_node',
      command: 'node',
      env: {},
      cliEntryPath,
      cliEntryExists,
      executableExists: true,
      nodeVersion,
      detail: cliEntryExists
        ? `开发模式：已检测到系统 Node.js ${nodeVersion}`
        : `已检测到 Node.js ${nodeVersion}，但缺少 bin/lm.mjs`,
    };
  }

  if (executableExists) {
    return {
      mode: 'electron_node',
      command: execPath,
      env: { ELECTRON_RUN_AS_NODE: '1' },
      cliEntryPath,
      cliEntryExists,
      executableExists: true,
      nodeVersion: nodeVersion ?? null,
      detail: nodeVersion
        ? `系统 Node.js 版本较低（${nodeVersion}），已自动改用青竹自带运行时`
        : '未检测到 Node.js 20+，已自动改用青竹自带运行时',
    };
  }

  return {
    mode: 'missing',
    command: 'node',
    env: {},
    cliEntryPath,
    cliEntryExists,
    executableExists: false,
    nodeVersion: nodeVersion ?? null,
    detail: '未检测到可用运行时（Node.js 20+ 或 Electron 主程序）',
  };
};

const safeExists = (targetPath: string, fileExists: (p: string) => boolean): boolean => {
  try {
    return fileExists(targetPath);
  } catch {
    return false;
  }
};

const jsonHasLifemanagerEntry = (
  targetPath: string,
  clientId: ExternalClientId,
): boolean => {
  try {
    const raw = fs.readFileSync(targetPath, 'utf8');
    if (!raw.trim()) return false;
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainRecord(parsed)) return false;
    if (clientId === 'zcode') {
      const mcp = parsed.mcp;
      if (!isPlainRecord(mcp)) return false;
      const servers = mcp.servers;
      return isPlainRecord(servers) && Object.prototype.hasOwnProperty.call(servers, 'lifemanager');
    }
    const mcpServers = parsed.mcpServers;
    return (
      isPlainRecord(mcpServers)
      && Object.prototype.hasOwnProperty.call(mcpServers, 'lifemanager')
    );
  } catch {
    return false;
  }
};

const resolveClaudeDesktopPath = (
  homeDir: string,
  platform: NodeJS.Platform,
  appDataDir?: string,
): string => {
  const api = getPathApi(platform);
  if (platform === 'win32') {
    const baseAppData =
      appDataDir?.trim()
      || process.env.APPDATA?.trim()
      || api.join(homeDir, 'AppData', 'Roaming');
    return api.join(baseAppData, 'Claude', 'claude_desktop_config.json');
  }
  if (platform === 'darwin') {
    return api.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  return api.join(homeDir, '.config', 'Claude', 'claude_desktop_config.json');
};

const resolveTargetSpecs = (
  options: ExternalClientInstallerEnvOptions = {},
): TargetSpec[] => {
  const platform = options.platform ?? process.platform;
  const api = getPathApi(platform);
  const homeDir = options.homeDir?.trim() || os.homedir();
  const fileExists = options.fileExists ?? fs.existsSync;

  const antigravityPrimary = api.join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const antigravityLegacy = api.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json');
  const primaryExists = safeExists(antigravityPrimary, fileExists);
  const legacyExists = safeExists(antigravityLegacy, fileExists);
  const primaryHasLm = primaryExists && jsonHasLifemanagerEntry(antigravityPrimary, 'antigravity');
  const legacyHasLm = legacyExists && jsonHasLifemanagerEntry(antigravityLegacy, 'antigravity');

  let antigravityPath = antigravityPrimary;
  if (!primaryHasLm && legacyHasLm) {
    antigravityPath = antigravityLegacy;
  } else if (!primaryExists && legacyExists) {
    antigravityPath = antigravityLegacy;
  } else if (
    !primaryExists
    && !legacyExists
    && !safeExists(api.dirname(antigravityPrimary), fileExists)
    && safeExists(api.dirname(antigravityLegacy), fileExists)
  ) {
    antigravityPath = antigravityLegacy;
  }
  const antigravityAlt =
    antigravityPath === antigravityPrimary ? antigravityLegacy : antigravityPrimary;
  const antigravityAlternates = safeExists(antigravityAlt, fileExists) ? [antigravityAlt] : [];

  const codexPath = api.join(homeDir, '.codex', 'config.toml');
  const claudeCodePath = api.join(homeDir, '.claude.json');
  const claudeDesktopPath = resolveClaudeDesktopPath(homeDir, platform, options.appDataDir);
  const workbuddyPath = api.join(homeDir, '.workbuddy', 'mcp.json');
  const zcodePath = api.join(homeDir, '.zcode', 'cli', 'config.json');

  return [
    {
      targetId: 'antigravity',
      clientId: 'antigravity',
      displayName: 'Google Antigravity',
      shortName: 'Antigravity',
      format: 'json',
      configPath: antigravityPath,
      configDir: api.dirname(antigravityPath),
      markerDirs: [api.dirname(antigravityPrimary), api.dirname(antigravityLegacy)],
      ...(antigravityAlternates.length > 0 ? { alternatePaths: antigravityAlternates } : {}),
    },
    {
      targetId: 'codex',
      clientId: 'codex',
      displayName: 'OpenAI Codex',
      shortName: 'Codex',
      format: 'toml',
      configPath: codexPath,
      configDir: api.dirname(codexPath),
      markerDirs: [api.dirname(codexPath)],
    },
    {
      targetId: 'claude_code',
      clientId: 'claude',
      displayName: 'Claude Code',
      shortName: 'Claude Code',
      format: 'json',
      configPath: claudeCodePath,
      configDir: api.dirname(claudeCodePath),
      markerDirs: [api.join(homeDir, '.claude')],
    },
    {
      targetId: 'claude_desktop',
      clientId: 'claude',
      displayName: 'Claude Desktop',
      shortName: 'Claude Desktop',
      format: 'json',
      configPath: claudeDesktopPath,
      configDir: api.dirname(claudeDesktopPath),
      markerDirs: [api.dirname(claudeDesktopPath)],
    },
    {
      targetId: 'workbuddy',
      clientId: 'workbuddy',
      displayName: '腾讯 WorkBuddy',
      shortName: 'WorkBuddy',
      format: 'json',
      configPath: workbuddyPath,
      configDir: api.dirname(workbuddyPath),
      markerDirs: [api.dirname(workbuddyPath)],
    },
    {
      targetId: 'zcode',
      clientId: 'zcode',
      displayName: '智谱 Z Code',
      shortName: 'Z Code',
      format: 'json',
      configPath: zcodePath,
      configDir: api.dirname(zcodePath),
      markerDirs: [api.dirname(zcodePath), api.join(homeDir, '.zcode')],
    },
  ];
};

const parseTomlStringValue = (rawValue: string): string | null => {
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return typeof parsed === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return null;
};

const stripTomlLineComments = (rawText: string): string => {
  const lines = rawText.split(/\r?\n/);
  return lines
    .map((line) => {
      let quote: '"' | "'" | null = null;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i]!;
        if (quote !== null) {
          if (quote === '"' && ch === '\\') {
            i += 1;
            continue;
          }
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '#') {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
};

const parseTomlStringArray = (rawValue: string): string[] | null => {
  const cleaned = stripTomlLineComments(rawValue).trim();
  if (!cleaned.startsWith('[') || !cleaned.endsWith(']')) {
    return null;
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
      return parsed;
    }
  } catch {
    // 兼容 TOML 单引号数组、尾随逗号与多行数组
  }
  const inner = cleaned.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  const tokenRegex = /"(?:\\.|[^"\\])*"|'[^']*'/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(inner)) !== null) {
    const parsed = parseTomlStringValue(match[0]);
    if (parsed !== null) {
      items.push(parsed);
    }
  }
  return items.length > 0 ? items : null;
};

interface TomlScanState {
  depth: number;
  multilineQuote: '"""' | "'''" | null;
}

const advanceTomlScanState = (line: string, state: TomlScanState): void => {
  let i = 0;
  let quote: '"' | "'" | null = null;
  while (i < line.length) {
    if (state.multilineQuote !== null) {
      if (line.startsWith(state.multilineQuote, i)) {
        if (state.multilineQuote === '"""') {
          let backslashes = 0;
          for (let j = i - 1; j >= 0 && line[j] === '\\'; j -= 1) {
            backslashes += 1;
          }
          if (backslashes % 2 === 1) {
            i += 1;
            continue;
          }
        }
        state.multilineQuote = null;
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }

    const ch = line[i]!;
    if (quote !== null) {
      if (quote === '"' && ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '#') {
      break;
    }
    if (line.startsWith('"""', i)) {
      state.multilineQuote = '"""';
      i += 3;
      continue;
    }
    if (line.startsWith("'''", i)) {
      state.multilineQuote = "'''";
      i += 3;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '[' || ch === '{') {
      state.depth += 1;
    } else if (ch === ']' || ch === '}') {
      state.depth = Math.max(0, state.depth - 1);
    }
    i += 1;
  }
};

interface ParsedTomlLifemanager {
  valid: boolean;
  parseError?: string;
  sectionCount: number;
  hasEntry: boolean;
  command?: string;
  args?: string[];
  url?: string;
}

const isLifemanagerSectionHeader = (headerName: string): boolean => {
  const normalized = headerName.trim();
  return (
    normalized === 'mcp_servers.lifemanager'
    || normalized.startsWith('mcp_servers.lifemanager.')
  );
};

const inspectCodexToml = (rawText: string): ParsedTomlLifemanager => {
  if (rawText.includes('\0')) {
    return { valid: false, parseError: '配置文件包含非法空字符', sectionCount: 0, hasEntry: false };
  }
  const lines = rawText.split(/\r?\n/);
  const scanState: TomlScanState = { depth: 0, multilineQuote: null };
  let currentSection = '';
  let sectionCount = 0;
  let hasDottedRootEntry = false;
  let command: string | undefined;
  let args: string[] | undefined;
  let url: string | undefined;
  let pendingArgsBuffer: string | null = null;

  for (const rawLine of lines) {
    if (pendingArgsBuffer !== null) {
      pendingArgsBuffer += `\n${rawLine}`;
      advanceTomlScanState(rawLine, scanState);
      if (scanState.depth === 0 && scanState.multilineQuote === null) {
        if (args === undefined) {
          args = parseTomlStringArray(pendingArgsBuffer) ?? undefined;
        }
        pendingArgsBuffer = null;
      }
      continue;
    }

    if (scanState.depth > 0 || scanState.multilineQuote !== null) {
      advanceTomlScanState(rawLine, scanState);
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (trimmed.startsWith('[')) {
      const headerMatch = trimmed.match(/^\[\[?([^[\]]+?)\]\]?\s*(?:#.*)?$/);
      if (!headerMatch) {
        return {
          valid: false,
          parseError: `TOML 配置段标题格式异常：${trimmed.slice(0, 48)}`,
          sectionCount,
          hasEntry: sectionCount > 0 || hasDottedRootEntry,
        };
      }
      currentSection = headerMatch[1]!.trim();
      if (currentSection === 'mcp_servers.lifemanager') {
        sectionCount += 1;
      }
      continue;
    }

    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) {
      return {
        valid: false,
        parseError: `TOML 配置行缺少等号：${trimmed.slice(0, 48)}`,
        sectionCount,
        hasEntry: sectionCount > 0 || hasDottedRootEntry,
      };
    }
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    advanceTomlScanState(val, scanState);

    const isLmTarget = currentSection === 'mcp_servers.lifemanager';
    const isRootDotted = currentSection === '' && key.startsWith('mcp_servers.lifemanager.');
    const isNestedDotted = currentSection === 'mcp_servers' && key.startsWith('lifemanager.');
    if (isRootDotted || isNestedDotted) {
      hasDottedRootEntry = true;
    }
    if (isLmTarget || isRootDotted || isNestedDotted) {
      const subKey = isRootDotted
        ? key.slice('mcp_servers.lifemanager.'.length)
        : isNestedDotted
          ? key.slice('lifemanager.'.length)
          : key;
      if (subKey === 'command' && command === undefined) {
        command = parseTomlStringValue(stripTomlLineComments(val).trim()) ?? undefined;
      } else if (subKey === 'url' && url === undefined) {
        url = parseTomlStringValue(stripTomlLineComments(val).trim()) ?? undefined;
      } else if (subKey === 'args' && args === undefined) {
        if (scanState.depth > 0 || scanState.multilineQuote !== null) {
          pendingArgsBuffer = val;
        } else {
          args = parseTomlStringArray(stripTomlLineComments(val).trim()) ?? undefined;
        }
      }
    }
  }

  if (scanState.depth > 0 || scanState.multilineQuote !== null) {
    return {
      valid: false,
      parseError: 'TOML 配置存在未闭合的数组、表或三引号字符串',
      sectionCount,
      hasEntry: sectionCount > 0 || hasDottedRootEntry,
    };
  }

  return {
    valid: true,
    sectionCount,
    hasEntry: sectionCount > 0 || hasDottedRootEntry,
    command,
    args,
    url,
  };
};

interface ExtractedEntryInfo {
  parseError?: string;
  duplicateCount?: number;
  hasEntry: boolean;
  command?: string | null;
  args?: string[] | null;
  url?: string | null;
}

const extractTargetEntryInfo = (
  spec: TargetSpec,
  rawText: string,
): ExtractedEntryInfo => {
  if (spec.format === 'toml') {
    const inspected = inspectCodexToml(rawText);
    if (!inspected.valid) {
      return { hasEntry: inspected.hasEntry, parseError: inspected.parseError };
    }
    return {
      hasEntry: inspected.hasEntry,
      duplicateCount: inspected.sectionCount,
      command: inspected.command ?? null,
      args: inspected.args ?? null,
      url: inspected.url ?? null,
    };
  }

  if (!rawText.trim()) {
    return { hasEntry: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { hasEntry: false, parseError: `JSON 格式错误：${message}` };
  }
  if (!isPlainRecord(parsed)) {
    return { hasEntry: false, parseError: '配置文件根节点不是 JSON 对象' };
  }

  let entry: unknown;
  if (spec.clientId === 'zcode') {
    if (parsed.mcp !== undefined && !isPlainRecord(parsed.mcp)) {
      return { hasEntry: false, parseError: 'mcp 字段不是对象，无法安全合并' };
    }
    const mcp = isPlainRecord(parsed.mcp) ? parsed.mcp : undefined;
    if (mcp && mcp.servers !== undefined && !isPlainRecord(mcp.servers)) {
      return { hasEntry: false, parseError: 'mcp.servers 字段不是对象，无法安全合并' };
    }
    const servers = mcp && isPlainRecord(mcp.servers) ? mcp.servers : undefined;
    entry = servers ? servers.lifemanager : undefined;
  } else {
    if (parsed.mcpServers !== undefined && !isPlainRecord(parsed.mcpServers)) {
      return { hasEntry: false, parseError: 'mcpServers 字段不是对象，无法安全合并' };
    }
    const mcpServers = isPlainRecord(parsed.mcpServers) ? parsed.mcpServers : undefined;
    entry = mcpServers ? mcpServers.lifemanager : undefined;
  }

  if (entry === undefined) {
    return { hasEntry: false };
  }
  if (!isPlainRecord(entry)) {
    return { hasEntry: true, parseError: 'lifemanager 节点格式异常' };
  }
  const command = typeof entry.command === 'string' ? entry.command : null;
  const args =
    Array.isArray(entry.args) && entry.args.every((item) => typeof item === 'string')
      ? (entry.args as string[])
      : null;
  const url =
    typeof entry.url === 'string'
      ? entry.url
      : typeof entry.serverUrl === 'string'
        ? entry.serverUrl
        : null;
  return { hasEntry: true, command, args, url };
};

const evaluateTargetStatus = (
  spec: TargetSpec,
  runtime: ExternalRuntimeEnvironmentInfo,
  platform: NodeJS.Platform,
  fileExists: (p: string) => boolean,
): ExternalClientDetectedTarget => {
  const configExists = safeExists(spec.configPath, fileExists);
  const dirExists = safeExists(spec.configDir, fileExists);
  const anyMarkerExists = spec.markerDirs.some((dir) => safeExists(dir, fileExists));
  const installed = configExists || anyMarkerExists;

  const base: Omit<ExternalClientDetectedTarget, 'status' | 'statusLabel' | 'statusDetail'> = {
    targetId: spec.targetId,
    clientId: spec.clientId,
    displayName: spec.displayName,
    shortName: spec.shortName,
    format: spec.format,
    configPath: spec.configPath,
    configDir: spec.configDir,
    configExists,
    dirExists,
    installed,
    ...(spec.alternatePaths && spec.alternatePaths.length > 0
      ? { alternatePaths: spec.alternatePaths }
      : {}),
  };

  if (!configExists) {
    const status: ExternalClientInstallStatus = installed ? 'not_configured' : 'not_installed';
    return {
      ...base,
      status,
      statusLabel: STATUS_LABELS[status],
      statusDetail: installed
        ? '已检测到客户端，尚未写入青竹接入配置'
        : '暂未检测到客户端，仍可一键创建配置或手动复制',
    };
  }

  let rawText = '';
  try {
    rawText = fs.readFileSync(spec.configPath, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ...base,
      status: 'parse_error',
      statusLabel: STATUS_LABELS.parse_error,
      statusDetail: `读取配置文件失败：${message}`,
    };
  }

  const info = extractTargetEntryInfo(spec, rawText);
  if (info.parseError) {
    return {
      ...base,
      status: 'parse_error',
      statusLabel: STATUS_LABELS.parse_error,
      statusDetail: info.parseError,
    };
  }

  if (!info.hasEntry) {
    return {
      ...base,
      status: 'not_configured',
      statusLabel: STATUS_LABELS.not_configured,
      statusDetail: '已找到配置文件，但尚未写入青竹接入配置',
    };
  }

  if ((info.duplicateCount ?? 0) > 1) {
    return {
      ...base,
      status: 'stale_path',
      statusLabel: STATUS_LABELS.stale_path,
      statusDetail: `检测到 ${info.duplicateCount} 个重复的 [mcp_servers.lifemanager] 配置段，建议一键修复清理`,
      detectedCommand: info.command ?? null,
      detectedEntryPath: info.args?.[0] ?? null,
    };
  }

  if (info.url && !info.command) {
    const trimmedUrl = info.url.trim();
    const hasPlaceholder = /<[^>]+>|\$\{[^}]+\}|your_|placeholder/i.test(trimmedUrl);
    let isLoopbackHttp = false;
    if (!hasPlaceholder) {
      try {
        const parsedUrl = new URL(trimmedUrl);
        const hostLower = parsedUrl.hostname.toLowerCase().replace(/\.$/, '');
        isLoopbackHttp =
          (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:')
          && (hostLower === '127.0.0.1' || hostLower === 'localhost' || hostLower === '::1' || hostLower === '[::1]');
      } catch {
        isLoopbackHttp = false;
      }
    }
    if (!isLoopbackHttp) {
      return {
        ...base,
        status: 'stale_path',
        statusLabel: STATUS_LABELS.stale_path,
        statusDetail: 'HTTP 地址包含占位符或不是本地回环地址，请检查或一键修复',
        detectedCommand: null,
        detectedEntryPath: null,
      };
    }
    return {
      ...base,
      status: 'configured',
      statusLabel: STATUS_LABELS.configured,
      statusDetail: '已配置本地 HTTP 方式接入青竹',
      detectedCommand: null,
      detectedEntryPath: null,
    };
  }

  const detectedCommand = info.command ?? null;
  const detectedEntryPath = info.args?.[0] ?? null;
  const detectedCommandBase = detectedCommand ? getPathApi(platform).basename(detectedCommand) : '';
  const usesLegacyNode = /^node(?:\.exe)?$/i.test(detectedCommandBase);
  const entryMatches =
    Boolean(detectedEntryPath)
    && normalizeForCompare(detectedEntryPath!, platform)
      === normalizeForCompare(runtime.cliEntryPath, platform);
  const entryExists = Boolean(detectedEntryPath) && safeExists(detectedEntryPath!, fileExists);
  const commandIsAbsolute =
    Boolean(detectedCommand) && isAbsoluteForPlatform(detectedCommand!, platform);
  const commandExists = !commandIsAbsolute || safeExists(detectedCommand!, fileExists);

  if (!detectedEntryPath || !entryExists || !entryMatches) {
    return {
      ...base,
      status: 'stale_path',
      statusLabel: STATUS_LABELS.stale_path,
      statusDetail: !entryExists
        ? '旧配置指向的脚本路径已不存在，建议一键修复'
        : '旧配置指向其他目录版本的青竹，建议一键更新为当前版本',
      detectedCommand,
      detectedEntryPath,
      usesLegacyNode,
    };
  }

  if (!commandExists) {
    return {
      ...base,
      status: 'stale_path',
      statusLabel: STATUS_LABELS.stale_path,
      statusDetail: '旧配置指向的程序路径已失效，建议一键修复',
      detectedCommand,
      detectedEntryPath,
      usesLegacyNode,
    };
  }

  if (usesLegacyNode && runtime.mode === 'electron_node') {
    return {
      ...base,
      status: 'stale_path',
      statusLabel: STATUS_LABELS.stale_path,
      statusDetail: '旧配置依赖外部 Node.js，建议一键切换为青竹自带运行时',
      detectedCommand,
      detectedEntryPath,
      usesLegacyNode: true,
    };
  }

  return {
    ...base,
    status: 'configured',
    statusLabel: STATUS_LABELS.configured,
    statusDetail: usesLegacyNode
      ? '已配置且路径有效（当前使用系统 Node.js）'
      : '已配置且路径有效（使用青竹自带运行时）',
    detectedCommand,
    detectedEntryPath,
    usesLegacyNode,
  };
};

/**
 * 检测本机 6 个外部 AI 客户端配置目标的安装与配置状态。
 */
export const detectExternalClientTargets = (
  options: ExternalClientInstallerEnvOptions = {},
): ExternalClientDetectedTarget[] => {
  const platform = options.platform ?? process.platform;
  const fileExists = options.fileExists ?? fs.existsSync;
  const runtime = resolveExternalCliRuntime(options);
  const specs = resolveTargetSpecs(options);
  return specs.map((spec) => evaluateTargetStatus(spec, runtime, platform, fileExists));
};

const mergeJsonConfigText = (
  existingRaw: string,
  snippetContent: string,
  clientId: ExternalClientId,
): string => {
  const snippetParsed = JSON.parse(snippetContent) as Record<string, unknown>;
  const root: Record<string, unknown> = existingRaw.trim()
    ? (JSON.parse(existingRaw) as Record<string, unknown>)
    : {};
  if (!isPlainRecord(root)) {
    throw new Error('目标配置文件根节点不是 JSON 对象');
  }

  if (clientId === 'zcode') {
    const snippetMcp = snippetParsed.mcp as { servers: { lifemanager: unknown } };
    const nextEntry = snippetMcp.servers.lifemanager;
    if (root.mcp !== undefined && !isPlainRecord(root.mcp)) {
      throw new Error('mcp 字段不是对象，无法安全合并');
    }
    const existingMcp = isPlainRecord(root.mcp) ? { ...root.mcp } : {};
    if (existingMcp.servers !== undefined && !isPlainRecord(existingMcp.servers)) {
      throw new Error('mcp.servers 字段不是对象，无法安全合并');
    }
    const existingServers = isPlainRecord(existingMcp.servers) ? { ...existingMcp.servers } : {};
    existingServers.lifemanager = nextEntry;
    existingMcp.servers = existingServers;
    root.mcp = existingMcp;
    return `${JSON.stringify(root, null, 2)}\n`;
  }

  const snippetServers = snippetParsed.mcpServers as { lifemanager: unknown };
  const nextEntry = snippetServers.lifemanager;
  if (root.mcpServers !== undefined && !isPlainRecord(root.mcpServers)) {
    throw new Error('mcpServers 字段不是对象，无法安全合并');
  }
  const existingServers = isPlainRecord(root.mcpServers) ? { ...root.mcpServers } : {};
  existingServers.lifemanager = nextEntry;
  root.mcpServers = existingServers;
  return `${JSON.stringify(root, null, 2)}\n`;
};

const collectNonLifemanagerTomlKeys = (rawText: string): string[] => {
  const keys: string[] = [];
  const lines = rawText.split(/\r?\n/);
  const scanState: TomlScanState = { depth: 0, multilineQuote: null };
  let currentSection = '';
  for (const line of lines) {
    if (scanState.depth > 0 || scanState.multilineQuote !== null) {
      advanceTomlScanState(line, scanState);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (trimmed.startsWith('[')) {
      const match = trimmed.match(/^\[\[?([^[\]]+?)\]\]?\s*(?:#.*)?$/);
      if (match) {
        currentSection = match[1]!.trim();
      }
      continue;
    }
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIdx).trim();
    advanceTomlScanState(trimmed.slice(eqIdx + 1), scanState);
    if (isLifemanagerSectionHeader(currentSection)) {
      continue;
    }
    if (currentSection === '' && /^mcp_servers\.lifemanager\./.test(key)) {
      continue;
    }
    if (currentSection === 'mcp_servers' && /^lifemanager\./.test(key)) {
      continue;
    }
    keys.push(`${currentSection}::${key}`);
  }
  return keys;
};

const mergeCodexTomlText = (existingRaw: string, snippetContent: string): string => {
  const eol = existingRaw.includes('\r\n') ? '\r\n' : '\n';
  const renderedBlock = snippetContent.trim().replace(/\r?\n/g, eol);

  if (!existingRaw.trim()) {
    return `${renderedBlock}${eol}`;
  }

  const expectedNonLmKeys = collectNonLifemanagerTomlKeys(existingRaw);
  const lines = existingRaw.split(/\r?\n/);
  const keptLines: string[] = [];
  const scanState: TomlScanState = { depth: 0, multilineQuote: null };
  let currentSection = '';
  let skippingLifemanagerSection = false;
  let skippingDottedMultilineValue = false;
  let sectionInsertAtIndex: number | null = null;

  for (const line of lines) {
    if (skippingDottedMultilineValue) {
      advanceTomlScanState(line, scanState);
      if (scanState.depth === 0 && scanState.multilineQuote === null) {
        skippingDottedMultilineValue = false;
      }
      continue;
    }

    if (scanState.depth > 0 || scanState.multilineQuote !== null) {
      advanceTomlScanState(line, scanState);
      if (!skippingLifemanagerSection) {
        keptLines.push(line);
      }
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.startsWith('[')) {
      const match = trimmed.match(/^\[\[?([^[\]]+?)\]\]?\s*(?:#.*)?$/);
      if (!match) {
        throw new Error(`TOML 配置段标题格式异常：${trimmed.slice(0, 48)}`);
      }
      currentSection = match[1]!.trim();
      if (isLifemanagerSectionHeader(currentSection)) {
        if (sectionInsertAtIndex === null) {
          sectionInsertAtIndex = keptLines.length;
        }
        skippingLifemanagerSection = true;
        continue;
      }
      skippingLifemanagerSection = false;
      keptLines.push(line);
      continue;
    }

    if (skippingLifemanagerSection) {
      advanceTomlScanState(line, scanState);
      continue;
    }

    const isDottedRootLmKey =
      currentSection === ''
      && /^mcp_servers\.lifemanager\./.test(trimmed);
    const isDottedNestedLmKey =
      currentSection === 'mcp_servers'
      && /^lifemanager\./.test(trimmed);
    if (isDottedRootLmKey || isDottedNestedLmKey) {
      // 点号写法删除后绝不能原位插入 [mcp_servers.lifemanager] 表头，否则会吞没后续同级键；
      // 若文件里存在独立 lifemanager 段则在原段位置替换，否则统一追加到文件末尾。
      const eqIdx = line.indexOf('=');
      if (eqIdx >= 0) {
        advanceTomlScanState(line.slice(eqIdx + 1), scanState);
        if (scanState.depth > 0 || scanState.multilineQuote !== null) {
          skippingDottedMultilineValue = true;
        }
      }
      continue;
    }

    advanceTomlScanState(line, scanState);
    keptLines.push(line);
  }

  if (scanState.depth > 0 || scanState.multilineQuote !== null) {
    throw new Error('TOML 配置存在未闭合的数组、表或三引号字符串');
  }

  const blockLines = renderedBlock.split(eol);
  let mergedLines: string[];

  if (sectionInsertAtIndex !== null) {
    const before = keptLines.slice(0, sectionInsertAtIndex);
    const after = keptLines.slice(sectionInsertAtIndex);
    while (before.length > 0 && before[before.length - 1]!.trim() === '') {
      before.pop();
    }
    while (after.length > 0 && after[0]!.trim() === '') {
      after.shift();
    }
    mergedLines = [
      ...before,
      ...(before.length > 0 ? [''] : []),
      ...blockLines,
      ...(after.length > 0 ? ['', ...after] : []),
    ];
  } else {
    const trimmedEnd = [...keptLines];
    while (trimmedEnd.length > 0 && trimmedEnd[trimmedEnd.length - 1]!.trim() === '') {
      trimmedEnd.pop();
    }
    mergedLines = [
      ...trimmedEnd,
      ...(trimmedEnd.length > 0 ? [''] : []),
      ...blockLines,
    ];
  }

  const result = `${mergedLines.join(eol)}${eol}`;
  const verify = inspectCodexToml(result);
  const actualNonLmKeys = collectNonLifemanagerTomlKeys(result);
  const keysIntact =
    actualNonLmKeys.length === expectedNonLmKeys.length
    && actualNonLmKeys.every((entry, idx) => entry === expectedNonLmKeys[idx]);
  if (!verify.valid || verify.sectionCount !== 1 || !keysIntact) {
    throw new Error('合并后的 Codex 配置自检失败，已取消写入以保护原文件');
  }
  return result;
};

const assertTargetNotSymlink = async (targetPath: string): Promise<void> => {
  try {
    const stat = await fsp.lstat(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(
        '目标配置文件是符号链接（快捷替身），为安全起见已拒绝自动写入，请使用「仅复制配置」手动合并',
      );
    }
    if (!stat.isFile()) {
      throw new Error('目标路径不是普通文件，已拒绝自动写入');
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return;
    }
    throw error;
  }
};

const buildInstallAction = (
  detected: ExternalClientDetectedTarget,
): 'create' | 'merge' | 'update' | 'repair' => {
  if (!detected.configExists) return 'create';
  if (detected.status === 'stale_path') return 'repair';
  if (detected.status === 'configured') return 'update';
  return 'merge';
};

const ACTION_SUMMARY_LABELS: Record<'create' | 'merge' | 'update' | 'repair', string> = {
  create: '新建配置文件并写入青竹接入项',
  merge: '保留现有配置并安全合并写入青竹接入项（不覆盖其他服务）',
  update: '更新现有青竹接入项（保留其他服务）',
  repair: '修复旧路径/异常项并清理重复配置段（保留其他服务）',
};

interface InstallPlanBaseline {
  plan: ExternalClientInstallPlan;
  baselineHash: string | null;
}

const planExternalClientInstallWithBaseline = (
  targetId: ExternalClientConfigTargetId,
  options: ExternalClientInstallerEnvOptions & {
    scopePreset?: BridgeScope;
    currentPolicy?: Pick<BridgeClientPolicy, 'enabled' | 'scope'> | null;
  } = {},
): InstallPlanBaseline => {
  if (!isValidTargetId(targetId)) {
    throw new Error(`不支持的外部客户端配置目标: ${String(targetId)}`);
  }
  const platform = options.platform ?? process.platform;
  const fileExists = options.fileExists ?? fs.existsSync;
  const runtime = resolveExternalCliRuntime(options);
  const spec = resolveTargetSpecs(options).find((item) => item.targetId === targetId);
  if (!spec) {
    throw new Error(`未找到配置目标: ${targetId}`);
  }
  const detected = evaluateTargetStatus(spec, runtime, platform, fileExists);
  const scopePreset = options.scopePreset ?? options.currentPolicy?.scope ?? DEFAULT_SCOPE;
  const willAutoEnableClient = options.currentPolicy?.enabled === false;
  const env: Record<string, string> = { ...runtime.env };
  if (options.userDataDir?.trim()) {
    env.LM_USER_DATA_DIR = options.userDataDir.trim();
  }

  // 一键 stdio 安装默认不传入 allowExport，避免把 --allow-export=false 写死进客户端配置；
  // 服务端默认仍关闭导图权限，用户在协同中心切换开关即可实时生效。
  const snippet = generateClientConfig({
    clientId: spec.clientId,
    transport: 'stdio',
    scopePreset,
    group: 'all',
    command: runtime.command,
    env,
    runtimeMode: runtime.mode,
    platform,
    cliEntryPath: runtime.cliEntryPath,
  });

  const action = buildInstallAction(detected);
  const backupHint = detected.configExists
    ? `写入前会自动将原文件备份为 ${getPathApi(platform).basename(spec.configPath)}.bak-时间戳`
    : null;

  let canApply = true;
  let blockedReason: string | undefined;
  let mergedPreview = snippet.content;
  let baselineHash: string | null = null;

  if (runtime.mode === 'missing' || !runtime.executableExists) {
    canApply = false;
    blockedReason = runtime.detail;
  } else if (!runtime.cliEntryExists) {
    canApply = false;
    blockedReason = '未找到青竹命令行入口文件 bin/lm.mjs，请重新安装或修复青竹后再写入配置';
  } else if (detected.configExists) {
    try {
      const stat = fs.lstatSync(spec.configPath);
      if (stat.isSymbolicLink()) {
        canApply = false;
        blockedReason =
          '目标配置文件是符号链接（快捷替身），为安全起见已拒绝自动写入，请使用「仅复制配置」手动合并';
      } else if (!stat.isFile()) {
        canApply = false;
        blockedReason = '目标路径不是普通文件，已拒绝自动写入';
      } else {
        const baselineBuffer = fs.readFileSync(spec.configPath);
        baselineHash = crypto.createHash('sha256').update(baselineBuffer).digest('hex');
        const existingRaw = baselineBuffer.toString('utf8');
        mergedPreview =
          spec.format === 'toml'
            ? mergeCodexTomlText(existingRaw, snippet.content)
            : mergeJsonConfigText(existingRaw, snippet.content, spec.clientId);
      }
    } catch (error) {
      canApply = false;
      blockedReason = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    plan: {
      targetId: spec.targetId,
      clientId: spec.clientId,
      displayName: spec.displayName,
      shortName: spec.shortName,
      format: spec.format,
      configPath: spec.configPath,
      configDir: spec.configDir,
      configExists: detected.configExists,
      action,
      actionSummary: ACTION_SUMMARY_LABELS[action],
      backupHint,
      scope: scopePreset,
      runtimeMode: runtime.mode,
      runtimeDetail: runtime.detail,
      snippetContent: snippet.content,
      mergedPreview,
      commandPreview: snippet.commandPreview ?? '',
      ...(snippet.terminalCommand ? { terminalCommand: snippet.terminalCommand } : {}),
      willAutoEnableClient,
      notes: snippet.notes ?? [],
      canApply,
      ...(blockedReason ? { blockedReason } : {}),
    },
    baselineHash,
  };
};

/**
 * 为指定目标生成写入前的完整预览计划（不修改磁盘）。
 */
export const planExternalClientInstall = (
  targetId: ExternalClientConfigTargetId,
  options: ExternalClientInstallerEnvOptions & {
    scopePreset?: BridgeScope;
    currentPolicy?: Pick<BridgeClientPolicy, 'enabled' | 'scope'> | null;
  } = {},
): ExternalClientInstallPlan => planExternalClientInstallWithBaseline(targetId, options).plan;

const createBackupFile = async (
  targetPath: string,
  originalContent: Buffer,
  nowFn: () => Date,
  originalMode?: number,
): Promise<string> => {
  const stamp = formatBackupTimestamp(nowFn());
  const backupMode = originalMode !== undefined ? (originalMode & 0o600) : undefined;
  for (let seq = 1; seq <= 99; seq += 1) {
    const suffix = seq === 1 ? '' : `-${seq}`;
    const candidate = `${targetPath}.bak-${stamp}${suffix}`;
    try {
      await fsp.writeFile(
        candidate,
        originalContent,
        backupMode !== undefined ? { flag: 'wx', mode: backupMode } : { flag: 'wx' },
      );
      return candidate;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST') {
        continue;
      }
      throw error;
    }
  }
  throw new Error('创建备份文件失败：同名备份过多');
};

/**
 * 确认后执行安全写入：拒绝符号链接 -> 复核预览基准未变动 -> 自动备份原文件 -> 安全合并 -> 原子落盘。
 */
export const applyExternalClientInstall = async (
  targetId: ExternalClientConfigTargetId,
  options: ExternalClientInstallerEnvOptions & {
    scopePreset?: BridgeScope;
    currentPolicy?: Pick<BridgeClientPolicy, 'enabled' | 'scope'> | null;
    onEnableClient?: (clientId: ExternalClientId) => void | Promise<void>;
  } = {},
): Promise<ExternalClientInstallResult> => {
  const nowFn = options.now ?? (() => new Date());
  const { plan, baselineHash } = planExternalClientInstallWithBaseline(targetId, options);
  if (!plan.canApply) {
    return {
      ok: false,
      targetId: plan.targetId,
      clientId: plan.clientId,
      configPath: plan.configPath,
      action: plan.action,
      enabledClient: false,
      errorMessage: plan.blockedReason ?? '当前无法自动写入此配置文件',
      message: plan.blockedReason ?? '当前无法自动写入此配置文件',
    };
  }

  await assertTargetNotSymlink(plan.configPath);
  let backupPath: string | null = null;
  let originalMode: number | undefined;
  if (plan.configExists) {
    let currentStat: fs.Stats;
    let currentBytes: Buffer;
    try {
      currentStat = await fsp.lstat(plan.configPath);
      if (currentStat.isSymbolicLink() || !currentStat.isFile()) {
        throw new Error('目标配置文件在预览期间发生变化，已拒绝自动写入');
      }
      currentBytes = await fsp.readFile(plan.configPath);
    } catch (error) {
      const msg =
        (error as NodeJS.ErrnoException)?.code === 'ENOENT'
          ? '目标配置文件在预览期间被移除，请重新预览后再试。'
          : error instanceof Error
            ? error.message
            : String(error);
      return {
        ok: false,
        targetId: plan.targetId,
        clientId: plan.clientId,
        configPath: plan.configPath,
        action: plan.action,
        enabledClient: false,
        errorMessage: msg,
        message: msg,
      };
    }
    const currentHash = crypto.createHash('sha256').update(currentBytes).digest('hex');
    if (!baselineHash || currentHash !== baselineHash) {
      const conflictMsg = '目标配置文件在预览期间已被修改，已取消写入以防覆盖他人改动，请重新预览后再试。';
      return {
        ok: false,
        targetId: plan.targetId,
        clientId: plan.clientId,
        configPath: plan.configPath,
        action: plan.action,
        enabledClient: false,
        errorMessage: conflictMsg,
        message: conflictMsg,
      };
    }
    originalMode = currentStat.mode & 0o777;
    backupPath = await createBackupFile(plan.configPath, currentBytes, nowFn, originalMode);
  } else {
    let existsNow = false;
    try {
      await fsp.lstat(plan.configPath);
      existsNow = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw error;
      }
    }
    if (existsNow) {
      const conflictMsg = '目标配置文件在预览期间已新建，已取消写入以防覆盖，请重新预览后再试。';
      return {
        ok: false,
        targetId: plan.targetId,
        clientId: plan.clientId,
        configPath: plan.configPath,
        action: plan.action,
        enabledClient: false,
        errorMessage: conflictMsg,
        message: conflictMsg,
      };
    }
  }

  await atomicWriteFileSafe(
    plan.configPath,
    plan.mergedPreview,
    originalMode !== undefined ? { mode: originalMode } : undefined,
  );

  let enabledClient = false;
  if (plan.willAutoEnableClient && options.onEnableClient) {
    await options.onEnableClient(plan.clientId);
    enabledClient = true;
  }

  const backupSuffix = backupPath ? `，原文件已备份至 ${path.basename(backupPath)}` : '';
  const enableSuffix = enabledClient ? '，并已启用该客户端开关' : '';
  return {
    ok: true,
    targetId: plan.targetId,
    clientId: plan.clientId,
    configPath: plan.configPath,
    backupPath,
    action: plan.action,
    enabledClient,
    message: `已成功写入 ${plan.displayName} 配置${backupSuffix}${enableSuffix}。`,
  };
};

/**
 * 解析目标配置所在目录（用于「打开目录」按钮）。
 */
export const resolveClientConfigTargetPath = (
  targetId: ExternalClientConfigTargetId,
  options: ExternalClientInstallerEnvOptions = {},
): { configPath: string; configDir: string } => {
  if (!isValidTargetId(targetId)) {
    throw new Error(`不支持的外部客户端配置目标: ${String(targetId)}`);
  }
  const spec = resolveTargetSpecs(options).find((item) => item.targetId === targetId);
  if (!spec) {
    throw new Error(`未找到配置目标: ${targetId}`);
  }
  return { configPath: spec.configPath, configDir: spec.configDir };
};

const cancelResponseBody = async (res: Response | undefined): Promise<void> => {
  try {
    await res?.body?.cancel?.();
  } catch {
    // ignore stream cancel errors
  }
};

const redactTokenText = (text: string, token: string): string => {
  if (!token) return text;
  return text.split(token).join('***');
};

const withFetchTimeout = async <T>(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  consume: (res: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, signal: controller.signal });
    return await consume(res, controller.signal);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * 一键连通自检（5 项）：运行环境、CLI 入口文件、本地桥接健康、真实 MCP 握手与工具列表、客户端配置状态。
 * 全程严禁在返回文本中泄露任何访问令牌。
 */
export const runExternalAgentDiagnostics = async (
  options: ExternalDiagnosticsOptions,
): Promise<ExternalAgentDiagnosticsResult> => {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DIAGNOSTIC_TIMEOUT_MS;
  const checkedAt = (options.now ?? (() => new Date()))().toISOString();
  const runtime = resolveExternalCliRuntime(options);
  const targets = detectExternalClientTargets(options);
  const checks: ExternalAgentDiagnosticCheckItem[] = [];

  checks.push({
    id: 'runtime',
    label: '运行环境',
    status: runtime.mode === 'missing' ? 'fail' : 'pass',
    summary:
      runtime.mode === 'electron_node'
        ? '青竹自带运行时就绪'
        : runtime.mode === 'system_node'
          ? `系统 Node.js 就绪（${runtime.nodeVersion ?? '20+'}）`
          : '未找到可用运行时',
    detail: runtime.detail,
  });

  checks.push({
    id: 'cli_bundle',
    label: '命令行入口',
    status: runtime.cliEntryExists ? 'pass' : 'fail',
    summary: runtime.cliEntryExists ? '入口文件存在' : '缺少 bin/lm.mjs',
    detail: runtime.cliEntryPath,
  });

  const host = options.bridgeHost?.trim() || '127.0.0.1';
  const urlHost = formatUrlHost(host);
  const port = options.bridgePort;
  const token = options.bridgeToken?.trim() || '';

  let bridgeHealthy = false;
  if (!port) {
    checks.push({
      id: 'bridge_health',
      label: '本地桥接服务',
      status: options.bridgeRunning ? 'warn' : 'fail',
      summary: '桥接服务尚未就绪',
      detail: '未获取到本地监听端口，请稍候重试或重启青竹。',
    });
  } else {
    try {
      const healthUrl = `http://${urlHost}:${port}/health`;
      const healthOutcome = await withFetchTimeout(
        fetchFn,
        healthUrl,
        { method: 'GET' },
        timeoutMs,
        async (res, signal) => {
          if (res.ok) {
            const body = (await res.json().catch((err) => {
              if (signal.aborted) {
                throw err;
              }
              return {};
            })) as {
              ok?: unknown;
              status?: unknown;
              protocolVersion?: unknown;
              pid?: unknown;
            };
            return { ok: true as const, status: res.status, body };
          }
          await cancelResponseBody(res);
          return { ok: false as const, status: res.status };
        },
      );
      if (healthOutcome.ok) {
        const { body } = healthOutcome;
        const isVerifiedBridge =
          body
          && typeof body === 'object'
          && body.ok === true
          && body.status === 'ok'
          && typeof body.protocolVersion === 'string'
          && body.protocolVersion.trim().length > 0
          && typeof body.pid === 'number'
          && Number.isInteger(body.pid)
          && body.pid > 0;
        if (isVerifiedBridge) {
          bridgeHealthy = true;
          checks.push({
            id: 'bridge_health',
            label: '本地桥接服务',
            status: 'pass',
            summary: `在线（${host}:${port}）`,
            detail: '本地回环健康检查已通过。',
          });
        } else {
          checks.push({
            id: 'bridge_health',
            label: '本地桥接服务',
            status: 'fail',
            summary: '健康检查返回异常',
            detail: `地址 ${host}:${port} 未返回合法的青竹桥接标识（protocolVersion/pid）。`,
          });
        }
      } else {
        checks.push({
          id: 'bridge_health',
          label: '本地桥接服务',
          status: 'fail',
          summary: `HTTP ${healthOutcome.status}`,
          detail: `本地健康检查请求失败（${host}:${port}）。`,
        });
      }
    } catch (error) {
      checks.push({
        id: 'bridge_health',
        label: '本地桥接服务',
        status: 'fail',
        summary: '无法连接本地桥接',
        detail: redactTokenText(error instanceof Error ? error.message : String(error), token),
      });
    }
  }

  if (!bridgeHealthy || !port || !token) {
    checks.push({
      id: 'mcp_handshake',
      label: '外部连接握手',
      status: bridgeHealthy ? 'warn' : 'fail',
      summary: bridgeHealthy ? '缺少自检凭据，已跳过握手' : '桥接未就绪，已跳过握手',
      detail: '本地桥接就绪后可验证工具列表与会话回收。',
    });
  } else {
    const mcpUrl = `http://${urlHost}:${port}/mcp`;
    const sessionRef: { id: string | null } = { id: null };
    try {
      const initJson = await withFetchTimeout(
        fetchFn,
        mcpUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-LM-Client-Id': 'qingzhu-diagnostics',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              clientInfo: { name: 'qingzhu-diagnostics', version: '1.0.0' },
            },
          }),
        },
        timeoutMs,
        async (initRes) => {
          if (!initRes.ok) {
            await cancelResponseBody(initRes);
            throw new Error(`初始化失败（HTTP ${initRes.status}）`);
          }
          sessionRef.id = initRes.headers.get('mcp-session-id');
          return (await initRes.json()) as {
            result?: { protocolVersion?: string };
            error?: { message?: string };
          };
        },
      );
      if (initJson.error) {
        throw new Error(initJson.error.message ?? '初始化返回错误');
      }

      const authHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-LM-Client-Id': 'qingzhu-diagnostics',
        ...(sessionRef.id ? { 'Mcp-Session-Id': sessionRef.id } : {}),
      };

      await withFetchTimeout(
        fetchFn,
        mcpUrl,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        },
        timeoutMs,
        (res) => cancelResponseBody(res),
      ).catch(() => undefined);

      const listJson = await withFetchTimeout(
        fetchFn,
        mcpUrl,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        },
        timeoutMs,
        async (listRes) => {
          if (!listRes.ok) {
            await cancelResponseBody(listRes);
            throw new Error(`读取工具列表失败（HTTP ${listRes.status}）`);
          }
          return (await listRes.json()) as {
            result?: { tools?: unknown[] };
            error?: { message?: string };
          };
        },
      );
      if (listJson.error) {
        throw new Error(listJson.error.message ?? '工具列表返回错误');
      }
      const toolCount = Array.isArray(listJson.result?.tools) ? listJson.result.tools.length : 0;
      if (toolCount <= 0) {
        throw new Error('返回的工具列表为空');
      }

      checks.push({
        id: 'mcp_handshake',
        label: '外部连接握手',
        status: 'pass',
        summary: `握手正常，共可用 ${toolCount} 个只读/受控工具`,
        detail: `已确认版本 ${initJson.result?.protocolVersion ?? '2025-11-25'} 并完成临时会话清理。`,
      });
    } catch (error) {
      checks.push({
        id: 'mcp_handshake',
        label: '外部连接握手',
        status: 'fail',
        summary: '握手未通过',
        detail: redactTokenText(error instanceof Error ? error.message : String(error), token),
      });
    } finally {
      if (sessionRef.id) {
        await withFetchTimeout(
          fetchFn,
          mcpUrl,
          {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              'X-LM-Client-Id': 'qingzhu-diagnostics',
              'Mcp-Session-Id': sessionRef.id,
            },
          },
          timeoutMs,
          (res) => cancelResponseBody(res),
        ).catch(() => undefined);
      }
    }
  }

  const configuredCount = targets.filter((t) => t.status === 'configured').length;
  const staleCount = targets.filter((t) => t.status === 'stale_path').length;
  const errorCount = targets.filter((t) => t.status === 'parse_error').length;
  const installedUnconfiguredCount = targets.filter((t) => t.status === 'not_configured').length;

  let clientCheckStatus: ExternalAgentDiagnosticCheckItem['status'] = 'pass';
  let clientSummary = `已就绪 ${configuredCount} 个客户端配置`;
  const detailParts: string[] = [];
  if (errorCount > 0) {
    clientCheckStatus = 'fail';
    detailParts.push(`${errorCount} 个配置格式异常`);
  }
  if (staleCount > 0) {
    if (clientCheckStatus === 'pass') clientCheckStatus = 'warn';
    detailParts.push(`${staleCount} 个旧路径/旧运行时需修复`);
  }
  if (installedUnconfiguredCount > 0) {
    if (configuredCount === 0 && clientCheckStatus === 'pass') {
      clientCheckStatus = 'warn';
    }
    detailParts.push(`${installedUnconfiguredCount} 个已安装未配置`);
  }
  if (configuredCount === 0 && errorCount === 0 && staleCount === 0 && installedUnconfiguredCount === 0) {
    clientCheckStatus = 'warn';
    clientSummary = '尚未检测到已配置的外部客户端';
  } else if (detailParts.length > 0) {
    clientSummary = `${clientSummary}（${detailParts.join('，')}）`;
  }

  const problemNames = targets
    .filter((t) => t.status === 'parse_error' || t.status === 'stale_path')
    .map((t) => `${t.shortName}：${t.statusLabel}`)
    .join('；');
  checks.push({
    id: 'client_configs',
    label: '客户端配置',
    status: clientCheckStatus,
    summary: clientSummary,
    detail: problemNames || '可点击下方「一键配置」或「一键修复」完成接入。',
  });

  const hasFail = checks.some((item) => item.status === 'fail');
  const hasWarn = checks.some((item) => item.status === 'warn');
  const overallStatus = hasFail ? 'fail' : hasWarn ? 'warn' : 'pass';
  const ok = !checks
    .filter((item) => item.id !== 'client_configs')
    .some((item) => item.status === 'fail');

  return {
    checkedAt,
    ok,
    overallStatus,
    checks,
    runtime,
    targets,
  };
};
