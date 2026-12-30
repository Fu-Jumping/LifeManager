import {
  EXTERNAL_CLIENT_IDS,
  EXTERNAL_CLIENT_META,
  type BridgeScope,
  type ExternalClientId,
  type ExternalRuntimeMode,
  type GeneratedClientConfigSnippet,
  type McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import { resolveCliEntryPath } from './cliPaths';

export interface GenerateClientConfigOptions {
  clientId: ExternalClientId;
  transport?: 'stdio' | 'http';
  scopePreset?: BridgeScope;
  allowExport?: boolean;
  group?: McpToolDomainGroup;
  command?: string;
  env?: Record<string, string>;
  runtimeMode?: ExternalRuntimeMode;
  platform?: NodeJS.Platform;
  cliEntryPath?: string;
  bridgeUrl?: string;
  bearerToken?: string;
  userDataDir?: string;
}

const VALID_SCOPES: ReadonlySet<BridgeScope> = new Set([
  'read',
  'write_r1',
  'write_r2_trusted_snapshot',
]);

const VALID_GROUPS: ReadonlySet<McpToolDomainGroup> = new Set([
  'all',
  'core',
  'notes',
  'wellness',
  'focus',
  'memory',
  'system',
]);

const isValidClientId = (value: string): value is ExternalClientId =>
  (EXTERNAL_CLIENT_IDS as readonly string[]).includes(value);

const escapeTomlString = (value: string): string => {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  return out;
};

const formatTomlKey = (key: string): string =>
  /^[A-Za-z0-9_-]+$/.test(key) ? key : `"${escapeTomlString(key)}"`;

const ALLOWED_BRIDGE_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const validateBridgeUrl = (rawUrl: string): URL => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`bridgeUrl 格式无效: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`bridgeUrl 仅支持本地 http:// 回环地址协议: ${rawUrl}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('bridgeUrl 不允许包含内嵌账号密码');
  }
  if (!ALLOWED_BRIDGE_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('bridgeUrl 必须指向本地回环地址（127.0.0.1 / localhost / ::1）');
  }
  return parsed;
};

const formatTomlStringArray = (items: readonly string[]): string =>
  `[${items.map((item) => `"${escapeTomlString(item)}"`).join(', ')}]`;

const buildStdioArgs = (
  cliEntryPath: string,
  clientId: ExternalClientId,
  scope: BridgeScope,
  group: McpToolDomainGroup,
  allowExport?: boolean,
): string[] => {
  const args = [cliEntryPath, 'mcp-stdio', '--client', clientId, '--scope', scope];
  if (group !== 'all') {
    args.push('--group', group);
  }
  if (allowExport !== undefined) {
    args.push(allowExport ? '--allow-export' : '--allow-export=false');
  }
  return args;
};

const BRIDGE_URL_PORT_PLACEHOLDER = 'http://127.0.0.1:<PORT>/mcp';

const buildHttpEndpointUrl = (
  bridgeUrl: string | undefined,
  group: McpToolDomainGroup,
): { httpUrl: string; usesPortPlaceholder: boolean } => {
  const trimmed = bridgeUrl?.trim() ?? '';
  if (!trimmed) {
    const placeholderUrl =
      group === 'all'
        ? BRIDGE_URL_PORT_PLACEHOLDER
        : `${BRIDGE_URL_PORT_PLACEHOLDER}?group=${encodeURIComponent(group)}`;
    return { httpUrl: placeholderUrl, usesPortPlaceholder: true };
  }
  const parsed = validateBridgeUrl(trimmed);
  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = '/mcp';
  }
  if (group !== 'all') {
    parsed.searchParams.set('group', group);
  }
  return { httpUrl: parsed.toString(), usesPortPlaceholder: false };
};

const quoteShellPreviewToken = (
  token: string,
  platform: NodeJS.Platform = process.platform,
): string => {
  if (token.length === 0) {
    return '""';
  }
  if (!/[\s"'`$&|;<>(){}[\]*?~!^#]/.test(token)) {
    return token;
  }
  if (platform === 'win32') {
    const escaped = token.replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  const escaped = token
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`');
  return `"${escaped}"`;
};

const buildTerminalCommand = (params: {
  clientId: ExternalClientId;
  transport: 'stdio' | 'http';
  command: string;
  args: string[];
  env: Record<string, string>;
  platform: NodeJS.Platform;
}): string | undefined => {
  if (params.transport !== 'stdio') {
    return undefined;
  }
  const envEntries = Object.entries(params.env);
  const quotedCmd = quoteShellPreviewToken(params.command, params.platform);
  const quotedArgs = params.args.map((arg) => quoteShellPreviewToken(arg, params.platform));

  if (params.clientId === 'codex') {
    const envFlags = envEntries.flatMap(([k, v]) => [
      '--env',
      `${k}=${quoteShellPreviewToken(v, params.platform)}`,
    ]);
    return ['codex', 'mcp', 'add', 'lifemanager', ...envFlags, '--', quotedCmd, ...quotedArgs].join(' ');
  }
  if (params.clientId === 'claude') {
    const envFlags = envEntries.flatMap(([k, v]) => [
      '-e',
      `${k}=${quoteShellPreviewToken(v, params.platform)}`,
    ]);
    return ['claude', 'mcp', 'add', 'lifemanager', '-s', 'user', ...envFlags, '--', quotedCmd, ...quotedArgs].join(' ');
  }
  return undefined;
};

const buildNotesForClient = (
  clientId: ExternalClientId,
  transport: 'stdio' | 'http',
  scope: BridgeScope,
  group: McpToolDomainGroup,
  usesPortPlaceholder: boolean,
  allowExport?: boolean,
  runtimeMode?: ExternalRuntimeMode,
): string[] => {
  const meta = EXTERNAL_CLIENT_META[clientId];
  const scopeLabel =
    scope === 'read'
      ? '只读查询预设（read）'
      : scope === 'write_r1'
        ? '轻写入预设（write_r1）'
        : '操作前快照 + 整批撤销读写预设（write_r2_trusted_snapshot）';
  const notes = [
    `目标位置：${meta.targetPathHint}`,
    `当前权限预设：${scopeLabel}，工具分组：${group}`,
    runtimeMode === 'electron_node'
      ? '运行环境：使用青竹自带运行时，无需另外安装 Node.js。'
      : '总结图导出由独立开关控制（默认关闭）；如需允许导出总结图，请在应用内「外部桌面 AI 协同中心」单独开启「允许导出总结图」，该权限与数据库写权限互不影响。',
  ];
  if (runtimeMode === 'electron_node') {
    notes.push(
      allowExport === true
        ? '总结图导出权限：仍需在应用内「外部桌面 AI 协同中心」为该客户端开启「允许导出总结图」开关，导图仅写入受管导出目录且不锁定桌面端。'
        : '总结图导出由独立开关控制（默认关闭）；如需允许导出总结图，请在应用内「外部桌面 AI 协同中心」单独开启「允许导出总结图」，该权限与数据库写权限互不影响。',
    );
  } else if (allowExport === true) {
    notes[2] =
      '总结图导出权限：仍需在应用内「外部桌面 AI 协同中心」为该客户端开启「允许导出总结图」开关，导图仅写入受管导出目录且不锁定桌面端。';
  }
  notes.push(
    scope !== 'write_r2_trusted_snapshot' || allowExport === false
      ? `客户端权限上限：当前配置已写入客户端上限（--scope ${scope}${allowExport === false ? ' --allow-export=false' : ''}）；后续在「外部桌面 AI 协同中心」调高权限不会突破此配置上限，如需放开需重新生成并替换客户端配置，而调低或关闭权限会实时生效。`
      : allowExport === undefined
        ? '客户端权限上限：写入范围已放开为可信快照写上限，导图权限未在配置中写死（默认关闭），后续可在「外部桌面 AI 协同中心」实时开关权限，无需重新生成配置。'
        : '客户端权限上限：当前配置已覆盖完整写作与导图能力，后续可在「外部桌面 AI 协同中心」直接实时收紧或放开权限，无需重新生成配置。',
  );
  if (transport === 'stdio') {
    notes.push('桌面端关闭时会自动按需拉起无窗口后台服务，空闲后自动退出。');
  } else {
    notes.push('直连本地回环地址时，请确保桌面端或无头后台服务正在运行并替换有效访问令牌。');
    if (usesPortPlaceholder) {
      notes.push('请将配置中的 <PORT> 替换为当前运行中的桥接端口（可在 bridge-discovery.json 或应用「设置」中查看）。');
    }
  }
  if (clientId === 'claude') {
    notes.push('Claude Code 全局配置位于 ~/.claude.json；如需仅在单个项目内启用，也可将 mcpServers 写入项目根目录 .mcp.json。');
  }
  if (clientId === 'zcode') {
    notes.push(
      'Z Code 的 MCP 配置位于 JSON 的 mcp.servers.lifemanager 节点下；该文件同时包含 hooks、plugins 及其他服务，请仅合并写入 lifemanager 节点，切勿整份覆盖。',
    );
    notes.push('Z Code 4.2.1 及以上版本支持配置热加载，合并保存后通常 1–2 秒即可自动连接，无需重启。');
  } else if (meta.configFormat === 'json') {
    notes.push('若目标配置文件已存在，请仅合并 lifemanager 节点，切勿整份覆盖已有配置。');
  }
  return notes;
};

const renderCodexToml = (params: {
  transport: 'stdio' | 'http';
  command: string;
  args: string[];
  env: Record<string, string>;
  httpUrl: string;
  headers: Record<string, string>;
}): string => {
  if (params.transport === 'stdio') {
    const lines = [
      '[mcp_servers.lifemanager]',
      `command = "${escapeTomlString(params.command)}"`,
      `args = ${formatTomlStringArray(params.args)}`,
      'startup_timeout_sec = 40',
    ];
    const envEntries = Object.entries(params.env);
    if (envEntries.length > 0) {
      lines.push('');
      lines.push('[mcp_servers.lifemanager.env]');
      for (const [k, v] of envEntries) {
        lines.push(`${formatTomlKey(k)} = "${escapeTomlString(v)}"`);
      }
    }
    return `${lines.join('\n')}\n`;
  }

  const headerPairs = Object.entries(params.headers)
    .map(([key, val]) => `"${escapeTomlString(key)}" = "${escapeTomlString(val)}"`)
    .join(', ');

  return [
    '[mcp_servers.lifemanager]',
    `url = "${escapeTomlString(params.httpUrl)}"`,
    `http_headers = { ${headerPairs} }`,
    '',
  ].join('\n');
};

const renderJsonConfig = (
  clientId: Exclude<ExternalClientId, 'codex'>,
  params: {
    transport: 'stdio' | 'http';
    command: string;
    args: string[];
    env: Record<string, string>;
    httpUrl: string;
    headers: Record<string, string>;
  },
): string => {
  const hasEnv = Object.keys(params.env).length > 0;

  if (params.transport === 'stdio') {
    const entry: Record<string, unknown> = {
      command: params.command,
      args: params.args,
      ...(hasEnv ? { env: params.env } : {}),
    };
    if (clientId === 'zcode') {
      return JSON.stringify({ mcp: { servers: { lifemanager: entry } } }, null, 2);
    }
    return JSON.stringify({ mcpServers: { lifemanager: entry } }, null, 2);
  }

  let serverEntry: Record<string, unknown>;
  if (clientId === 'antigravity') {
    serverEntry = {
      serverUrl: params.httpUrl,
      headers: params.headers,
    };
  } else if (clientId === 'workbuddy') {
    serverEntry = {
      type: 'streamable-http',
      url: params.httpUrl,
      headers: params.headers,
    };
  } else {
    serverEntry = {
      type: 'http',
      url: params.httpUrl,
      headers: params.headers,
    };
  }

  if (clientId === 'zcode') {
    return JSON.stringify({ mcp: { servers: { lifemanager: serverEntry } } }, null, 2);
  }
  return JSON.stringify({ mcpServers: { lifemanager: serverEntry } }, null, 2);
};

/**
 * 为 5 款外部桌面客户端之一生成语法合法且可直接复制使用的 MCP 接入配置。
 */
export const generateClientConfig = (
  options: GenerateClientConfigOptions,
): GeneratedClientConfigSnippet => {
  if (!isValidClientId(options.clientId)) {
    throw new Error(`不支持的外部客户端标识: ${String(options.clientId)}`);
  }

  const clientId = options.clientId;
  const transport = options.transport ?? 'stdio';
  const scope = options.scopePreset ?? 'write_r2_trusted_snapshot';
  const group = options.group ?? 'all';

  if (!VALID_SCOPES.has(scope)) {
    throw new Error(`不支持的权限作用域预设: ${String(scope)}`);
  }
  if (!VALID_GROUPS.has(group)) {
    throw new Error(`不支持的工具分组: ${String(group)}`);
  }

  const meta = EXTERNAL_CLIENT_META[clientId];
  const targetPlatform = options.platform ?? process.platform;
  const command = options.command?.trim() || 'node';
  const cliEntryPath =
    options.cliEntryPath?.trim() || resolveCliEntryPath(import.meta.url);
  const args = buildStdioArgs(cliEntryPath, clientId, scope, group, options.allowExport);
  const env: Record<string, string> = {};
  if (options.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (k.trim() && typeof v === 'string') {
        env[k.trim()] = v;
      }
    }
  }
  if (options.userDataDir?.trim()) {
    env.LM_USER_DATA_DIR = options.userDataDir.trim();
  }

  const { httpUrl, usesPortPlaceholder } = buildHttpEndpointUrl(options.bridgeUrl, group);
  const token = options.bearerToken?.trim() || '<YOUR_BRIDGE_TOKEN>';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'X-LM-Client-Id': clientId,
    'X-LM-Scope': scope,
    ...(options.allowExport !== undefined
      ? { 'X-LM-Export-Scope': options.allowExport ? '1' : '0' }
      : {}),
  };

  const content =
    clientId === 'codex'
      ? renderCodexToml({ transport, command, args, env, httpUrl, headers })
      : renderJsonConfig(clientId, { transport, command, args, env, httpUrl, headers });

  const commandPreview =
    transport === 'stdio'
      ? [command, ...args].map((tok) => quoteShellPreviewToken(tok, targetPlatform)).join(' ')
      : httpUrl;
  const terminalCommand = buildTerminalCommand({
    clientId,
    transport,
    command,
    args,
    env,
    platform: targetPlatform,
  });

  return {
    clientId,
    displayName: meta.displayName,
    scope,
    ...(options.allowExport !== undefined ? { allowExport: options.allowExport } : {}),
    group,
    format: meta.configFormat,
    fileName: meta.fileName,
    targetPathHint: meta.targetPathHint,
    content,
    commandPreview,
    ...(options.runtimeMode ? { runtimeMode: options.runtimeMode } : {}),
    ...(terminalCommand ? { terminalCommand } : {}),
    notes: buildNotesForClient(
      clientId,
      transport,
      scope,
      group,
      usesPortPlaceholder,
      options.allowExport,
      options.runtimeMode,
    ),
  };
};

/**
 * 批量生成全部 5 款目标客户端的配置片段，确保平等覆盖交付。
 */
export const generateAllClientConfigs = (
  options: Omit<GenerateClientConfigOptions, 'clientId'> = {},
): Record<ExternalClientId, GeneratedClientConfigSnippet> => {
  const entries = EXTERNAL_CLIENT_IDS.map((clientId) => [
    clientId,
    generateClientConfig({ ...options, clientId }),
  ]);
  return Object.fromEntries(entries) as Record<ExternalClientId, GeneratedClientConfigSnippet>;
};
