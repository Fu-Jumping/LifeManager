export type AIMcpServerConfigInput =
  | {
      id: string;
      name: string;
      transport: 'stdio';
      command: string;
      args?: string[];
      enabled?: boolean;
    }
  | {
      id: string;
      name: string;
      transport: 'http';
      url: string;
      headers?: Record<string, string>;
      enabled?: boolean;
    };

export type AIMcpServerConfig =
  | {
      id: string;
      name: string;
      transport: 'stdio';
      command: string;
      args: string[];
      enabled: boolean;
    }
  | {
      id: string;
      name: string;
      transport: 'http';
      url: string;
      headers: Record<string, string>;
      enabled: boolean;
    };

export interface AIMcpToolPolicy {
  filesystemEnabled: boolean;
  allowDataWritingTools: boolean;
}

export interface AIMcpToolExecutionPolicyInput {
  toolName: string;
  writesData: boolean;
}

export interface AIMcpToolExecutionPolicy {
  toolName: string;
  requiresAIActionRiskPolicy: boolean;
  canBypassRiskPolicy: boolean;
}

export const normalizeAIMcpServerConfig = (
  input: AIMcpServerConfigInput,
): AIMcpServerConfig => {
  if (input.transport === 'stdio') {
    return {
      id: input.id,
      name: input.name,
      transport: input.transport,
      command: input.command,
      args: input.args ?? [],
      enabled: input.enabled ?? false,
    };
  }

  return {
    id: input.id,
    name: input.name,
    transport: input.transport,
    url: input.url,
    headers: input.headers ?? {},
    enabled: input.enabled ?? false,
  };
};

export const setAIMcpServerEnabled = <T extends AIMcpServerConfig>(
  config: T,
  enabled: boolean,
): T => ({
  ...config,
  enabled,
});

export const createDefaultAIMcpToolPolicy = (): AIMcpToolPolicy => ({
  filesystemEnabled: false,
  allowDataWritingTools: false,
});

export const resolveAIMcpToolExecutionPolicy = (
  input: AIMcpToolExecutionPolicyInput,
): AIMcpToolExecutionPolicy => ({
  toolName: input.toolName,
  requiresAIActionRiskPolicy: input.writesData,
  canBypassRiskPolicy: false,
});
