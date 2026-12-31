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
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import { createNotesTools } from '../tools/notesTools';
import { createFocusSessionRuntime } from '../../focusSessionRuntime';
import { createFocusControlTools } from '../tools/focusControlTools';
import { createMemoryTools } from '../tools/memoryTools';
import { createReadTools } from '../tools/readTools';
import { createSignatureTools } from '../tools/signatureTools';
import { createToolDiscoveryTools } from '../tools/toolDiscoveryTools';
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
  { name: 'capture-and-triage', category: 'capture', composability: 'primary', refs: [] },
  { name: 'emotional-support', category: 'steward', composability: 'overlay', refs: [] },
  { name: 'local-recall', category: 'analysis', composability: 'primary', refs: [] },
  { name: 'notes-knowledge-curator', category: 'analysis', composability: 'primary', refs: [] },
  { name: 'planning-and-study', category: 'planning', composability: 'primary', refs: ['formatting-and-study-guide.md'] },
  { name: 'reflection-and-insights', category: 'analysis', composability: 'primary', refs: ['weekly-template.md'] },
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
  const discoveryTools = createToolDiscoveryTools({
    getToolBus: () => ({ getTool: () => undefined }),
    onLoadExtraDomains: () => undefined,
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
    ...discoveryTools,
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

  describe('built-in 6-skill canonical catalog & Level 1/2/3 loading', () => {
    it('discovers all 6 built-in canonical skills and 2 references sorted deterministically ascending by name', () => {
      const root = resolveDefaultSkillsRoot();
      expect(path.basename(root)).toBe('skills');

      const catalog = loadSkillCatalog(root);
      expect(catalog.skills).toHaveLength(6);
      expect(catalog.byName.size).toBe(6);
      expect(catalog.skills.map((s) => s.summary.name)).toEqual(
        EXPECTED_BUILTIN_SKILLS.map((s) => s.name),
      );

      let totalBodyChars = 0;
      for (const expected of EXPECTED_BUILTIN_SKILLS) {
        const record = catalog.byName.get(expected.name);
        expect(record, `missing built-in skill ${expected.name}`).toBeDefined();
        expect(record!.summary.category).toBe(expected.category);
        expect(record!.summary.composability).toBe(expected.composability);
        expect(record!.summary.references).toEqual([...expected.refs]);
        expect(record!.body.length).toBeGreaterThanOrEqual(450);
        expect(record!.body.length).toBeLessThanOrEqual(900);
        totalBodyChars += record!.body.length;
      }
      expect(totalBodyChars).toBeLessThanOrEqual(5500);

      const byCategory = catalog.skills.reduce<Record<string, number>>((acc, item) => {
        acc[item.summary.category] = (acc[item.summary.category] ?? 0) + 1;
        return acc;
      }, {});
      expect(byCategory).toEqual({
        capture: 1,
        planning: 1,
        analysis: 3,
        steward: 1,
      });
    });

    it('ensures only local-recall and emotional-support declare read-only allowed-tools (+ tools.load_extra) while 4 guidance skills remain unrestricted', () => {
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

      expect(guidanceSkillNames).toHaveLength(4);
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

      for (const guardrailName of ['emotional-support', 'local-recall'] as const) {
        const skill = catalog.byName.get(guardrailName)!;
        expect(skill.summary.allowedTools).toBeDefined();
        expect(skill.summary.allowedTools).toHaveLength(23);
        expect(skill.summary.allowedTools).toContain('tools.load_extra');
        for (const blockedTool of forbiddenWriteTools) {
          expect(skill.summary.allowedTools).not.toContain(blockedTool);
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
          'skills.read_reference',
          'tools.load_extra',
        ]) {
          expect(skill.summary.allowedTools).toContain(requiredReadOnlyTool);
        }
      }
    });

    it('builds a byte-deterministic, compact Level 1 index prompt for all 6 skills', () => {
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
      expect(estimatedTokens).toBeGreaterThanOrEqual(250);
      expect(estimatedTokens).toBeLessThanOrEqual(650);
    });

    it('stores only the 6 canonical skills in a plain Map and does not resolve the 12 retired legacy aliases', () => {
      const catalog = loadSkillCatalog();
      const retiredAliases = [
        'brain-dump-triage',
        'quick-capture-organizer',
        'daily-checkin-and-closing',
        'task-and-energy-planning',
        'project-and-milestone-coaching',
        'focus-session-coach',
        'academic-coaching',
        'output-formatting-aesthetics',
        'periodic-reflection',
        'diary-deep-analysis',
        'health-and-rhythm-detective',
        'memory-and-profile-steward',
      ];

      expect(Object.getPrototypeOf(catalog.byName)).toBe(Map.prototype);
      expect(catalog.byName.size).toBe(6);

      for (const expected of EXPECTED_BUILTIN_SKILLS) {
        expect(catalog.byName.has(expected.name)).toBe(true);
        const loaded = loadSkillBody(catalog, expected.name);
        expect(loaded).not.toBeNull();
        expect(loaded!.summary.name).toBe(expected.name);
      }

      for (const retiredSlug of retiredAliases) {
        expect(catalog.byName.has(retiredSlug), `${retiredSlug} should not be resolved`).toBe(false);
        expect(catalog.byName.get(retiredSlug)).toBeUndefined();
        expect(loadSkillBody(catalog, retiredSlug)).toBeNull();
      }

      expect(loadSkillBody(catalog, 'non-existent-skill')).toBeNull();
      expect(loadSkillBody(catalog, '   ')).toBeNull();
    });

    it('reads valid Level 3 references for canonical skills and blocks path traversal / non-markdown / missing or retired names', () => {
      const catalog = loadSkillCatalog();

      const weekly = readSkillReference(catalog, 'reflection-and-insights', 'weekly-template.md');
      expect(weekly.ok).toBe(true);
      if (weekly.ok) {
        expect(weekly.skillName).toBe('reflection-and-insights');
        expect(weekly.content).toContain('本周真实足迹');
      }

      const studyGuide = readSkillReference(catalog, 'planning-and-study', 'formatting-and-study-guide.md');
      expect(studyGuide.ok).toBe(true);
      if (studyGuide.ok) {
        expect(studyGuide.skillName).toBe('planning-and-study');
        expect(studyGuide.content).toContain('KaTeX');
        expect(studyGuide.content).toContain('sampleDays');
      }

      // Retired legacy skill / reference aliases are no longer resolved
      expect(readSkillReference(catalog, 'periodic-reflection', 'weekly-template.md')).toMatchObject({
        ok: false,
        code: 'not_found',
      });
      expect(readSkillReference(catalog, 'planning-and-study', 'format-matrix.md')).toMatchObject({
        ok: false,
        code: 'not_found',
      });
      expect(readSkillReference(catalog, 'planning-and-study', 'formula-and-diagram-guide.md')).toMatchObject({
        ok: false,
        code: 'not_found',
      });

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
        const res = readSkillReference(catalog, 'reflection-and-insights', badFile);
        expect(res.ok, `expected path_denied for ${badFile}`).toBe(false);
        if (!res.ok) {
          expect(res.code).toBe('path_denied');
        }
      }

      const missingRef = readSkillReference(catalog, 'reflection-and-insights', 'missing.md');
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

    it('skips duplicate skill names with warning and throws sanitized error for missing skillsRoot (A-TL-02)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const root = makeTempDir('lm-skills-dup-');
        mkdirSync(path.join(root, 'dir-a'), { recursive: true });
        mkdirSync(path.join(root, 'dir-b'), { recursive: true });
        const content = '---\nname: same-skill\ncategory: capture\ncomposability: primary\ndescription: 描述\n---\nbody';
        writeFileSync(path.join(root, 'dir-a', 'SKILL.md'), content, 'utf8');
        writeFileSync(path.join(root, 'dir-b', 'SKILL.md'), content, 'utf8');

        const catalog = loadSkillCatalog(root);
        expect(catalog.skills.map((s) => s.summary.name)).toEqual(['same-skill']);
        expect(warnSpy).toHaveBeenCalled();

        const missingPath = path.join(root, 'does-not-exist');
        let thrownMessage = '';
        try {
          loadSkillCatalog(missingPath);
        } catch (err) {
          thrownMessage = err instanceof Error ? err.message : String(err);
        }
        expect(thrownMessage).toMatch(/不存在/);
        expect(thrownMessage).not.toContain(missingPath);
      } finally {
        warnSpy.mockRestore();
      }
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

      const planning = catalog.byName.get('planning-and-study')!;
      const reflection = catalog.byName.get('reflection-and-insights')!;
      const emotional = catalog.byName.get('emotional-support')!;

      const first = activateSkillInRun(state, planning);
      expect(first.ok).toBe(true);
      expect(state.activePrimary).toBe('planning-and-study');

      const secondPrimary = activateSkillInRun(state, reflection);
      expect(secondPrimary).toMatchObject({
        ok: false,
        code: 'composability_conflict',
      });
      expect(state.activePrimary).toBe('planning-and-study');

      // Re-activating the same canonical primary is idempotent
      const repeatIdempotent = activateSkillInRun(state, planning);
      expect(repeatIdempotent).toMatchObject({
        ok: true,
        alreadyActive: true,
      });

      const overlay = activateSkillInRun(state, emotional);
      expect(overlay.ok).toBe(true);
      expect(state.activeOverlays).toEqual(['emotional-support']);

      // Second overlay is blocked
      const syntheticOverlay = {
        ...emotional,
        summary: { ...emotional.summary, name: 'custom-overlay-2' },
      };
      const secondOverlay = activateSkillInRun(state, syntheticOverlay);
      expect(secondOverlay).toMatchObject({
        ok: false,
        code: 'composability_conflict',
      });
      expect(state.activeOverlays).toEqual(['emotional-support']);
    });

    it('enforces forbidWithEmotion and maxEmotionAllowed guardrails on skills', () => {
      const catalog = loadSkillCatalog();
      const planning = catalog.byName.get('planning-and-study')!;
      const emotionGuardedSkill = {
        ...planning,
        forbidWithEmotion: ['distressed', 'crisis'] as const,
        maxEmotionAllowed: 'stressed' as const,
      };
      const mutableGuardedSkill = {
        ...emotionGuardedSkill,
        forbidWithEmotion: [...emotionGuardedSkill.forbidWithEmotion],
      };

      const distressedState = createRunSkillState('distressed');
      expect(activateSkillInRun(distressedState, mutableGuardedSkill)).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });
      expect(distressedState.activePrimary).toBeNull();

      const crisisState = createRunSkillState('crisis');
      expect(activateSkillInRun(crisisState, mutableGuardedSkill)).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });

      const neutralWithOverride = createRunSkillState('neutral');
      expect(
        activateSkillInRun(neutralWithOverride, mutableGuardedSkill, { emotionLevel: 'distressed' }),
      ).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });

      const maxEmotionOnlySkill = {
        ...planning,
        forbidWithEmotion: [],
        maxEmotionAllowed: 'neutral' as const,
      };
      const stressedState = createRunSkillState('stressed');
      expect(activateSkillInRun(stressedState, maxEmotionOnlySkill)).toMatchObject({
        ok: false,
        code: 'emotion_blocked',
      });

      // In neutral state the skill activates cleanly
      const neutralState = createRunSkillState('neutral');
      expect(activateSkillInRun(neutralState, mutableGuardedSkill).ok).toBe(true);
      expect(neutralState.activePrimary).toBe('planning-and-study');
    });

    it('strictly narrows effectiveAllowedTools only for guardrail skills and never widens', () => {
      const catalog = loadSkillCatalog();
      const capture = catalog.byName.get('capture-and-triage')!; // guidance -> null
      const planning = catalog.byName.get('planning-and-study')!; // guidance -> null
      const localRecall = catalog.byName.get('local-recall')!; // guardrail -> 23 local read-only tools
      const emotional = catalog.byName.get('emotional-support')!; // guardrail overlay -> 23 read-only tools

      // Case 1: unrestricted guidance primary -> guardrail overlay narrows null -> read-only Set
      const stateA = createRunSkillState('stressed');
      activateSkillInRun(stateA, capture);
      expect(getEffectiveAllowedTools(stateA)).toBeNull();
      activateSkillInRun(stateA, emotional);
      const allowedA = getEffectiveAllowedTools(stateA)!;
      expect(allowedA.has('context.get_daily_snapshot')).toBe(true);
      expect(allowedA.has('patterns.correlate')).toBe(true);
      expect(allowedA.has('planning.get_energy_budget')).toBe(true);
      expect(allowedA.has('chat.search_history')).toBe(true);
      expect(allowedA.has('tools.load_extra')).toBe(true);
      expect(allowedA.has('task.create')).toBe(false);
      expect(allowedA.has('web.search')).toBe(false);

      // Case 2: guardrail primary + guardrail overlay intersects and never widens
      const stateB = createRunSkillState('neutral');
      activateSkillInRun(stateB, localRecall);
      const allowedBeforeOverlay = getEffectiveAllowedTools(stateB)!;
      expect(allowedBeforeOverlay.has('records.query')).toBe(true);
      expect(allowedBeforeOverlay.has('tools.load_extra')).toBe(true);
      expect(allowedBeforeOverlay.has('task.create')).toBe(false);
      expect(allowedBeforeOverlay.has('web.search')).toBe(false);

      activateSkillInRun(stateB, emotional);
      const allowedAfterOverlay = getEffectiveAllowedTools(stateB)!;
      expect([...allowedAfterOverlay].sort()).toEqual([...allowedBeforeOverlay].sort());

      // Case 3: guidance primary + emotional-support narrows to full local read-only guardrail
      const stateC = createRunSkillState('stressed');
      activateSkillInRun(stateC, planning);
      expect(getEffectiveAllowedTools(stateC)).toBeNull();
      activateSkillInRun(stateC, emotional);
      const allowedC = getEffectiveAllowedTools(stateC)!;
      expect(allowedC.has('context.get_daily_snapshot')).toBe(true);
      expect(allowedC.has('records.query')).toBe(true);
      expect(allowedC.has('tools.load_extra')).toBe(true);
      expect(allowedC.has('task.create')).toBe(false);
      expect(allowedC.has('tasks.batch_reschedule')).toBe(false);
      expect(allowedC.has('web.search')).toBe(false);
    });

    it('keeps effectiveAllowedTools unrestricted (null) for all 4 guidance skills across checkpoint roundtrip', () => {
      const catalog = loadSkillCatalog();
      const ordinarySkills = [
        'capture-and-triage',
        'planning-and-study',
        'reflection-and-insights',
        'notes-knowledge-curator',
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

        const roundTripped = deserializeRunSkillState(
          JSON.parse(JSON.stringify(serializeRunSkillState(state))),
          catalog,
        );
        expect(roundTripped?.effectiveAllowedTools).toBeNull();

        const staleArrayCheckpoint = deserializeRunSkillState(
          {
            activePrimary: skillName,
            activeOverlays: [],
            loadedHistory: [skillName],
            effectiveAllowedTools: ['records.query'],
            emotionLevel: 'neutral',
          },
          catalog,
        );
        expect(staleArrayCheckpoint?.effectiveAllowedTools).toBeNull();
      }

      // Canonical checkpoint primary restores cleanly with unrestricted tools
      const canonicalCheckpoint = deserializeRunSkillState(
        {
          activePrimary: 'reflection-and-insights',
          activeOverlays: [],
          loadedHistory: ['reflection-and-insights'],
          effectiveAllowedTools: ['records.query'],
          emotionLevel: 'neutral',
        },
        catalog,
      );
      expect(canonicalCheckpoint?.activePrimary).toBe('reflection-and-insights');
      expect(canonicalCheckpoint?.effectiveAllowedTools).toBeNull();

      // AI-100: guardrail skills intersect array allowlists with recomputed and restore recomputed on null/undefined
      const localRecallSkill = catalog.byName.get('local-recall')!;
      const localRecallAllowed = localRecallSkill.summary.allowedTools!;
      const tamperedCheckpoint = deserializeRunSkillState(
        {
          activePrimary: 'local-recall',
          activeOverlays: [],
          loadedHistory: ['local-recall'],
          effectiveAllowedTools: ['records.query', 'tasks.create', 'notes.delete'],
        },
        catalog,
      );
      expect(tamperedCheckpoint?.effectiveAllowedTools).not.toBeNull();
      expect(tamperedCheckpoint?.effectiveAllowedTools?.has('records.query')).toBe(true);
      expect(tamperedCheckpoint?.effectiveAllowedTools?.has('tasks.create')).toBe(false);
      expect(tamperedCheckpoint?.effectiveAllowedTools?.has('notes.delete')).toBe(false);

      const nullAllowedCheckpoint = deserializeRunSkillState(
        {
          activePrimary: 'local-recall',
          activeOverlays: [],
          loadedHistory: ['local-recall'],
          effectiveAllowedTools: null,
        },
        catalog,
      );
      expect(nullAllowedCheckpoint?.effectiveAllowedTools).not.toBeNull();
      expect([...(nullAllowedCheckpoint?.effectiveAllowedTools ?? [])].sort()).toEqual(
        [...localRecallAllowed].sort(),
      );

      const missingAllowedCheckpoint = deserializeRunSkillState(
        {
          activePrimary: 'local-recall',
          activeOverlays: [],
          loadedHistory: ['local-recall'],
        },
        catalog,
      );
      expect(missingAllowedCheckpoint?.effectiveAllowedTools).not.toBeNull();
      expect([...(missingAllowedCheckpoint?.effectiveAllowedTools ?? [])].sort()).toEqual(
        [...localRecallAllowed].sort(),
      );
    });

    it('enforces RC-2 guardrail invariant: only local-recall and emotional-support declare strictly local read-only allowed-tools', () => {
      const catalog = loadSkillCatalog();
      const allRealTools = collectAllRealTools(catalog);
      const toolByName = new Map(allRealTools.map((tool) => [tool.definition.name, tool]));

      const skillsWithAllowedTools = catalog.skills
        .filter((skill) => skill.summary.allowedTools && skill.summary.allowedTools.length > 0)
        .map((skill) => skill.summary.name);

      expect(skillsWithAllowedTools).toEqual(['emotional-support', 'local-recall']);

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

    it('A-TL-02 / A-TL-17 / A-TL-18: skips broken sibling skill, validates emotionLevel on deserialize, and catches TOCTOU in readSkillReference', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const root = makeTempDir('lm-skills-broken-');
        mkdirSync(path.join(root, 'broken'), { recursive: true });
        mkdirSync(path.join(root, 'good', 'references'), { recursive: true });
        writeFileSync(path.join(root, 'broken', 'SKILL.md'), '# missing frontmatter', 'utf8');
        writeFileSync(
          path.join(root, 'good', 'SKILL.md'),
          '---\nname: good-skill\ncategory: capture\ncomposability: primary\ndescription: 正常技能\n---\nbody',
          'utf8',
        );
        const refFile = path.join(root, 'good', 'references', 'temp.md');
        writeFileSync(refFile, '# Ref', 'utf8');

        const catalog = loadSkillCatalog(root);
        expect(catalog.skills.map((s) => s.summary.name)).toEqual(['good-skill']);
        expect(warnSpy).toHaveBeenCalled();

        // A-TL-17: invalid emotionLevel is dropped, valid emotionLevel is kept
        const badState = deserializeRunSkillState({
          activePrimary: 'good-skill',
          emotionLevel: 'panicking',
        }, catalog);
        expect(badState?.emotionLevel).toBeUndefined();
        const goodState = deserializeRunSkillState({
          activePrimary: 'good-skill',
          emotionLevel: 'stressed',
        }, catalog);
        expect(goodState?.emotionLevel).toBe('stressed');

        // A-TL-18: missing/deleted reference returns structured not_found without throwing
        rmSync(refFile, { force: true });
        expect(readSkillReference(catalog, 'good-skill', 'temp.md')).toMatchObject({
          ok: false,
          code: 'not_found',
        });
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('blocks symlink/junction escape on references directory and preserves empty allowed-tools: [] as closed empty Set', () => {
      const base = makeTempDir('lm-skills-sec-');
      const outsideDir = path.join(base, 'outside');
      const skillsRoot = path.join(base, 'skills');
      const demoDir = path.join(skillsRoot, 'demo-escape');
      const zeroToolsDir = path.join(skillsRoot, 'zero-tools-guard');
      mkdirSync(outsideDir, { recursive: true });
      mkdirSync(demoDir, { recursive: true });
      mkdirSync(zeroToolsDir, { recursive: true });
      writeFileSync(path.join(outsideDir, 'secret.md'), 'TOP_SECRET_OUTSIDE', 'utf8');
      writeFileSync(
        path.join(demoDir, 'SKILL.md'),
        '---\nname: demo-escape\ncategory: planning\ncomposability: primary\ndescription: 越界测试\n---\nbody\n',
        'utf8',
      );
      symlinkSync(outsideDir, path.join(demoDir, 'references'), process.platform === 'win32' ? 'junction' : 'dir');
      writeFileSync(
        path.join(zeroToolsDir, 'SKILL.md'),
        '---\nname: zero-tools-guard\ncategory: steward\ncomposability: overlay\ndescription: 零工具护栏\nallowed-tools: []\n---\nbody\n',
        'utf8',
      );

      const catalog = loadSkillCatalog(skillsRoot);
      expect(catalog.byName.get('demo-escape')?.summary.references).toEqual([]);
      expect(readSkillReference(catalog, 'demo-escape', 'secret.md')).toMatchObject({
        ok: false,
        code: 'path_denied',
      });

      const zeroSkill = catalog.byName.get('zero-tools-guard');
      expect(zeroSkill?.summary.allowedTools).toEqual([]);
      const runState = createRunSkillState('neutral');
      const activated = activateSkillInRun(runState, zeroSkill!);
      expect(activated.ok).toBe(true);
      expect(getEffectiveAllowedTools(runState)).toBeInstanceOf(Set);
      expect(getEffectiveAllowedTools(runState)?.size).toBe(0);

      const restored = deserializeRunSkillState(
        JSON.parse(JSON.stringify(serializeRunSkillState(runState))),
        catalog,
      );
      expect(restored?.effectiveAllowedTools).toBeInstanceOf(Set);
      expect(restored?.effectiveAllowedTools?.size).toBe(0);
    });
  });
});
