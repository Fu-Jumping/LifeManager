// @vitest-environment node
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { EXTERNAL_CLIENT_IDS, type ExternalClientId } from '../../src/shared/externalAgentTypes';
import { resolveCliEntryPath } from './cliPaths';
import { generateAllClientConfigs, generateClientConfig } from './clientConfigs';

const validateBasicToml = (tomlText: string): { sections: string[]; kvCount: number } => {
  const lines = tomlText.split(/\r?\n/);
  const sections: string[] = [];
  let kvCount = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[')) {
      expect(line).toMatch(/^\[[A-Za-z0-9_.-]+\]$/);
      sections.push(line.slice(1, -1));
      continue;
    }
    const eqIdx = line.indexOf('=');
    expect(eqIdx).toBeGreaterThan(0);
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    expect(key.length).toBeGreaterThan(0);
    expect(val.length).toBeGreaterThan(0);

    // Validate single-line string / array / integer / inline-table syntax
    if (val.startsWith('"')) {
      expect(val.endsWith('"')).toBe(true);
      expect(() => JSON.parse(val)).not.toThrow();
    } else if (val.startsWith('[')) {
      expect(val.endsWith(']')).toBe(true);
      expect(() => JSON.parse(val)).not.toThrow();
    } else if (val.startsWith('{')) {
      expect(val.endsWith('}')).toBe(true);
    } else {
      expect(val).toMatch(/^(true|false|-?\d+)$/);
    }
    kvCount += 1;
  }

  return { sections, kvCount };
};

describe('clientConfigs', () => {
  it('generates valid stdio configs for all 5 target clients with read and write_r2_trusted_snapshot presets', () => {
    const allRead = generateAllClientConfigs({
      transport: 'stdio',
      scopePreset: 'read',
      group: 'core',
      cliEntryPath: 'D:\\projects\\code\\lifemanager\\bin\\lm.mjs',
      userDataDir: 'D:\\tmp\\lm-isolated',
    });

    const allWrite = generateAllClientConfigs({
      transport: 'stdio',
      scopePreset: 'write_r2_trusted_snapshot',
      group: 'all',
      cliEntryPath: 'D:\\projects\\code\\lifemanager\\bin\\lm.mjs',
    });

    expect(Object.keys(allRead).sort()).toEqual([...EXTERNAL_CLIENT_IDS].sort());
    expect(Object.keys(allWrite).sort()).toEqual([...EXTERNAL_CLIENT_IDS].sort());

    for (const clientId of EXTERNAL_CLIENT_IDS) {
      const readSnippet = allRead[clientId];
      const writeSnippet = allWrite[clientId];

      expect(readSnippet.clientId).toBe(clientId);
      expect(readSnippet.scope).toBe('read');
      expect(readSnippet.group).toBe('core');
      expect(writeSnippet.scope).toBe('write_r2_trusted_snapshot');
      expect(writeSnippet.group).toBe('all');
      expect(readSnippet.targetPathHint.length).toBeGreaterThan(0);

      if (readSnippet.format === 'json') {
        if (clientId === 'zcode') {
          const parsedRead = JSON.parse(readSnippet.content) as {
            mcp: { servers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> };
            mcpServers?: unknown;
          };
          const parsedWrite = JSON.parse(writeSnippet.content) as {
            mcp: { servers: Record<string, { command: string; args: string[] }> };
          };
          expect(parsedRead.mcpServers).toBeUndefined();
          expect(parsedRead.mcp.servers.lifemanager.command).toBe('node');
          expect(parsedRead.mcp.servers.lifemanager.args).toContain('mcp-stdio');
          expect(parsedRead.mcp.servers.lifemanager.args).toContain('read');
          expect(parsedRead.mcp.servers.lifemanager.args).toContain('core');
          expect(parsedRead.mcp.servers.lifemanager.env?.LM_USER_DATA_DIR).toBe('D:\\tmp\\lm-isolated');
          expect(parsedWrite.mcp.servers.lifemanager.args).toContain('write_r2_trusted_snapshot');
          expect(readSnippet.targetPathHint).toBe('~/.zcode/cli/config.json');
        } else {
          const parsedRead = JSON.parse(readSnippet.content) as {
            mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
          };
          const parsedWrite = JSON.parse(writeSnippet.content) as {
            mcpServers: Record<string, { command: string; args: string[] }>;
          };
          expect(parsedRead.mcpServers.lifemanager.command).toBe('node');
          expect(parsedRead.mcpServers.lifemanager.args).toContain('mcp-stdio');
          expect(parsedRead.mcpServers.lifemanager.args).toContain('read');
          expect(parsedRead.mcpServers.lifemanager.args).toContain('core');
          expect(parsedRead.mcpServers.lifemanager.env?.LM_USER_DATA_DIR).toBe('D:\\tmp\\lm-isolated');
          expect(parsedWrite.mcpServers.lifemanager.args).toContain('write_r2_trusted_snapshot');
          if (clientId === 'antigravity') {
            expect(readSnippet.targetPathHint).toBe('~/.gemini/config/mcp_config.json');
          } else if (clientId === 'workbuddy') {
            expect(readSnippet.targetPathHint).toBe('~/.workbuddy/mcp.json');
          }
        }
      } else {
        expect(clientId).toBe('codex');
        const parsedRead = validateBasicToml(readSnippet.content);
        expect(parsedRead.sections).toContain('mcp_servers.lifemanager');
        expect(parsedRead.sections).toContain('mcp_servers.lifemanager.env');
        expect(readSnippet.content).toContain('"mcp-stdio"');
        expect(readSnippet.content).toContain('"read"');
        expect(readSnippet.content).toContain('"core"');
        expect(readSnippet.content).toContain('D:\\\\projects\\\\code\\\\lifemanager\\\\bin\\\\lm.mjs');

        const parsedWrite = validateBasicToml(writeSnippet.content);
        expect(parsedWrite.sections).toContain('mcp_servers.lifemanager');
        expect(writeSnippet.content).toContain('"write_r2_trusted_snapshot"');
      }
    }
  });

  it('generates valid HTTP MCP 2025-11-25 snippets with bridgeUrl, group query, and scope headers for all 5 clients', () => {
    const bridgeUrl = 'http://127.0.0.1:43120/mcp';

    for (const clientId of EXTERNAL_CLIENT_IDS as readonly ExternalClientId[]) {
      const snippet = generateClientConfig({
        clientId,
        transport: 'http',
        scopePreset: 'write_r2_trusted_snapshot',
        group: 'notes',
        bridgeUrl,
        bearerToken: 'tok-test-123',
      });

      expect(snippet.content).toContain('http://127.0.0.1:43120/mcp?group=notes');
      expect(snippet.content).toContain('Bearer tok-test-123');
      expect(snippet.content).toContain('write_r2_trusted_snapshot');

      if (snippet.format === 'json') {
        expect(() => JSON.parse(snippet.content)).not.toThrow();
      } else {
        const parsed = validateBasicToml(snippet.content);
        expect(parsed.sections).toContain('mcp_servers.lifemanager');
      }
    }
  });

  it('resolves real bin/lm.mjs path independent of process.cwd() when cliEntryPath is omitted', () => {
    const originalCwd = process.cwd();
    const expectedEntry = resolveCliEntryPath(import.meta.url);
    try {
      process.chdir(os.tmpdir());
      const snippet = generateClientConfig({ clientId: 'antigravity' });
      const parsed = JSON.parse(snippet.content) as {
        mcpServers: { lifemanager: { args: string[] } };
      };
      expect(parsed.mcpServers.lifemanager.args[0]).toBe(expectedEntry);
    } finally {
      process.chdir(originalCwd);
    }
  });

  it('includes merge-not-overwrite and hot-reload guidance in JSON client notes', () => {
    const zcodeNotes = (generateClientConfig({ clientId: 'zcode' }).notes ?? []).join('\n');
    expect(zcodeNotes).toContain('mcp.servers.lifemanager');
    expect(zcodeNotes).toContain('hooks');
    expect(zcodeNotes).toContain('plugins');
    expect(zcodeNotes).toContain('合并');
    expect(zcodeNotes).toContain('切勿整份覆盖');
    expect(zcodeNotes).toContain('4.2.1');
    expect(zcodeNotes).toContain('热加载');

    for (const clientId of ['antigravity', 'claude', 'workbuddy'] as const) {
      const notes = (generateClientConfig({ clientId }).notes ?? []).join('\n');
      expect(notes).toContain('合并');
      expect(notes).toContain('切勿整份覆盖');
    }
  });

  it('throws on unsupported clientId', () => {
    expect(() =>
      generateClientConfig({
        clientId: 'unknown-client' as ExternalClientId,
      }),
    ).toThrow();
  });

  it('EXT-10: auto-appends /mcp for empty or root bridgeUrl and rejects https or embedded credentials', () => {
    const bare = generateClientConfig({
      clientId: 'claude',
      transport: 'http',
      bridgeUrl: 'http://127.0.0.1:47831',
    });
    expect(JSON.parse(bare.content).mcpServers.lifemanager.url).toBe('http://127.0.0.1:47831/mcp');

    const rootWithGroup = generateClientConfig({
      clientId: 'claude',
      transport: 'http',
      group: 'notes',
      bridgeUrl: 'http://127.0.0.1:47831/',
    });
    expect(JSON.parse(rootWithGroup.content).mcpServers.lifemanager.url).toBe(
      'http://127.0.0.1:47831/mcp?group=notes',
    );

    expect(() =>
      generateClientConfig({
        clientId: 'claude',
        transport: 'http',
        bridgeUrl: 'https://127.0.0.1:47831/mcp',
      }),
    ).toThrow(/http/i);

    expect(() =>
      generateClientConfig({
        clientId: 'claude',
        transport: 'http',
        bridgeUrl: 'http://user:pass@127.0.0.1:47831/mcp',
      }),
    ).toThrow(/账号密码/);

    expect(() =>
      generateClientConfig({
        clientId: 'claude',
        transport: 'http',
        bridgeUrl: 'http://evil.example/mcp',
      }),
    ).toThrow(/回环/);
  });

  it('includes independent export scope guidance in notes and optional X-LM-Export-Scope HTTP header', () => {
    const defaultSnippet = generateClientConfig({
      clientId: 'claude',
      transport: 'http',
      scopePreset: 'read',
      bridgeUrl: 'http://127.0.0.1:43120/mcp',
      bearerToken: 'tok-default',
    });
    expect(defaultSnippet.allowExport).toBeUndefined();
    expect(defaultSnippet.content).not.toContain('X-LM-Export-Scope');
    expect((defaultSnippet.notes ?? []).join('\n')).toContain('允许导出总结图');

    const exportEnabledSnippet = generateClientConfig({
      clientId: 'codex',
      transport: 'http',
      scopePreset: 'read',
      allowExport: true,
      bridgeUrl: 'http://127.0.0.1:43120/mcp',
      bearerToken: 'tok-exp',
    });
    expect(exportEnabledSnippet.allowExport).toBe(true);
    expect(exportEnabledSnippet.content).toContain('"X-LM-Export-Scope" = "1"');
    expect((exportEnabledSnippet.notes ?? []).join('\n')).toContain('不锁定桌面端');
  });

  it('MC-03 & MC-08: forwards --allow-export / --allow-export=false in stdio args and sets Codex startup_timeout_sec = 40', () => {
    const codexDefault = generateClientConfig({
      clientId: 'codex',
      transport: 'stdio',
      scopePreset: 'read',
      cliEntryPath: 'D:\\lm\\bin\\lm.mjs',
    });
    expect(codexDefault.content).toContain('startup_timeout_sec = 40');
    expect(codexDefault.content).not.toContain('--allow-export');

    const codexAllow = generateClientConfig({
      clientId: 'codex',
      transport: 'stdio',
      scopePreset: 'read',
      allowExport: true,
      cliEntryPath: 'D:\\lm\\bin\\lm.mjs',
    });
    expect(codexAllow.content).toContain('"--allow-export"');
    expect(codexAllow.content).not.toContain('--allow-export=false');

    const claudeDeny = generateClientConfig({
      clientId: 'claude',
      transport: 'stdio',
      scopePreset: 'read',
      allowExport: false,
      cliEntryPath: 'D:\\lm\\bin\\lm.mjs',
    });
    expect(JSON.parse(claudeDeny.content).mcpServers.lifemanager.args).toContain(
      '--allow-export=false',
    );
    const claudeDenyNotes = (claudeDeny.notes ?? []).join('\n');
    expect(claudeDenyNotes).toContain('客户端权限上限');
    expect(claudeDenyNotes).toContain('--scope read');
    expect(claudeDenyNotes).toContain('--allow-export=false');
    expect(claudeDenyNotes).toContain('重新生成并替换客户端配置');
    expect(claudeDenyNotes).toContain('调低或关闭权限会实时生效');
    expect(JSON.parse(claudeDeny.content).mcpServers.lifemanager.args).toContain('read');

    const fullSnippet = generateClientConfig({
      clientId: 'codex',
      transport: 'stdio',
      scopePreset: 'write_r2_trusted_snapshot',
      allowExport: true,
      cliEntryPath: 'D:\\lm\\bin\\lm.mjs',
    });
    const fullNotes = (fullSnippet.notes ?? []).join('\n');
    expect(fullNotes).toContain('无需重新生成配置');
  });

  it('supports env, Windows commandPreview without double-escaped backslashes, terminalCommand, and electron_node notes', () => {
    const snippet = generateClientConfig({
      clientId: 'codex',
      transport: 'stdio',
      scopePreset: 'write_r2_trusted_snapshot',
      command: 'C:\\Program Files\\Qingzhu\\Qingzhu.exe',
      env: { ELECTRON_RUN_AS_NODE: '1' },
      runtimeMode: 'electron_node',
      platform: 'win32',
      cliEntryPath: 'C:\\Program Files\\Qingzhu\\resources\\app.asar.unpacked\\bin\\lm.mjs',
    });
    expect(snippet.runtimeMode).toBe('electron_node');
    expect(snippet.content).toContain('[mcp_servers.lifemanager.env]');
    expect(snippet.content).toContain('ELECTRON_RUN_AS_NODE = "1"');
    expect(snippet.commandPreview).toContain('"C:\\Program Files\\Qingzhu\\Qingzhu.exe"');
    expect(snippet.commandPreview).not.toContain('\\\\Program Files');
    expect(snippet.terminalCommand).toContain('codex mcp add lifemanager');
    expect(snippet.terminalCommand).toContain('--env ELECTRON_RUN_AS_NODE=1');
    expect((snippet.notes ?? []).join('\n')).toContain('无需另外安装 Node.js');
    expect((snippet.notes ?? []).join('\n')).toContain('导图权限未在配置中写死');
  });
});
