import {
  activateSkillInRun,
  getEffectiveAllowedTools,
  loadSkillBody,
  readSkillReference,
} from '../skills/skillLoader';
import type {
  AgentEmotionLevel,
  AgentSkillSummary,
  RunSkillState,
  SkillCatalog,
} from '../skills/skillTypes';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';
import {
  formatSkillDisplayName,
  formatToolDisplayName,
} from '../../../src/shared/ai/userFacingCopy';

export interface SkillToolsDeps {
  catalog: SkillCatalog;
  getRunSkillState: (runId: string, ctx: AgentToolContext) => RunSkillState;
  onSkillLoaded?: (
    runId: string,
    summary: AgentSkillSummary,
    body: string,
  ) => void;
  getEmotionLevel?: (
    runId: string,
    ctx: AgentToolContext,
  ) => AgentEmotionLevel | undefined;
  /** 当非危机情绪轮次中包含用户明确的写入/改期/删除请求时，避免加载只读情绪护栏锁死用户明确诉求。 */
  hasExplicitWriteRequest?: (
    runId: string,
    ctx: AgentToolContext,
  ) => boolean;
}

const blocked = (
  code: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }>['code'],
  message: string,
  recoverable: boolean,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code,
  message,
  recoverable,
});

const isToolAllowedByRunOrCtx = (
  toolName: string,
  ctx: AgentToolContext,
  state: RunSkillState,
): string | null => {
  const displayName = formatToolDisplayName(toolName);
  if (ctx.allowedTools !== undefined && !ctx.allowedTools.has(toolName)) {
    return `当前会话未授权执行「${displayName}」`;
  }
  const runAllowed = getEffectiveAllowedTools(state);
  if (runAllowed !== null && !runAllowed.has(toolName)) {
    return `当前模式暂不允许执行「${displayName}」`;
  }
  return null;
};

/**
 * 构建渐进式技能体系工具集（`skills.load` 与 `skills.read_reference`）。
 *
 * - 均属于只读安全工具（`riskTier: 'read'`, `readOnly: true`），通过尾部 `role: 'tool'` 返回挂入对话，不改写静态系统前缀；
 * - 运行期自动执行 `composability` 互斥/叠加校验、情绪护栏拦截及 `allowed-tools` 交集收窄。
 */
export const createSkillTools = (deps: SkillToolsDeps): AgentRegisteredTool[] => {
  const skillsLoadTool: AgentRegisteredTool = {
    definition: {
      name: 'skills.load',
      description:
        '【优先第一步调用】加载匹配内置技能的完整执行规程、工具推荐顺序与安全边界；命中可用技能目录任一场景时必须先调本工具，再调其他业务工具或作答（每轮最多 1 项主技能 + 1 项辅助技能）。',
      parameters: {
        type: 'object',
        required: ['name'],
        properties: {
          name: {
            type: 'string',
            description: '目标技能唯一标识（须与 Level 1 技能目录中的名称一致）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.name !== 'string' || args.name.trim().length === 0) {
        return { ok: false, error: 'name 必须是非空字符串' };
      }
      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
        },
      };
    },
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (ctx.signal?.aborted) {
        return blocked('error', '调用已取消（运行已中止）', false);
      }

      const state = deps.getRunSkillState(ctx.runId, ctx);
      const allowError = isToolAllowedByRunOrCtx('skills.load', ctx, state);
      if (allowError) {
        return blocked('tool_not_allowed', allowError, false);
      }

      const name = args.name as string;
      const skillRecord = deps.catalog.byName.get(name);
      const loaded = loadSkillBody(deps.catalog, name);
      if (!skillRecord || !loaded) {
        return blocked(
          'not_found',
          `未找到对应的专题能力（${formatSkillDisplayName(name)}）`,
          true,
        );
      }

      const emotionLevel = deps.getEmotionLevel?.(ctx.runId, ctx) ?? state.emotionLevel;
      if (
        name === 'emotional-support'
        && emotionLevel !== 'crisis'
        && deps.hasExplicitWriteRequest?.(ctx.runId, ctx) === true
      ) {
        return blocked(
          'tool_not_allowed',
          '用户本轮提出了明确的记事、改期或修改请求，暂不启用只读情绪护栏，请先温和回应情绪并直接调用对应写入工具完成操作。',
          true,
        );
      }
      const activation = activateSkillInRun(
        state,
        skillRecord,
        emotionLevel !== undefined ? { emotionLevel } : undefined,
      );

      if (!activation.ok) {
        const blockCode = activation.code === 'emotion_blocked'
          ? 'tool_not_allowed'
          : 'error';
        return blocked(blockCode, activation.message, false);
      }

      if (!activation.alreadyActive) {
        deps.onSkillLoaded?.(ctx.runId, loaded.summary, loaded.body);
      }

      return {
        kind: 'ok',
        data: {
          name: loaded.summary.name,
          category: loaded.summary.category,
          composability: loaded.summary.composability,
          body: loaded.body,
          references: loaded.summary.references,
          effectiveAllowedTools: activation.effectiveAllowedTools,
          alreadyActive: activation.alreadyActive,
        },
        summary: activation.alreadyActive
          ? `已开启「${formatSkillDisplayName(loaded.summary.name)}」引导方式。`
          : `已准备「${formatSkillDisplayName(loaded.summary.name)}」引导方式。`,
      };
    },
  };

  const skillsReadReferenceTool: AgentRegisteredTool = {
    definition: {
      name: 'skills.read_reference',
      description:
        '按需读取已注册技能 references/ 目录下的 Level 3 Markdown 参考模板（严格限制单级 .md 文件名，禁止路径穿越）。',
      parameters: {
        type: 'object',
        required: ['skillName', 'fileName'],
        properties: {
          skillName: {
            type: 'string',
            description: '所属技能名称',
          },
          fileName: {
            type: 'string',
            description: 'references 目录下的单级 .md 文件名（如 weekly-template.md）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.skillName !== 'string' || args.skillName.trim().length === 0) {
        return { ok: false, error: 'skillName 必须是非空字符串' };
      }
      if (typeof args.fileName !== 'string' || args.fileName.trim().length === 0) {
        return { ok: false, error: 'fileName 必须是非空字符串' };
      }
      return {
        ok: true,
        normalized: {
          skillName: args.skillName.trim(),
          fileName: args.fileName,
        },
      };
    },
    execute: async (args, ctx): Promise<AgentToolExecutionOutcome> => {
      if (ctx.signal?.aborted) {
        return blocked('error', '调用已取消（运行已中止）', false);
      }

      const state = deps.getRunSkillState(ctx.runId, ctx);
      const allowError = isToolAllowedByRunOrCtx('skills.read_reference', ctx, state);
      if (allowError) {
        return blocked('tool_not_allowed', allowError, false);
      }

      const skillName = args.skillName as string;
      const fileName = args.fileName as string;
      const result = readSkillReference(deps.catalog, skillName, fileName);

      if (!result.ok) {
        if (result.code === 'path_denied') {
          return blocked('path_denied', result.message, false);
        }
        return blocked('not_found', result.message, true);
      }

      return {
        kind: 'ok',
        data: {
          skillName: result.skillName,
          fileName: result.fileName,
          content: result.content,
        },
        summary: `已参考「${formatSkillDisplayName(result.skillName)}」的展示模板。`,
      };
    },
  };

  return [skillsLoadTool, skillsReadReferenceTool];
};
