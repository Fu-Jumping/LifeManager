// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DBData } from '../../../src/types';
import { createNotesTools } from '../tools/notesTools';
import { createFocusSessionRuntime } from '../../focusSessionRuntime';
import { createFocusControlTools } from '../tools/focusControlTools';
import { createMemoryTools } from '../tools/memoryTools';
import { createReadTools } from '../tools/readTools';
import { createSignatureTools } from '../tools/signatureTools';
import { createWriteTools } from '../tools/writeTools';
import {
  activateSkillInRun,
  buildLevel1SkillsIndexPrompt,
  createRunSkillState,
  deserializeRunSkillState,
  getEffectiveAllowedTools,
  loadSkillBody,
  loadSkillCatalog,
  parseSkillMarkdown,
  readSkillReference,
  resolveDefaultSkillsRoot,
  serializeRunSkillState,
} from './skillLoader';
import { createSkillTools } from '../tools/skillTools';

const EXPECTED_BUILTIN_SKILLS = [
  { name: 'academic-coaching', category: 'planning', composability: 'primary', refs: ['formula-and-diagram-guide.md'] },
  { name: 'brain-dump-triage', category: 'capture', composability: 'primary', refs: [] },
  { name: 'daily-checkin-and-closing', category: 'capture', composability: 'primary', refs: [] },
  { name: 'diary-deep-analysis', category: 'analysis', composability: 'primary', refs: [] },
  { name: 'emotional-support', category: 'steward', composability: 'overlay', refs: [] },
  { name: 'focus-session-coach', category: 'planning', composability: 'primary', refs: [] },
  { name: 'health-and-rhythm-detective', category: 'analysis', composability: 'primary', refs: [] },
  { name: 'local-recall', category: 'analysis', composability: 'primary', refs: [] },
  { name: 'memory-and-profile-steward', category: 'steward', composability: 'primary', refs: [] },
  { name: 'notes-knowledge-curator', category: 'analysis', composability: 'primary', refs: [] },
  { name: 'output-formatting-aesthetics', category: 'steward', composability: 'overlay', refs: ['format-matrix.md'] },
  { name: 'periodic-reflection', category: 'analysis', composability: 'primary', refs: ['weekly-template.md'] },
  { name: 'project-and-milestone-coaching', category: 'planning', composability: 'primary', refs: [] },
  { name: 'quick-capture-organizer', category: 'capture', composability: 'primary', refs: [] },
  { name: 'task-and-energy-planning', category: 'planning', composability: 'primary', refs: [] },
] as const;

const estimatePromptTokens = (text: string): number => {
  const cjkMatches = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = Math.max(0, text.length - cjkCount);
  return Math.round(cjkCount * 1.5 + nonCjkCount / 3.5);
};

const collectAllRealTools = (catalog = loadSkillCatalog()) => {
  const emptySnapshot = {} as DBData;
  const noopMutate = async <T,>() => undefined as unknown as T;
  const focusRuntime = createFocusSessionRuntime({
    addFocusSession: async () => undefined,
  });
  const readTools = createReadTools({
    getSnapshot: () => emptySnapshot,
    getLiveFocusSnapshot: () => focusRuntime.getSnapshot(),
  });
  const memoryTools = createMemoryTools({ memoryRepo: null });
  const writeTools = createWriteTools({
    getSnapshot: () => emptySnapshot,
    mutateDB: noopMutate,
  });
  const notesTools = createNotesTools({ getNotesRoot: () => tmpdir() });
  const focusControlTools = createFocusControlTools({
    focusRuntime,
    focusFloatingManager: null,
  });
  const signatureTools = createSignatureTools({ getSnapshot: () => emptySnapshot });
  const skillTools = createSkillTools({
    catalog,
    getRunSkillState: () => createRunSkillState(),
  });
  focusRuntime.dispose();

  return [
    ...readTools,
    ...memoryTools,
    ...writeTools,
    ...notesTools,
    ...focusControlTools,
    ...signatureTools,
    ...skillTools,
  ];
};

const collectAllRealToolNames = (catalog = loadSkillCatalog()): Set<string> =>
  new Set(collectAllRealTools(catalog).map((tool) => tool.definition.name));

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('skillLoader', () => {
  describe('parseSkillMarkdown', () => {
    it('parses quoted, multiline block, YAML list, inline array, and comma-separated frontmatter', () => {
      const foldedRaw = `\uFEFF---\r\nname: demo-folded # inline comment\r\ncategory: planning\r\ncomposability: primary\r\ndescription: >\r\n  第一行说明\r\n  第二行补充 [不触发] 纯闲聊\r\nallowed-tools: records.query, planning.get_energy_budget, records.query\r\nforbid-with-emotion: [distressed, crisis]\r\nmax-emotion-allowed: stressed\r\n---\r\n\r\n# 正文标题\r\n详细步骤`;

      const folded = parseSkillMarkdown(foldedRaw, 'fallback-name', ['b.md', 'a.md', 'b.md']);
      expect(folded.summary).toEqual({
        name: 'demo-folded',
        title: '专业辅助能力',
        category: 'planning',
        composability: 'primary',
        description: '第一行说明 第二行补充 [不触发] 纯闲聊',
        allowedTools: ['records.query', 'planning.get_energy_budget'],
        references: ['a.md', 'b.md'],
      });
      expect(folded.frontmatter.forbidWithEmotion).toEqual(['distressed', 'crisis']);
      expect(folded.frontmatter.maxEmotionAllowed).toBe('stressed');
      expect(folded.body).toBe('# 正文标题\n详细步骤');

      const listRaw = [
        '---',
        "name: 'demo-quoted'",
        'category: steward',
        'composability: overlay',
        'description: "带冒号: 和 # 井号的描述；\'转义\'测试"',
        'allowed-tools:',
        '  - context.get_daily_snapshot',
        '  - journal.read_range',
        'forbid-with-emotion:',
        '  - distressed',
        '---',
        '正文内容',
      ].join('\n');

      const listParsed = parseSkillMarkdown(listRaw, 'ignored');
      expect(listParsed.summary.name).toBe('demo-quoted');
      expect(listParsed.summary.description).toBe("带冒号: 和 # 井号的描述；'转义'测试");
      expect(listParsed.summary.allowedTools).toEqual([
        'context.get_daily_snapshot',
        'journal.read_range',
      ]);
      expect(listParsed.frontmatter.forbidWithEmotion).toEqual(['distressed']);

      const literalRaw = [
        '---',
        'category: analysis',
        'composability: primary',
        'description: |',
        '  第1行',
        '  第2行',
        '---',
        'Body',
      ].join('\n');
      const literalParsed = parseSkillMarkdown(literalRaw, 'fallback-skill');
      expect(literalParsed.summary.name).toBe('fallback-skill');
      expect(literalParsed.summary.description).toBe('第1行\n第2行');
    });

    it('rejects missing frontmatter, missing description, or invalid category/composability/emotion', () => {
      expect(() => parseSkillMarkdown('# 没有 frontmatter', 'bad')).toThrow(/frontmatter/);

      expect(() =>
        parseSkillMarkdown('---\nname: a\ncategory: capture\ncomposability: primary\n---\nbody', 'a'),
      ).toThrow(/description/);

      expect(() =>
        parseSkillMarkdown(
          '---\nname: a\ncategory: invalid_cat\ncomposability: primary\ndescription: 描述\n---',
          'a',
        ),
      ).toThrow(/category/);

      expect(() =>
        parseSkillMarkdown(
          '---\nname: a\ncategory: capture\ncomposability: secondary\ndescription: 描述\n---',
          'a',
        ),
      ).toThrow(/composability/);

      expect(() =>
        parseSkillMarkdown(
          '---\nname: a\ncategory: steward\ncomposability: overlay\ndescription: 描述\nforbid-with-emotion: [happy]\n---',
          'a',
        ),
      ).toThrow(/情绪等级/);
    });
  });

  describe('built-in 15-skill catalog & Level 1/2/3 loading', () => {
    it('discovers all 15 built-in skills and 3 references sorted deterministically ascending by name', () => {
      const root = resolveDefaultSkillsRoot();
      expect(path.basename(root)).toBe('skills');

      const catalog = loadSkillCatalog(root);
      expect(catalog.skills).toHaveLength(15);
      expect(catalog.skills.map((s) => s.summary.name)).toEqual(
        EXPECTED_BUILTIN_SKILLS.map((s) => s.name),
      );

      for (const expected of EXPECTED_BUILTIN_SKILLS) {
        const record = catalog.byName.get(expected.name);
        expect(record, `missing built-in skill ${expected.name}`).toBeDefined();
        expect(record!.summary.category).toBe(expected.category);
        expect(record!.summary.composability).toBe(expected.composability);
        expect(record!.summary.references).toEqual([...expected.refs]);
        expect(record!.body.length).toBeGreaterThan(80);
      }

      const byCategory = catalog.skills.reduce<Record<string, number>>((acc, item) => {
        acc[item.summary.category] = (acc[item.summary.category] ?? 0) + 1;
        return acc;
      }, {});
      expect(byCategory).toEqual({
        capture: 3,
        planning: 4,
        analysis: 5,
        steward: 3,
      });
    });

    it('ensures only local-recall and emotional-support declare read-only allowed-tools while 13 guidance skills remain unrestricted', () => {
      const catalog = loadSkillCatalog();
      const realToolNames = collectAllRealToolNames(catalog);

      for (const skill of catalog.skills) {
        for (const toolName of skill.summary.allowedTools ?? []) {
          expect(realToolNames.has(toolName), `${skill.summary.name} references unknown tool ${toolName}`).toBe(true);
        }
      }

      const guardrailSkillNames = new Set(['emotional-support', 'local-recall']);
      const guidanceSkillNames = EXPECTED_BUILTIN_SKILLS
        .map((skill) => skill.name)
        .filter((name) => !guardrailSkillNames.has(name));

      expect(guidanceSkillNames).toHaveLength(13);
      for (const guidanceName of guidanceSkillNames) {
        const guidanceSkill = catalog.byName.get(guidanceName)!;
        expect(
          guidanceSkill.summary.allowedTools,
          `${guidanceName} should act as pure process guidance without allowed-tools`,
        ).toBeUndefined();
      }

      const forbiddenWriteTools = [
        'task.create',
        'task.updateFields',
        'task.softDelete',
        'tasks.batch_reschedule',
        'tasks.batch_update',
        'notes.create_note',
        'notes.append_to_note',
        'notes.update_note',
        'sleep.upsert',
        'diet.create',
        'water.setAmount',
        'habit.checkIn',
        'focusLog.create',
        'journal.appendDailySummary',
        'journal.replaceDay',
        'memory.save_fact',
        'memory.forget',
        'web.search',
      ];

      const emotional = catalog.byName.get('emotional-support')!;
      expect(emotional.summary.allowedTools).toBeDefined();
      expect(emotional.summary.allowedTools).toHaveLength(22);
      for (const blockedTool of forbiddenWriteTools) {
        expect(emotional.summary.allowedTools).not.toContain(blockedTool);
      }
      for (const requiredReadOnlyTool of [
        'context.get_daily_snapshot',
        'journal.read_range',
        'patterns.correlate',
        'planning.get_energy_budget',
        'chat.search_history',
        'notes.meta_get',
        'taskOccurrences.list',
        'dietFavorites.list',
        'settings.get_public',
        'focus.get_live_snapshot',
        'memory.audit_list',
        'skills.load',
      ]) {
        expect(emotional.summary.allowedTools).toContain(requiredReadOnlyTool);
      }

      const formatting = catalog.byName.get('output-formatting-aesthetics')!;
      expect(formatting.forbidWithEmotion).toEqual(['distressed', 'crisis']);

      const localRecall = catalog.byName.get('local-recall')!;
      expect(localRecall.summary.allowedTools).toBeDefined();
      expect(localRecall.summary.allowedTools).toHaveLength(22);
      for (const blockedTool of forbiddenWriteTools) {
        expect(localRecall.summary.allowedTools).not.toContain(blockedTool);
      }
      expect(localRecall.summary.allowedTools).toContain('records.query');
      expect(localRecall.summary.allowedTools).toContain('notes.read');
      expect(localRecall.summary.allowedTools).toContain('memory.search');
      expect(localRecall.summary.allowedTools).toContain('patterns.correlate');
      expect(localRecall.summary.allowedTools).toContain('chat.search_history');
    });

    it('builds a byte-deterministic Level 1 index prompt within compact token budget', () => {
      const catalogA = loadSkillCatalog();
      const catalogB = loadSkillCatalog();
      const promptA = buildLevel1SkillsIndexPrompt(catalogA);
      const promptB = buildLevel1SkillsIndexPrompt(catalogB);

      expect(promptA).toBe(promptB);
      expect(promptA).toContain('skills.load');

      for (const expected of EXPECTED_BUILTIN_SKILLS) {
        expect(promptA).toContain(`- ${expected.name} (${expected.composability}): `);
      }

      const estimatedTokens = estimatePromptTokens(promptA);
      expect(estimatedTokens).toBeGreaterThanOrEqual(700);
      expect(estimatedTokens).toBeLessThanOrEqual(980);
    });

    it('loads Level 2 body cleanly and returns null for unknown skills', () => {
      const catalog = loadSkillCatalog();
      const loaded = loadSkillBody(catalog, 'task-and-energy-planning');
      expect(loaded).not.toBeNull();
      expect(loaded!.summary.name).toBe('task-and-energy-planning');
      expect(loaded!.body).toContain('planning.get_energy_budget');

      expect(loadSkillBody(catalog, 'non-existent-skill')).toBeNull();
      expect(loadSkillBody(catalog, '   ')).toBeNull();
    });

    it('reads valid Level 3 references and blocks path traversal / non-markdown / missing files', () => {
      const catalog = loadSkillCatalog();

      const weekly = readSkillReference(catalog, 'periodic-reflection', 'weekly-template.md');
      expect(weekly.ok).toBe(true);
      if (weekly.ok) {
        expect(weekly.content).toContain('本周真实足迹');
      }

      const matrix = readSkillReference(catalog, 'output-formatting-aesthetics', 'format-matrix.md');
      expect(matrix.ok).toBe(true);
      if (matrix.ok) {
        expect(matrix.content).toContain('sampleDays');
      }

      const formula = readSkillReference(catalog, 'academic-coaching', 'formula-and-diagram-guide.md');
      expect(formula.ok).toBe(true);
      if (formula.ok) {
        expect(formula.content).toContain('KaTeX');
      }

      const deniedInputs = [
        '../SKILL.md',
        '..\\..\\package.json',
        'sub/weekly-template.md',
        'sub\\weekly-template.md',
        '/etc/passwd.md',
        'C:\\Windows\\win.md',
        'weekly-template.md\0.txt',
        '.hidden.md',
        'weekly-template.txt',
        '',
      ];
      for (const badFile of deniedInputs) {
        const res = readSkillReference(catalog, 'periodic-reflection', badFile);
        expect(res.ok, `expected path_denied for ${badFile}`).toBe(false);
        if (!res.ok) {
          expect(res.code).toBe('path_denied');
        }
      }

      const missingRef = readSkillReference(catalog, 'periodic-reflection', 'missing.md');
      expect(missingRef).toMatchObject({ ok: false, code: 'not_found' });

      const missingSkill = readSkillReference(catalog, 'unknown-skill', 'weekly-template.md');
      expect(missingSkill).toMatchObject({ ok: false, code: 'not_found' });
    });

    it('blocks symlink escape inside a skill references directory when symlinks are supported', () => {
      const root = makeTempDir('lm-skills-symlink-');
      const outsideSecret = path.join(root, 'secret.md');
      writeFileSync(outsideSecret, 'TOP SECRET', 'utf8');

      const skillsDir = path.join(root, 'skills');
      const refDir = path.join(skillsDir, 'demo-skill', 'references');
      mkdirSync(refDir, { recursive: true });
      writeFileSync(
        path.join(skillsDir, 'demo-skill', 'SKILL.md'),
        '---\nname: demo-skill\ncategory: analysis\ncomposability: primary\ndescription: 测试技能。[不触发] 无\n---\n正文',
        'utf8',
      );
      writeFileSync(path.join(refDir, 'valid.md'), 'VALID REF', 'utf8');

      const escapedLink = path.join(refDir, 'escape.md');
      let symlinkCreated = false;
      try {
        symlinkSync(outsideSecret, escapedLink);
        symlinkCreated = true;
      } catch {
        symlinkCreated = false;
      }

      const catalog = loadSkillCatalog(skillsDir);
      expect(readSkillReference(catalog, 'demo-skill', 'valid.md')).toMatchObject({
        ok: true,
        content: 'VALID REF',
      });

      if (symlinkCreated) {
        expect(readSkillReference(catalog, 'demo-skill', 'escape.md')).toMatchObject({
          ok: false,
          code: 'path_denied',
        });
      }
    });

    it('rejects duplicate skill names across subdirectories and missing skillsRoot', () => {
      const root = makeTempDir('lm-skills-dup-');
      mkdirSync(path.join(root, 'dir-a'), { recursive: true });
      mkdirSync(path.join(root, 'dir-b'), { recursive: true });
      const content = '---\nname: same-skill\ncategory: capture\ncomposability: primary\ndescription: 描述\n---\nbody';
      writeFileSync(path.join(root, 'dir-a', 'SKILL.md'), content, 'utf8');
      writeFileSync(path.join(root, 'dir-b', 'SKILL.md'), content, 'utf8');

      expect(() => loadSkillCatalog(root)).toThrow(/重复技能名称/);
      expect(() => loadSkillCatalog(path.join(root, 'does-not-exist'))).toThrow(/不存在/);
    });

    it('declares built-in markdown skills in package.json extraResources and resolves packaged resourcesPath/skills cleanly (ISS-057)', () => {
      const repoRoot = path.resolve(path.dirname(resolveDefaultSkillsRoot()), '../..');
      const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
        build?: {
          extraResources?: Array<{ from?: string; to?: string; filter?: string[] }>;
        };
      };
      const extraResources = pkg.build?.extraResources ?? [];
      const skillsEntry = extraResources.find(
        (entry) => entry.from === 'electron/ai/skills' && entry.to === 'skills',
      );
      expect(skillsEntry, 'package.json build.extraResources 缺少 electron/ai/skills -> skills 打包配置').toBeDefined();
      expect(skillsEntry?.filter).toContain('**/*.md');

      const fakeBase = makeTempDir('lm-packaged-skills-');
      const fakeResources = path.join(fakeBase, 'resources');
      const fakeSkillDir = path.join(fakeResources, 'skills', 'demo-packaged');
      mkdirSync(fakeSkillDir, { recursive: true });
      writeFileSync(
        path.join(fakeSkillDir, 'SKILL.md'),
        '---\nname: demo-packaged\ncategory: planning\ncomposability: primary\ndescription: 打包内置技能测试。[不触发] 无\n---\n# 打包技能正文\n',
        'utf8',
      );

      const resolved = resolveDefaultSkillsRoot({
        currentDir: path.join(fakeResources, 'app.asar', 'dist-electron'),
        resourcesPath: fakeResources,
        cwd: fakeBase,
      });
      expect(resolved).toBe(path.join(fakeResources, 'skills'));

      const packagedCatalog = loadSkillCatalog(resolved);
      expect(packagedCatalog.skills.map((s) => s.summary.name)).toEqual(['demo-packaged']);
    });

    it('returns empty string from buildLevel1SkillsIndexPrompt when catalog has zero skills (ISS-057)', () => {
      const emptyDir = makeTempDir('lm-skills-empty-');
      const emptyCatalog = loadSkillCatalog(emptyDir);
      expect(emptyCatalog.skills).toEqual([]);
      expect(buildLevel1SkillsIndexPrompt(emptyCatalog)).toBe('');
    });
  });

  describe('run skill state, composability, emotion guards, and tool permission intersection', () => {
    it('allows 1 primary + 1 overlay and blocks a second competing primary or overlay', () => {
      const catalog = loadSkillCatalog();
      const state = createRunSkillState('neutral');

      const planning = catalog.byName.get('task-and-energy-planning')!;
      const diary = catalog.byName.get('diary-deep-analysis')!;
      const formatting = catalog.byName.get('output-formatting-aesthetics')!;
      const emotional = catalog.byName.get('emotional-support')!;

      const first = activateSkillInRun(state, planning);
      expect(first.ok).toBe(true);
      expect(state.activePrimary).toBe('task-and-energy-planning');

      const secondPrimary = activateSkillInRun(state, diary);
      expect(secondPrimary).toMatchObject({
        ok: false,
        code: 'composability_conflict',
      });
      expect(state.activePrimary).toBe('task-and-energy-planning');

      const idempotent = activateSkillInRun(state, planning);
      expect(idempotent).toMatchObject({
        ok: true,
        alreadyActive: true,
      });

      const overlay = activateSkillInRun(state, formatting);
      expect(overlay.ok).toBe(true);
      expect(state.activeOverlays).toEqual(['output-formatting-aesthetics']);

      const secondOverlay = activateSkillInRun(state, emotional);
      expect(secondOverlay).toMatchObject({
        ok: false,
        code: 'composability_conflict',
      });
      expect(state.activeOverlays).toEqual(['output-formatting-aesthetics']);
    });

    it('forbids output-formatting-aesthetics in distressed/crisis emotion or when emotional-support is active', () => {
      const catalog = loadSkillCatalog();
      const formatting = catalog.byName.get('output-formatting-aesthetics')!;
      const emotional = catalog.byName.get('emotional-support')!;

      const distressedState = createRunSkillState('distressed');
      expect(activateSkillInRun(distressedState, formatting)).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });
      expect(distressedState.activeOverlays).toEqual([]);

      const crisisState = createRunSkillState('crisis');
      expect(activateSkillInRun(crisisState, formatting)).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });

      const neutralWithOverride = createRunSkillState('neutral');
      expect(
        activateSkillInRun(neutralWithOverride, formatting, { emotionLevel: 'distressed' }),
      ).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });

      const supportFirstState = createRunSkillState('stressed');
      expect(activateSkillInRun(supportFirstState, emotional).ok).toBe(true);
      expect(activateSkillInRun(supportFirstState, formatting)).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });
      expect(supportFirstState.activeOverlays).toEqual(['emotional-support']);
    });

    it('strictly narrows effectiveAllowedTools only for guardrail skills and never widens', () => {
      const catalog = loadSkillCatalog();
      const brainDump = catalog.byName.get('brain-dump-triage')!; // guidance -> null
      const planning = catalog.byName.get('task-and-energy-planning')!; // guidance -> null
      const localRecall = catalog.byName.get('local-recall')!; // guardrail -> 22 local read-only tools
      const formatting = catalog.byName.get('output-formatting-aesthetics')!; // guidance overlay -> null
      const emotional = catalog.byName.get('emotional-support')!; // guardrail overlay -> 22 read-only tools

      // Case 1: unrestricted guidance primary -> guardrail overlay narrows null -> read-only Set (preserving patterns.correlate & chat.search_history)
      const stateA = createRunSkillState('stressed');
      activateSkillInRun(stateA, brainDump);
      expect(getEffectiveAllowedTools(stateA)).toBeNull();
      activateSkillInRun(stateA, emotional);
      const allowedA = getEffectiveAllowedTools(stateA)!;
      expect(allowedA.has('context.get_daily_snapshot')).toBe(true);
      expect(allowedA.has('patterns.correlate')).toBe(true);
      expect(allowedA.has('planning.get_energy_budget')).toBe(true);
      expect(allowedA.has('chat.search_history')).toBe(true);
      expect(allowedA.has('task.create')).toBe(false);
      expect(allowedA.has('web.search')).toBe(false);

      // Case 2: guardrail primary + unrestricted guidance overlay never widens
      const stateB = createRunSkillState('neutral');
      activateSkillInRun(stateB, localRecall);
      const allowedBeforeOverlay = getEffectiveAllowedTools(stateB)!;
      expect(allowedBeforeOverlay.has('records.query')).toBe(true);
      expect(allowedBeforeOverlay.has('patterns.correlate')).toBe(true);
      expect(allowedBeforeOverlay.has('task.create')).toBe(false);
      expect(allowedBeforeOverlay.has('web.search')).toBe(false);

      activateSkillInRun(stateB, formatting);
      const allowedAfterFormatting = getEffectiveAllowedTools(stateB)!;
      expect([...allowedAfterFormatting]).toEqual([...allowedBeforeOverlay]);

      // Case 3: guidance primary + emotional-support narrows to full local read-only guardrail (keeps analysis reads, blocks writes)
      const stateC = createRunSkillState('stressed');
      activateSkillInRun(stateC, planning);
      expect(getEffectiveAllowedTools(stateC)).toBeNull();
      activateSkillInRun(stateC, emotional);
      const allowedC = getEffectiveAllowedTools(stateC)!;
      expect(allowedC.has('context.get_daily_snapshot')).toBe(true);
      expect(allowedC.has('records.query')).toBe(true);
      expect(allowedC.has('planning.get_energy_budget')).toBe(true);
      expect(allowedC.has('patterns.correlate')).toBe(true);
      expect(allowedC.has('chat.search_history')).toBe(true);
      expect(allowedC.has('task.create')).toBe(false);
      expect(allowedC.has('tasks.batch_reschedule')).toBe(false);
      expect(allowedC.has('web.search')).toBe(false);
    });

    it('keeps effectiveAllowedTools unrestricted (null) for ordinary guidance skills so memory.save_fact and cross-domain tools stay available', () => {
      const catalog = loadSkillCatalog();
      const ordinarySkills = [
        'academic-coaching',
        'diary-deep-analysis',
        'focus-session-coach',
        'health-and-rhythm-detective',
        'memory-and-profile-steward',
        'notes-knowledge-curator',
        'periodic-reflection',
        'project-and-milestone-coaching',
        'task-and-energy-planning',
      ];

      for (const skillName of ordinarySkills) {
        const record = catalog.byName.get(skillName)!;
        const state = createRunSkillState('neutral');
        const res = activateSkillInRun(state, record);
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.effectiveAllowedTools, `${skillName} should not narrow effectiveAllowedTools`).toBeNull();
        }
        expect(getEffectiveAllowedTools(state)).toBeNull();

        // Round-trip serialization and legacy checkpoint deserialization also keep guidance skills unrestricted
        const roundTripped = deserializeRunSkillState(
          JSON.parse(JSON.stringify(serializeRunSkillState(state))),
          catalog,
        );
        expect(roundTripped?.effectiveAllowedTools).toBeNull();

        const legacyStaleArray = deserializeRunSkillState(
          {
            activePrimary: skillName,
            activeOverlays: [],
            loadedHistory: [skillName],
            effectiveAllowedTools: ['records.query'],
            emotionLevel: 'neutral',
          },
          catalog,
        );
        expect(legacyStaleArray?.effectiveAllowedTools).toBeNull();
      }

      const memorySteward = catalog.byName.get('memory-and-profile-steward')!;
      expect(memorySteward.body).toContain('profile.propose_update');
      expect(memorySteward.body).toContain('memory.save_fact');
      expect(memorySteward.body).toContain('user_locked');
      expect(memorySteward.body).toContain('user_edited');

      const periodic = catalog.byName.get('periodic-reflection')!;
      expect(periodic.body).toContain('并行批量');
      expect(periodic.body).toContain('reflectionLetter.generate_or_save');
      expect(periodic.body).toContain('weeklyReview.append');
    });

    it('enforces RC-2 guardrail invariant: only local-recall and emotional-support declare strictly local read-only allowed-tools', () => {
      const catalog = loadSkillCatalog();
      const allRealTools = collectAllRealTools(catalog);
      const toolByName = new Map(allRealTools.map((tool) => [tool.definition.name, tool]));

      const skillsWithAllowedTools = catalog.skills
        .filter((skill) => skill.summary.allowedTools && skill.summary.allowedTools.length > 0)
        .map((skill) => skill.summary.name);

      expect(skillsWithAllowedTools).toEqual(['emotional-support', 'local-recall']);

      // Strictly read-only guardrail skills must NEVER declare any write tool, tier_c tool, or web.search
      for (const guardrailName of ['emotional-support', 'local-recall']) {
        const skill = catalog.byName.get(guardrailName)!;
        expect(skill.summary.allowedTools).toBeDefined();
        expect(skill.summary.allowedTools).not.toContain('web.search');
        for (const toolName of skill.summary.allowedTools ?? []) {
          const tool = toolByName.get(toolName);
          expect(tool?.readOnly, `${guardrailName} 不得包含写入工具 ${toolName}`).toBe(true);
          expect(tool?.riskTier).not.toBe('tier_c');
        }
      }
    });
  });
});
