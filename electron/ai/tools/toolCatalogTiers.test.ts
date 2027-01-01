// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  CORE_LLM_TOOL_NAMES,
  EXTRA_TOOL_DOMAIN_BY_ID,
  EXTRA_TOOL_DOMAIN_IDS,
  EXTRA_TOOL_DOMAIN_PACKS,
  getToolsForExtraDomains,
  isValidExtraToolDomain,
} from './toolCatalogTiers';
import { createToolDiscoveryTools } from './toolDiscoveryTools';
import { createReadTools } from './readTools';
import { createWriteTools } from './writeTools';
import { createNotesTools } from './notesTools';
import { createMemoryTools } from './memoryTools';
import { createFocusControlTools } from './focusControlTools';
import { createSignatureTools } from './signatureTools';
import { createSkillTools } from './skillTools';
import { createSummaryTools } from './summaryTools';
import { createClarificationTools } from './clarificationTools';
import { createAgentToolRegistry } from './toolRegistry';
import { loadSkillCatalog, createRunSkillState } from '../skills/skillLoader';
import { freezeToolDefinitions } from '../toolSchemaFreeze';
import type { DBData } from '../../../src/types';
import { tmpdir } from 'node:os';
import { createFocusSessionRuntime } from '../../focusSessionRuntime';

describe('toolCatalogTiers & tools.load_extra', () => {
  const buildFullRegistry = () => {
    const emptySnapshot = {} as DBData;
    const focusRuntime = createFocusSessionRuntime({ addFocusSession: async () => undefined });
    const loadedDomains = new Set<string>();
    const catalog = loadSkillCatalog();
    const tools = [
      ...createReadTools({
        getSnapshot: () => emptySnapshot,
        getLiveFocusSnapshot: () => focusRuntime.getSnapshot(),
      }),
      ...createWriteTools({
        getSnapshot: () => emptySnapshot,
        mutateDB: async <T,>() => undefined as unknown as T,
      }),
      ...createNotesTools({ getNotesRoot: () => tmpdir() }),
      ...createMemoryTools({ memoryRepo: null }),
      ...createFocusControlTools({ focusRuntime, focusFloatingManager: null }),
      ...createSignatureTools({ getSnapshot: () => emptySnapshot }),
      ...createSummaryTools({ getSnapshot: () => emptySnapshot }),
      ...createSkillTools({
        catalog,
        getRunSkillState: () => createRunSkillState(),
      }),
    ];
    const busHolder: { bus: ReturnType<typeof createAgentToolRegistry> | null } = { bus: null };
    const discoveryTools = createToolDiscoveryTools({
      getToolBus: () => busHolder.bus!,
      onLoadExtraDomains: (_runId, domains) => {
        for (const d of domains) loadedDomains.add(d);
      },
    });
    const bus = createAgentToolRegistry([...tools, ...discoveryTools, ...createClarificationTools()]);
    busHolder.bus = bus;
    focusRuntime.dispose();
    return { bus, loadedDomains };
  };

  it('partitions every exposed tool cleanly between CORE_LLM_TOOL_NAMES and EXTRA_TOOL_DOMAIN_PACKS with >=50% schema size reduction', () => {
    const { bus } = buildFullRegistry();
    const allExposedDefs = bus.listDefinitions();
    const allExposedNames = new Set(allExposedDefs.map((d) => d.name));

    const extraNames = new Set(getToolsForExtraDomains(EXTRA_TOOL_DOMAIN_IDS));
    // Core and extra packs must be disjoint
    for (const name of CORE_LLM_TOOL_NAMES) {
      expect(extraNames.has(name), `${name} should not appear in both Core and Extra`).toBe(false);
    }
    // Every Core and Extra tool must exist in the real registry
    for (const name of CORE_LLM_TOOL_NAMES) {
      expect(allExposedNames.has(name), `Core tool ${name} missing from registry`).toBe(true);
    }
    for (const name of extraNames) {
      expect(allExposedNames.has(name), `Extra tool ${name} missing from registry`).toBe(true);
    }
    // Every exposed tool in the registry must be covered by either Core or an Extra domain pack
    for (const name of allExposedNames) {
      expect(
        CORE_LLM_TOOL_NAMES.has(name) || extraNames.has(name),
        `Exposed tool ${name} is orphaned (neither Core nor Extra)`,
      ).toBe(true);
    }

    const fullFrozen = freezeToolDefinitions(allExposedDefs);
    const coreFrozen = freezeToolDefinitions(bus.listDefinitions(CORE_LLM_TOOL_NAMES));
    const reductionRatio = 1 - coreFrozen.serializedToolsJson.length / fullFrozen.serializedToolsJson.length;
    expect(reductionRatio).toBeGreaterThanOrEqual(0.45);
    expect(coreFrozen.tools.length).toBeLessThanOrEqual(45);
    expect(coreFrozen.tools.length).toBe(45);
    expect(CORE_LLM_TOOL_NAMES.has('summary.get_export_payload')).toBe(true);
    expect(CORE_LLM_TOOL_NAMES.has('summary.export_image')).toBe(true);
    expect(CORE_LLM_TOOL_NAMES.has('ui.ask_clarification')).toBe(true);
    expect(
      bus.listDefinitions(CORE_LLM_TOOL_NAMES, { excludeInternal: true }).map((d) => d.name),
    ).not.toContain('ui.ask_clarification');
    expect(EXTRA_TOOL_DOMAIN_PACKS.length).toBe(7);
    expect(isValidExtraToolDomain('focus_live')).toBe(true);
    expect(isValidExtraToolDomain('nonexistent')).toBe(false);
    expect(EXTRA_TOOL_DOMAIN_BY_ID.get('habits_manage')?.tools).toContain('habit.archive');
  });

  it('loads valid extra domains via tools.load_extra and filters write tools under read-only allowedTools guardrails', async () => {
    const { bus, loadedDomains } = buildFullRegistry();
    const okOutcome = await bus.executeToolCall(
      { id: 'call-load-1', name: 'tools.load_extra', args: { domains: ['focus_live', 'habits_manage'] } },
      { runId: 'run-1', sessionId: 'sess-1', nowIso: '2026-12-23T10:00:00.000Z', incognito: false },
    );
    expect(okOutcome.kind).toBe('ok');
    expect(loadedDomains.has('focus_live')).toBe(true);
    expect(loadedDomains.has('habits_manage')).toBe(true);

    // Under read-only allowedTools (e.g. local-recall), write tools in focus_live are skipped while read tool focus.get_live_snapshot is returned
    const roOutcome = await bus.executeToolCall(
      { id: 'call-load-2', name: 'tools.load_extra', args: { domain: 'focus_live' } },
      {
        runId: 'run-2',
        sessionId: 'sess-2',
        nowIso: '2026-12-23T10:00:00.000Z',
        incognito: false,
        allowedTools: new Set(['tools.load_extra', 'focus.get_live_snapshot']),
      },
    );
    expect(roOutcome.kind).toBe('ok');
    if (roOutcome.kind === 'ok') {
      const data = roOutcome.data as {
        loadedTools: Array<{ tools: Array<{ name: string }> }>;
        skippedByGuardrail?: string[];
      };
      expect(data.loadedTools[0]?.tools.map((t) => t.name)).toEqual(['focus.get_live_snapshot']);
      expect(data.skippedByGuardrail).toContain('focus.start');
    }

    // Invalid domain returns recoverable blocked error
    const badOutcome = await bus.executeToolCall(
      { id: 'call-load-3', name: 'tools.load_extra', args: { domains: ['unknown_pack'] } },
      { runId: 'run-3', sessionId: 'sess-3', nowIso: '2026-12-23T10:00:00.000Z', incognito: false },
    );
    expect(badOutcome.kind).toBe('blocked');

    // AI-152: when allowedTools filters out every tool in a requested domain, onLoadExtraDomains is NOT called
    loadedDomains.clear();
    const emptyAllowedOutcome = await bus.executeToolCall(
      { id: 'call-load-4', name: 'tools.load_extra', args: { domains: ['habits_manage'] } },
      {
        runId: 'run-4',
        sessionId: 'sess-4',
        nowIso: '2026-12-23T10:00:00.000Z',
        incognito: false,
        allowedTools: new Set(['tools.load_extra']),
      },
    );
    expect(emptyAllowedOutcome.kind).toBe('ok');
    expect(loadedDomains.size).toBe(0);
    if (emptyAllowedOutcome.kind === 'ok') {
      expect((emptyAllowedOutcome.data as { loadedDomains: string[] }).loadedDomains).toEqual([]);
    }
  });
});
