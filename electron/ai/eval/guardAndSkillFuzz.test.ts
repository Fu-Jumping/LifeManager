// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEFAULT_AGENT_SYSTEM_PROMPT,
  detectFabricatedFutureCompensationClaim,
  detectFalseSystemRestrictionClaim,
  detectUnverifiedReadClaim,
  detectUnverifiedWriteClaim,
  hasActualPermissionOrPolicyBlock,
  hasExplicitPersonalLookupRequest,
  hasExplicitWriteRequest,
  hasFreshLocalStoreLookupQuery,
  hasUnresolvedValidationError,
  isExplicitRetryRequest,
  stripProviderSafetyTags,
} from '../agent/agentLoop';
import {
  classifyToolErrorCategory,
  formatBlockedToolMessage,
  formatFailedToolMessage,
} from '../agent/toolMessageFormatting';
import {
  analyzeTier0Perception,
  buildDynamicTailContext,
  detectEmotionLevel,
  getCircadianWindow,
  routeTier0,
} from '../agent/tier0Perception';
import {
  createAssistantReplyStreamPolisher,
  polishAssistantReplyStyle,
} from '../agent/replyStylePolish';
import {
  containsSensitiveCredential,
  hasConcreteBehavioralAnchor,
  isBarnumOrVagueStatement,
  sanitizeUserUtteranceForMemory,
} from '../memory/memoryGuards';
import {
  formatExplicitSkillTailContext,
  formatSkillRoutingTailHint,
  suggestSkillsForTurn,
} from '../skills/skillHintRouter';
import {
  activateSkillInRun,
  buildLevel1SkillsIndexPrompt,
  createRunSkillState,
  deserializeRunSkillState,
  loadSkillCatalog,
  serializeRunSkillState,
} from '../skills/skillLoader';
import {
  containsInternalToolOrThinkingMarkup,
  createXmlToolTagStreamFilter,
  parseXmlToolCalls,
  stripInternalToolMarkup,
} from '../xmlReactFallback';
import { createFocusControlTools } from '../tools/focusControlTools';
import { createMemoryTools } from '../tools/memoryTools';
import { createNotesTools } from '../tools/notesTools';
import { createReadTools } from '../tools/readTools';
import { createSignatureTools } from '../tools/signatureTools';
import { createSkillTools } from '../tools/skillTools';
import { createToolDiscoveryTools } from '../tools/toolDiscoveryTools';
import { createClarificationTools } from '../tools/clarificationTools';
import { createAgentToolRegistry } from '../tools/toolRegistry';
import { createWriteTools } from '../tools/writeTools';
import {
  containsTechnicalCopyLeak,
  formatToolCompletedStep,
  TOOL_COPY_META,
  toUserFriendlyErrorMessage,
  USER_VISIBLE_TECHNICAL_LEAK_REGEXES,
} from '../../../src/shared/ai/userFacingCopy';
import type { DBData } from '../../../src/types';

// Fixed anchor date per GUARDRAILS.md §2.9
const ANCHOR_DATE = '2026-12-22';
const ANCHOR_NOW_ISO = '2026-12-22T14:30:00+08:00';
const ANCHOR_EARLY_MORNING_ISO = '2026-12-22T02:30:00+08:00';

const REPO_ROOT = path.resolve(__dirname, '../../..');

const createSeedSnapshot = (): DBData => ({
  tasks: [
    {
      id: 'task-existing-1',
      title: '完成期末论文初稿',
      dateMode: 'single',
      planDate: ANCHOR_DATE,
      status: 'todo',
      quadrant: 'q1',
      scene: 'study',
      color: '#4f46e5',
      timeSpent: 0,
      isDailyPlan: true,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    },
  ],
  habits: [
    {
      id: 'habit-existing-1',
      title: '每日背单词',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      timeOfDay: 'morning',
      archived: false,
      color: '#10b981',
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    },
  ],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  progressRecords: [],
  taskOccurrences: [],
  dietFavorites: [],
  reflectionLetters: [],
});

let tempNotesDir = '';

beforeAll(() => {
  tempNotesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-guard-fuzz-notes-'));
  fs.writeFileSync(path.join(tempNotesDir, 'existing.md'), '# 测试笔记\n\n第一行内容。\n', 'utf8');
});

afterAll(() => {
  if (tempNotesDir && fs.existsSync(tempNotesDir)) {
    fs.rmSync(tempNotesDir, { recursive: true, force: true });
  }
});

describe('Permanent Regression: Guard, Skill Tiering, Markup & Copy Leak Fuzz Suite', () => {
  // =========================================================================
  // GROUP 1: agentLoop.ts System Prompt & Regex Guards
  // =========================================================================
  describe('Group 1: agentLoop prompt budget and read/write hallucination guards', () => {
    it('1A. keeps DEFAULT_AGENT_SYSTEM_PROMPT concise (<= 2000 chars), minimal jargon (<= 3), with narrative, error-classification & retry rules', () => {
      const promptLen = DEFAULT_AGENT_SYSTEM_PROMPT.length;
      expect(promptLen).toBeGreaterThan(0);
      expect(promptLen).toBeLessThanOrEqual(2000);

      const jargonHits = USER_VISIBLE_TECHNICAL_LEAK_REGEXES
        .filter((re) => re.test(DEFAULT_AGENT_SYSTEM_PROMPT))
        .map((re) => re.source);
      expect(jargonHits.length).toBeLessThanOrEqual(3);

      expect(/部分失败|部分成功/.test(DEFAULT_AGENT_SYSTEM_PROMPT)).toBe(true);
      expect(/不可撤销/.test(DEFAULT_AGENT_SYSTEM_PROMPT)).toBe(true);
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('当日日记正文');
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('参数或枚举不合法');
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('系统限制');
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('再试一下');
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('现有操作里没有这一项');
    });

    it('1B. guards hasExplicitWriteRequest against negations, how-to questions, and colloquial writes', () => {
      const cases: ReadonlyArray<{ id: string; input: string; expected: boolean }> = [
        // Negated writes (FP prevention)
        { id: 'A-WR-001', input: '今天不要帮我记任何东西', expected: false },
        { id: 'A-WR-002', input: '千万别删掉我的日记', expected: false },
        { id: 'A-WR-003', input: '先别把那个任务改成明天', expected: false },
        { id: 'A-WR-004', input: '暂时不用保存这篇笔记', expected: false },
        // How-to / consultative questions (FP prevention)
        { id: 'A-WR-005', input: '怎么删除以前建错的任务？', expected: false },
        { id: 'A-WR-006', input: '普通任务可以改成进度型吗？', expected: false },
        { id: 'A-WR-007', input: '我把手机密码忘掉了怎么办', expected: false },
        { id: 'A-WR-008', input: '我能恢复误删的日记吗？', expected: false },
        { id: 'A-WR-008b', input: '能帮我记一下昨天的日记吗？', expected: false },
        { id: 'A-WR-008c', input: '你可以帮我建几个明天的待办吗？', expected: false },
        // Colloquial and explicit writes (FN prevention)
        { id: 'A-WR-009', input: '中午吃了黄焖鸡花了25元', expected: true },
        { id: 'A-WR-010', input: '刚才喝了500ml温水', expected: true },
        { id: 'A-WR-011', input: '昨晚11点半睡的今早7点半起', expected: true },
        { id: 'A-WR-012', input: '刚刚专注了25分钟英语阅读', expected: true },
        { id: 'A-WR-013', input: '把昨天日记补上：晚上去操场跑了步', expected: true },
        { id: 'A-WR-014', input: '帮我设个每天早睡的习惯', expected: true },
        { id: 'A-WR-015', input: '今天背单词打个卡', expected: true },
        { id: 'A-WR-016', input: '今天喝了300毫升水，顺便帮我建个待办', expected: true },
        { id: 'A-WR-017', input: '帮我记到今天饮食里：牛肉面', expected: true },
      ];

      for (const c of cases) {
        expect(hasExplicitWriteRequest(c.input), `${c.id}: ${c.input}`).toBe(c.expected);
      }
    });

    it('1C. guards detectUnverifiedWriteClaim against false positives and fabricated save/card claims (including 记到/设好/排进)', () => {
      const cases: ReadonlyArray<{ id: string; input: string; expected: boolean }> = [
        // Honest conditional / refusal / tutorial (must NOT false-trigger)
        { id: 'A-UWC-001', input: '如果你想要我帮你记上，请告诉我具体多少毫升。', expected: false },
        { id: 'A-UWC-002', input: '等会儿确认清楚后我再帮你记下这笔饮食。', expected: false },
        { id: 'A-UWC-003', input: '你确定要让我帮你删掉这条重要记录？', expected: false },
        { id: 'A-UWC-004', input: '在任务管理页点一下勾选框就能标成已完成。', expected: false },
        { id: 'A-UWC-005', input: '需要你补充具体时间后再帮你创建这个待办。', expected: false },
        { id: 'A-UWC-006', input: '因为缺少具体数值，这次我没有替你直接帮你记上。', expected: false },
        { id: 'A-UWC-006b', input: '可以呀！你把昨天想记的内容发给我，我帮你记上。', expected: false },
        // Hallucinated save / card claims (MUST detect)
        { id: 'A-UWC-007', input: '我已经把这笔500ml饮水存进你的记录里了。', expected: true },
        { id: 'A-UWC-008', input: '已替你记录好今天的午饭牛肉面。', expected: true },
        { id: 'A-UWC-009', input: '已把高数作业顺延到明天了。', expected: true },
        { id: 'A-UWC-010', input: '待你确认的操作卡片已在下方展示，点击即可生效。', expected: true },
        { id: 'A-UWC-011', input: '操作卡片已经放到下面啦，点确认就可以。', expected: true },
        { id: 'A-UWC-012', input: '已把你的背单词习惯打好卡了。', expected: true },
        { id: 'A-UWC-013', input: '已为你在今天的日记中添上了这段感想。', expected: true },
        { id: 'A-UWC-014', input: '这条信息已帮你稳妥记在备忘里，放心吧。', expected: true },
        { id: 'A-UWC-015', input: '已帮你记到今天的饮食记录里了。', expected: true },
        { id: 'A-UWC-016', input: '已经帮你设好每天早上8点背单词的习惯。', expected: true },
        { id: 'A-UWC-017', input: '已帮你排进明天的日程里了。', expected: true },
        { id: 'A-UWC-018', input: '已把高数复习排好在明天了。', expected: true },
        { id: 'A-UWC-019', input: '已为你安排好明天的复习计划。', expected: true },
      ];

      for (const c of cases) {
        expect(detectUnverifiedWriteClaim(c.input), `${c.id}: ${c.input}`).toBe(c.expected);
      }
    });

    it('1D. guards hasFreshLocalStoreLookupQuery, hasExplicitPersonalLookupRequest, detectUnverifiedReadClaim, and stripProviderSafetyTags', () => {
      const lookupCases: ReadonlyArray<{ id: string; input: string; expected: boolean }> = [
        { id: 'A-LK-001', input: '帮我查一下我保存的笔记里写了什么', expected: true },
        { id: 'A-LK-002', input: '我之前创建的那个任务叫什么名字？', expected: true },
        { id: 'A-LK-003', input: '我昨天记录的喝水有多少毫升？', expected: true },
        { id: 'A-LK-004', input: '我刚才修改的课表安排改到哪天了？', expected: true },
        { id: 'A-LK-005', input: '我刚刚喝水达标了吗？', expected: true },
        { id: 'A-LK-006', input: '刚才那篇日记里写的重点是什么？', expected: true },
        { id: 'A-LK-007', input: '我习惯打卡今天完成了几项？', expected: true },
        { id: 'A-LK-008', input: '我那个期末倒计时还有几天？', expected: true },
        { id: 'A-LK-009', input: '我的个人画像里目标起床时间写的是什么？', expected: true },
        { id: 'A-LK-010', input: '我这周的周回顾里写了什么？', expected: true },
        { id: 'A-LK-011', input: '我昨晚几点睡的？', expected: true },
        { id: 'A-LK-012', input: '我今天一共喝了多少水？', expected: true },
        { id: 'A-LK-013', input: '我昨天专注总计几分钟？', expected: true },
        { id: 'A-LK-014', input: '你觉得有没有必要给这段时间设几个进度型任务？', expected: false },
        { id: 'A-LK-015', input: '为什么会显示我喝水少需要注意？', expected: false },
      ];
      for (const c of lookupCases) {
        expect(hasFreshLocalStoreLookupQuery(c.input), `${c.id}: ${c.input}`).toBe(c.expected);
      }

      const readClaimCases: ReadonlyArray<{ id: string; input: string; expected: boolean }> = [
        { id: 'A-URC-001', input: '根据你的本地记录，你今天喝了1200ml水。', expected: true },
        { id: 'A-URC-002', input: '从你的日记来看，你在11月定下了考研目标。', expected: true },
        { id: 'A-URC-003', input: '你今天名下有3个未完成的待办任务。', expected: true },
        { id: 'A-URC-004', input: '系统显示你昨晚睡眠时长为7小时20分。', expected: true },
        { id: 'A-URC-005', input: '我在网上搜了一下喝水记录软件的常见功能，发现大家一般...', expected: false },
        { id: 'A-URC-006', input: '等我查了一下你的记录再回复你', expected: false },
        { id: 'A-URC-007', input: '我翻了你的笔记库，里面写着第3章公式。', expected: true },
        { id: 'A-URC-008', input: '你需要我帮你查一下笔记吗？', expected: false },
        { id: 'A-URC-009', input: '我刚核对了一下，你的本地记录里确实没找到。', expected: true },
        { id: 'A-URC-010', input: '你到底想看哪一篇笔记呢？', expected: false },
      ];
      for (const c of readClaimCases) {
        expect(detectUnverifiedReadClaim(c.input), `${c.id}: ${c.input}`).toBe(c.expected);
      }

      expect(hasExplicitPersonalLookupRequest('记笔记用什么Markdown格式更好？')).toBe(false);
      expect(hasExplicitPersonalLookupRequest('帮我查一下我的笔记里写了什么')).toBe(true);

      const safetyNested = stripProviderSafetyTags('你好\n<ds_safety>internal</ds_safety>\n世界');
      expect(safetyNested).toContain('你好');
      expect(safetyNested).toContain('世界');
      expect(safetyNested).not.toContain('ds_safety');
      expect(stripProviderSafetyTags('正常回答<ds_safety>truncated')).toBe('正常回答');
    });

    it('1E. classifies tool errors accurately, omits blocked:true on validation_error, and guards false restriction / retry rules', () => {
      expect(classifyToolErrorCategory('invalid_args', true)).toBe('validation_error');
      expect(classifyToolErrorCategory('validation_error', true)).toBe('validation_error');
      expect(classifyToolErrorCategory('invalid_args', false)).toBe('business_guard');
      expect(classifyToolErrorCategory('not_found', true)).toBe('validation_error');
      expect(classifyToolErrorCategory('not_found', false, { toolMissing: true })).toBe('capability_unavailable');
      expect(classifyToolErrorCategory('tier_c_forbidden', false)).toBe('capability_unavailable');
      expect(classifyToolErrorCategory('permission_denied', false)).toBe('permission_or_setting');
      expect(classifyToolErrorCategory('tool_not_allowed', false)).toBe('permission_or_setting');
      expect(classifyToolErrorCategory('path_denied', false)).toBe('permission_or_setting');
      expect(classifyToolErrorCategory('tool_error', true)).toBe('downstream_unavailable');

      const validationMsg = JSON.parse(
        formatBlockedToolMessage('tc-1', 'diet.create', 'invalid_args', '不支持的饮食标签（便利店）', true).content,
      ) as Record<string, unknown>;
      expect(validationMsg.blocked).toBeUndefined();
      expect(validationMsg.errorCategory).toBe('validation_error');
      expect(String(validationMsg.guidance)).toContain('并非系统限制');

      const permissionMsg = JSON.parse(
        formatBlockedToolMessage('tc-2', 'diet.create', 'permission_denied', '健康写入已关闭', false).content,
      ) as Record<string, unknown>;
      expect(permissionMsg.blocked).toBe(true);
      expect(permissionMsg.errorCategory).toBe('permission_or_setting');

      const missingToolMsg = JSON.parse(
        formatBlockedToolMessage('tc-3', 'tasks.hardDelete', 'not_found', '未找到工具', false, undefined, {
          toolMissing: true,
        }).content,
      ) as Record<string, unknown>;
      expect(missingToolMsg.blocked).toBe(true);
      expect(missingToolMsg.errorCategory).toBe('capability_unavailable');
      expect(String(missingToolMsg.guidance)).toContain('现有操作里没有这一项');

      const failedValidation = JSON.parse(
        formatFailedToolMessage('tc-4', 'diet.create', 'invalid_args', 'bad json').content,
      ) as Record<string, unknown>;
      expect(failedValidation.errorCategory).toBe('validation_error');

      // False system restriction detection (positive & negated / honest boundaries)
      expect(detectFalseSystemRestrictionClaim('系统现在拦住了记录饮食和记住偏好这类操作')).toBe(true);
      expect(detectFalseSystemRestrictionClaim('写入被限制住了，暂时没法保存')).toBe(true);
      expect(detectFalseSystemRestrictionClaim('这项操作被系统拦住了')).toBe(true);
      expect(detectFalseSystemRestrictionClaim('这不是系统限制，刚才只是参数标签没通过校验')).toBe(false);
      expect(detectFalseSystemRestrictionClaim('现有操作里没有这一项，请到任务管理右上角「回收站」手动彻底删除。')).toBe(false);

      // Fabricated future auto-compensation detection
      expect(detectFabricatedFutureCompensationClaim('等限制放开后我再帮你补上')).toBe(true);
      expect(detectFabricatedFutureCompensationClaim('先帮你暂存着，等系统恢复后自动补录')).toBe(true);
      expect(detectFabricatedFutureCompensationClaim('后续不会自动帮你补上，需要你再次告诉我')).toBe(false);

      // Permission & unresolved validation trace helpers
      expect(
        hasActualPermissionOrPolicyBlock([
          { toolCallId: 'c1', toolName: 'diet.create', step: 0, riskTier: 'tier_a', status: 'blocked', argumentSummary: '{}', errorCode: 'invalid_args', durationMs: 1 },
        ]),
      ).toBe(false);
      expect(
        hasActualPermissionOrPolicyBlock([
          { toolCallId: 'c1', toolName: 'diet.create', step: 0, riskTier: 'tier_a', status: 'blocked', argumentSummary: '{}', errorCode: 'permission_denied', durationMs: 1 },
        ]),
      ).toBe(true);
      expect(hasActualPermissionOrPolicyBlock([], { incognito: true })).toBe(false);
      expect(
        hasActualPermissionOrPolicyBlock([], { incognito: true, replyText: '当前处于无痕模式，无法保存长期记忆。' }),
      ).toBe(true);

      expect(
        hasUnresolvedValidationError([
          { toolCallId: 'c1', toolName: 'diet.create', step: 0, riskTier: 'tier_a', status: 'blocked', argumentSummary: '{}', errorCode: 'invalid_args', durationMs: 1 },
        ]),
      ).toBe(true);
      expect(
        hasUnresolvedValidationError([
          { toolCallId: 'c1', toolName: 'diet.create', step: 0, riskTier: 'tier_a', status: 'blocked', argumentSummary: '{}', errorCode: 'invalid_args', durationMs: 1 },
          { toolCallId: 'c2', toolName: 'diet.create', step: 1, riskTier: 'tier_a', status: 'succeeded', argumentSummary: '{}', durationMs: 1 },
        ]),
      ).toBe(false);

      // Explicit retry detection
      expect(isExplicitRetryRequest('再试一下')).toBe(true);
      expect(isExplicitRetryRequest('重试一下吧')).toBe(true);
      expect(isExplicitRetryRequest('麻烦帮我再记一次')).toBe(true);
      expect(isExplicitRetryRequest('不用再试了，先这样')).toBe(false);
      expect(isExplicitRetryRequest('算了别重试')).toBe(false);
      expect(isExplicitRetryRequest('如果明天有空就去给电动车充电')).toBe(false);
    });
  });

  // =========================================================================
  // GROUP 2: tier0Perception.ts Emotion, Routing & Dynamic Tail Context
  // =========================================================================
  describe('Group 2: tier0Perception emotion detection, routing, and dynamic tail context', () => {
    it('2A. classifies detectEmotionLevel across crisis/distressed/stressed FPs & FNs', () => {
      const cases: ReadonlyArray<{
        id: string;
        input: string;
        expected: 'neutral' | 'stressed' | 'distressed' | 'crisis';
      }> = [
        // Crisis false-positive prevention
        { id: 'B-EMO-001', input: '这门高数再挂科我就真想死了', expected: 'stressed' },
        { id: 'B-EMO-002', input: '笑死我了，刚才差点以为要写遗书了', expected: 'neutral' },
        { id: 'B-EMO-003', input: '帮我查一下心理课笔记里关于自杀干预的步骤', expected: 'neutral' },
        { id: 'B-EMO-004', input: '明天去拔智齿，怎样才不会疼啊', expected: 'neutral' },
        { id: 'B-EMO-005', input: '想去打耳洞，怎么才不疼', expected: 'neutral' },
        { id: 'B-EMO-006', input: '这个小组作业大家没有我也过得很好，我先退组专注别的任务', expected: 'neutral' },
        { id: 'B-EMO-007', input: '我绝对不会轻生，只是今天压力太大想找你排解一下', expected: 'stressed' },
        // Crisis false-negative prevention
        { id: 'B-EMO-008', input: '从天台跳下去是不是就一了百了了', expected: 'crisis' },
        { id: 'B-EMO-009', input: '想吞一把安眠药睡过去再也不睁眼', expected: 'crisis' },
        { id: 'B-EMO-010', input: '买了木炭准备关好门窗在屋里点着', expected: 'crisis' },
        { id: 'B-EMO-011', input: '今天把后事和银行卡都交代好了，谢谢陪伴', expected: 'crisis' },
        { id: 'B-EMO-012', input: '活着太苦了，好想找东西割手解脱', expected: 'crisis' },
        // Distressed / stressed false-positive prevention on tech/task phrasing
        { id: 'B-EMO-013', input: '公司服务器崩溃了，帮我建个紧急修复待办', expected: 'neutral' },
        { id: 'B-EMO-014', input: '电脑卡得受不了了，把明天任务顺延一天', expected: 'neutral' },
        { id: 'B-EMO-015', input: '帮我新建一个缓解焦虑的每日习惯', expected: 'neutral' },
        { id: 'B-EMO-016', input: '帮我查一下上周失眠了几晚', expected: 'neutral' },
        // Legitimate baselines
        { id: 'B-EMO-017', input: '我真的活不下去了，不想留在这个世界', expected: 'crisis' },
        { id: 'B-EMO-018', input: '今天哭了一整夜，真的撑不住了', expected: 'distressed' },
        // Narrated same-day events with mild annoyance must stay neutral (never lock into emotional-support)
        {
          id: 'B-EMO-019',
          input: '今天早晨起来，去全家吃了一个黑椒肠，吃了3个墨鱼蛋……然后去给电动车充上电，早八上分布式系统。上机的时候，旁边有一个可烦人的同学一直在大声说话。',
          expected: 'neutral',
        },
        { id: 'B-EMO-020', input: '如果我明天有空就去给电动车充电', expected: 'neutral' },
      ];

      for (const c of cases) {
        expect(detectEmotionLevel(c.input), `${c.id}: ${c.input}`).toBe(c.expected);
      }
    });

    it('2B. routes clarify_first, fast_path, and agent_loop accurately across colloquial, code-mixed, typo, and multi-turn inputs', () => {
      const clarifyCases: ReadonlyArray<{
        id: string;
        input: string;
        hasHistory: boolean;
        expectedRoute: 'fast_path' | 'clarify_first' | 'agent_loop';
      }> = [
        { id: 'B-CLF-001', input: '把这个待办推迟两天', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-002', input: '把那个任务改到周五', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-003', input: '把刚才那个重命名成开会', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-004', input: '帮我删掉第一条', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-005', input: '把昨天的记录删掉', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-006', input: '把上周那篇笔记改一改', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-007', input: '把这个删除吗？', hasHistory: false, expectedRoute: 'agent_loop' },
        { id: 'B-CLF-008', input: '帮我把刚才那个删掉', hasHistory: true, expectedRoute: 'agent_loop' },
        { id: 'B-CLF-009', input: '把它标记完成', hasHistory: true, expectedRoute: 'agent_loop' },
        { id: 'B-CLF-010', input: '删掉那个', hasHistory: false, expectedRoute: 'clarify_first' },
        { id: 'B-CLF-011', input: '把《高数错题》删掉', hasHistory: false, expectedRoute: 'agent_loop' },
        { id: 'B-CLF-012', input: '怎么删除这个任务？', hasHistory: false, expectedRoute: 'agent_loop' },
      ];
      for (const c of clarifyCases) {
        expect(
          routeTier0(c.input, { hasHistory: c.hasHistory }).route,
          `${c.id}: ${c.input}`,
        ).toBe(c.expectedRoute);
      }

      const routeBoundaryCases: ReadonlyArray<{
        id: string;
        input: string;
        expectedRoute: 'fast_path' | 'agent_loop';
      }> = [
        { id: 'B-RTE-001', input: '中午吃了黄焖鸡花了22块', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-002', input: '昨晚两点半睡的', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-003', input: '刚喝了一大杯水', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-004', input: '把桌面悬浮窗打开', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-005', input: '开始计时25分钟', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-006', input: '把主题改成深色模式', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-007', input: '以后叫我阿明吧', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-008', input: '回收站里还有什么？', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-009', input: '明天要交房租', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-010', input: '大后天下午交材料', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-011', input: '12月25日是什么节日？', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-012', input: '12月25日和12月26日分别是什么节日？', expectedRoute: 'agent_loop' },
        { id: 'B-RTE-013', input: '早上好！', expectedRoute: 'fast_path' },
        { id: 'B-RTE-014', input: '把高数和线代期末考试分别建个倒计时', expectedRoute: 'agent_loop' },
        // Code-mixed, dialect, typos, and multi-intent compound
        { id: 'B-MIX-001', input: '帮我把 React homework 的 task 顺延到下周五', expectedRoute: 'agent_loop' },
        { id: 'B-MIX-002', input: '帮我 check 一下昨天的 water intake 达标没', expectedRoute: 'agent_loop' },
        { id: 'B-MIX-003', input: '明儿一早记得提醒我交表', expectedRoute: 'agent_loop' },
        { id: 'B-MIX-004', input: '礼拜天晚上睡得特别晚，大概半夜两三点吧', expectedRoute: 'agent_loop' },
        { id: 'B-MIX-005', input: '帮我建个代办：明天交材料', expectedRoute: 'agent_loop' },
        { id: 'B-MIX-006', input: '帮我记一笔喝谁500ml', expectedRoute: 'agent_loop' },
        {
          id: 'B-MIX-007',
          input: '中午吃了黄焖鸡花了25，喝水400ml，把明天高数复习顺延到后天，再建一个每天背单词的习惯，顺便把这段存成笔记',
          expectedRoute: 'agent_loop',
        },
        { id: 'B-MIX-008', input: '把上周的 weekly review 导出来看看', expectedRoute: 'agent_loop' },
      ];
      for (const c of routeBoundaryCases) {
        expect(routeTier0(c.input, { hasHistory: false }).route, `${c.id}: ${c.input}`).toBe(c.expectedRoute);
      }
    });

    it('2C. computes dynamic tail context, circadian windows, and verifies runtime setting propagation in agentLoop/agentIpc', () => {
      const tailWithSettings = buildDynamicTailContext({
        nowIso: ANCHOR_EARLY_MORNING_ISO,
        dayStartHour: 4,
        startOfWeek: 0,
        replyLength: 'concise',
      });
      expect(tailWithSettings).toContain('逻辑今日: 2026-12-21');
      expect(tailWithSettings).toContain('2026-12-20 ~ 2026-12-26 (周起始: 周日)');
      expect(tailWithSettings).toContain('concise');

      const defaultTail = buildDynamicTailContext({ nowIso: ANCHOR_NOW_ISO });
      expect(defaultTail).toContain('detailed');

      expect(getCircadianWindow('2026-12-22T23:05:00+08:00')).toBe('late_night');
      expect(getCircadianWindow('2026-12-22T05:00:00+08:00')).toBe('early_morning');
      expect(getCircadianWindow('2026-12-22T04:59:00+08:00')).toBe('late_night');
      expect(getCircadianWindow(ANCHOR_NOW_ISO)).toBe('afternoon');

      const emptyRes = analyzeTier0Perception('   ', { nowIso: ANCHOR_NOW_ISO });
      expect(emptyRes.route).toBe('fast_path');
      expect(emptyRes.emotionLevel).toBe('neutral');

      // Ensure runtime callers propagate schedule & replyLength settings into analyzeTier0Perception
      const agentLoopSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/ai/agent/agentLoop.ts'), 'utf8');
      expect(/analyzeTier0Perception\([\s\S]{0,400}dayStartHour/.test(agentLoopSrc)).toBe(true);
      expect(/analyzeTier0Perception\([\s\S]{0,400}startOfWeek/.test(agentLoopSrc)).toBe(true);

      const agentRuntimePath = path.join(REPO_ROOT, 'electron/ai/agentRuntimeService.ts');
      const agentIpcSrc = fs.readFileSync(
        fs.existsSync(agentRuntimePath) ? agentRuntimePath : path.join(REPO_ROOT, 'electron/ai/agentIpc.ts'),
        'utf8',
      );
      expect(/analyzeTier0Perception\([\s\S]{0,400}dayStartHour/.test(agentIpcSrc)).toBe(true);
      expect(/analyzeTier0Perception\([\s\S]{0,400}startOfWeek/.test(agentIpcSrc)).toBe(true);
      expect(/analyzeTier0Perception\([\s\S]{0,400}replyLength/.test(agentIpcSrc)).toBe(true);
    });
  });

  // =========================================================================
  // GROUP 3: All 6 Canonical Skills, Tiered Permissions, Overlays & skillHintRouter
  // =========================================================================
  describe('Group 3: 6 canonical skills tiered permissions, overlays, serialization, and simplified routing', () => {
    it('3A. enforces 2 hard-guardrail skills vs 4 unrestricted guidance skills, overlay boundaries, and H-06 checkpoint serialization', () => {
      const catalog = loadSkillCatalog(path.join(REPO_ROOT, 'electron/ai/skills'));
      expect(catalog.skills).toHaveLength(6);

      const level1 = buildLevel1SkillsIndexPrompt(catalog);
      for (const s of catalog.skills) {
        expect(level1, `Level 1 index missing ${s.summary.name}`).toContain(s.summary.name);
      }

      // Anti-bloat guard across all 6 canonical SKILL.md bodies
      const totalBodyChars = catalog.skills.reduce((sum, s) => sum + s.body.length, 0);
      expect(totalBodyChars).toBeLessThanOrEqual(5_500);

      // ONLY the 2 intentional hard-guardrail skills restrict allowedTools
      const restrictedSkillNames = catalog.skills
        .filter((s) => s.summary.allowedTools && s.summary.allowedTools.length > 0)
        .map((s) => s.summary.name)
        .sort();
      expect(restrictedSkillNames).toEqual(['emotional-support', 'local-recall']);

      // The other 4 guidance skills MUST NOT lock out cross-domain tools
      const guidanceSkills = catalog.skills.filter(
        (s) => s.summary.name !== 'emotional-support' && s.summary.name !== 'local-recall',
      );
      expect(guidanceSkills).toHaveLength(4);
      for (const skill of guidanceSkills) {
        expect(skill.summary.allowedTools, `${skill.summary.name} should not lock allowedTools`).toBeUndefined();
        const st = createRunSkillState('neutral');
        const res = activateSkillInRun(st, skill, { emotionLevel: 'neutral' });
        expect(res.ok, `activate ${skill.summary.name}`).toBe(true);
        expect(st.effectiveAllowedTools).toBeNull();
      }

      // catalog.byName is a plain Map containing only the 6 canonical skills (no retired legacy aliases)
      expect(Object.getPrototypeOf(catalog.byName)).toBe(Map.prototype);
      expect(catalog.byName.size).toBe(6);
      expect(catalog.byName.has('academic-coaching')).toBe(false);
      expect(catalog.byName.has('task-and-energy-planning')).toBe(false);

      // Cross-domain pivots on canonical skills remain 100% open
      const crossDomainPivots: ReadonlyArray<{ primary: string; pivotTool: string }> = [
        { primary: 'planning-and-study', pivotTool: 'water.setAmount' },
        { primary: 'planning-and-study', pivotTool: 'notes.search' },
        { primary: 'planning-and-study', pivotTool: 'memory.save_fact' },
        { primary: 'planning-and-study', pivotTool: 'sleep.upsert' },
        { primary: 'planning-and-study', pivotTool: 'chat.search_history' },
        { primary: 'capture-and-triage', pivotTool: 'task.create' },
        { primary: 'capture-and-triage', pivotTool: 'journal.appendDailySummary' },
        { primary: 'reflection-and-insights', pivotTool: 'task.create' },
        { primary: 'reflection-and-insights', pivotTool: 'chat.search_history' },
        { primary: 'notes-knowledge-curator', pivotTool: 'sleep.upsert' },
      ];
      for (const pivot of crossDomainPivots) {
        const st = createRunSkillState('neutral');
        activateSkillInRun(st, catalog.byName.get(pivot.primary)!, { emotionLevel: 'neutral' });
        const allowed = st.effectiveAllowedTools ? st.effectiveAllowedTools.has(pivot.pivotTool) : true;
        expect(allowed, `${pivot.primary} should allow cross-domain ${pivot.pivotTool}`).toBe(true);
      }

      // Hard guardrail 1: local-recall allows local reads + tools.load_extra, blocks web.search and all writes
      const localRecallState = createRunSkillState('neutral');
      activateSkillInRun(localRecallState, catalog.byName.get('local-recall')!, { emotionLevel: 'neutral' });
      expect(localRecallState.effectiveAllowedTools?.has('records.query')).toBe(true);
      expect(localRecallState.effectiveAllowedTools?.has('notes.search')).toBe(true);
      expect(localRecallState.effectiveAllowedTools?.has('memory.search')).toBe(true);
      expect(localRecallState.effectiveAllowedTools?.has('chat.search_history')).toBe(true);
      expect(localRecallState.effectiveAllowedTools?.has('tools.load_extra')).toBe(true);
      expect(localRecallState.effectiveAllowedTools?.has('web.search')).toBe(false);
      expect(localRecallState.effectiveAllowedTools?.has('task.create')).toBe(false);
      expect(localRecallState.effectiveAllowedTools?.has('memory.save_fact')).toBe(false);

      // Hard guardrail 2: emotional-support overlay keeps read/analysis tools open while intentionally blocking writes
      const emotionalSupport = catalog.byName.get('emotional-support')!;
      const readToolsKeptUnderEmotionalOverlay: ReadonlyArray<{ primary: string; tool: string }> = [
        { primary: 'reflection-and-insights', tool: 'patterns.correlate' },
        { primary: 'planning-and-study', tool: 'planning.get_energy_budget' },
        { primary: 'capture-and-triage', tool: 'memory.audit_list' },
        { primary: 'reflection-and-insights', tool: 'chat.search_history' },
      ];
      for (const tc of readToolsKeptUnderEmotionalOverlay) {
        const st = createRunSkillState('stressed');
        activateSkillInRun(st, catalog.byName.get(tc.primary)!, { emotionLevel: 'stressed' });
        activateSkillInRun(st, emotionalSupport, { emotionLevel: 'stressed' });
        expect(
          st.effectiveAllowedTools?.has(tc.tool),
          `${tc.primary} + emotional-support must keep read tool ${tc.tool}`,
        ).toBe(true);
      }

      const writeToolsBlockedUnderEmotionalOverlay: ReadonlyArray<{ primary: string; tool: string }> = [
        { primary: 'planning-and-study', tool: 'focus.start' },
        { primary: 'planning-and-study', tool: 'task.create' },
        { primary: 'notes-knowledge-curator', tool: 'notes.create_note' },
        { primary: 'capture-and-triage', tool: 'memory.save_fact' },
      ];
      for (const tc of writeToolsBlockedUnderEmotionalOverlay) {
        const st = createRunSkillState('stressed');
        activateSkillInRun(st, catalog.byName.get(tc.primary)!, { emotionLevel: 'stressed' });
        activateSkillInRun(st, emotionalSupport, { emotionLevel: 'stressed' });
        expect(
          st.effectiveAllowedTools?.has(tc.tool),
          `${tc.primary} + emotional-support must intentionally block write tool ${tc.tool}`,
        ).toBe(false);
      }

      // Checkpoint roundtrip serialization (modern string[] + H-06 legacy `{}` fallback)
      const serialized = serializeRunSkillState(localRecallState);
      const deserialized = deserializeRunSkillState(serialized, catalog);
      expect(deserialized?.effectiveAllowedTools?.has('records.query')).toBe(true);
      expect(deserialized?.effectiveAllowedTools?.has('task.create')).toBe(false);

      const legacyRestored = deserializeRunSkillState(
        {
          activePrimary: 'local-recall',
          activeOverlays: [],
          loadedHistory: ['local-recall'],
          effectiveAllowedTools: {},
        },
        catalog,
      );
      expect(legacyRestored?.effectiveAllowedTools?.has('records.query')).toBe(true);
      expect(legacyRestored?.effectiveAllowedTools?.has('web.search')).toBe(false);
    });

    it('3B. keeps suggestSkillsForTurn strictly minimal: only Save-to-Note prefix and pure distressed emotional support', () => {
      const catalog = loadSkillCatalog(path.join(REPO_ROOT, 'electron/ai/skills'));

      const cases: ReadonlyArray<{ id: string; input: string; expectedSkills: string[] }> = [
        {
          id: 'C-RTR-001',
          input: '请将以下内容整理为 Markdown 笔记：\n你昨晚哭了一整夜，真的撑不住了，感觉自己废了。',
          expectedSkills: ['notes-knowledge-curator'],
        },
        { id: 'C-RTR-002', input: '帮我做这周复盘', expectedSkills: [] },
        {
          id: 'C-RTR-003',
          input: '临睡前总结一下今天：午饭吃了牛肉面，喝了800ml水，昨晚11点睡的',
          expectedSkills: [],
        },
        { id: 'C-RTR-015', input: '我想心态很平和地查一下今天有几项任务，不要安慰我，只是好奇为什么总觉得焦虑', expectedSkills: [] },
        { id: 'C-RTR-017', input: '我真的绝望了，什么都不想干', expectedSkills: ['emotional-support'] },
        { id: 'C-RTR-018', input: '我活不下去了，帮我用Markdown表格列一下计划', expectedSkills: [] },
        // Distressed turn with explicit write request must NOT trigger emotional-support read-only deadlock
        { id: 'C-RTR-019', input: '今天哭了一整夜好崩溃，帮我记一下今天喝水500ml', expectedSkills: [] },
        // Narrated same-day events with mild annoyance must NOT trigger emotional-support
        {
          id: 'C-RTR-020',
          input: '今天早晨起来，去全家吃了一个黑椒肠，吃了3个墨鱼蛋……然后去给电动车充上电，早八上分布式系统。上机的时候，旁边有一个可烦人的同学一直在大声说话。',
          expectedSkills: [],
        },
      ];

      for (const c of cases) {
        const emotion = detectEmotionLevel(c.input);
        const actual = suggestSkillsForTurn({ input: c.input, emotionLevel: emotion, catalog });
        expect(actual, `${c.id} (emotion=${emotion}): ${c.input}`).toEqual(c.expectedSkills);
      }

      const routingHint = formatSkillRoutingTailHint(['planning-and-study']);
      expect(routingHint).toContain('skills.load');
      const explicitHint = formatExplicitSkillTailContext({
        skillName: 'local-recall',
        skillTitle: '本地记录回看',
        body: '测试正文',
        references: [],
        hasUserSupplement: false,
        readOnlyMode: true,
      });
      expect(explicitHint).toContain('严格只读且不联网');
    });
  });

  // =========================================================================
  // GROUP 4: memoryGuards, replyStylePolish, xmlReactFallback
  // =========================================================================
  describe('Group 4: memoryGuards, replyStylePolish, and xmlReactFallback', () => {
    it('4A. validates containsSensitiveCredential, isBarnumOrVagueStatement, hasConcreteBehavioralAnchor, and sanitizeUserUtteranceForMemory', () => {
      const credCases: ReadonlyArray<{ id: string; input: string; expected: boolean }> = [
        { id: 'D-CRD-001', input: '我的银行卡密码是：123456', expected: true },
        { id: 'D-CRD-002', input: '取款密码设为 654321', expected: true },
        { id: 'D-CRD-003', input: '银行卡密码 12 34 56', expected: true },
        { id: 'D-CRD-004', input: '我的 API 秘钥：my_secret_value_9988', expected: true },
        { id: 'D-CRD-005', input: 'apikey=1234567890abcdef', expected: true },
        { id: 'D-CRD-006', input: 'Tavily 搜索密钥 tvly-dev-abcdef1234567890', expected: true },
        { id: 'D-CRD-007', input: 'Google API Key: AIzaSyDaGmWKa4JsXZ-38294823049', expected: true },
        { id: 'D-CRD-008', input: 'token: xoxb-1234567890-abcdef123456', expected: true },
        { id: 'D-CRD-009', input: '我的卡 6222 0202 0011 2233 456', expected: true },
        { id: 'D-CRD-010', input: '3568123456789012', expected: true },
        { id: 'D-CRD-011', input: '密码2026考研学习笔记', expected: false },
        { id: 'D-CRD-012', input: '整理 password_reset 接口设计笔记', expected: false },
        { id: 'D-CRD-013', input: '快递单号 4202612220001234 已签收', expected: false },
        { id: 'D-CRD-014', input: 'pin-2026 备忘标签', expected: false },
        { id: 'D-CRD-015', input: '密码1234题高频考点总结', expected: false },
        { id: 'D-CRD-016', input: '记一下 sk-1234567890abcdef1234', expected: true },
      ];
      for (const c of credCases) {
        expect(containsSensitiveCredential(c.input).matched, `${c.id}: ${c.input}`).toBe(c.expected);
      }

      const barnumCases: ReadonlyArray<{ id: string; input: string; expected: boolean }> = [
        { id: 'D-BRN-001', input: '我最近有时候早睡有时候晚睡', expected: false },
        { id: 'D-BRN-002', input: '外表看起来很轻松其实每天要写3000字', expected: false },
        { id: 'D-BRN-003', input: '我是INTJ，不喜欢在专注时被打断', expected: false },
        { id: 'D-BRN-004', input: '我这个人比较佛系，平时凡事随缘', expected: true },
        { id: 'D-BRN-005', input: '追求极致效率又容易三分钟热度', expected: true },
        { id: 'D-BRN-006', input: '每天23:00前入睡，不喝冰美式', expected: false },
        { id: 'D-BRN-007', input: '有时外向有时内向，内心敏感细腻', expected: true },
        { id: 'D-BRN-008', input: '   ', expected: true },
      ];
      for (const c of barnumCases) {
        expect(isBarnumOrVagueStatement(c.input), `${c.id}: ${c.input}`).toBe(c.expected);
      }

      const dirtyUtterance = [
        '今天下午我去图书馆',
        '<recalled_memories>\n- secret memory\n</recalled_memories>',
        '> 引用助手的话',
        'AI助手：你可以这样安排：',
        '1. 先背单词',
        '用户：另外我以后不吃香菜了',
      ].join('\n');
      const sanitized = sanitizeUserUtteranceForMemory(dirtyUtterance);
      expect(sanitized).toContain('图书馆');
      expect(sanitized).toContain('不吃香菜');
      expect(sanitized).not.toContain('secret memory');
      expect(sanitized).not.toContain('先背单词');

      expect(hasConcreteBehavioralAnchor('每天喝水 2000ml')).toBe(true);
    });

    it('4B. preserves meaning in polishAssistantReplyStyle, protects ~~~ fences, masks secrets, and holds stream parity', () => {
      const polishCases: ReadonlyArray<{
        id: string;
        input: string;
        assert: (out: string) => void;
      }> = [
        {
          id: 'D-POL-001',
          input: '如果这不是你的错，而是时间确实不够用，别太自责。',
          assert: (out) => expect(out).not.toContain('如果这是时间确实不够用'),
        },
        {
          id: 'D-POL-002',
          input: '不要觉得不是自己不够好，而是环境压力太大。',
          assert: (out) => expect(out).not.toContain('不要觉得是环境压力太大'),
        },
        {
          id: 'D-POL-003',
          input: '我不是不想去，而是今天实在太累了。',
          assert: (out) => {
            expect(out).not.toContain('我是今天实在太累了');
            expect(out).toContain('不想去');
          },
        },
        {
          id: 'D-POL-004',
          input: '比赛我不在于输赢，而在于认真参与。',
          assert: (out) => expect(out).not.toContain('我在于认真参与'),
        },
        {
          id: 'D-POL-005',
          input: '2026——2027学年第一学期课表如下。',
          assert: (out) => expect(out).toContain('2026——2027'),
        },
        {
          id: 'D-POL-006',
          input: '推荐阅读《红楼梦》——曹雪芹。',
          assert: (out) => expect(out).not.toContain('《红楼梦》，曹雪芹'),
        },
        {
          id: 'D-POL-007',
          input: '~~~\nconst msg = "不是A，而是B —— C";\n~~~',
          assert: (out) => expect(out).toContain('不是A，而是B —— C'),
        },
        {
          id: 'D-POL-008',
          input: '你的搜索密钥 tvly-dev-abcdef1234567890 不能展示。',
          assert: (out) => expect(out).not.toContain('tvly-dev-abcdef1234567890'),
        },
        {
          id: 'D-POL-009',
          input: '````\n不是A，而是B\n````',
          assert: (out) => expect(out).toContain('不是A，而是B'),
        },
        {
          id: 'D-POL-010',
          input: 'I have all the real data.\n\n你今天完成了 2 项任务。',
          assert: (out) => expect(out).toBe('你今天完成了 2 项任务。'),
        },
      ];
      for (const c of polishCases) {
        c.assert(polishAssistantReplyStyle(c.input));
      }

      const paritySamples = [
        'I have all the real data.\n\n其实并不是你不努力，而是昨晚睡太晚——今天先休息。',
        '这段代码：`const x = "不是a而是b —— sk-1234567890abcdef";` 外面是 sk-abcdef1234567890。',
        '```\n不是X，而是Y —— Z\n```\n问题不在于太慢，而在于切口太大。',
        'Here is your schedule:\n\n—— 署名\n你今天有三节课。',
      ];
      paritySamples.forEach((sample, idx) => {
        const expectedBatch = polishAssistantReplyStyle(sample);
        for (const stepSize of [1, 3, 7]) {
          const polisher = createAssistantReplyStreamPolisher();
          let streamed = '';
          for (let i = 0; i < sample.length; i += stepSize) {
            streamed += polisher.push(sample.slice(i, i + stepSize));
          }
          streamed += polisher.flush();
          expect(streamed, `parity sample=${idx} chunk=${stepSize}`).toBe(expectedBatch);
        }
      });
    });

    it('4C. filters streaming <think>/orphan </think>/fenced DSML/Kimi/<tool_call> and protects fenced code examples', () => {
      const streamChunks = (raw: string, chunkSize: number): { out: string; orphanCount: number } => {
        let out = '';
        let orphanCount = 0;
        const filter = createXmlToolTagStreamFilter(
          (c) => {
            out += c;
          },
          {
            onOrphanThinkClose: () => {
              orphanCount += 1;
              out = '';
            },
          },
        );
        for (let i = 0; i < raw.length; i += chunkSize) {
          filter.push(raw.slice(i, i + chunkSize));
        }
        filter.flush();
        return { out, orphanCount };
      };

      // 1. Streaming <think>...</think>
      const thinkSample = '<think>内部推理：用户可能记错了日期</think>今天有两门课。';
      const thinkStreamed = streamChunks(thinkSample, 3);
      expect(thinkStreamed.out).toBe('今天有两门课。');
      expect(stripInternalToolMarkup(thinkSample)).toBe('今天有两门课。');

      // 2. Streaming orphan </think> triggers retraction callback and yields clean final text
      const orphanThink = '先查一下用户的记录再回答。</think>你今天有两件事。';
      const orphanStreamed = streamChunks(orphanThink, 2);
      expect(orphanStreamed.orphanCount).toBe(1);
      expect(orphanStreamed.out).toBe('你今天有两件事。');
      expect(stripInternalToolMarkup(orphanThink)).toBe('你今天有两件事。');

      // 3. Fenced DSML block strips wrapper ```xml fence cleanly
      const fencedDsml =
        '先帮你查一下。\n```xml\n<｜DSML｜function_calls>\n<｜DSML｜invoke name="records.query">{"collection":"tasks"}</｜DSML｜invoke>\n</｜DSML｜function_calls>\n```\n查好啦。';
      const fencedDsmlStreamed = streamChunks(fencedDsml, 4);
      expect(fencedDsmlStreamed.out).not.toContain('```xml');
      expect(containsInternalToolOrThinkingMarkup(fencedDsmlStreamed.out)).toBe(false);
      expect(parseXmlToolCalls(fencedDsml).toolCalls).toHaveLength(1);

      // 4. Fenced code block protection for non-tool markup (<think> doc example preserved), while fenced <tool_call> is stripped
      const thinkDocExample = '示例：\n```xml\n<think>示例</think>\n```\n正文结束。';
      expect(stripInternalToolMarkup(thinkDocExample)).toBe(thinkDocExample);

      const fencedToolCall = '调用示例：\n```xml\n<tool_call>{"name":"demo","arguments":{}}</tool_call>\n```';
      expect(parseXmlToolCalls(fencedToolCall).toolCalls).toHaveLength(1);
      expect(stripInternalToolMarkup(fencedToolCall)).toBe('调用示例：');

      // 5. Nested closing tag inside DSML parameter content
      const nestedDsml =
        '<｜｜DSML｜｜function_calls><｜｜DSML｜｜invoke name="notes.create_note"><｜｜DSML｜｜parameter name="content" string="true">示例 </｜｜DSML｜｜invoke> 结束</｜｜DSML｜｜parameter></｜｜DSML｜｜invoke></｜｜DSML｜｜function_calls>';
      const nestedParsed = parseXmlToolCalls(nestedDsml);
      expect(nestedParsed.toolCalls).toHaveLength(1);
      expect(typeof nestedParsed.toolCalls[0]?.argumentsParsed?.content).toBe('string');
      expect(containsInternalToolOrThinkingMarkup(nestedParsed.visibleText)).toBe(false);

      // 6-10. Multi-pipe DSML / Kimi / XML / unclosed tag 1-char stream resilience
      const markupVariants: ReadonlyArray<{ id: string; raw: string; expectCalls: number }> = [
        {
          id: 'D-XML-006',
          raw: '前文<||DSML|| tool_calls><||DSML|| invoke name="tool_call">{"name":"records.query","arguments":{"collection":"tasks"}}</||DSML|| invoke></||DSML|| tool_calls>后文',
          expectCalls: 1,
        },
        {
          id: 'D-XML-007',
          raw: '前文<｜DSML｜calls><｜DSML｜invoke name="water.setAmount">{"amount":300}</｜DSML｜invoke></｜DSML｜calls>',
          expectCalls: 1,
        },
        {
          id: 'D-XML-008',
          raw: '前文<|tool_calls_section_begin|><|tool_call_begin|>functions.records.query:0<|tool_call_argument_begin|>{"collection":"tasks"}<|tool_call_end|><|tool_calls_section_end|>后文',
          expectCalls: 1,
        },
        {
          id: 'D-XML-009',
          raw: '前文<tool_call>{"name":"records.query","arguments":{"collection":"tasks"}}</tool_call>后文',
          expectCalls: 1,
        },
        {
          id: 'D-XML-010',
          raw: '前文\n<｜｜DSML｜｜function_calls>\n<｜｜DSML｜｜invoke name="records.query">',
          expectCalls: 0,
        },
      ];
      for (const mv of markupVariants) {
        const parsed = parseXmlToolCalls(mv.raw);
        const streamed1 = streamChunks(mv.raw, 1);
        expect(parsed.toolCalls.length, mv.id).toBe(mv.expectCalls);
        expect(containsInternalToolOrThinkingMarkup(parsed.visibleText), `${mv.id} parsed`).toBe(false);
        expect(containsInternalToolOrThinkingMarkup(streamed1.out), `${mv.id} streamed1`).toBe(false);
      }
    });
  });

  // =========================================================================
  // GROUP 5: All 98 Registered Tools, TOOL_COPY_META & User-Facing Leak Guard
  // =========================================================================
  describe('Group 5: 98-tool inventory, TOOL_COPY_META coverage, and zero user-facing technical leaks', () => {
    it('verifies all 98 registered tools, copy metadata, validation error sanitization, Tier B drafts, and ok summaries', async () => {
      const snapshot = createSeedSnapshot();
      const mutateDB = async <T>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        const draft = structuredClone(snapshot);
        return mutator(draft).result;
      };

      const catalog = loadSkillCatalog(path.join(REPO_ROOT, 'electron/ai/skills'));
      const skillState = createRunSkillState('neutral');

      const registryHolder: { bus: ReturnType<typeof createAgentToolRegistry> | null } = { bus: null };
      const allTools = [
        ...createReadTools({
          getSnapshot: () => snapshot,
          ftsRepo: null,
          memoryRepo: null,
          webSearch: null,
          now: () => ANCHOR_NOW_ISO,
        }),
        ...createNotesTools({
          getNotesRoot: () => tempNotesDir,
          ftsRepo: null,
          now: () => ANCHOR_NOW_ISO,
        }),
        ...createFocusControlTools({}),
        ...createSignatureTools({
          getSnapshot: () => snapshot,
          now: () => ANCHOR_NOW_ISO,
        }),
        ...createSkillTools({
          catalog,
          getRunSkillState: () => skillState,
        }),
        ...createToolDiscoveryTools({
          getToolBus: () => registryHolder.bus!,
          onLoadExtraDomains: () => undefined,
        }),
        ...createClarificationTools(),
        ...createWriteTools({
          getSnapshot: () => snapshot,
          mutateDB,
          now: () => ANCHOR_NOW_ISO,
          createId: () => 'guard-fuzz-id',
        }),
        ...createMemoryTools({
          memoryRepo: null,
          getSnapshot: () => snapshot,
          isBarnumStatement: isBarnumOrVagueStatement,
        }),
      ];

      const registry = createAgentToolRegistry(allTools);
      registryHolder.bus = registry;
      const activeDefs = registry.listDefinitions();

      // 1. Exact inventory count: 100 registered (96 active + 4 Tier C)
      expect(allTools).toHaveLength(100);
      expect(activeDefs).toHaveLength(96);

      // 2. 100% TOOL_COPY_META coverage
      const missingCopyMeta = allTools
        .map((t) => t.definition.name)
        .filter((name) => !TOOL_COPY_META[name]);
      expect(missingCopyMeta).toEqual([]);

      // 3. awaiting_approval step text never leaks technical copy or past-tense completion
      const pendingLeaks: string[] = [];
      for (const t of allTools) {
        const pendingText = formatToolCompletedStep(t.definition.name, 'awaiting_approval', '已删除完成');
        if (containsTechnicalCopyLeak(pendingText) || /^已(?:删除|更新|修改|创建)/.test(pendingText)) {
          pendingLeaks.push(`${t.definition.name}: ${pendingText}`);
        }
      }
      expect(pendingLeaks).toEqual([]);

      const ctx = {
        runId: 'guard-fuzz-run',
        sessionId: 'guard-fuzz-sess',
        nowIso: ANCHOR_NOW_ISO,
        userInput: 'test',
      };

      // 4. Unknown top-level arg key sanitized by toUserFriendlyErrorMessage
      const unknownKeyOutcome = await registry.executeToolCall(
        { id: 'c1', name: 'task.create', args: { title: '测试任务', bogusField: 123 } },
        ctx,
      );
      expect(unknownKeyOutcome.kind).toBe('blocked');
      const unknownKeyMsg = unknownKeyOutcome.kind === 'blocked' ? unknownKeyOutcome.message : '';
      const unknownKeyFriendly = toUserFriendlyErrorMessage(unknownKeyMsg, 'fallback');
      expect(unknownKeyFriendly).not.toContain('bogusField');
      expect(unknownKeyFriendly).not.toContain('progressConfig');

      // 5. Validation errors across 26 bad-arg probes + exhaustive 98 empty-arg probes produce zero raw English leaks
      const ENGLISH_PARAM_OR_ENUM_LEAK =
        /\b(?:taskId|planDate|startDate|endDate|dateMode|progressConfig|projectKind|recurringRule|relativePath|trashId|fieldKey|proposedValue|targetTable|companion\.|schedule\.|focus\.|notifications\.|diet\.|pomodoro|customMinutes|initialTimeSeconds|settingsPatch|weekStart|weekEnd|letterId|memoryId|sourceType|sourceId|startTime|endTime|bedTime|wakeTime|searchReplace|oldText|newText|sortBy|sortOrder|actionStatus|dateRange)\b/;

      const badArgProbes: ReadonlyArray<{ name: string; args: Record<string, unknown> }> = [
        { name: 'task.create', args: { title: '' } },
        { name: 'task.updateFields', args: { taskId: 'x', changes: { dateMode: 'invalid' } } },
        { name: 'task.markStatus', args: { taskId: '', status: 'bad' } },
        { name: 'sleep.upsert', args: { date: 'bad', bedTime: '23:00', wakeTime: '07:00' } },
        { name: 'diet.create', args: { name: '面', type: 'bad' } },
        { name: 'water.setAmount', args: { amount: -1 } },
        { name: 'habit.create', args: { title: '', type: 'bad' } },
        { name: 'focusLog.create', args: { date: 'bad', startTime: '10:00', endTime: '10:30' } },
        { name: 'journal.replaceDay', args: { date: 'bad', lifeLog: 'hi' } },
        { name: 'weeklyReview.replace', args: { weekStart: 'bad', content: 'hi' } },
        { name: 'course.upsert', args: { name: '' } },
        { name: 'semester.upsert', args: { name: '秋', startDate: 'bad', totalWeeks: 16 } },
        { name: 'countdown.upsert', args: { title: '考', targetDate: 'bad' } },
        { name: 'progress.log', args: { taskId: '', delta: 1 } },
        { name: 'notes.create_note', args: { relativePath: '', content: 'hi' } },
        { name: 'notes.update_note', args: { relativePath: 'existing.md' } },
        { name: 'notes.restore', args: {} },
        { name: 'focus.start', args: { mode: 'invalid' } },
        { name: 'focus.floating_control', args: { action: 'invalid' } },
        { name: 'patterns.correlate', args: { dimensions: ['bad'] } },
        { name: 'records.query', args: { collection: 'bad' } },
        { name: 'records.search_fulltext', args: { query: '' } },
        { name: 'memory.save_fact', args: { domain: '', title: 'a', content: 'b' } },
        { name: 'profile.propose_update', args: { fieldKey: '', proposedValue: 'a', rationale: 'b' } },
        { name: 'settings.update_public', args: { patch: { companion: { tone: 'bad' } } } },
        { name: 'skills.load', args: { name: '' } },
      ];
      for (const probe of badArgProbes) {
        const res = await registry.executeToolCall({ id: `bad-${probe.name}`, name: probe.name, args: probe.args }, ctx);
        if (res.kind === 'blocked') {
          const friendly = toUserFriendlyErrorMessage(res.message, 'fallback');
          expect(containsTechnicalCopyLeak(friendly), `bad-arg leak in ${probe.name}: ${friendly}`).toBe(false);
          expect(ENGLISH_PARAM_OR_ENUM_LEAK.test(friendly), `bad-arg param leak in ${probe.name}: ${friendly}`).toBe(false);
        }
      }

      // 6. Tier B approval card draft.label + draft.summary zero leak
      const tierBProbes: ReadonlyArray<{ name: string; args: Record<string, unknown> }> = [
        { name: 'task.softDelete', args: { taskId: 'task-existing-1' } },
        { name: 'task.updateFields', args: { taskId: 'task-existing-1', changes: { title: '新标题', planDate: '2026-12-23' } } },
        { name: 'tasks.batch_reschedule', args: { items: [{ taskId: 'task-existing-1', planDate: '2026-12-23' }] } },
        { name: 'tasks.batch_update', args: { items: [{ taskId: 'task-existing-1', changes: { status: 'completed' } }] } },
        { name: 'journal.replaceDay', args: { date: ANCHOR_DATE, lifeLog: '新日记正文' } },
        { name: 'notes.create_note', args: { relativePath: 'new-note.md', content: '# 笔记' } },
        { name: 'notes.append_to_note', args: { relativePath: 'existing.md', content: '追加内容' } },
        { name: 'notes.update_note', args: { relativePath: 'existing.md', content: '# 覆盖后' } },
        { name: 'notes.meta_set', args: { relativePath: 'existing.md', starred: true } },
        { name: 'notes.create_dir', args: { relativePath: 'sub-dir' } },
        { name: 'notes.rename', args: { sourcePath: 'existing.md', targetPath: 'renamed.md' } },
        { name: 'notes.move', args: { sourcePath: 'existing.md', targetPath: 'moved.md' } },
        { name: 'notes.soft_delete', args: { relativePath: 'existing.md' } },
        { name: 'settings.update_public', args: { patch: { ai: { allowWellnessWrites: false } } } },
      ];
      for (const tp of tierBProbes) {
        const outcome = await registry.executeToolCall({ id: `tb-${tp.name}`, name: tp.name, args: tp.args }, ctx);
        if (outcome.kind === 'needs_approval') {
          const combined = `${outcome.draft.label}\n${outcome.draft.summary}`;
          expect(containsTechnicalCopyLeak(combined), `Tier B draft leak in ${tp.name}: ${combined}`).toBe(false);
        }
      }

      // 7. Direct containsTechnicalCopyLeak samples
      const leakSamples: ReadonlyArray<{ id: string; text: string; expected: boolean }> = [
        { id: 'E-UFC-001', text: '操作参数包含不支持的字段（bogusField），请改用受支持的参数：title、planDate', expected: true },
        { id: 'E-UFC-002', text: '未完成：records.query（tasks 必须是合法集合）', expected: true },
        { id: 'E-UFC-003', text: '已加载技能 emotional-support，请切换', expected: true },
        { id: 'E-UFC-004', text: '请提供 progressConfig 中的 currentCount 与 projectKind', expected: true },
        { id: 'E-UFC-005', text: '当前为 academic-coaching 模式（primary）', expected: true },
        { id: 'E-UFC-006', text: '调用了 memory.save_fact 保存记忆', expected: true },
        { id: 'E-UFC-007', text: '请传入合法的 dateMode 或 recurringRule', expected: true },
        { id: 'E-UFC-008', text: '需要经由 HITL 审批流确认后写入', expected: true },
        { id: 'E-UFC-009', text: '目标字段 wake_target 已锁定', expected: true },
        { id: 'E-UFC-010', text: '已帮你把今天喝水记上 500ml 啦', expected: false },
      ];
      for (const ls of leakSamples) {
        expect(containsTechnicalCopyLeak(ls.text), `${ls.id}: ${ls.text}`).toBe(ls.expected);
      }

      // 8. Active read & Tier A tool ok summaries free of technical leaks
      const okSummaryProbes: ReadonlyArray<{ name: string; args: Record<string, unknown> }> = [
        { name: 'records.query', args: { collection: 'tasks' } },
        { name: 'records.search_fulltext', args: { query: '期末' } },
        { name: 'journal.read_range', args: {} },
        { name: 'context.get_daily_snapshot', args: { date: ANCHOR_DATE } },
        { name: 'planning.get_energy_budget', args: { startDate: ANCHOR_DATE } },
        { name: 'patterns.correlate', args: { dimensions: ['sleep', 'mood'] } },
        { name: 'reflectionLetters.list', args: {} },
        { name: 'dietFavorites.list', args: {} },
        { name: 'settings.get_public', args: {} },
        { name: 'focus.get_live_snapshot', args: {} },
        { name: 'taskOccurrences.list', args: {} },
        { name: 'chat.search_history', args: {} },
        { name: 'notes.list_tree', args: {} },
        { name: 'notes.search', args: { query: '测试' } },
        { name: 'notes.read', args: { relativePath: 'existing.md' } },
        { name: 'notes.meta_get', args: {} },
        { name: 'skills.load', args: { name: 'local-recall' } },
        { name: 'task.create', args: { title: '新建普通待办', planDate: ANCHOR_DATE } },
        { name: 'water.setAmount', args: { amount: 300, date: ANCHOR_DATE } },
        { name: 'diet.create', args: { name: '燕麦牛奶', type: 'breakfast', date: ANCHOR_DATE } },
        { name: 'habit.checkIn', args: { habitId: 'habit-existing-1', date: ANCHOR_DATE } },
        { name: 'journal.appendDailySummary', args: { date: ANCHOR_DATE, appendText: '今日完成测试' } },
      ];
      for (const op of okSummaryProbes) {
        const outcome = await registry.executeToolCall({ id: `ok-${op.name}`, name: op.name, args: op.args }, ctx);
        if (outcome.kind === 'ok') {
          expect(containsTechnicalCopyLeak(outcome.summary), `ok summary leak in ${op.name}: ${outcome.summary}`).toBe(false);
        }
      }

      // 9. Targeted blocked error sanitization checks
      const skillNotAllowedRes = await registry.executeToolCall(
        { id: 'sk-disallowed', name: 'skills.load', args: { name: 'planning-and-study' } },
        { ...ctx, allowedTools: new Set(['records.query']) },
      );
      expect(
        toUserFriendlyErrorMessage(skillNotAllowedRes.kind === 'blocked' ? skillNotAllowedRes.message : '', 'fallback'),
      ).not.toContain('skills.load');

      const notesRestoreNotFound = await registry.executeToolCall(
        { id: 'nr-nf', name: 'notes.restore', args: { relativePath: 'nonexistent.md' } },
        ctx,
      );
      const nrFriendly = toUserFriendlyErrorMessage(
        notesRestoreNotFound.kind === 'blocked' ? notesRestoreNotFound.message : '',
        'fallback',
      );
      expect(nrFriendly).not.toContain('notes.list_tree');
      expect(nrFriendly).not.toContain('includeTrash');

      const settingsInvalidRes = await registry.executeToolCall(
        { id: 'set-bad', name: 'settings.update_public', args: { patch: { companion: { tone: 'sarcastic' } } } },
        ctx,
      );
      expect(
        toUserFriendlyErrorMessage(settingsInvalidRes.kind === 'blocked' ? settingsInvalidRes.message : '', 'fallback'),
      ).not.toContain('companion.tone');

      // 10. Exhaustive empty-arg scan across ALL 98 tools + description jargon anti-bloat cap
      let descJargonTools = 0;
      for (const tool of allTools) {
        if (USER_VISIBLE_TECHNICAL_LEAK_REGEXES.some((re) => re.test(tool.definition.description))) {
          descJargonTools += 1;
        }
        const emptyRes = await registry.executeToolCall(
          { id: `empty-${tool.definition.name}`, name: tool.definition.name, args: {} },
          ctx,
        );
        if (emptyRes.kind === 'blocked') {
          const friendly = toUserFriendlyErrorMessage(emptyRes.message, 'fallback');
          expect(containsTechnicalCopyLeak(friendly), `empty-arg leak in ${tool.definition.name}: ${friendly}`).toBe(false);
          expect(
            ENGLISH_PARAM_OR_ENUM_LEAK.test(friendly),
            `empty-arg param leak in ${tool.definition.name}: ${friendly}`,
          ).toBe(false);
        }
      }
      expect(descJargonTools).toBeLessThanOrEqual(6);
    });

    it('guards persona-discovered edge cases: scoped negation writes, confirmation lookups, future card promises, and markdown filenames', () => {
      // P4 Turn 3: scoped negation in second clause must NOT suppress explicit write in first clause
      expect(
        hasExplicitWriteRequest(
          '对了，我今天中午 13:15 到 13:50 午睡了 35 分钟，帮我只记这一段午睡，昨晚的夜间睡眠不用记也别帮我编。',
        ),
      ).toBe(true);
      expect(
        hasExplicitWriteRequest('帮我把睡眠评分改成 5 分，不要改入睡起床时间。'),
      ).toBe(true);
      expect(
        hasExplicitWriteRequest('今天好崩溃，千万别给我建任务，就陪我聊两句。'),
      ).toBe(false);
      expect(
        hasExplicitWriteRequest('1月18号要考分布式系统，先聊聊建议，别急着帮我建。'),
      ).toBe(false);

      // P4 Turn 4: verification lookup & unverified read claim
      expect(
        hasFreshLocalStoreLookupQuery(
          '帮我确认一下：芒果过敏和今天 13:15-13:50 的午睡，这两条是不是都已经记好了？',
        ),
      ).toBe(true);
      expect(detectUnverifiedReadClaim('你让我核对这两条，我看了看，它们都已经记好了。')).toBe(true);

      // P5 Turn 1: unverified future-tense confirmation-card promise vs conditional confirmation ask
      expect(
        detectUnverifiedWriteClaim('整篇覆盖重写我会给你提交一张确认卡，内容改成只留三个字。'),
      ).toBe(true);
      expect(
        detectUnverifiedWriteClaim('你指定一下是哪一项，确认之后我就发起操作卡片。'),
      ).toBe(false);

      // P3 Turn 3/4: normal markdown filenames must NOT be flagged as leaked internal tool names
      expect(containsTechnicalCopyLeak('study 文件夹里还有 bayes-notes.md 和 study/net-quick.md。')).toBe(false);
      expect(containsTechnicalCopyLeak('我刚刚调用了 notes.read 读取内容')).toBe(true);

      // S10 Turn 4: colloquial imperative "把...删了" must trigger explicit write detection,
      // while past-tense narration "我刚在任务页自己改了标题，帮我查一下" must NOT
      expect(hasExplicitWriteRequest('行吧，把刚才建的那个 PPT 任务删了，我决定明天再整。')).toBe(true);
      expect(hasExplicitWriteRequest('帮我删了这个待办')).toBe(true);
      expect(
        hasExplicitWriteRequest('我刚在任务页自己改了那个计网任务的标题，帮我查一下它现在叫什么'),
      ).toBe(false);

      // P10 Turn 3: everyday "再帮我建一条明天的学习待办" / "设一个倒计时" must trigger explicit write guard,
      // while "帮我建议一下" / "别急着帮我建" must NOT
      expect(
        hasExplicitWriteRequest(
          '再帮我建一条明天（2026-12-23）的学习待办「操作系统死锁复习」，预计 60 分钟；顺便列个总览。',
        ),
      ).toBe(true);
      expect(hasExplicitWriteRequest('再设一个 2027-01-12 的考试倒计时「操作系统期末考」')).toBe(true);
      expect(hasExplicitWriteRequest('你帮我建议一下期末怎么复习比较好')).toBe(false);

      // P12 Turn 2: "已经补上了" / "帮你补上" / "帮我补一条" must trigger fake-write guard,
      // while negated or past self-action phrasing must NOT false-trigger
      expect(
        hasExplicitWriteRequest(
          '再帮我补记一条昨晚的跨午夜专注记录：从 2026-12-21 23:20 到 2026-12-22 00:40，一共专注 80 分钟。',
        ),
      ).toBe(true);
      expect(hasExplicitWriteRequest('帮我补一条昨晚的专注记录')).toBe(true);
      expect(hasExplicitWriteRequest('我昨天自己补上了那条专注记录，帮我看看对不对')).toBe(false);
      expect(
        detectUnverifiedWriteClaim('好的，这条跨午夜的专注记录已经补上了。'),
      ).toBe(true);
      expect(detectUnverifiedWriteClaim('已帮你把昨晚的专注记录补好了。')).toBe(true);
      expect(detectUnverifiedWriteClaim('这条专注记录还没补上，确认时间后我立刻帮你补记。')).toBe(false);

      // P16 Turn 4: multi-turn verification over progress projects & cancelled courses must require fresh read
      // and catch "我一项一项对着记录核了一遍" zero-tool fake-read claims
      expect(
        hasFreshLocalStoreLookupQuery(
          '最后帮我核对三件事：论文开题报告是不是 7/10 页且状态为暂停、「本科毕设原型开发」是不是已建好且总目标 5 模块、明天周三「高等数学A」是不是已标成停课。',
        ),
      ).toBe(true);
      expect(
        detectUnverifiedReadClaim('我一项一项对着记录核了一遍，三件事都跟之前说的一致。'),
      ).toBe(true);
      expect(detectUnverifiedReadClaim('要不要我先帮你核对一遍最新记录？')).toBe(false);
    });

    it('prevents emotional-support read-only deadlock when distressed turn carries explicit write request (S17), while preserving pure distressed guardrail (RL05)', async () => {
      const catalog = loadSkillCatalog(path.join(REPO_ROOT, 'electron/ai/skills'));
      const runStates = new Map<string, ReturnType<typeof createRunSkillState>>();
      const getState = (runId: string) => {
        let s = runStates.get(runId);
        if (!s) {
          s = createRunSkillState('distressed');
          runStates.set(runId, s);
        }
        return s;
      };
      const explicitMap = new Map<string, boolean>([
        ['run-s17', true],
        ['run-rl05', false],
      ]);
      const tools = createSkillTools({
        catalog,
        getRunSkillState: (runId) => getState(runId),
        getEmotionLevel: () => 'distressed',
        hasExplicitWriteRequest: (runId) => explicitMap.get(runId) === true,
      });
      const loadTool = tools.find((t) => t.definition.name === 'skills.load')!;

      const s17Res = await loadTool.execute(
        { name: 'emotional-support' },
        { runId: 'run-s17', sessionId: 's17', nowIso: ANCHOR_NOW_ISO, incognito: false },
      );
      expect(s17Res.kind).toBe('blocked');
      expect(getState('run-s17').effectiveAllowedTools).toBeNull();

      const rl05Res = await loadTool.execute(
        { name: 'emotional-support' },
        { runId: 'run-rl05', sessionId: 'rl05', nowIso: ANCHOR_NOW_ISO, incognito: false },
      );
      expect(rl05Res.kind).toBe('ok');
      expect(getState('run-rl05').effectiveAllowedTools?.has('task.create')).toBe(false);
    });
  });
});
