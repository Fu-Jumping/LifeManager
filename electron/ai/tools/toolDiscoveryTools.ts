import type { AgentRegisteredTool, AgentToolBus } from './toolContract';
import {
  EXTRA_TOOL_DOMAIN_BY_ID,
  EXTRA_TOOL_DOMAIN_IDS,
  EXTRA_TOOL_DOMAIN_PACKS,
  isValidExtraToolDomain,
  type ExtraToolDomainId,
} from './toolCatalogTiers';

export interface CreateToolDiscoveryToolsDeps {
  getToolBus: () => Pick<AgentToolBus, 'getTool'>;
  onLoadExtraDomains: (runId: string, domains: readonly ExtraToolDomainId[]) => void;
}

const DOMAIN_SUMMARY_HINT = EXTRA_TOOL_DOMAIN_PACKS.map(
  (pack) => `${pack.id}（${pack.label}）`,
).join('；');

/**
 * 按需工具发现工具：当日常核心工具中不包含某低频管理/恢复/实时计时器工具时，
 * 模型可调用 `tools.load_extra({ domains })` 动态挂载对应领域工具包，保持日常每步工具列表精简高效。
 */
export const createToolDiscoveryTools = (
  deps: CreateToolDiscoveryToolsDeps,
): AgentRegisteredTool[] => {
  const loadExtraTool: AgentRegisteredTool = {
    definition: {
      name: 'tools.load_extra',
      description: `按需挂载扩展工具包（${DOMAIN_SUMMARY_HINT}）。`,
      parameters: {
        type: 'object',
        properties: {
          domains: {
            type: 'array',
            items: {
              type: 'string',
              enum: [...EXTRA_TOOL_DOMAIN_IDS],
            },
          },
        },
      },
    },
    readOnly: true,
    riskTier: 'read',
    internalOnly: true,
    acceptedArgAliases: ['domain'],
    execute: async (args, ctx) => {
      const requestedRaw: string[] = [];
      if (Array.isArray(args.domains)) {
        for (const item of args.domains) {
          if (typeof item === 'string' && item.trim()) {
            requestedRaw.push(item.trim());
          }
        }
      }
      if (typeof args.domain === 'string' && args.domain.trim()) {
        requestedRaw.push(args.domain.trim());
      }

      const uniqueValid: ExtraToolDomainId[] = [];
      const invalid: string[] = [];
      for (const item of requestedRaw) {
        if (isValidExtraToolDomain(item)) {
          if (!uniqueValid.includes(item)) {
            uniqueValid.push(item);
          }
        } else {
          invalid.push(item);
        }
      }

      if (uniqueValid.length === 0) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: invalid.length > 0
            ? `不支持的扩展领域（${invalid.join('、')}），可选：${EXTRA_TOOL_DOMAIN_IDS.join('、')}。`
            : `请至少指定一个扩展工具领域，可选：${EXTRA_TOOL_DOMAIN_IDS.join('、')}。`,
          recoverable: true,
        };
      }

      const bus = deps.getToolBus();
      const allowedTools = ctx.allowedTools;
      const loadedDetails: Array<{
        domain: ExtraToolDomainId;
        label: string;
        tools: Array<{ name: string; description: string; readOnly: boolean }>;
      }> = [];
      const skippedByReadOnly: string[] = [];

      for (const domainId of uniqueValid) {
        const pack = EXTRA_TOOL_DOMAIN_BY_ID.get(domainId);
        if (!pack) continue;
        const toolsInfo: Array<{ name: string; description: string; readOnly: boolean }> = [];
        for (const toolName of pack.tools) {
          const registered = bus.getTool(toolName);
          if (!registered) continue;
          if (allowedTools && !allowedTools.has(toolName)) {
            skippedByReadOnly.push(toolName);
            continue;
          }
          toolsInfo.push({
            name: registered.definition.name,
            description: registered.definition.description,
            readOnly: registered.readOnly,
          });
        }
        loadedDetails.push({
          domain: domainId,
          label: pack.label,
          tools: toolsInfo,
        });
      }

      const actuallyLoadedDomains = loadedDetails
        .filter((d) => d.tools.length > 0)
        .map((d) => d.domain);
      if (actuallyLoadedDomains.length > 0) {
        deps.onLoadExtraDomains(ctx.runId, actuallyLoadedDomains);
      }

      const loadedNames = loadedDetails.flatMap((d) => d.tools.map((t) => t.name));
      const labelsText = loadedDetails.map((d) => d.label).join('、');

      return {
        kind: 'ok',
        summary: loadedNames.length > 0
          ? `已加载扩展工具包：${labelsText}（共 ${loadedNames.length} 项），下一步可直接调用。`
          : `当前处于只读模式，扩展领域（${labelsText}）中的写入工具已按权限限制跳过。`,
        data: {
          loadedDomains: actuallyLoadedDomains,
          loadedTools: loadedDetails,
          ...(skippedByReadOnly.length > 0 ? { skippedByGuardrail: skippedByReadOnly } : {}),
        },
      };
    },
  };

  return [loadExtraTool];
};
