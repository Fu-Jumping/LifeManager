export const MCP_TOOL_NAME_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export const R3_FORBIDDEN_INTERNAL_TOOL_NAMES = [
  'records.hard_delete',
  'tasks.hard_delete',
  'system.clear_all',
  'db.clear_all',
  'settings.api_key',
  'settings.privacy',
] as const;

export const INTERNAL_ONLY_TOOL_NAMES = [
  'skills.load',
  'skills.read_reference',
  'tools.load_extra',
] as const;

export const MCP_BATCH_META_TOOL_NAMES = [
  'batch_begin',
  'batch_commit',
  'batch_undo',
] as const;

export type McpBatchMetaToolName = (typeof MCP_BATCH_META_TOOL_NAMES)[number];

const R3_FORBIDDEN_INTERNAL_SET = new Set<string>(R3_FORBIDDEN_INTERNAL_TOOL_NAMES);
const INTERNAL_ONLY_TOOL_SET = new Set<string>(INTERNAL_ONLY_TOOL_NAMES);
const MCP_BATCH_META_TOOL_SET = new Set<string>(MCP_BATCH_META_TOOL_NAMES);

/**
 * 将内部工具名（允许含点号）映射为兼容全量外部 MCP 客户端的工具名（仅含字母、数字、下划线、短横线）。
 */
export const toExternalMcpToolName = (internalName: string): string =>
  internalName.trim().replace(/\./g, '_');

export const isMcpBatchMetaToolName = (name: string): name is McpBatchMetaToolName =>
  MCP_BATCH_META_TOOL_SET.has(name.trim());

/**
 * 将外部传入的 MCP 工具名解析为内部工具名，同时兼容新下划线名与旧点号名。
 */
export const resolveInternalToolName = (
  rawName: string,
  knownInternalNames?: Iterable<string>,
): string => {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return trimmed;
  }

  const candidateSet = new Set<string>([
    ...R3_FORBIDDEN_INTERNAL_TOOL_NAMES,
    ...INTERNAL_ONLY_TOOL_NAMES,
  ]);
  if (knownInternalNames) {
    for (const item of knownInternalNames) {
      const normalized = item.trim();
      if (normalized) {
        candidateSet.add(normalized);
      }
    }
  }

  if (candidateSet.has(trimmed)) {
    return trimmed;
  }

  const externalToInternal = new Map<string, string>();
  for (const internalName of candidateSet) {
    const externalName = toExternalMcpToolName(internalName);
    if (!externalToInternal.has(externalName)) {
      externalToInternal.set(externalName, internalName);
    }
  }

  return externalToInternal.get(trimmed) ?? trimmed;
};

export const isR3ForbiddenToolName = (toolName: string): boolean => {
  const resolved = resolveInternalToolName(toolName);
  return R3_FORBIDDEN_INTERNAL_SET.has(resolved);
};

export const isInternalOnlyToolName = (toolName: string): boolean => {
  const resolved = resolveInternalToolName(toolName);
  return INTERNAL_ONLY_TOOL_SET.has(resolved);
};
