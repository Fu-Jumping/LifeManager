import { describe, expect, it } from 'vitest';
import {
  createDefaultAIMcpToolPolicy,
  normalizeAIMcpServerConfig,
  resolveAIMcpToolExecutionPolicy,
  setAIMcpServerEnabled,
} from './aiMcpToolConfig';

describe('aiMcpToolConfig', () => {
  it('normalizes stdio and http server configs', () => {
    expect(normalizeAIMcpServerConfig({
      id: 'stdio-1',
      name: 'Local Tool',
      transport: 'stdio',
      command: 'node',
    })).toMatchObject({
      transport: 'stdio',
      enabled: false,
    });

    expect(normalizeAIMcpServerConfig({
      id: 'http-1',
      name: 'HTTP Tool',
      transport: 'http',
      url: 'https://mcp.example.com',
      enabled: true,
    })).toMatchObject({
      transport: 'http',
      enabled: true,
    });
  });

  it('persists server enable and disable state immutably', () => {
    const config = normalizeAIMcpServerConfig({
      id: 'http-1',
      name: 'HTTP Tool',
      transport: 'http',
      url: 'https://mcp.example.com',
    });

    const enabled = setAIMcpServerEnabled(config, true);

    expect(config.enabled).toBe(false);
    expect(enabled.enabled).toBe(true);
  });

  it('disables filesystem tools by default', () => {
    expect(createDefaultAIMcpToolPolicy()).toMatchObject({
      filesystemEnabled: false,
    });
  });

  it('prevents data-writing MCP tools from bypassing AIActionRiskPolicy', () => {
    expect(resolveAIMcpToolExecutionPolicy({
      toolName: 'mcp.writeTask',
      writesData: true,
    })).toMatchObject({
      requiresAIActionRiskPolicy: true,
      canBypassRiskPolicy: false,
    });
  });
});
