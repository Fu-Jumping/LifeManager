import { describe, expect, it } from 'vitest';
import {
  assertExportScopeAllowed,
  assertScopeAllowsExecution,
  classifyExternalRisk,
  classifyExternalToolAccess,
  ExternalRiskError,
  inferExternalTargetCount,
  isExportActionTool,
} from './riskEngine';

describe('external riskEngine', () => {
  describe('classifyExternalRisk', () => {
    it('always classifies exact tier_c tools as R3 even when readOnly is true', () => {
      const exactTierCTools = [
        'system.clear_all',
        'db.clear_all',
        'settings.api_key',
        'settings.privacy',
        'records.hard_delete',
        'tasks.hard_delete',
      ];

      for (const toolName of exactTierCTools) {
        expect(classifyExternalRisk({ toolName })).toBe('R3');
        expect(classifyExternalRisk({ toolName, readOnly: true })).toBe('R3');
      }
    });

    it('always classifies tier_c keyword patterns and dangerous arg flags as R3 even when readOnly is true', () => {
      expect(classifyExternalRisk({ toolName: 'notes.hard_delete', readOnly: true })).toBe('R3');
      expect(classifyExternalRisk({ toolName: 'custom.permanently_delete', readOnly: true })).toBe('R3');
      expect(classifyExternalRisk({ toolName: 'vault.clear_all', readOnly: true })).toBe('R3');
      expect(classifyExternalRisk({ toolName: 'config.modify_secrets', readOnly: true })).toBe('R3');
      expect(classifyExternalRisk({ toolName: 'blocked.anything', readOnly: true })).toBe('R3');

      expect(
        classifyExternalRisk({
          toolName: 'tasks.list',
          readOnly: true,
          args: { hardDelete: true },
        }),
      ).toBe('R3');

      expect(
        classifyExternalRisk({
          toolName: 'settings.get_public',
          readOnly: true,
          args: { clearAll: true },
        }),
      ).toBe('R3');

      expect(
        classifyExternalRisk({
          toolName: 'settings.update_public',
          args: { changes: { modifySecrets: true } },
        }),
      ).toBe('R3');
    });

    it('classifies non-R3 read-only tools as R0', () => {
      expect(classifyExternalRisk({ toolName: 'tasks.list', readOnly: true })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'notes.read_note', readOnly: true })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'focus.get_live_snapshot', readOnly: true })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'settings.get_public', readOnly: true })).toBe('R0');
    });

    it('maps tier_a tools to R1 and tier_b tools to R2 via hitlGate.classifyWriteRisk', () => {
      expect(classifyExternalRisk({ toolName: 'task.create' })).toBe('R1');
      expect(classifyExternalRisk({ toolName: 'diet.create' })).toBe('R1');
      expect(classifyExternalRisk({ toolName: 'water.setAmount' })).toBe('R1');
      expect(classifyExternalRisk({ toolName: 'focusLog.create' })).toBe('R1');
      expect(
        classifyExternalRisk({
          toolName: 'task.updateFields',
          args: { taskId: 't1', quadrant: 'q1' },
        }),
      ).toBe('R1');

      expect(classifyExternalRisk({ toolName: 'journal.replaceDay' })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'weeklyReview.replace' })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'tasks.batch_reschedule', targetCount: 3 })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'notes.update_note' })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'notes.soft_delete' })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'task.softDelete' })).toBe('R2');
      expect(
        classifyExternalRisk({
          toolName: 'task.updateFields',
          args: { taskId: 't1', planDate: '2026-12-19' },
        }),
      ).toBe('R2');
      expect(
        classifyExternalRisk({
          toolName: 'sleep.upsert',
          overwritesExisting: true,
        }),
      ).toBe('R2');
    });
    it('classifies READ_ONLY_EXACT_TOOLS as R0 even without explicit readOnly flag and fails closed for unknown tools', () => {
      expect(classifyExternalRisk({ toolName: 'records.query' })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'context.get_daily_snapshot' })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'notes.list_tree' })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'focus.get_live_snapshot' })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'taskOccurrences.list' })).toBe('R0');
      expect(classifyExternalRisk({ toolName: 'settings.get_public' })).toBe('R0');

      // Unknown tool without readOnly flag fails closed to R2 (no suffix guessing)
      expect(classifyExternalRisk({ toolName: 'custom.list' })).toBe('R2');
      // Custom tool with explicit tier_c overrides readOnly
      expect(classifyExternalRisk({ toolName: 'custom.safe_name', readOnly: true, riskTier: 'tier_c' })).toBe('R3');
      // Custom tool with explicit tier_b escalates to R2
      expect(classifyExternalRisk({ toolName: 'task.create', riskTier: 'tier_b' })).toBe('R2');
      // inferExternalTargetCount supports items/taskIds/records/entries/targetCount
      expect(inferExternalTargetCount({ items: [1, 2] })).toBe(2);
      expect(inferExternalTargetCount({ taskIds: ['a', 'b', 'c'] })).toBe(3);
      expect(inferExternalTargetCount({ records: [{}, {}] })).toBe(2);
      expect(inferExternalTargetCount({ entries: [1, 2, 3, 4] })).toBe(4);
      expect(inferExternalTargetCount({ items: [1, 2] }, 5)).toBe(5);
      // Multi-target args escalate Tier A write tools to R2 automatically
      expect(classifyExternalRisk({ toolName: 'sleep.batch_upsert', args: { records: [{}, {}] } })).toBe('R2');
    });
  });

  describe('assertScopeAllowsExecution', () => {
    it('permanently rejects R3 regardless of scope', () => {
      for (const scope of ['read', 'write_r1', 'write_r2_trusted_snapshot'] as const) {
        expect(() => assertScopeAllowsExecution('R3', scope)).toThrow(ExternalRiskError);
        try {
          assertScopeAllowsExecution('R3', scope);
        } catch (error) {
          expect(error).toBeInstanceOf(ExternalRiskError);
          expect((error as ExternalRiskError).code).toBe('R3_FORBIDDEN');
        }
      }
    });

    it('enforces read / write_r1 / write_r2_trusted_snapshot boundaries', () => {
      expect(() => assertScopeAllowsExecution('R0', 'read')).not.toThrow();
      expect(() => assertScopeAllowsExecution('R1', 'read')).toThrow(ExternalRiskError);
      expect(() => assertScopeAllowsExecution('R2', 'read')).toThrow(ExternalRiskError);

      expect(() => assertScopeAllowsExecution('R0', 'write_r1')).not.toThrow();
      expect(() => assertScopeAllowsExecution('R1', 'write_r1')).not.toThrow();
      expect(() => assertScopeAllowsExecution('R2', 'write_r1')).toThrow(ExternalRiskError);

      expect(() => assertScopeAllowsExecution('R0', 'write_r2_trusted_snapshot')).not.toThrow();
      expect(() => assertScopeAllowsExecution('R1', 'write_r2_trusted_snapshot')).not.toThrow();
      expect(() => assertScopeAllowsExecution('R2', 'write_r2_trusted_snapshot')).not.toThrow();

      try {
        assertScopeAllowsExecution('R2', 'write_r1');
      } catch (error) {
        expect(error).toBeInstanceOf(ExternalRiskError);
        expect((error as ExternalRiskError).code).toBe('SCOPE_INSUFFICIENT');
      }
    });

    it('EXT-2: classifies 1-item sleep.batch_upsert as R2 so write_r1 blocks overwrites while write_r2_trusted_snapshot allows it', () => {
      const riskLevel = classifyExternalRisk({
        toolName: 'sleep.batch_upsert',
        args: {
          records: [
            { date: '2026-12-20', bedTime: '23:00', wakeTime: '07:00' },
          ],
        },
      });
      expect(riskLevel).toBe('R2');
      expect(() => assertScopeAllowsExecution(riskLevel, 'write_r1')).toThrow(ExternalRiskError);
      expect(() => assertScopeAllowsExecution(riskLevel, 'write_r2_trusted_snapshot')).not.toThrow();
    });

    it('LM-042: treats countdown.upsert and dietFavorite.upsert conservatively as R2 unless overwritesExisting is explicitly false', () => {
      expect(classifyExternalRisk({ toolName: 'countdown.upsert', args: { title: '期末考试' } })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'dietFavorite.upsert', args: { name: '全麦面包' } })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'countdown.upsert', overwritesExisting: true })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'dietFavorite.upsert', overwritesExisting: true })).toBe('R2');
      expect(classifyExternalRisk({ toolName: 'countdown.upsert', overwritesExisting: false })).toBe('R1');
      expect(classifyExternalRisk({ toolName: 'dietFavorite.upsert', overwritesExisting: false })).toBe('R1');
    });

    it('AI-08: classifies summary.export_image as R0 with independent requiresExportScope and no write lease', () => {
      expect(isExportActionTool('summary.export_image')).toBe(true);
      expect(isExportActionTool('summary.get_export_payload')).toBe(false);
      expect(classifyExternalToolAccess({ toolName: 'summary.get_export_payload' })).toEqual({
        riskLevel: 'R0',
        requiresExportScope: false,
        requiresWriteLease: false,
      });
      expect(classifyExternalToolAccess({ toolName: 'summary.export_image' })).toEqual({
        riskLevel: 'R0',
        requiresExportScope: true,
        requiresWriteLease: false,
      });
      expect(() => assertExportScopeAllowed(false, 'write_r2_trusted_snapshot')).toThrow(ExternalRiskError);
      expect(() => assertExportScopeAllowed(true, 'read')).not.toThrow();
    });

    it('AUD-007: classifies external settings.update_public toggling AI permission switches as R3', () => {
      for (const patch of [
        { ai: { allowWellnessWrites: true } },
        { ai: { allowLocalRecordsRead: true } },
        { ai: { notesReadOnly: false } },
        { ai: { autoLowRiskWrites: true } },
        { ai: { enableWebSearch: true } },
        { ai: { outboundPolicy: 'query-only' } },
      ]) {
        expect(classifyExternalRisk({ toolName: 'settings.update_public', args: { patch } })).toBe('R3');
      }
      expect(classifyExternalRisk({
        toolName: 'settings.update_public',
        args: { patch: { general: { theme: 'sunrise' } } },
      })).toBe('R1');
    });

    it('RW-04: classifies settings.update_public with sensitive fields, focus.lock, or externalFocusDeferralPolicy as R3', () => {
      const r3ArgsList = [
        { patch: { ai: { apiKey: 'sk-123456' } } },
        { patch: { general: { exportPath: 'C:/tmp' } } },
        { patch: { general: { signature: 'sk-proj-abcdefghijklmnopqrstuvwxyz123456' } } },
        { patch: { focus: { lock: { enabled: false } } } },
        { focus: { lock: { enabled: false } } },
        { patch: { ai: { externalFocusDeferralPolicy: 'auto' } } },
        { ai: { externalFocusDeferralPolicy: 'auto' } },
      ];
      for (const args of r3ArgsList) {
        expect(classifyExternalRisk({ toolName: 'settings.update_public', args })).toBe('R3');
      }
    });

    it('RW-05: normalizes underscore MCP tool names before risk, export, overwrite, and R3 settings checks', () => {
      expect(isExportActionTool('  summary_export_image  ')).toBe(true);
      expect(classifyExternalToolAccess({ toolName: ' summary_export_image ' })).toEqual({
        riskLevel: 'R0',
        requiresExportScope: true,
        requiresWriteLease: false,
      });

      for (const underscoreTool of [
        'sleep_upsert',
        'sleep_batch_upsert',
        'course_upsert',
        'countdown_upsert',
        'dietFavorite_upsert',
        'reflectionLetter_generate_or_save',
      ]) {
        expect(classifyExternalRisk({ toolName: ` ${underscoreTool} ` })).toBe('R2');
        expect(
          classifyExternalRisk({ toolName: underscoreTool, overwritesExisting: false }),
        ).toBe('R1');
      }

      expect(
        classifyExternalRisk({
          toolName: ' settings_update_public ',
          args: { patch: { ai: { allowWellnessWrites: true } } },
        }),
      ).toBe('R3');
      expect(
        classifyExternalRisk({
          toolName: 'settings_update_public',
          args: { focus: { lock: { enabled: false } } },
        }),
      ).toBe('R3');
      expect(
        classifyExternalRisk({
          toolName: 'settings_update_public',
          args: { patch: { general: { username: '青竹用户' } } },
        }),
      ).toBe('R1');
    });

    it('R2-1-08: scans nested Map keys/values and Set elements for Tier C flags without misclassifying Date or RegExp', () => {
      expect(
        classifyExternalRisk({
          toolName: 'tasks.list',
          readOnly: true,
          args: { filter: new Map([['nested', { hardDelete: true }]]) },
        }),
      ).toBe('R3');

      expect(
        classifyExternalRisk({
          toolName: 'tasks.list',
          readOnly: true,
          args: { filter: new Map([[{ modifySecrets: true }, 'ok']]) },
        }),
      ).toBe('R3');

      expect(
        classifyExternalRisk({
          toolName: 'tasks.list',
          readOnly: true,
          args: { flags: new Set([{ clearAll: true }]) },
        }),
      ).toBe('R3');

      const cyclicMap = new Map<unknown, unknown>();
      cyclicMap.set('self', cyclicMap);
      const cyclicSet = new Set<unknown>();
      cyclicSet.add(cyclicSet);

      expect(
        classifyExternalRisk({
          toolName: 'tasks.list',
          readOnly: true,
          args: {
            since: new Date('2026-12-20T00:00:00.000Z'),
            pattern: /plan/i,
            safeMap: cyclicMap,
            safeSet: cyclicSet,
          },
        }),
      ).toBe('R0');
    });
  });
});
