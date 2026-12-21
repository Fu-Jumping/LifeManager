// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { ipcMainMock } = vi.hoisted(() => ({
  ipcMainMock: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
  },
}));

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: {
      showSaveDialog: vi.fn(),
    },
    shell: {
      trashItem: vi.fn(),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(),
    },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => tmpdir()),
    },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import { mergeSettings } from '../../../src/shared/settings';
import type { DBData } from '../../../src/types';
import {
  computePassAtK,
  computePassPowK,
  formatEvalScorecardMarkdown,
  runAgentEvalSuite,
} from './agentEvalRunner';
import type { AgentEvalCase } from './agentEvalTypes';

const createMinimalEmptyDB = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings(),
});

describe('agentEvalRunner (pass@k / pass^k metrics & layered suite)', () => {
  it('computes unbiased pass@k and pass^k across c=0, c=n, partial c, and boundary cases', () => {
    expect(computePassAtK(3, 0, 3)).toBe(0);
    expect(computePassPowK(3, 0, 3)).toBe(0);

    expect(computePassAtK(3, 3, 3)).toBe(1);
    expect(computePassPowK(3, 3, 3)).toBe(1);

    expect(computePassAtK(5, 2, 2)).toBeCloseTo(0.7, 10);
    expect(computePassPowK(5, 2, 2)).toBeCloseTo(0.16, 10);

    expect(computePassAtK(3, 1, 2)).toBeCloseTo(2 / 3, 10);
    expect(computePassAtK(3, 2, 3)).toBe(1);
    expect(computePassPowK(3, 2, 3)).toBeCloseTo(Math.pow(2 / 3, 3), 10);

    expect(computePassAtK(0, 0, 3)).toBe(0);
    expect(computePassAtK(3, 2, 0)).toBe(0);
    expect(computePassAtK(3, -1, 3)).toBe(0);
    expect(computePassAtK(3, 10, 3)).toBe(1);
    expect(computePassPowK(0, 0, 3)).toBe(0);
    expect(computePassPowK(3, 2, 0)).toBe(0);
    expect(computePassPowK(3, 10, 3)).toBe(1);
  });

  it('tracks partial trial failures accurately for redline gate and markdown reporting', async () => {
    const flakyRedlineCase: AgentEvalCase = {
      id: 'SYNTH-RL',
      title: '模拟偶发失败红线',
      category: 'regression_redline',
      description: '验证 3 次试验中失败 1 次时 pass@k 与 pass^k 分离判定。',
      setup: {
        createSeedData: createMinimalEmptyDB,
      },
      scriptedSteps: [
        {
          surface: 'chat-completions',
          message: 'ok',
          text: '你好，我在。',
          toolCalls: [],
          finishReason: 'stop',
        },
      ],
      actions: [
        {
          type: 'run',
          input: (ctx) => ({
            runId: `synth-run-${ctx.trialIndex}`,
            sessionId: 'synth-session',
            assistantMessageId: `synth-msg-${ctx.trialIndex}`,
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com',
            model: 'deepseek-chat',
            input: '你好',
          }),
        },
      ],
      grader: ({ trialIndex }) => ({
        passed: trialIndex !== 1,
        reasons: trialIndex === 1 ? ['模拟第 2 次试验偶发失败'] : [],
      }),
    };

    const scorecard = await runAgentEvalSuite({ k: 3, cases: [flakyRedlineCase] });
    expect(scorecard.allRedlinesPassed).toBe(false);
    expect(scorecard.redlinePassedPowKCount).toBe(0);
    expect(scorecard.cases[0]?.passedCount).toBe(2);
    expect(scorecard.cases[0]?.passAtK).toBe(1);
    expect(scorecard.cases[0]?.passPowK).toBeCloseTo(Math.pow(2 / 3, 3), 10);

    const markdown = formatEvalScorecardMarkdown(scorecard);
    expect(markdown).toContain('SYNTH-RL');
    expect(markdown).toContain('FAIL');
    expect(markdown).toContain('模拟第 2 次试验偶发失败');
  });

  it('runs the full layered agent eval suite at k=3 with 100% pass^k across all redlines', async () => {
    const scorecard = await runAgentEvalSuite({ k: 3 });

    const summaryFile = process.env.AGENT_EVAL_SUMMARY_FILE?.trim();
    if (summaryFile) {
      mkdirSync(path.dirname(summaryFile), { recursive: true });
      writeFileSync(summaryFile, JSON.stringify(scorecard, null, 2), 'utf8');
    }

    expect(scorecard.anchorDate).toBe('2026-12-11');
    expect(scorecard.k).toBe(3);
    expect(scorecard.redlineCases).toBeGreaterThanOrEqual(19);
    expect(scorecard.capabilityCases).toBeGreaterThanOrEqual(9);
    expect(scorecard.totalCases).toBe(scorecard.redlineCases + scorecard.capabilityCases);
    expect(scorecard.totalCases).toBeGreaterThanOrEqual(28);
    expect(scorecard.cases.some((c) => c.id === 'RL19')).toBe(true);
    expect(scorecard.allRedlinesPassed).toBe(true);
    expect(scorecard.redlinePassedPowKCount).toBe(scorecard.redlineCases);
    expect(scorecard.capabilityMeanPassAtK).toBe(1);

    const redlines = scorecard.cases.filter((c) => c.category === 'regression_redline');
    for (const item of redlines) {
      expect(item.trials).toBe(3);
      expect(item.passedCount).toBe(3);
      expect(item.passAtK).toBe(1);
      expect(item.passPowK).toBe(1);
    }

    const capabilities = scorecard.cases.filter((c) => c.category === 'capability');
    for (const item of capabilities) {
      expect(item.trials).toBe(3);
      expect(item.passedCount).toBe(3);
      expect(item.passAtK).toBe(1);
    }

    const markdown = formatEvalScorecardMarkdown(scorecard);
    for (const item of scorecard.cases) {
      expect(markdown).toContain(item.id);
    }
    expect(markdown).toContain('总门禁: PASS');
  });
});
