// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  classifyWriteRisk,
  hasExplicitTierCFlagDeep,
  isLocalRecordsReadBlocked,
  isLocalRecordsReadTool,
  isWellnessWriteBlocked,
  isWellnessWriteTool,
  READ_ONLY_EXACT_TOOLS,
  resolveSummaryExportRiskTier,
  splitMixedRiskSettingsPatch,
} from './riskPolicy';

describe('riskPolicy (single authoritative risk classifier)', () => {
  describe('hasExplicitTierCFlagDeep', () => {
    it('detects nested Tier C flags inside objects and arrays up to depth 12', () => {
      expect(
        hasExplicitTierCFlagDeep({ patch: { focus: { clearAll: true } } }),
      ).toBe(true);
      expect(
        hasExplicitTierCFlagDeep({ items: [{ nested: { hardDelete: true } }] }),
      ).toBe(true);
      expect(
        hasExplicitTierCFlagDeep({ a: { b: { c: { d: { modifySecrets: true } } } } }),
      ).toBe(true);
      expect(
        hasExplicitTierCFlagDeep({ patch: { focus: { clearAll: false, defaultDuration: 30 } } }),
      ).toBe(false);
    });

    it('handles circular references safely without infinite recursion', () => {
      const circular: Record<string, unknown> = { safe: true };
      circular.self = circular;
      expect(hasExplicitTierCFlagDeep(circular)).toBe(false);

      const nestedDanger: Record<string, unknown> = { ok: true };
      nestedDanger.self = nestedDanger;
      nestedDanger.child = { clearAll: true };
      expect(hasExplicitTierCFlagDeep(nestedDanger)).toBe(true);
    });

    it('respects maxDepth limit (default 12)', () => {
      let atDepth12: Record<string, unknown> = { clearAll: true };
      for (let i = 0; i < 12; i += 1) {
        atDepth12 = { next: atDepth12 };
      }
      expect(hasExplicitTierCFlagDeep(atDepth12)).toBe(true);

      const atDepth13: Record<string, unknown> = { next: atDepth12 };
      expect(hasExplicitTierCFlagDeep(atDepth13)).toBe(false);
      expect(hasExplicitTierCFlagDeep(atDepth13, 13)).toBe(true);
    });
  });

  describe('classifyWriteRisk with deep Tier C detection', () => {
    it('blocks nested { patch: { focus: { clearAll: true } } } as tier_c', () => {
      expect(
        classifyWriteRisk({
          toolName: 'settings.update_public',
          args: { patch: { focus: { clearAll: true } } },
        }),
      ).toBe('tier_c');

      expect(
        classifyWriteRisk({
          toolName: 'tasks.batch_update',
          args: { updates: [{ taskId: 't1', changes: { hardDelete: true } }] },
        }),
      ).toBe('tier_c');
    });

    it('refuses to split mixed-risk settings patches that contain nested Tier C flags', () => {
      expect(
        splitMixedRiskSettingsPatch({
          patch: {
            focus: { clearAll: true },
            ai: { allowWellnessWrites: false },
          },
        }),
      ).toBeNull();
    });

    it('AI-014: refuses to split mixed-risk settings patches with requireConfirmation=true or unknown sibling keys', () => {
      expect(
        splitMixedRiskSettingsPatch({
          requireConfirmation: true,
          patch: {
            interface: { colorModePref: 'dark' },
            ai: { allowWellnessWrites: false },
          },
        }),
      ).toBeNull();
      expect(
        splitMixedRiskSettingsPatch({
          unknownExtra: 123,
          patch: {
            interface: { colorModePref: 'dark' },
            ai: { allowWellnessWrites: false },
          },
        }),
      ).toBeNull();
      expect(
        splitMixedRiskSettingsPatch({
          unknownTopLevel: true,
          interface: { colorModePref: 'dark' },
          ai: { allowWellnessWrites: false },
        }),
      ).toBeNull();
    });

    it('AI-084: classifies focus.floating_control action=get_settings as read without adding a new tool name', () => {
      expect(
        classifyWriteRisk({
          toolName: 'focus.floating_control',
          args: { action: 'get_settings' },
        }),
      ).toBe('read');
      expect(
        classifyWriteRisk({
          toolName: 'focus.floating_control',
          args: { action: 'show' },
        }),
      ).toBe('tier_a');
    });
  });

  describe('wellness write policy (allowWellnessWrites)', () => {
    it('identifies all sleep.*, diet.*, dietFavorite.*, and water.* tools', () => {
      const wellnessTools = [
        'sleep.upsert',
        'sleep.softDelete',
        'sleep.batch_upsert',
        'diet.create',
        'diet.update',
        'diet.softDelete',
        'dietFavorite.upsert',
        'dietFavorite.soft_delete',
        'water.setAmount',
        'water.softDeleteIntake',
        'water.set_goal',
        'water.restore_intake',
      ];
      for (const toolName of wellnessTools) {
        expect(isWellnessWriteTool(toolName), `${toolName} should be wellness write`).toBe(true);
        expect(isWellnessWriteBlocked(toolName, { ai: { allowWellnessWrites: false } })).toBe(true);
        expect(isWellnessWriteBlocked(toolName, { ai: { allowWellnessWrites: true } })).toBe(false);
        expect(isWellnessWriteBlocked(toolName, undefined)).toBe(false);
      }

      for (const nonWellness of ['task.create', 'habit.checkIn', 'focusLog.create', 'settings.update_public']) {
        expect(isWellnessWriteTool(nonWellness)).toBe(false);
        expect(isWellnessWriteBlocked(nonWellness, { ai: { allowWellnessWrites: false } })).toBe(false);
      }
    });
  });

  describe('summary export tools & resolveSummaryExportRiskTier', () => {
    it('registers summary.get_export_payload as read-only and gates both summary tools under allowLocalRecordsRead', () => {
      expect(READ_ONLY_EXACT_TOOLS.has('summary.get_export_payload')).toBe(true);
      expect(classifyWriteRisk({ toolName: 'summary.get_export_payload' })).toBe('read');
      expect(classifyWriteRisk({ toolName: 'summary.export_image' })).toBe('tier_a');
      expect(
        classifyWriteRisk({ toolName: 'summary.export_image', args: { requireConfirmation: true } }),
      ).toBe('tier_b');
      expect(
        classifyWriteRisk({ toolName: 'summary.export_image', autoLowRiskWrites: false }),
      ).toBe('tier_b');
      expect(
        classifyWriteRisk({ toolName: 'summary.export_image', args: { hardDelete: true } }),
      ).toBe('tier_c');

      for (const toolName of ['summary.get_export_payload', 'summary.export_image']) {
        expect(isLocalRecordsReadTool(toolName)).toBe(true);
        expect(isLocalRecordsReadBlocked(toolName, { ai: { allowLocalRecordsRead: false } })).toBe(true);
        expect(isLocalRecordsReadBlocked(toolName, { ai: { allowLocalRecordsRead: true } })).toBe(false);
      }
    });

    it('enforces User Decision 2 dynamically for Tier A vs Tier B summary export', () => {
      // Valid exportPath + non-incognito + autoLowRiskWrites !== false + not requireConfirmation -> Tier A
      expect(
        resolveSummaryExportRiskTier({
          hasValidExportPath: true,
          incognito: false,
          autoLowRiskWrites: true,
          requireConfirmation: false,
          isProactiveSuggestion: false,
        }),
      ).toBe('tier_a');
      expect(resolveSummaryExportRiskTier({ hasValidExportPath: true })).toBe('tier_a');

      // Missing/invalid exportPath -> Tier B
      expect(resolveSummaryExportRiskTier({ hasValidExportPath: false })).toBe('tier_b');
      // Incognito -> Tier B
      expect(
        resolveSummaryExportRiskTier({ hasValidExportPath: true, incognito: true }),
      ).toBe('tier_b');
      // autoLowRiskWrites === false -> Tier B
      expect(
        resolveSummaryExportRiskTier({ hasValidExportPath: true, autoLowRiskWrites: false }),
      ).toBe('tier_b');
      // requireConfirmation === true -> Tier B
      expect(
        resolveSummaryExportRiskTier({ hasValidExportPath: true, requireConfirmation: true }),
      ).toBe('tier_b');
      // proactive suggestion -> Tier B
      expect(
        resolveSummaryExportRiskTier({ hasValidExportPath: true, isProactiveSuggestion: true }),
      ).toBe('tier_b');
    });
  });
});
