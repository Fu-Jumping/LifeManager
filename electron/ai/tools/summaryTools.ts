import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildSummaryExportPayload,
  resolveSummaryExportWindow,
  type SummaryExportTemplate,
  type SummaryExportWindowResult,
} from '../../../src/shared/summaryAggregation';
import { mergeSettings } from '../../../src/shared/settings';
import type { DBData, ResolvedColorMode, ResolvedThemeMode } from '../../../src/types';
import type {
  AgentExportApprovalPreview,
  AgentExportArtifact,
  AgentPendingActionDraft,
} from '../../../src/types/aiAgent';
import type {
  SummaryExportResult,
  SummaryExportService,
} from '../../export/summaryExportService';
import { sanitizeExportFileName, validateExportDirectory } from '../../saveImage';
import { computeIdempotencyKey } from './hitlGate';
import {
  isLocalRecordsReadBlocked,
  LOCAL_RECORDS_READ_BLOCKED_MESSAGE,
  resolveSummaryExportRiskTier,
} from './riskPolicy';
import {
  blockedOutcome,
  isPlainRecord,
  isValidIsoDate,
} from './sharedToolUtils';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';
import {
  serializeTypedUndoToken,
  type ExportImageDeleteUndoToken,
} from './undoTypes';

const VALID_TEMPLATES = ['daily', 'weekly', 'monthly', 'range'] as const;
const VALID_TEMPLATE_SET = new Set<string>(VALID_TEMPLATES);

const VALID_THEMES: readonly ResolvedThemeMode[] = [
  'emerald',
  'sunrise',
  'sunset',
  'mist',
  'sky',
  'soil',
];
const VALID_THEME_SET = new Set<string>(VALID_THEMES);

const VALID_COLOR_MODES: readonly ResolvedColorMode[] = ['light', 'dark'];
const VALID_COLOR_MODE_SET = new Set<string>(VALID_COLOR_MODES);

const FORBIDDEN_PATH_ARG_KEYS = new Set<string>([
  'outputpath',
  'output_path',
  'dirpath',
  'dir_path',
  'filepath',
  'file_path',
  'savepath',
  'save_path',
  'exportpath',
  'export_path',
  'targetdir',
  'target_dir',
  'targetpath',
  'target_path',
  'outputdir',
  'output_dir',
  'dir',
  'directory',
  'folder',
  'path',
]);

const TEMPLATE_LABELS: Record<SummaryExportTemplate, string> = {
  daily: '每日总结',
  weekly: '每周总结',
  monthly: '每月总结',
  range: '自定义区间总结',
};

const TEMPLATE_DEFAULT_PREFIX: Record<SummaryExportTemplate, string> = {
  daily: '每日总结',
  weekly: '每周总结',
  monthly: '每月总结',
  range: '区间总结',
};

const SUMMARY_READ_COLLECTIONS = [
  'tasks',
  'taskOccurrences',
  'progressRecords',
  'focusLogs',
  'habits',
  'habitRecords',
  'sleepRecords',
  'dietRecords',
  'waterRecords',
  'journals',
  'weeklyReviews',
  'reflectionLetters',
  'settings',
] as const;

const FORBIDDEN_PATH_ARG_MESSAGE =
  '出于安全边界限制，summary.export_image 严禁传入任何自定义保存路径（如 outputPath / dirPath / filePath）；导出图片仅允许写入用户在设置中配置的导出目录或受管默认目录 Documents/青竹/Exports。请移除路径参数后重试。';

export interface CreateSummaryToolsDeps {
  getSnapshot: () => DBData;
  summaryExportService?: SummaryExportService | null;
  getUserDataDir?: () => string | undefined;
  getDefaultManagedExportDir?: () => string;
  getResolvedThemeAndColorMode?: () => {
    theme: ResolvedThemeMode;
    colorMode: ResolvedColorMode;
  };
  isHeadlessMode?: () => boolean;
  now?: () => string;
}

const findForbiddenPathArgKeys = (rawArgs: Record<string, unknown>): string[] => {
  const matched: string[] = [];
  for (const [key, value] of Object.entries(rawArgs)) {
    if (value === undefined) continue;
    const lower = key.trim().toLowerCase();
    if (
      FORBIDDEN_PATH_ARG_KEYS.has(lower)
      || lower.endsWith('path')
      || lower.endsWith('dir')
      || lower.endsWith('folder')
    ) {
      matched.push(key);
    }
  }
  return matched;
};

const formatRangeLabel = (window: SummaryExportWindowResult): string =>
  window.startDate === window.endDate
    ? window.startDate
    : `${window.startDate} ~ ${window.endDate}`;

const buildWindowRestrictedMessage = (window: SummaryExportWindowResult): string => {
  const base = window.warningMessage?.trim()
    || window.restrictionHint?.trim()
    || '当前时间范围暂不支持直接导出该模板总结图。';
  if (window.suggestedFallback) {
    return `${base} 如需立即汇总已记录内容，可改用 template="range"（startDate="${window.suggestedFallback.startDate}", endDate="${window.suggestedFallback.endDate}"）。`;
  }
  return base;
};

const resolveThemeDefaultsFromSettings = (
  snapshot: DBData,
): { theme: ResolvedThemeMode; colorMode: ResolvedColorMode } => {
  const merged = mergeSettings(snapshot.settings);
  const accent = merged.interface.themeAccent;
  const generalTheme = merged.general.theme;
  const theme: ResolvedThemeMode =
    typeof accent === 'string' && VALID_THEME_SET.has(accent)
      ? (accent as ResolvedThemeMode)
      : typeof generalTheme === 'string' && VALID_THEME_SET.has(generalTheme)
        ? (generalTheme as ResolvedThemeMode)
        : 'emerald';
  const colorMode: ResolvedColorMode =
    merged.interface.colorModePref === 'dark' || generalTheme === 'dark'
      ? 'dark'
      : 'light';
  return { theme, colorMode };
};

const buildDefaultManagedExportDir = (deps: CreateSummaryToolsDeps): string => {
  const custom = deps.getDefaultManagedExportDir?.();
  if (typeof custom === 'string' && custom.trim().length > 0) {
    return path.resolve(custom.trim());
  }
  return path.join(os.homedir(), 'Documents', '青竹', 'Exports');
};

const buildExpectedExportFileName = (
  template: SummaryExportTemplate,
  window: SummaryExportWindowResult,
  fileNamePrefix?: string,
): string => {
  const prefix = fileNamePrefix?.trim() || TEMPLATE_DEFAULT_PREFIX[template];
  const token = window.fileNameToken || window.startDate || 'summary';
  const sanitized = sanitizeExportFileName(`${prefix}_${token}.png`);
  return `${sanitized.name}.png`;
};

const buildApprovalReason = (params: {
  hasValidExportPath: boolean;
  rawExportPath: string;
  exportPathError?: string;
  incognito: boolean;
  autoLowRiskWrites: boolean | undefined;
  requireConfirmation: boolean;
  isProactiveSuggestion: boolean;
}): string => {
  if (params.incognito) {
    return '当前为无痕会话，导图前需手动确认';
  }
  if (!params.hasValidExportPath) {
    return params.rawExportPath
      ? `默认导出目录不可用（${params.exportPathError || '请检查设置'}），将保存到受管默认目录并需确认`
      : '尚未配置默认导出目录，将保存到受管默认目录并需确认';
  }
  if (params.autoLowRiskWrites === false) {
    return '已关闭低风险自动执行，需确认后导出';
  }
  if (params.requireConfirmation) {
    return '本次调用要求导出前人工确认';
  }
  if (params.isProactiveSuggestion) {
    return '主动建议操作，需确认后导出';
  }
  return '需确认导出目录与文件名后继续';
};

const validateCommonPeriodArgs = (
  rawArgs: Record<string, unknown>,
  toolName: string,
): {
  ok: true;
  template: SummaryExportTemplate;
  date?: string;
  startDate?: string;
  endDate?: string;
} | { ok: false; error: string } => {
  const rawTemplate = typeof rawArgs.template === 'string' ? rawArgs.template.trim() : '';
  if (!VALID_TEMPLATE_SET.has(rawTemplate)) {
    return {
      ok: false,
      error: `${toolName} template 必须为 daily / weekly / monthly / range 之一`,
    };
  }
  const template = rawTemplate as SummaryExportTemplate;

  let date: string | undefined;
  if (rawArgs.date !== undefined) {
    if (!isValidIsoDate(rawArgs.date)) {
      return { ok: false, error: `${toolName} date 必须为合法日期 YYYY-MM-DD` };
    }
    date = rawArgs.date.trim();
  }

  let startDate: string | undefined;
  if (rawArgs.startDate !== undefined) {
    if (!isValidIsoDate(rawArgs.startDate)) {
      return { ok: false, error: `${toolName} startDate 必须为合法日期 YYYY-MM-DD` };
    }
    startDate = rawArgs.startDate.trim();
  }

  let endDate: string | undefined;
  if (rawArgs.endDate !== undefined) {
    if (!isValidIsoDate(rawArgs.endDate)) {
      return { ok: false, error: `${toolName} endDate 必须为合法日期 YYYY-MM-DD` };
    }
    endDate = rawArgs.endDate.trim();
  }

  if (template === 'range') {
    if (!startDate || !endDate) {
      return {
        ok: false,
        error: `${toolName} 使用 range 模板时必须同时提供合法的 startDate 与 endDate（YYYY-MM-DD）`,
      };
    }
    if (startDate > endDate) {
      return {
        ok: false,
        error: `${toolName} startDate（${startDate}）不能晚于 endDate（${endDate}）`,
      };
    }
  } else if (startDate && endDate && startDate > endDate) {
    return {
      ok: false,
      error: `${toolName} startDate（${startDate}）不能晚于 endDate（${endDate}）`,
    };
  }

  return {
    ok: true,
    template,
    ...(date ? { date } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
  };
};

const stripThumbnailForModelData = (
  artifact: AgentExportArtifact,
): Omit<AgentExportArtifact, 'thumbnailDataUrl'> & { hasThumbnail: boolean } => ({
  artifactId: artifact.artifactId,
  template: artifact.template,
  templateLabel: artifact.templateLabel,
  rangeLabel: artifact.rangeLabel,
  fileName: artifact.fileName,
  filePath: artifact.filePath,
  dirDisplayPath: artifact.dirDisplayPath,
  width: artifact.width,
  height: artifact.height,
  byteSize: artifact.byteSize,
  createdAt: artifact.createdAt,
  hasThumbnail: Boolean(artifact.thumbnailDataUrl),
});

const isApprovedForExport = (
  ctx: AgentToolContext,
  toolCallId: string,
  idempotencyKey: string,
): boolean =>
  ctx.bypassHitlWithSnapshot === true
  || (toolCallId.length > 0 && Boolean(ctx.approvedToolCallIds?.has(toolCallId)))
  || Boolean(ctx.approvedIdempotencyKeys?.has(idempotencyKey));

const mapExportFailureToBlockedOutcome = (
  result: Extract<SummaryExportResult, { ok: false }>,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => {
  if (result.errorCode === 'WINDOW_RESTRICTED') {
    const message = result.window
      ? buildWindowRestrictedMessage(result.window)
      : result.errorMessage;
    return {
      kind: 'blocked',
      code: 'invalid_args',
      message,
      recoverable: true,
      ...(result.window
        ? {
            details: {
              reason: 'window_restricted',
              window: result.window,
              ...(result.window.suggestedFallback
                ? { suggestedFallback: result.window.suggestedFallback }
                : {}),
            },
          }
        : {}),
    };
  }
  if (result.errorCode === 'INVALID_EXPORT_DIR') {
    return blockedOutcome('path_denied', result.errorMessage || '导出目录不可用，请检查设置后重试', false);
  }
  if (result.errorCode === 'ABORTED') {
    return blockedOutcome('error', result.errorMessage || '导出任务已取消', false);
  }
  return blockedOutcome('error', result.errorMessage || '总结图导出失败，请稍后重试', true);
};

/**
 * 注册总结数据聚合与总结图导出核心工具：
 * - `summary.get_export_payload`：只读返回与前端 4 套导出图 100% 同口径的结构化数据、窗口状态与 `hasExportPath`；
 * - `summary.export_image`：受控渲染并保存 PNG 总结图到受管导出目录（严禁自定义路径、支持动态 Tier A/B、安全撤销与无头降级）。
 */
export const createSummaryTools = (deps: CreateSummaryToolsDeps): AgentRegisteredTool[] => {
  const nowFallback = deps.now ?? (() => new Date().toISOString());

  const getExportPayloadTool: AgentRegisteredTool = {
    definition: {
      name: 'summary.get_export_payload',
      description: '获取与导出总结图同口径的结构化总结数据、导出窗口状态与默认目录配置状态',
      parameters: {
        type: 'object',
        required: ['template'],
        additionalProperties: false,
        properties: {
          template: { type: 'string', enum: [...VALID_TEMPLATES] },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          startDate: { type: 'string', description: 'YYYY-MM-DD' },
          endDate: { type: 'string', description: 'YYYY-MM-DD' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    operation: 'read',
    readCollections: SUMMARY_READ_COLLECTIONS,
    validateArgs: (rawArgs): AgentToolValidationResult => {
      if (!isPlainRecord(rawArgs)) {
        return { ok: false, error: 'summary.get_export_payload 参数必须是对象' };
      }
      const checked = validateCommonPeriodArgs(rawArgs, 'summary.get_export_payload');
      if (!checked.ok) {
        return checked;
      }
      return {
        ok: true,
        normalized: {
          template: checked.template,
          ...(checked.date ? { date: checked.date } : {}),
          ...(checked.startDate ? { startDate: checked.startDate } : {}),
          ...(checked.endDate ? { endDate: checked.endDate } : {}),
        },
      };
    },
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (ctx.signal?.aborted) {
        return blockedOutcome('error', '当前运行已取消，未读取总结数据。', false);
      }

      const snapshot = deps.getSnapshot();
      if (isLocalRecordsReadBlocked('summary.get_export_payload', snapshot.settings)) {
        return blockedOutcome('permission_denied', LOCAL_RECORDS_READ_BLOCKED_MESSAGE, false);
      }

      const nowIso = ctx.nowIso?.trim() || nowFallback();
      const merged = mergeSettings(snapshot.settings);
      const template = args.template as SummaryExportTemplate;
      const date = typeof args.date === 'string' ? args.date : undefined;
      const startDate = typeof args.startDate === 'string' ? args.startDate : undefined;
      const endDate = typeof args.endDate === 'string' ? args.endDate : undefined;

      const built = buildSummaryExportPayload(
        snapshot,
        { template, date, startDate, endDate },
        { nowIso },
      );

      const hasExportPath = Boolean(
        typeof merged.general.exportPath === 'string' && merged.general.exportPath.trim().length > 0,
      );
      const templateLabel = TEMPLATE_LABELS[template];
      const rangeLabel = formatRangeLabel(built.window);
      const windowNote = built.window.allowed
        ? '当前周期允许直接导出总结图'
        : `当前周期暂不可直接导出该模板（${built.window.warningMessage ?? '窗口受限'}）`;

      return {
        kind: 'ok',
        data: {
          template: built.template,
          window: built.window,
          payload: built.payload,
          hasExportPath,
          ...(built.window.suggestedFallback
            ? { suggestedFallback: built.window.suggestedFallback }
            : {}),
        },
        summary: `已整理「${templateLabel}」（${rangeLabel}）同口径数据；${windowNote}`,
      };
    },
  };

  const exportImageTool: AgentRegisteredTool = {
    definition: {
      name: 'summary.export_image',
      description: '渲染并导出总结长图PNG到受管目录（严禁传入自定义磁盘路径）',
      parameters: {
        type: 'object',
        required: ['template'],
        additionalProperties: false,
        properties: {
          template: { type: 'string', enum: [...VALID_TEMPLATES] },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          startDate: { type: 'string', description: 'YYYY-MM-DD' },
          endDate: { type: 'string', description: 'YYYY-MM-DD' },
          theme: { type: 'string', enum: [...VALID_THEMES] },
          colorMode: { type: 'string', enum: [...VALID_COLOR_MODES] },
          fileNamePrefix: { type: 'string' },
          requireConfirmation: { type: 'boolean' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    operation: 'create',
    readCollections: SUMMARY_READ_COLLECTIONS,
    validateArgs: (rawArgs): AgentToolValidationResult => {
      if (!isPlainRecord(rawArgs)) {
        return { ok: false, error: 'summary.export_image 参数必须是对象' };
      }
      const forbiddenPathKeys = findForbiddenPathArgKeys(rawArgs);
      if (forbiddenPathKeys.length > 0) {
        return {
          ok: false,
          error: `${FORBIDDEN_PATH_ARG_MESSAGE}（已拒收字段：${forbiddenPathKeys.join('、')}）`,
        };
      }

      const checked = validateCommonPeriodArgs(rawArgs, 'summary.export_image');
      if (!checked.ok) {
        return checked;
      }

      let theme: ResolvedThemeMode | undefined;
      if (rawArgs.theme !== undefined) {
        if (typeof rawArgs.theme !== 'string' || !VALID_THEME_SET.has(rawArgs.theme.trim())) {
          return {
            ok: false,
            error: `summary.export_image theme 必须为 ${VALID_THEMES.join(' / ')} 之一`,
          };
        }
        theme = rawArgs.theme.trim() as ResolvedThemeMode;
      }

      let colorMode: ResolvedColorMode | undefined;
      if (rawArgs.colorMode !== undefined) {
        if (
          typeof rawArgs.colorMode !== 'string'
          || !VALID_COLOR_MODE_SET.has(rawArgs.colorMode.trim())
        ) {
          return {
            ok: false,
            error: 'summary.export_image colorMode 必须为 light 或 dark',
          };
        }
        colorMode = rawArgs.colorMode.trim() as ResolvedColorMode;
      }

      let fileNamePrefix: string | undefined;
      if (rawArgs.fileNamePrefix !== undefined) {
        if (typeof rawArgs.fileNamePrefix !== 'string') {
          return { ok: false, error: 'summary.export_image fileNamePrefix 必须是字符串' };
        }
        const trimmedPrefix = rawArgs.fileNamePrefix.trim();
        if (!trimmedPrefix) {
          return { ok: false, error: 'summary.export_image fileNamePrefix 不能为空字符串' };
        }
        if (
          trimmedPrefix.length > 48
          || /[\\/\0]/.test(trimmedPrefix)
          || trimmedPrefix.includes('..')
        ) {
          return {
            ok: false,
            error: 'summary.export_image fileNamePrefix 仅允许简短文件名（不超过 48 字且不能含路径分隔符）',
          };
        }
        fileNamePrefix = trimmedPrefix;
      }

      let requireConfirmation: boolean | undefined;
      if (rawArgs.requireConfirmation !== undefined) {
        if (typeof rawArgs.requireConfirmation !== 'boolean') {
          return { ok: false, error: 'summary.export_image requireConfirmation 必须是布尔值' };
        }
        requireConfirmation = rawArgs.requireConfirmation;
      }

      return {
        ok: true,
        normalized: {
          template: checked.template,
          ...(checked.date ? { date: checked.date } : {}),
          ...(checked.startDate ? { startDate: checked.startDate } : {}),
          ...(checked.endDate ? { endDate: checked.endDate } : {}),
          ...(theme ? { theme } : {}),
          ...(colorMode ? { colorMode } : {}),
          ...(fileNamePrefix ? { fileNamePrefix } : {}),
          ...(requireConfirmation !== undefined ? { requireConfirmation } : {}),
        },
      };
    },
    execute: async (rawArgs, ctx): Promise<AgentToolExecutionOutcome> => {
      if (ctx.signal?.aborted) {
        return blockedOutcome('error', '当前运行已取消，未导出总结图。', false);
      }

      if (ctx.allowedTools !== undefined && !ctx.allowedTools.has('summary.export_image')) {
        return blockedOutcome('tool_not_allowed', '当前对话状态下暂不允许导出总结图。', false);
      }

      // 防御直接调用 tool.execute 绕过 registry 的情况
      const forbiddenPathKeys = findForbiddenPathArgKeys(rawArgs);
      if (forbiddenPathKeys.length > 0) {
        return blockedOutcome(
          'invalid_args',
          `${FORBIDDEN_PATH_ARG_MESSAGE}（已拒收字段：${forbiddenPathKeys.join('、')}）`,
          true,
        );
      }

      const snapshot = deps.getSnapshot();
      if (isLocalRecordsReadBlocked('summary.export_image', snapshot.settings)) {
        return blockedOutcome('permission_denied', LOCAL_RECORDS_READ_BLOCKED_MESSAGE, false);
      }

      const nowIso = ctx.nowIso?.trim() || nowFallback();
      const merged = mergeSettings(snapshot.settings);
      const template = rawArgs.template as SummaryExportTemplate;
      const date = typeof rawArgs.date === 'string' ? rawArgs.date : undefined;
      const startDate = typeof rawArgs.startDate === 'string' ? rawArgs.startDate : undefined;
      const endDate = typeof rawArgs.endDate === 'string' ? rawArgs.endDate : undefined;
      const fileNamePrefix =
        typeof rawArgs.fileNamePrefix === 'string' ? rawArgs.fileNamePrefix : undefined;
      const requireConfirmation = rawArgs.requireConfirmation === true;

      const window = resolveSummaryExportWindow({
        template,
        date,
        startDate,
        endDate,
        now: nowIso,
        dayStartHour: merged.schedule.dayStartHour,
        startOfWeek: merged.schedule.startOfWeek,
      });

      if (!window.allowed) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: buildWindowRestrictedMessage(window),
          recoverable: true,
          details: {
            reason: 'window_restricted',
            window,
            ...(window.suggestedFallback
              ? { suggestedFallback: window.suggestedFallback }
              : {}),
          },
        };
      }

      const userDataDir = deps.getUserDataDir?.();
      const rawExportPath =
        typeof merged.general.exportPath === 'string' ? merged.general.exportPath.trim() : '';
      const dirValidation = rawExportPath
        ? await validateExportDirectory(rawExportPath, {
            userDataDir,
            checkWritable: true,
          })
        : {
            ok: false as const,
            errorCode: 'NOT_CONFIGURED',
            errorMessage: '未配置默认导出目录',
          };

      const hasValidExportPath = dirValidation.ok === true;
      const managedDefaultDir = buildDefaultManagedExportDir(deps);
      const targetOutputDir = hasValidExportPath ? dirValidation.normalizedDir : managedDefaultDir;
      const usingManagedFallback = !hasValidExportPath;
      const expectedFileName = buildExpectedExportFileName(template, window, fileNamePrefix);
      const templateLabel = TEMPLATE_LABELS[template];
      const rangeLabel = formatRangeLabel(window);

      const isExternalCall = Boolean(ctx.externalClientId);
      if (!isExternalCall) {
        const autoLowRiskWrites = ctx.autoLowRiskWrites ?? merged.ai.autoLowRiskWrites;
        const resolvedRiskTier = resolveSummaryExportRiskTier({
          hasValidExportPath,
          incognito: ctx.incognito,
          autoLowRiskWrites,
          requireConfirmation,
          isProactiveSuggestion: ctx.isProactiveSuggestion,
        });
        const toolCallId = ctx.currentToolCallId?.trim() ?? '';
        const idempotencyKey =
          ctx.idempotencyKey?.trim()
          || computeIdempotencyKey(ctx.runId, toolCallId, 'summary.export_image', rawArgs);
        const approved = isApprovedForExport(ctx, toolCallId, idempotencyKey);

        if (resolvedRiskTier === 'tier_b' && !approved) {
          const reason = buildApprovalReason({
            hasValidExportPath,
            rawExportPath,
            exportPathError: !dirValidation.ok ? dirValidation.errorMessage : undefined,
            incognito: ctx.incognito === true,
            autoLowRiskWrites,
            requireConfirmation,
            isProactiveSuggestion: ctx.isProactiveSuggestion === true,
          });
          const exportPreview: AgentExportApprovalPreview = {
            template,
            templateLabel,
            rangeLabel,
            targetDir: targetOutputDir,
            expectedFileName,
            reason,
          };
          const draft: AgentPendingActionDraft = {
            toolCallId,
            toolName: 'summary.export_image',
            riskTier: 'tier_b',
            label: `导出${templateLabel}`,
            summary: `准备导出「${templateLabel}」（${rangeLabel}）到目录 ${targetOutputDir}，预期文件名 ${expectedFileName}（${reason}）`,
            args: { ...rawArgs },
            expectedVersions: [],
            idempotencyKey,
            exportPreview,
          };
          return {
            kind: 'needs_approval',
            draft,
          };
        }
      }

      if (!deps.summaryExportService) {
        return blockedOutcome('error', '当前环境暂未初始化总结图导出引擎，请稍后重试。', false);
      }

      let finalOutputDir = targetOutputDir;
      if (usingManagedFallback) {
        try {
          await fs.mkdir(managedDefaultDir, { recursive: true });
        } catch (error) {
          const msg = error instanceof Error && error.message.trim()
            ? error.message.trim()
            : '无法创建受管默认导出目录';
          return blockedOutcome('path_denied', `无法创建受管默认导出目录（${managedDefaultDir}）：${msg}`, false);
        }
        const managedValidation = await validateExportDirectory(managedDefaultDir, {
          userDataDir,
          checkWritable: true,
        });
        if (!managedValidation.ok) {
          return blockedOutcome(
            'path_denied',
            managedValidation.errorMessage || '受管默认导出目录不可写，请前往设置指定有效导出目录后重试',
            false,
          );
        }
        finalOutputDir = managedValidation.normalizedDir;
      }

      const defaultAppearance =
        deps.getResolvedThemeAndColorMode?.() ?? resolveThemeDefaultsFromSettings(snapshot);
      const effectiveTheme: ResolvedThemeMode =
        typeof rawArgs.theme === 'string' && VALID_THEME_SET.has(rawArgs.theme)
          ? (rawArgs.theme as ResolvedThemeMode)
          : defaultAppearance.theme;
      const effectiveColorMode: ResolvedColorMode =
        typeof rawArgs.colorMode === 'string' && VALID_COLOR_MODE_SET.has(rawArgs.colorMode)
          ? (rawArgs.colorMode as ResolvedColorMode)
          : defaultAppearance.colorMode;

      const localOnly = merged.ai.outboundPolicy === 'local-only';
      const allowHeadlessDegrade = isExternalCall
        ? (deps.isHeadlessMode?.() ?? true)
        : (deps.isHeadlessMode?.() ?? false);

      const exportResult = await deps.summaryExportService.exportSummaryImage({
        template,
        ...(date ? { date } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        theme: effectiveTheme,
        colorMode: effectiveColorMode,
        ...(fileNamePrefix ? { fileNamePrefix } : {}),
        outputDir: finalOutputDir,
        localOnly,
        allowHeadlessDegrade,
        caller: isExternalCall ? 'external-bridge' : 'internal-ai',
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });

      if (!exportResult.ok) {
        return mapExportFailureToBlockedOutcome(exportResult);
      }

      if (exportResult.degraded) {
        return {
          kind: 'ok',
          data: {
            degraded: true,
            degradedReason: exportResult.degradedReason,
            window: exportResult.window,
            payload: exportResult.payload,
            ...(exportResult.fallbackSvg ? { fallbackSvg: exportResult.fallbackSvg } : {}),
          },
          summary: `当前无头环境暂无法渲染 PNG 总结图（${exportResult.degradedReason}），已返回同口径结构化总结数据。`,
        };
      }

      const undoTokenPayload: ExportImageDeleteUndoToken = {
        version: 2,
        domain: 'exportArtifacts',
        kind: 'export-image-delete',
        artifactId: exportResult.artifact.artifactId,
        filePath: exportResult.resolvedOutputPath,
        expectedSha256: exportResult.sha256,
        expectedByteSize: exportResult.byteSize,
      };
      const undoToken = serializeTypedUndoToken(undoTokenPayload);

      return {
        kind: 'ok',
        data: {
          degraded: false,
          artifact: stripThumbnailForModelData(exportResult.artifact),
          fileName: exportResult.fileName,
          resolvedOutputPath: exportResult.resolvedOutputPath,
          width: exportResult.width,
          height: exportResult.height,
          byteSize: exportResult.byteSize,
          sha256: exportResult.sha256,
          window: exportResult.window,
        },
        summary: `已导出「${exportResult.artifact.templateLabel}」（${exportResult.artifact.rangeLabel}）：${exportResult.fileName}（${exportResult.width}×${exportResult.height}）`,
        exportArtifact: exportResult.artifact,
        undoToken,
      };
    },
  };

  return [getExportPayloadTool, exportImageTool];
};
