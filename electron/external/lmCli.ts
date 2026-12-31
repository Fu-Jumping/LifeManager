import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXTERNAL_CLIENT_IDS,
  type BridgeDiscoveryRecord,
  type BridgeScope,
  type ExternalClientId,
  type McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import type {
  BridgeBatchOperationResult,
  BridgeExecuteToolResponse,
} from './bridgeContract';
import { generateAllClientConfigs, generateClientConfig } from './clientConfigs';
import { resolveCliEntryPath } from './cliPaths';
import {
  ensureBridgeOnline,
  formatUrlHost,
  readResponseTextBounded,
  runMcpStdioProxy,
  type BridgeConnectionOptions,
  type McpStdioProxyOptions,
} from './mcpStdioProxy';

export const CLI_EXIT_CODES = {
  SUCCESS: 0,
  RUNTIME_ERROR: 1,
  INVALID_ARGS: 2,
  DEFERRED_OR_HUMAN_REQUIRED: 3,
  FORBIDDEN_OR_SCOPE_DENIED: 4,
  CONFLICT_OR_LOCKED: 5,
} as const;

export type CliExitCode = (typeof CLI_EXIT_CODES)[keyof typeof CLI_EXIT_CODES];

export interface LmCliDeps {
  ensureBridgeOnline?: (options?: BridgeConnectionOptions) => Promise<BridgeDiscoveryRecord>;
  runStdioProxy?: (options?: McpStdioProxyOptions) => Promise<void>;
  fetchFn?: typeof fetch;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  env?: Record<string, string | undefined>;
  cwd?: string;
}

interface ParsedCliArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
  flagErrors: string[];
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

const BOOLEAN_FLAGS = new Set([
  'json',
  'dry-run',
  'force',
  'help',
  'h',
  'all',
  'daily-plan',
  'allow-export',
]);

const COMMON_FLAGS = ['json', 'help', 'h', 'user-data-dir'] as const;
const BRIDGE_COMMON_FLAGS = [...COMMON_FLAGS, 'client', 'scope', 'group', 'allow-export'] as const;
const ARGS_FLAGS = ['args', 'args-file', 'args-base64'] as const;
const TOOL_EXEC_FLAGS = [...BRIDGE_COMMON_FLAGS, 'dry-run', 'batch', 'batch-id'] as const;

const COMMAND_ALLOWED_FLAGS: Record<string, ReadonlySet<string>> = {
  undo: new Set([...BRIDGE_COMMON_FLAGS, 'undo', 'force']),
  'config generate': new Set([
    ...BRIDGE_COMMON_FLAGS,
    'transport',
    'cli-entry',
    'bridge-url',
    'token',
    'all',
  ]),
  'mcp-stdio': new Set([...BRIDGE_COMMON_FLAGS]),
  status: new Set([...BRIDGE_COMMON_FLAGS]),
  snapshot: new Set([...TOOL_EXEC_FLAGS, 'date']),
  query: new Set([
    ...TOOL_EXEC_FLAGS,
    ...ARGS_FLAGS,
    'collection',
    'date-start',
    'date-end',
    'keyword',
    'search',
    'limit',
  ]),
  tool: new Set([...TOOL_EXEC_FLAGS, ...ARGS_FLAGS]),
  'batch begin': new Set([...BRIDGE_COMMON_FLAGS, 'summary']),
  'batch commit': new Set([...BRIDGE_COMMON_FLAGS, 'batch', 'batch-id']),
  'batch undo': new Set([...BRIDGE_COMMON_FLAGS, 'batch', 'batch-id', 'force']),
  'tasks list': new Set([...TOOL_EXEC_FLAGS, ...ARGS_FLAGS, 'status', 'date', 'limit']),
  'tasks create': new Set([
    ...TOOL_EXEC_FLAGS,
    ...ARGS_FLAGS,
    'title',
    'plan-date',
    'quadrant',
    'scene',
    'daily-plan',
    'estimated-time',
  ]),
  'tasks reschedule': new Set([
    ...TOOL_EXEC_FLAGS,
    ...ARGS_FLAGS,
    'ids',
    'plan-date',
    'start-time',
    'end-time',
  ]),
  'notes search': new Set([...TOOL_EXEC_FLAGS, ...ARGS_FLAGS, 'query', 'limit']),
  'notes read': new Set([...TOOL_EXEC_FLAGS, ...ARGS_FLAGS, 'path']),
  'notes meta-set': new Set([...TOOL_EXEC_FLAGS, ...ARGS_FLAGS, 'path', 'tags', 'starred']),
  'summary payload': new Set([
    ...TOOL_EXEC_FLAGS,
    ...ARGS_FLAGS,
    'template',
    'date',
    'start-date',
    'end-date',
  ]),
  'summary export': new Set([
    ...TOOL_EXEC_FLAGS,
    ...ARGS_FLAGS,
    'template',
    'date',
    'start-date',
    'end-date',
    'theme',
    'color-mode',
    'file-name-prefix',
  ]),
};

const parseArgv = (argv: readonly string[]): ParsedCliArgs => {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  const flagErrors: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      for (let j = i + 1; j < argv.length; j += 1) {
        positionals.push(argv[j]!);
      }
      break;
    }
    if (token === '-h') {
      flags.set('help', true);
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }

    const eqIdx = token.indexOf('=');
    if (eqIdx > 2) {
      const key = token.slice(2, eqIdx);
      const val = token.slice(eqIdx + 1);
      if (BOOLEAN_FLAGS.has(key)) {
        if (val !== 'true' && val !== 'false') {
          flagErrors.push(`布尔参数 --${key} 仅支持 true 或 false，当前为 ${val}`);
        } else {
          flags.set(key, val === 'true');
        }
      } else {
        flags.set(key, val);
      }
      continue;
    }

    const key = token.slice(2);
    if (BOOLEAN_FLAGS.has(key)) {
      const next = argv[i + 1];
      if (next === 'true' || next === 'false') {
        flags.set(key, next === 'true');
        i += 1;
      } else {
        flags.set(key, true);
      }
      continue;
    }

    const next = argv[i + 1];
    if (next !== undefined && next !== '--' && !next.startsWith('--')) {
      flags.set(key, next);
      i += 1;
    } else {
      flagErrors.push(`选项 --${key} 缺少参数值（若值以 -- 开头，请使用 --${key}=<值>）`);
    }
  }

  return { positionals, flags, flagErrors };
};

const getStringFlag = (flags: Map<string, string | boolean>, key: string): string | undefined => {
  const val = flags.get(key);
  return typeof val === 'string' ? val : undefined;
};

const hasBoolFlag = (flags: Map<string, string | boolean>, key: string): boolean =>
  flags.get(key) === true || flags.get(key) === 'true';

const parseJsonObjectArg = (
  raw: string | undefined,
  flagLabel = '--args',
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } => {
  if (raw === undefined) {
    return { ok: true, value: {} };
  }
  const normalized = raw.replace(/^\uFEFF/, '');
  try {
    const parsed = JSON.parse(normalized) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: `${flagLabel} 必须是合法的 JSON 对象` };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      ok: false,
      error: `${flagLabel} JSON 解析失败: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

const resolveArgsObjectFromFlags = async (
  flags: Map<string, string | boolean>,
  baseCwd?: string,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> => {
  const hasInline = flags.has('args');
  const hasFile = flags.has('args-file');
  const hasBase64 = flags.has('args-base64');
  const providedCount = Number(hasInline) + Number(hasFile) + Number(hasBase64);
  if (providedCount > 1) {
    return {
      ok: false,
      error: '--args、--args-file 与 --args-base64 不能同时传入，请仅保留一种',
    };
  }
  if (hasInline) {
    return parseJsonObjectArg(getStringFlag(flags, 'args'), '--args');
  }
  if (hasFile) {
    const rawFilePath = getStringFlag(flags, 'args-file')?.trim();
    if (!rawFilePath) {
      return { ok: false, error: '--args-file 需要提供合法的 JSON 文件路径' };
    }
    const resolvedPath = path.isAbsolute(rawFilePath)
      ? rawFilePath
      : path.resolve(baseCwd ?? process.cwd(), rawFilePath);
    try {
      const content = await fs.readFile(resolvedPath, 'utf8');
      return parseJsonObjectArg(content, '--args-file');
    } catch (error) {
      return {
        ok: false,
        error: `--args-file 读取失败（${resolvedPath}）: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  if (hasBase64) {
    const rawB64 = getStringFlag(flags, 'args-base64')?.trim();
    if (!rawB64) {
      return { ok: false, error: '--args-base64 需要提供合法的 Base64 字符串' };
    }
    try {
      const decoded = Buffer.from(rawB64, 'base64').toString('utf8');
      return parseJsonObjectArg(decoded, '--args-base64');
    } catch (error) {
      return {
        ok: false,
        error: `--args-base64 解码失败: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  return { ok: true, value: {} };
};

const MAX_RAW_ERROR_SNIPPET_CHARS = 512;

const redactSecretsInText = (
  text: string,
  knownSecrets: readonly (string | undefined)[],
): string => {
  let output = text;
  for (const secret of knownSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      output = output.split(trimmed).join('[REDACTED]');
    }
  }
  output = output
    .replace(/(Bearer\s+)([^\s"'`,;)}\]]+)/gi, '$1[REDACTED]')
    .replace(/("?(?:token|apiKey|api_key|bearerToken)"?\s*[:=]\s*"?)([A-Za-z0-9._~+/=-]{8,})/gi, '$1[REDACTED]');
  return output;
};

const mapErrorToExitCode = (errorCode?: string, httpStatus?: number): CliExitCode => {
  const normalized = (errorCode ?? '').toUpperCase();

  if (
    normalized === 'INVALID_ARGS'
    || normalized === 'VALIDATION_ERROR'
    || normalized === 'INVALID_JSON'
    || normalized === 'INVALID_BODY'
    || normalized === 'NOT_FOUND'
    || normalized === 'BATCH_NOT_FOUND'
    || httpStatus === 400
    || httpStatus === 404
    || httpStatus === 422
  ) {
    return CLI_EXIT_CODES.INVALID_ARGS;
  }
  if (
    normalized === 'NEEDS_APPROVAL'
    || normalized === 'DEFERRED_FOCUS_ACTIVE'
    || normalized === 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED'
    || normalized === 'DEFERRED_OR_HUMAN_REQUIRED'
    || normalized === 'HUMAN_APPROVAL_REQUIRED'
  ) {
    return CLI_EXIT_CODES.DEFERRED_OR_HUMAN_REQUIRED;
  }
  if (
    normalized === 'R3_FORBIDDEN'
    || normalized === 'TIER_C_FORBIDDEN'
    || normalized === 'SCOPE_DENIED'
    || normalized === 'SCOPE_FORBIDDEN'
    || normalized === 'GROUP_FORBIDDEN'
    || normalized === 'SCOPE_INSUFFICIENT'
    || normalized === 'EXPORT_SCOPE_REQUIRED'
    || normalized === 'CLIENT_DISABLED'
    || normalized === 'CLIENT_MISMATCH'
    || normalized === 'PERMISSION_DENIED'
    || normalized === 'TOOL_NOT_ALLOWED'
    || normalized === 'TOOL_FORBIDDEN'
    || normalized === 'MISSING_TOKEN'
    || normalized === 'INVALID_TOKEN'
    || normalized === 'REVOKED_TOKEN'
    || normalized === 'FORBIDDEN'
    || normalized === 'UNAUTHORIZED'
    || httpStatus === 401
    || httpStatus === 403
  ) {
    return CLI_EXIT_CODES.FORBIDDEN_OR_SCOPE_DENIED;
  }
  if (
    normalized === 'DIRTY_RENDERER_STATE'
    || normalized === 'FOCUS_LOCK_ACTIVE'
    || normalized === 'LEASE_BUSY'
    || normalized === 'LEASE_CONFLICT'
    || normalized === 'LEASE_NOT_ACTIVE'
    || normalized === 'POST_BATCH_CONFLICT'
    || normalized === 'VERSION_CONFLICT'
    || normalized === 'BATCH_ALREADY_EXISTS'
    || normalized === 'BATCH_NOT_OPEN'
    || normalized === 'BATCH_ALREADY_UNDONE'
    || normalized === 'DUPLICATE_IDEMPOTENCY'
    || normalized === 'CONFLICT'
    || normalized === 'SQLITE_BUSY'
    || normalized === 'SQLITE_LOCKED'
    || httpStatus === 409
    || httpStatus === 423
  ) {
    return CLI_EXIT_CODES.CONFLICT_OR_LOCKED;
  }

  return CLI_EXIT_CODES.RUNTIME_ERROR;
};

const renderHelpText = (): string =>
  [
    '青竹（LifeManager）外部桌面协同 CLI (lm)',
    '',
    '用法:',
    '  lm status [--json]',
    '  lm snapshot [--date YYYY-MM-DD] [--json]',
    '  lm query [--collection tasks] [--date-start YYYY-MM-DD] [--date-end YYYY-MM-DD] [--search 词] [--keyword 词] [--limit 20] [--json]',
    '  lm tool <toolName> [--args \'<json>\' | --args-file <path> | --args-base64 <b64>] [--dry-run] [--batch <batchId>] [--group <group>] [--json]',
    '  lm batch begin [--summary <文本>] [--scope <scope>] [--json]',
    '  lm batch commit <batchId> [--json]',
    '  lm batch undo <batchId> [--force] [--json]',
    '  lm --undo <batchId> [--force] [--json]',
    '  lm tasks list [--status todo] [--date YYYY-MM-DD] [--limit 50] [--json]',
    '  lm tasks create --title <标题> [--plan-date YYYY-MM-DD] [--quadrant q1..someday] [--scene study] [--dry-run] [--json]',
    '  lm tasks reschedule --ids <id1,id2> --plan-date YYYY-MM-DD [--start-time HH:MM] [--end-time HH:MM] [--dry-run] [--json]',
    '  lm notes search --query <关键词> [--limit 20] [--json]',
    '  lm notes read --path <相对路径> [--json]',
    '  lm notes meta-set --path <相对路径> [--tags a,b] [--starred true|false] [--dry-run] [--json]',
    '  lm summary payload [--template daily|weekly|monthly|range] [--date YYYY-MM-DD] [--start-date YYYY-MM-DD] [--end-date YYYY-MM-DD] [--json]',
    '  lm summary export [--template daily|weekly|monthly|range] [--date YYYY-MM-DD] [--start-date YYYY-MM-DD] [--end-date YYYY-MM-DD] [--theme <theme>] [--color-mode light|dark] [--file-name-prefix <前缀>] [--allow-export] [--dry-run] [--json]',
    '  lm config generate [--client antigravity|codex|claude|workbuddy|zcode | --all] [--transport stdio|http] [--scope read|write_r1|write_r2_trusted_snapshot|export] [--allow-export] [--group all|core|notes|wellness|focus|memory|system] [--json]',
    '  lm mcp-stdio [--group <group>] [--client <id>] [--scope <scope>] [--allow-export]',
    '',
    'PowerShell 5.1 传参提示:',
    '  Windows PowerShell 5.1 会剥离 --args 参数中的双引号，建议改用 --args-file <utf8.json> 或 --args-base64 <base64>，或切换至 pwsh (PowerShell 7+)。',
    '',
    '退出码:',
    '  0  成功',
    '  2  参数错误 / 非法 JSON',
    '  3  需人工确认或专注计时延后中',
    '  4  作用域不足、未授权或触发 R3 永久禁区',
    '  5  界面有未保存草稿或写租约/版本冲突',
  ].join('\n');

const callBridgeJson = async <T>(
  bridge: BridgeDiscoveryRecord,
  pathname: string,
  options: {
    method: 'GET' | 'POST';
    body?: unknown;
    fetchFn: typeof fetch;
    clientId?: string;
    scope?: BridgeScope;
    allowExport?: boolean;
  },
): Promise<{ status: number; data: T }> => {
  const host = formatUrlHost(bridge.host || '127.0.0.1');
  const url = `http://${host}:${bridge.port}${pathname}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bridge.token}`,
    Accept: 'application/json',
  };
  if (options.clientId) {
    headers['X-LM-Client-Id'] = options.clientId;
  }
  if (options.scope) {
    headers['X-LM-Scope'] = options.scope;
  }
  if (options.allowExport !== undefined) {
    headers['X-LM-Export-Scope'] = options.allowExport ? '1' : '0';
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  let text = '';
  let response: Response;
  try {
    response = await options.fetchFn(url, {
      method: options.method,
      headers,
      signal: controller.signal,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    text = await readResponseTextBounded(response, 16 * 1024 * 1024);
  } finally {
    clearTimeout(timer);
  }
  let parsed: unknown = {};
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch {
      const trimmedText = text.trim();
      const snippet = trimmedText.length > MAX_RAW_ERROR_SNIPPET_CHARS
        ? `${trimmedText.slice(0, MAX_RAW_ERROR_SNIPPET_CHARS)}...`
        : trimmedText;
      parsed = {
        ok: false,
        errorCode: 'INVALID_RESPONSE',
        errorMessage: redactSecretsInText(snippet, [bridge.token]),
      };
    }
  }
  return { status: response.status, data: parsed as T };
};

export const runCli = async (
  argv: readonly string[],
  deps: LmCliDeps = {},
): Promise<CliExitCode> => {
  const stdout = deps.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text: string) => process.stderr.write(text));
  const fetchFn = deps.fetchFn ?? fetch;
  const ensureOnline = deps.ensureBridgeOnline ?? ensureBridgeOnline;
  const runStdio = deps.runStdioProxy ?? runMcpStdioProxy;
  const env = deps.env ?? process.env;

  const { positionals, flags, flagErrors } = parseArgv(argv);
  const jsonMode = hasBoolFlag(flags, 'json');
  const dryRun = hasBoolFlag(flags, 'dry-run');

  const sensitiveValues: Array<string | undefined> = [getStringFlag(flags, 'token')];
  const rememberSecret = (secret: string | undefined): void => {
    if (secret && secret.trim().length >= 6 && !sensitiveValues.includes(secret)) {
      sensitiveValues.push(secret);
    }
  };
  const ensureOnlineTracked = async (
    options?: BridgeConnectionOptions,
  ): Promise<BridgeDiscoveryRecord> => {
    const bridge = await ensureOnline(options);
    rememberSecret(bridge.token);
    return bridge;
  };

  const emitJson = (payload: unknown): void => {
    stdout(`${JSON.stringify(payload, null, 2)}\n`);
  };

  const emitError = (
    message: string,
    code: CliExitCode,
    extra: Record<string, unknown> = {},
  ): CliExitCode => {
    const safeMessage = redactSecretsInText(message, sensitiveValues);
    const safeExtra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(extra)) {
      safeExtra[key] = typeof value === 'string'
        ? redactSecretsInText(value, sensitiveValues)
        : value;
    }
    if (jsonMode) {
      emitJson({ ok: false, exitCode: code, errorMessage: safeMessage, ...safeExtra });
    } else {
      stderr(`${safeMessage}\n`);
    }
    return code;
  };

  if (flagErrors.length > 0) {
    return emitError(flagErrors[0]!, CLI_EXIT_CODES.INVALID_ARGS, {
      errorCode: 'INVALID_ARGS',
    });
  }

  const validateCommandFlags = (commandKey: string): CliExitCode | null => {
    const allowed = COMMAND_ALLOWED_FLAGS[commandKey];
    if (!allowed) return null;
    for (const key of flags.keys()) {
      if (!allowed.has(key)) {
        return emitError(`命令 "${commandKey}" 不支持参数 --${key}`, CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
    }
    return null;
  };

  if (hasBoolFlag(flags, 'help') || (positionals.length === 0 && !flags.has('undo'))) {
    if (!hasBoolFlag(flags, 'help') && positionals.length === 0 && !flags.has('undo')) {
      for (const key of flags.keys()) {
        if (!(COMMON_FLAGS as readonly string[]).includes(key)) {
          return emitError(`未知参数 --${key}`, CLI_EXIT_CODES.INVALID_ARGS, {
            errorCode: 'INVALID_ARGS',
          });
        }
      }
    }
    stdout(`${renderHelpText()}\n`);
    return CLI_EXIT_CODES.SUCCESS;
  }

  const rawGroup = getStringFlag(flags, 'group') ?? 'all';
  if (!VALID_GROUPS.has(rawGroup as McpToolDomainGroup)) {
    return emitError(`不支持的分组 --group=${rawGroup}`, CLI_EXIT_CODES.INVALID_ARGS, {
      errorCode: 'INVALID_ARGS',
    });
  }
  const group = rawGroup as McpToolDomainGroup;

  const rawScope = getStringFlag(flags, 'scope') ?? 'write_r2_trusted_snapshot';
  const isExportScopeFlag = rawScope.trim().toLowerCase() === 'export';
  if (!isExportScopeFlag && !VALID_SCOPES.has(rawScope as BridgeScope)) {
    return emitError(`不支持的作用域 --scope=${rawScope}`, CLI_EXIT_CODES.INVALID_ARGS, {
      errorCode: 'INVALID_ARGS',
    });
  }
  // `--scope export` 语法糖固定收窄为只读 `read` + 请求导图能力（永不授予写库权限，仍须命中服务端 allowExport 策略）
  const scope: BridgeScope = isExportScopeFlag ? 'read' : (rawScope as BridgeScope);
  const allowExportFlag: boolean | undefined = flags.has('allow-export')
    ? hasBoolFlag(flags, 'allow-export')
    : isExportScopeFlag
      ? true
      : undefined;

  const clientId = getStringFlag(flags, 'client') ?? 'lm-cli';
  const batchIdFlag = getStringFlag(flags, 'batch') ?? getStringFlag(flags, 'batch-id');
  const userDataDir = getStringFlag(flags, 'user-data-dir') ?? env.LM_USER_DATA_DIR;
  const connectionOptions: BridgeConnectionOptions = {
    ...(userDataDir ? { userDataDir } : {}),
    env,
    fetchFn,
  };

  const primary = positionals[0] ?? '';

  // Shorthand `--undo <batchId>` or `undo <batchId>`
  const undoFlagVal = flags.get('undo');
  if ((flags.has('undo') && positionals.length === 0) || primary === 'undo') {
    const flagErr = validateCommandFlags('undo');
    if (flagErr !== null) return flagErr;
    const targetBatchId =
      typeof undoFlagVal === 'string' && undoFlagVal.trim()
        ? undoFlagVal.trim()
        : positionals[1]?.trim();
    if (!targetBatchId) {
      return emitError('请提供要撤销的批次编号 batchId', CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    try {
      const bridge = await ensureOnlineTracked(connectionOptions);
      const force = hasBoolFlag(flags, 'force');
      const res = await callBridgeJson<BridgeBatchOperationResult>(bridge, '/v1/batch/undo', {
        method: 'POST',
        body: { batchId: targetBatchId, ...(flags.has('force') ? { force } : {}) },
        fetchFn,
        clientId,
        scope,
      });
      if (!res.data.ok || res.status >= 400) {
        return emitError(
          res.data.errorMessage ?? '整批撤销失败',
          mapErrorToExitCode(res.data.errorCode, res.status),
          {
            errorCode: res.data.errorCode,
            batchId: targetBatchId,
            ...(res.data.conflict ? { conflict: true } : {}),
          },
        );
      }
      if (jsonMode) {
        emitJson(res.data);
      } else {
        stdout(`已整批撤销 ${targetBatchId}\n`);
      }
      return CLI_EXIT_CODES.SUCCESS;
    } catch (error) {
      return emitError(
        error instanceof Error ? error.message : String(error),
        CLI_EXIT_CODES.RUNTIME_ERROR,
      );
    }
  }

  // `config generate` (pure local, no bridge needed)
  if (primary === 'config') {
    const sub = positionals[1];
    if (sub !== 'generate') {
      return emitError(`未知 config 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    const flagErr = validateCommandFlags('config generate');
    if (flagErr !== null) return flagErr;
    const transportRaw = getStringFlag(flags, 'transport') ?? 'stdio';
    if (transportRaw !== 'stdio' && transportRaw !== 'http') {
      return emitError(`--transport 仅支持 stdio 或 http`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    const cliEntryPath =
      getStringFlag(flags, 'cli-entry')
      ?? resolveCliEntryPath(import.meta.url);
    const bridgeUrl = getStringFlag(flags, 'bridge-url');
    const bearerToken = getStringFlag(flags, 'token');

    if (hasBoolFlag(flags, 'all') || !flags.has('client')) {
      let allConfigs;
      try {
        allConfigs = generateAllClientConfigs({
          transport: transportRaw,
          scopePreset: scope,
          ...(allowExportFlag !== undefined ? { allowExport: allowExportFlag } : {}),
          group,
          cliEntryPath,
          bridgeUrl,
          bearerToken,
          userDataDir,
        });
      } catch (err) {
        return emitError(
          err instanceof Error ? err.message : String(err),
          CLI_EXIT_CODES.INVALID_ARGS,
          { errorCode: 'INVALID_ARGS' },
        );
      }
      if (jsonMode) {
        emitJson(allConfigs);
      } else {
        for (const id of EXTERNAL_CLIENT_IDS) {
          const item = allConfigs[id];
          stdout(`=== ${item.displayName} (${item.fileName}) ===\n${item.content}\n\n`);
        }
      }
      return CLI_EXIT_CODES.SUCCESS;
    }

    const targetClient = getStringFlag(flags, 'client') ?? '';
    if (!(EXTERNAL_CLIENT_IDS as readonly string[]).includes(targetClient)) {
      return emitError(
        `不支持的客户端 --client=${targetClient}，可选：${EXTERNAL_CLIENT_IDS.join(', ')}`,
        CLI_EXIT_CODES.INVALID_ARGS,
        { errorCode: 'INVALID_ARGS' },
      );
    }

    let snippet;
    try {
      snippet = generateClientConfig({
        clientId: targetClient as ExternalClientId,
        transport: transportRaw,
        scopePreset: scope,
        ...(allowExportFlag !== undefined ? { allowExport: allowExportFlag } : {}),
        group,
        cliEntryPath,
        bridgeUrl,
        bearerToken,
        userDataDir,
      });
    } catch (err) {
      return emitError(
        err instanceof Error ? err.message : String(err),
        CLI_EXIT_CODES.INVALID_ARGS,
        { errorCode: 'INVALID_ARGS' },
      );
    }
    if (jsonMode) {
      emitJson(snippet);
    } else {
      stdout(`${snippet.content}\n`);
    }
    return CLI_EXIT_CODES.SUCCESS;
  }

  // `mcp-stdio`
  if (primary === 'mcp-stdio') {
    const flagErr = validateCommandFlags('mcp-stdio');
    if (flagErr !== null) return flagErr;
    try {
      await runStdio({
        ...connectionOptions,
        group,
        clientId,
        scope,
        ...(allowExportFlag !== undefined ? { allowExport: allowExportFlag } : {}),
      });
      return CLI_EXIT_CODES.SUCCESS;
    } catch (error) {
      // mcp-stdio 的 stdout 是 MCP 协议通道，即使传入 --json 启动失败也必须只写 stderr。
      const message = error instanceof Error ? error.message : String(error);
      stderr(`${redactSecretsInText(message, sensitiveValues)}\n`);
      return CLI_EXIT_CODES.RUNTIME_ERROR;
    }
  }

  // Bridge-backed commands
  const executeBridgeTool = async (
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<CliExitCode> => {
    let bridge: BridgeDiscoveryRecord;
    try {
      bridge = await ensureOnlineTracked(connectionOptions);
    } catch (error) {
      return emitError(
        error instanceof Error ? error.message : String(error),
        CLI_EXIT_CODES.RUNTIME_ERROR,
      );
    }

    let res: { status: number; data: BridgeExecuteToolResponse };
    try {
      res = await callBridgeJson<BridgeExecuteToolResponse>(bridge, '/v1/tools/call', {
        method: 'POST',
        body: {
          toolName,
          args,
          context: {
            clientId,
            scope,
            ...(allowExportFlag !== undefined ? { allowExport: allowExportFlag } : {}),
            group,
            dryRun,
            ...(batchIdFlag ? { batchId: batchIdFlag } : {}),
          },
        },
        fetchFn,
        clientId,
        scope,
        ...(allowExportFlag !== undefined ? { allowExport: allowExportFlag } : {}),
      });
    } catch (error) {
      return emitError(
        error instanceof Error ? error.message : String(error),
        CLI_EXIT_CODES.RUNTIME_ERROR,
        { errorCode: 'NETWORK_ERROR', toolName },
      );
    }

    if (!res.data.ok || res.status >= 400) {
      return emitError(
        res.data.errorMessage ?? `工具 ${toolName} 执行失败`,
        mapErrorToExitCode(res.data.errorCode, res.status),
        {
          errorCode: res.data.errorCode,
          riskLevel: res.data.riskLevel,
          toolName,
        },
      );
    }

    if (jsonMode) {
      emitJson(res.data);
    } else if (res.data.dryRunSummary) {
      stdout(
        `[dry-run] ${res.data.dryRunSummary.toolName} (${res.data.dryRunSummary.riskLevel}): ${res.data.dryRunSummary.summary}\n`,
      );
    } else if (res.data.outcome?.kind === 'ok') {
      stdout(`${res.data.outcome.summary}\n`);
    } else {
      emitJson(res.data);
    }
    return CLI_EXIT_CODES.SUCCESS;
  };

  if (primary === 'status') {
    const flagErr = validateCommandFlags('status');
    if (flagErr !== null) return flagErr;
    try {
      const bridge = await ensureOnlineTracked(connectionOptions);
      const res = await callBridgeJson<Record<string, unknown>>(bridge, '/v1/status', {
        method: 'GET',
        fetchFn,
        clientId,
        scope,
      });
      if (res.status >= 400) {
        return emitError(
          String(res.data.errorMessage ?? '读取桥接状态失败'),
          mapErrorToExitCode(String(res.data.errorCode ?? ''), res.status),
        );
      }
      if (jsonMode) {
        emitJson(res.data);
      } else {
        stdout(`青竹桥接在线 (${bridge.host}:${bridge.port}, mode=${bridge.mode})\n`);
      }
      return CLI_EXIT_CODES.SUCCESS;
    } catch (error) {
      return emitError(
        error instanceof Error ? error.message : String(error),
        CLI_EXIT_CODES.RUNTIME_ERROR,
      );
    }
  }

  if (primary === 'snapshot') {
    const flagErr = validateCommandFlags('snapshot');
    if (flagErr !== null) return flagErr;
    const date = getStringFlag(flags, 'date');
    return executeBridgeTool('context.get_daily_snapshot', date ? { date } : {});
  }

  if (primary === 'query') {
    const flagErr = validateCommandFlags('query');
    if (flagErr !== null) return flagErr;
    const parsedArgs = await resolveArgsObjectFromFlags(flags, deps.cwd);
    if (!parsedArgs.ok) {
      return emitError(parsedArgs.error, CLI_EXIT_CODES.INVALID_ARGS, { errorCode: 'INVALID_ARGS' });
    }
    const rawCollection = getStringFlag(flags, 'collection') ?? parsedArgs.value.collection ?? 'tasks';
    if (typeof rawCollection !== 'string' || !rawCollection.trim()) {
      return emitError('--collection 必须为非空字符串', CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    const collection = rawCollection.trim();
    const dateStart = getStringFlag(flags, 'date-start');
    const dateEnd = getStringFlag(flags, 'date-end');
    const keyword = getStringFlag(flags, 'keyword') ?? getStringFlag(flags, 'search');
    const limitRaw = getStringFlag(flags, 'limit');
    const args: Record<string, unknown> = {
      ...parsedArgs.value,
      collection,
      ...(keyword ? { keyword } : {}),
      ...(dateStart || dateEnd
        ? {
            dateRange: {
              ...(dateStart ? { start: dateStart } : {}),
              ...(dateEnd ? { end: dateEnd } : {}),
            },
          }
        : {}),
    };
    if (limitRaw !== undefined) {
      const limitTrimmed = limitRaw.trim();
      const limit = limitTrimmed === '' ? Number.NaN : Number(limitTrimmed);
      if (!Number.isInteger(limit) || limit <= 0) {
        return emitError('--limit 必须为正整数', CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
      args.limit = limit;
    }
    return executeBridgeTool('records.query', args);
  }

  if (primary === 'tool') {
    const flagErr = validateCommandFlags('tool');
    if (flagErr !== null) return flagErr;
    const toolName = positionals[1]?.trim();
    if (!toolName) {
      return emitError('请指定工具名称: lm tool <toolName>', CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    const parsedArgs = await resolveArgsObjectFromFlags(flags, deps.cwd);
    if (!parsedArgs.ok) {
      return emitError(parsedArgs.error, CLI_EXIT_CODES.INVALID_ARGS, { errorCode: 'INVALID_ARGS' });
    }
    return executeBridgeTool(toolName, parsedArgs.value);
  }

  if (primary === 'batch') {
    const sub = positionals[1];
    if (sub === 'begin') {
      const flagErr = validateCommandFlags('batch begin');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'commit') {
      const flagErr = validateCommandFlags('batch commit');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'undo') {
      const flagErr = validateCommandFlags('batch undo');
      if (flagErr !== null) return flagErr;
    } else {
      return emitError(`未知 batch 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    try {
      const bridge = await ensureOnlineTracked(connectionOptions);
      if (sub === 'begin') {
        const summary = getStringFlag(flags, 'summary') ?? 'CLI batch';
        const res = await callBridgeJson<BridgeBatchOperationResult>(bridge, '/v1/batch/begin', {
          method: 'POST',
          body: { clientId, scope, summary },
          fetchFn,
          clientId,
          scope,
        });
        if (!res.data.ok || res.status >= 400) {
          return emitError(
            res.data.errorMessage ?? '开启写入批次失败',
            mapErrorToExitCode(res.data.errorCode, res.status),
            { errorCode: res.data.errorCode },
          );
        }
        if (jsonMode) {
          emitJson(res.data);
        } else {
          stdout(`已开启写入批次 ${res.data.batchId}\n`);
        }
        return CLI_EXIT_CODES.SUCCESS;
      }

      if (sub === 'commit' || sub === 'undo') {
        const targetBatchId = positionals[2]?.trim() ?? batchIdFlag;
        if (!targetBatchId) {
          return emitError(`请提供 batchId: lm batch ${sub} <batchId>`, CLI_EXIT_CODES.INVALID_ARGS, {
            errorCode: 'INVALID_ARGS',
          });
        }
        const endpoint = sub === 'commit' ? '/v1/batch/commit' : '/v1/batch/undo';
        const force = sub === 'undo' && hasBoolFlag(flags, 'force');
        const res = await callBridgeJson<BridgeBatchOperationResult>(bridge, endpoint, {
          method: 'POST',
          body: {
            batchId: targetBatchId,
            ...(sub === 'undo' && flags.has('force') ? { force } : {}),
          },
          fetchFn,
          clientId,
          scope,
        });
        if (!res.data.ok || res.status >= 400) {
          return emitError(
            res.data.errorMessage ?? `批次 ${sub} 失败`,
            mapErrorToExitCode(res.data.errorCode, res.status),
            {
              errorCode: res.data.errorCode,
              batchId: targetBatchId,
              ...(res.data.conflict ? { conflict: true } : {}),
            },
          );
        }
        if (jsonMode) {
          emitJson(res.data);
        } else {
          stdout(`批次 ${targetBatchId} ${sub} 成功\n`);
        }
        return CLI_EXIT_CODES.SUCCESS;
      }

      return emitError(`未知 batch 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    } catch (error) {
      return emitError(
        error instanceof Error ? error.message : String(error),
        CLI_EXIT_CODES.RUNTIME_ERROR,
      );
    }
  }

  if (primary === 'tasks') {
    const sub = positionals[1];
    if (sub === 'list') {
      const flagErr = validateCommandFlags('tasks list');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'create') {
      const flagErr = validateCommandFlags('tasks create');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'reschedule') {
      const flagErr = validateCommandFlags('tasks reschedule');
      if (flagErr !== null) return flagErr;
    } else {
      return emitError(`未知 tasks 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    const parsedArgs = await resolveArgsObjectFromFlags(flags, deps.cwd);
    if (!parsedArgs.ok) {
      return emitError(parsedArgs.error, CLI_EXIT_CODES.INVALID_ARGS, { errorCode: 'INVALID_ARGS' });
    }

    if (sub === 'list') {
      const status = getStringFlag(flags, 'status');
      const date = getStringFlag(flags, 'date');
      const limitRaw = getStringFlag(flags, 'limit');
      const args: Record<string, unknown> = {
        collection: 'tasks',
        ...parsedArgs.value,
        ...(status ? { status } : {}),
        ...(date ? { dateRange: { start: date, end: date } } : {}),
      };
      if (limitRaw !== undefined) {
        const limitTrimmed = limitRaw.trim();
        const limit = limitTrimmed === '' ? Number.NaN : Number(limitTrimmed);
        if (!Number.isInteger(limit) || limit <= 0) {
          return emitError('--limit 必须为正整数', CLI_EXIT_CODES.INVALID_ARGS, {
            errorCode: 'INVALID_ARGS',
          });
        }
        args.limit = limit;
      }
      return executeBridgeTool('records.query', args);
    }

    if (sub === 'create') {
      const rawTitle = getStringFlag(flags, 'title') ?? parsedArgs.value.title;
      if (typeof rawTitle !== 'string' || !rawTitle.trim()) {
        return emitError('tasks create 必须提供 --title', CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
      const planDate = getStringFlag(flags, 'plan-date');
      const quadrant = getStringFlag(flags, 'quadrant');
      const scene = getStringFlag(flags, 'scene');
      const estRaw = getStringFlag(flags, 'estimated-time');
      const args: Record<string, unknown> = {
        ...parsedArgs.value,
        title: rawTitle.trim(),
        ...(planDate ? { planDate } : {}),
        ...(quadrant ? { quadrant } : {}),
        ...(scene ? { scene } : {}),
        ...(flags.has('daily-plan') ? { isDailyPlan: hasBoolFlag(flags, 'daily-plan') } : {}),
      };
      if (estRaw !== undefined) {
        const estTrimmed = estRaw.trim();
        const est = estTrimmed === '' ? Number.NaN : Number(estTrimmed);
        if (!Number.isFinite(est) || est < 0) {
          return emitError('--estimated-time 必须为非负数字', CLI_EXIT_CODES.INVALID_ARGS, {
            errorCode: 'INVALID_ARGS',
          });
        }
        args.estimatedTime = est;
      }
      return executeBridgeTool('task.create', args);
    }

    if (sub === 'reschedule') {
      const idsRaw = getStringFlag(flags, 'ids');
      const planDate = getStringFlag(flags, 'plan-date');
      const startTime = getStringFlag(flags, 'start-time');
      const endTime = getStringFlag(flags, 'end-time');
      if (Array.isArray(parsedArgs.value.items)) {
        return executeBridgeTool('tasks.batch_reschedule', parsedArgs.value);
      }
      if (!idsRaw || !planDate) {
        return emitError(
          'tasks reschedule 需要 --ids <id1,id2> 与 --plan-date <YYYY-MM-DD>（或 --args）',
          CLI_EXIT_CODES.INVALID_ARGS,
          { errorCode: 'INVALID_ARGS' },
        );
      }
      const ids = idsRaw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (ids.length === 0) {
        return emitError('--ids 不能为空', CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
      const items = ids.map((taskId) => ({
        taskId,
        planDate,
        ...(startTime ? { startTime } : {}),
        ...(endTime ? { endTime } : {}),
      }));
      return executeBridgeTool('tasks.batch_reschedule', { items });
    }

    return emitError(`未知 tasks 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
      errorCode: 'INVALID_ARGS',
    });
  }

  if (primary === 'notes') {
    const sub = positionals[1];
    if (sub === 'search') {
      const flagErr = validateCommandFlags('notes search');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'read') {
      const flagErr = validateCommandFlags('notes read');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'meta-set') {
      const flagErr = validateCommandFlags('notes meta-set');
      if (flagErr !== null) return flagErr;
    } else {
      return emitError(`未知 notes 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }
    const parsedArgs = await resolveArgsObjectFromFlags(flags, deps.cwd);
    if (!parsedArgs.ok) {
      return emitError(parsedArgs.error, CLI_EXIT_CODES.INVALID_ARGS, { errorCode: 'INVALID_ARGS' });
    }

    if (sub === 'search') {
      const rawQuery = getStringFlag(flags, 'query') ?? parsedArgs.value.query;
      if (typeof rawQuery !== 'string' || !rawQuery.trim()) {
        return emitError('notes search 需要 --query', CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
      const limitRaw = getStringFlag(flags, 'limit');
      const args: Record<string, unknown> = {
        ...parsedArgs.value,
        query: rawQuery.trim(),
      };
      if (limitRaw !== undefined) {
        const limitTrimmed = limitRaw.trim();
        const limit = limitTrimmed === '' ? Number.NaN : Number(limitTrimmed);
        if (!Number.isInteger(limit) || limit <= 0) {
          return emitError('--limit 必须为正整数', CLI_EXIT_CODES.INVALID_ARGS, {
            errorCode: 'INVALID_ARGS',
          });
        }
        args.limit = limit;
      }
      return executeBridgeTool('notes.search', args);
    }

    if (sub === 'read') {
      const rawRelPath =
        getStringFlag(flags, 'path') ?? parsedArgs.value.relativePath;
      if (typeof rawRelPath !== 'string' || !rawRelPath.trim()) {
        return emitError('notes read 需要 --path <相对路径>', CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
      return executeBridgeTool('notes.read', {
        ...parsedArgs.value,
        relativePath: rawRelPath.trim(),
      });
    }

    if (sub === 'meta-set') {
      const rawRelPath =
        getStringFlag(flags, 'path') ?? parsedArgs.value.relativePath;
      if (typeof rawRelPath !== 'string' || !rawRelPath.trim()) {
        return emitError('notes meta-set 需要 --path <相对路径>', CLI_EXIT_CODES.INVALID_ARGS, {
          errorCode: 'INVALID_ARGS',
        });
      }
      const tagsRaw = getStringFlag(flags, 'tags');
      const starredRaw = getStringFlag(flags, 'starred');
      const args: Record<string, unknown> = {
        ...parsedArgs.value,
        relativePath: rawRelPath.trim(),
      };
      if (tagsRaw !== undefined) {
        args.tags = tagsRaw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
      }
      if (starredRaw !== undefined) {
        if (starredRaw !== 'true' && starredRaw !== 'false') {
          return emitError('--starred 仅支持 true 或 false', CLI_EXIT_CODES.INVALID_ARGS, {
            errorCode: 'INVALID_ARGS',
          });
        }
        args.starred = starredRaw === 'true';
      }
      return executeBridgeTool('notes.meta_set', args);
    }

    return emitError(`未知 notes 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
      errorCode: 'INVALID_ARGS',
    });
  }

  if (primary === 'summary') {
    const sub = positionals[1];
    if (sub === 'payload') {
      const flagErr = validateCommandFlags('summary payload');
      if (flagErr !== null) return flagErr;
    } else if (sub === 'export') {
      const flagErr = validateCommandFlags('summary export');
      if (flagErr !== null) return flagErr;
    } else {
      return emitError(`未知 summary 子命令: ${sub ?? '(空)'}`, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }

    const parsedArgs = await resolveArgsObjectFromFlags(flags, deps.cwd);
    if (!parsedArgs.ok) {
      return emitError(parsedArgs.error, CLI_EXIT_CODES.INVALID_ARGS, {
        errorCode: 'INVALID_ARGS',
      });
    }

    const template =
      getStringFlag(flags, 'template')
      ?? (typeof parsedArgs.value.template === 'string' ? parsedArgs.value.template : undefined)
      ?? 'daily';
    if (!['daily', 'weekly', 'monthly', 'range'].includes(template)) {
      return emitError(
        `不支持的总结模板 --template=${template}（可选：daily / weekly / monthly / range）`,
        CLI_EXIT_CODES.INVALID_ARGS,
        { errorCode: 'INVALID_ARGS' },
      );
    }

    const date = getStringFlag(flags, 'date');
    const startDate = getStringFlag(flags, 'start-date');
    const endDate = getStringFlag(flags, 'end-date');

    const baseArgs: Record<string, unknown> = {
      ...parsedArgs.value,
      template,
      ...(date ? { date } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
    };

    if (sub === 'payload') {
      return executeBridgeTool('summary.get_export_payload', baseArgs);
    }

    const theme = getStringFlag(flags, 'theme');
    const colorMode = getStringFlag(flags, 'color-mode');
    const fileNamePrefix = getStringFlag(flags, 'file-name-prefix');
    return executeBridgeTool('summary.export_image', {
      ...baseArgs,
      ...(theme ? { theme } : {}),
      ...(colorMode ? { colorMode } : {}),
      ...(fileNamePrefix ? { fileNamePrefix } : {}),
    });
  }

  return emitError(`未知子命令: ${primary}`, CLI_EXIT_CODES.INVALID_ARGS, {
    errorCode: 'INVALID_ARGS',
  });
};

const normalizeEntryFilePath = (filePath: string): string => {
  const resolved = path.resolve(filePath);
  let canonical = resolved;
  try {
    canonical = fsSync.realpathSync(resolved);
  } catch {
    canonical = resolved;
  }
  return process.platform === 'win32' || process.platform === 'darwin'
    ? canonical.toLowerCase()
    : canonical;
};

const isDirectEntryExecution = (): boolean => {
  const argv1 = process.argv[1];
  if (!argv1) {
    return false;
  }
  try {
    const currentFile = normalizeEntryFilePath(fileURLToPath(import.meta.url));
    const entryFile = normalizeEntryFilePath(argv1);
    return currentFile === entryFile;
  } catch {
    return false;
  }
};

if (isDirectEntryExecution()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${redactSecretsInText(message, [])}\n`);
      process.exitCode = CLI_EXIT_CODES.RUNTIME_ERROR;
    });
}
