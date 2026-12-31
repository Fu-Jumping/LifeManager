import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ActivateSkillOptions,
  AgentEmotionLevel,
  AgentSkillCategory,
  AgentSkillComposability,
  AgentSkillSummary,
  LoadedSkillRecord,
  ParsedSkillMarkdown,
  ReadSkillReferenceResult,
  RunSkillState,
  SkillActivationResult,
  SkillCatalog,
  SkillFrontmatter,
} from './skillTypes';
import {
  EMOTION_LEVEL_LABELS,
  formatSkillDisplayName,
} from '../../../src/shared/ai/userFacingCopy';

const VALID_CATEGORIES = new Set<AgentSkillCategory>([
  'capture',
  'planning',
  'analysis',
  'steward',
]);

const VALID_COMPOSABILITIES = new Set<AgentSkillComposability>([
  'primary',
  'overlay',
]);

const VALID_EMOTIONS = new Set<AgentEmotionLevel>([
  'neutral',
  'stressed',
  'distressed',
  'crisis',
]);

const EMOTION_SEVERITY: Record<AgentEmotionLevel, number> = {
  neutral: 0,
  stressed: 1,
  distressed: 2,
  crisis: 3,
};

const compareLexicographical = (left: string, right: string): number => {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
};

const normalizeNewlines = (raw: string): string =>
  raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

const stripInlineYamlComment = (raw: string): string => {
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (quote === '"') {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }

    if (quote === "'") {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]!))) {
      return raw.slice(0, i).trimEnd();
    }
  }

  return raw.trimEnd();
};

const unquoteYamlScalar = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    return trimmed;
  }

  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }

  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    let result = '';
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]!;
      if (ch === '\\' && i + 1 < inner.length) {
        const next = inner[i + 1]!;
        i += 1;
        switch (next) {
          case 'n':
            result += '\n';
            break;
          case 'r':
            result += '\r';
            break;
          case 't':
            result += '\t';
            break;
          case '\\':
            result += '\\';
            break;
          case '"':
            result += '"';
            break;
          default:
            result += next;
            break;
        }
      } else {
        result += ch;
      }
    }
    return result;
  }

  return trimmed;
};

const countLeadingSpaces = (line: string): number => {
  let count = 0;
  while (count < line.length && line[count] === ' ') {
    count += 1;
  }
  return count;
};

const foldYamlLines = (lines: readonly string[]): string => {
  const paragraphs: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.trim().length === 0) {
      if (current.length > 0) {
        paragraphs.push(current.join(' '));
        current = [];
      }
    } else {
      current.push(line.trim());
    }
  }

  if (current.length > 0) {
    paragraphs.push(current.join(' '));
  }

  return paragraphs.join('\n').trim();
};

type RawYamlValue = string | string[];

const parseYamlBlockScalar = (
  lines: readonly string[],
  startIndex: number,
  indicator: string,
): { value: string; nextIndex: number } => {
  const isFolded = indicator.startsWith('>');
  const collected: string[] = [];
  let baseIndent: number | null = null;
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index]!;
    if (line.trim().length === 0) {
      collected.push('');
      index += 1;
      continue;
    }

    const indent = countLeadingSpaces(line);
    if (indent === 0) {
      break;
    }

    if (baseIndent === null) {
      baseIndent = indent;
    }

    if (indent < baseIndent) {
      break;
    }

    collected.push(line.slice(baseIndent));
    index += 1;
  }

  while (collected.length > 0 && collected[collected.length - 1] === '') {
    collected.pop();
  }

  const value = isFolded
    ? foldYamlLines(collected)
    : collected.join('\n').trim();

  return { value, nextIndex: index };
};

const parseYamlKeyValues = (frontmatterLines: readonly string[]): Map<string, RawYamlValue> => {
  const fields = new Map<string, RawYamlValue>();
  let index = 0;

  while (index < frontmatterLines.length) {
    const rawLine = frontmatterLines[index]!;
    const cleanedLine = stripInlineYamlComment(rawLine);
    if (cleanedLine.trim().length === 0) {
      index += 1;
      continue;
    }

    const keyMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(cleanedLine);
    if (!keyMatch) {
      throw new Error(`SKILL.md frontmatter 语法无效（第 ${index + 2} 行）：${rawLine.trim()}`);
    }

    const key = keyMatch[1]!;
    const rawRest = keyMatch[2]!.trim();

    if (/^[|>][+-]?\d*$/.test(rawRest)) {
      const block = parseYamlBlockScalar(frontmatterLines, index + 1, rawRest);
      fields.set(key, block.value);
      index = block.nextIndex;
      continue;
    }

    if (rawRest === '') {
      const listItems: string[] = [];
      const plainLines: string[] = [];
      let cursor = index + 1;
      let mode: 'unknown' | 'list' | 'plain' = 'unknown';

      while (cursor < frontmatterLines.length) {
        const subRaw = frontmatterLines[cursor]!;
        const subClean = stripInlineYamlComment(subRaw);
        if (subClean.trim().length === 0) {
          cursor += 1;
          continue;
        }

        const indent = countLeadingSpaces(subClean);
        const trimmedSub = subClean.trim();

        if (indent === 0 && /^[A-Za-z0-9_-]+\s*:/.test(trimmedSub)) {
          break;
        }

        const listMatch = /^-\s*(.*)$/.exec(trimmedSub);
        if (listMatch && (mode === 'unknown' || mode === 'list')) {
          mode = 'list';
          const itemValue = unquoteYamlScalar(listMatch[1]!).trim();
          if (itemValue.length > 0) {
            listItems.push(itemValue);
          }
          cursor += 1;
          continue;
        }

        if (indent > 0 && (mode === 'unknown' || mode === 'plain')) {
          mode = 'plain';
          plainLines.push(unquoteYamlScalar(trimmedSub));
          cursor += 1;
          continue;
        }

        break;
      }

      fields.set(key, mode === 'list' ? listItems : plainLines.join(' ').trim());
      index = cursor;
      continue;
    }

    // Handle single-line value plus optional indented plain scalar continuation lines.
    const firstPart = unquoteYamlScalar(rawRest);
    if (!rawRest.startsWith('[') && !rawRest.startsWith("'") && !rawRest.startsWith('"')) {
      const contLines = [firstPart];
      let cursor = index + 1;
      while (cursor < frontmatterLines.length) {
        const subClean = stripInlineYamlComment(frontmatterLines[cursor]!);
        if (subClean.trim().length === 0) {
          break;
        }
        const indent = countLeadingSpaces(subClean);
        if (indent === 0) {
          break;
        }
        const trimmedSub = subClean.trim();
        if (trimmedSub.startsWith('-')) {
          break;
        }
        contLines.push(trimmedSub);
        cursor += 1;
      }
      fields.set(key, contLines.join(' ').trim());
      index = cursor;
      continue;
    }

    fields.set(key, firstPart);
    index += 1;
  }

  return fields;
};

const parseTokenListField = (rawValue: RawYamlValue | undefined): string[] | undefined => {
  if (rawValue === undefined) {
    return undefined;
  }

  const rawItems: string[] = [];
  if (Array.isArray(rawValue)) {
    for (const item of rawValue) {
      for (const token of item.split(/[\s,]+/)) {
        const normalized = unquoteYamlScalar(token).trim();
        if (normalized) {
          rawItems.push(normalized);
        }
      }
    }
  } else {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return undefined;
    }
    const inner = trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1).trim()
      : trimmed;
    if (!inner) {
      return [];
    }
    const parts = inner.includes(',') ? inner.split(',') : inner.split(/\s+/);
    for (const part of parts) {
      const normalized = unquoteYamlScalar(part).trim();
      if (normalized) {
        rawItems.push(normalized);
      }
    }
  }

  return [...new Set(rawItems)];
};

const parseEmotionListField = (
  rawValue: RawYamlValue | undefined,
  fieldLabel: string,
): AgentEmotionLevel[] => {
  const tokens = parseTokenListField(rawValue);
  if (!tokens) {
    return [];
  }

  const levels: AgentEmotionLevel[] = [];
  for (const token of tokens) {
    if (!VALID_EMOTIONS.has(token as AgentEmotionLevel)) {
      throw new Error(
        `SKILL.md 字段「${fieldLabel}」包含无效情绪等级「${token}」，仅支持 neutral | stressed | distressed | crisis`,
      );
    }
    levels.push(token as AgentEmotionLevel);
  }
  return levels;
};

/**
 * 解析并校验单份 `SKILL.md` 的 YAML frontmatter 与 Markdown 正文（零外部依赖）。
 */
export const parseSkillMarkdown = (
  rawMarkdown: string,
  fallbackName: string,
  references: readonly string[] = [],
): ParsedSkillMarkdown => {
  if (typeof rawMarkdown !== 'string') {
    throw new Error('SKILL.md 内容必须是字符串');
  }

  const normalized = normalizeNewlines(rawMarkdown);
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') {
    throw new Error(`技能「${fallbackName}」的 SKILL.md 缺少起始 YAML frontmatter 分隔符 (---)`);
  }

  let closingLineIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed === '---' || trimmed === '...') {
      closingLineIndex = i;
      break;
    }
  }

  if (closingLineIndex < 0) {
    throw new Error(`技能「${fallbackName}」的 SKILL.md 缺少结束 YAML frontmatter 分隔符 (---)`);
  }

  const fields = parseYamlKeyValues(lines.slice(1, closingLineIndex));

  const rawName = fields.get('name');
  if (Array.isArray(rawName)) {
    throw new Error(`技能「${fallbackName}」的 name 不能是列表`);
  }
  const name = rawName !== undefined ? rawName.trim() : fallbackName.trim();
  if (!name) {
    throw new Error('SKILL.md 缺少有效的 name 字段');
  }

  const rawCategory = fields.get('category');
  const category = typeof rawCategory === 'string' ? rawCategory.trim() : '';
  if (!VALID_CATEGORIES.has(category as AgentSkillCategory)) {
    throw new Error(
      `技能「${name}」的 category「${category}」无效，仅支持 capture | planning | analysis | steward`,
    );
  }

  const rawComposability = fields.get('composability');
  const composability = typeof rawComposability === 'string' ? rawComposability.trim() : '';
  if (!VALID_COMPOSABILITIES.has(composability as AgentSkillComposability)) {
    throw new Error(
      `技能「${name}」的 composability「${composability}」无效，仅支持 primary | overlay`,
    );
  }

  const rawDescription = fields.get('description');
  const description = typeof rawDescription === 'string' ? rawDescription.trim() : '';
  if (!description) {
    throw new Error(`技能「${name}」缺少非空 description 字段`);
  }

  const allowedTools = parseTokenListField(
    fields.get('allowed-tools') ?? fields.get('allowedTools'),
  );

  const forbidWithEmotion = parseEmotionListField(
    fields.get('forbid-with-emotion') ?? fields.get('forbidWithEmotion'),
    'forbid-with-emotion',
  );

  const rawMaxEmotion = fields.get('max-emotion-allowed') ?? fields.get('maxEmotionAllowed');
  let maxEmotionAllowed: AgentEmotionLevel | undefined;
  if (rawMaxEmotion !== undefined) {
    if (typeof rawMaxEmotion !== 'string' || !VALID_EMOTIONS.has(rawMaxEmotion.trim() as AgentEmotionLevel)) {
      throw new Error(
        `技能「${name}」的 max-emotion-allowed 无效：${String(rawMaxEmotion)}`,
      );
    }
    maxEmotionAllowed = rawMaxEmotion.trim() as AgentEmotionLevel;
  }

  const normalizedReferences = [...new Set(
    references
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  )].sort(compareLexicographical);

  const body = lines.slice(closingLineIndex + 1).join('\n').trim();

  const frontmatter: SkillFrontmatter = {
    name,
    category: category as AgentSkillCategory,
    composability: composability as AgentSkillComposability,
    description,
    ...(allowedTools !== undefined ? { allowedTools } : {}),
    ...(forbidWithEmotion.length > 0 ? { forbidWithEmotion } : {}),
    ...(maxEmotionAllowed !== undefined ? { maxEmotionAllowed } : {}),
  };

  const summary: AgentSkillSummary = {
    name,
    title: formatSkillDisplayName(name),
    category: frontmatter.category,
    composability: frontmatter.composability,
    description,
    ...(allowedTools !== undefined ? { allowedTools } : {}),
    references: normalizedReferences,
  };

  return {
    frontmatter,
    summary,
    body,
  };
};

const directoryContainsAnySkill = (dirPath: string): boolean => {
  try {
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      return false;
    }
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries.some((entry) => {
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        return false;
      }
      const skillFile = path.join(dirPath, entry.name, 'SKILL.md');
      return fs.existsSync(skillFile) && fs.statSync(skillFile).isFile();
    });
  } catch {
    return false;
  }
};

/**
 * 解析内置技能目录根路径（优先定位源码同级 `electron/ai/skills`，并兼容打包产物回退路径）。
 */
export const resolveDefaultSkillsRoot = (options?: {
  currentDir?: string;
  resourcesPath?: string;
  cwd?: string;
}): string => {
  const currentDir = options?.currentDir ?? path.dirname(fileURLToPath(import.meta.url));
  const resourcesPath = options?.resourcesPath
    ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const cwd = options?.cwd ?? process.cwd();

  const candidates = [
    currentDir,
    path.resolve(currentDir, '../electron/ai/skills'),
    path.resolve(currentDir, '../../electron/ai/skills'),
    ...(resourcesPath
      ? [
          path.join(resourcesPath, 'skills'),
          path.join(resourcesPath, 'electron', 'ai', 'skills'),
        ]
      : []),
    path.resolve(cwd, 'electron', 'ai', 'skills'),
  ];

  for (const candidate of candidates) {
    if (directoryContainsAnySkill(candidate)) {
      return candidate;
    }
  }

  return currentDir;
};

const scanSkillReferences = (skillDir: string, skillFolderName?: string): string[] => {
  const refsDir = path.join(skillDir, 'references');
  try {
    if (!fs.existsSync(refsDir)) {
      return [];
    }
    const realSkillDir = fs.realpathSync(skillDir);
    const realRefsDir = fs.realpathSync(refsDir);
    if (!isWithinDirectory(realRefsDir, realSkillDir)) {
      return [];
    }
    const refsStat = fs.statSync(realRefsDir);
    if (!refsStat.isDirectory()) {
      return [];
    }

    const entries = fs.readdirSync(realRefsDir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const fullPath = path.join(realRefsDir, entry.name);
      try {
        const realEntry = fs.realpathSync(fullPath);
        if (
          isWithinDirectory(realEntry, realRefsDir)
          && fs.statSync(realEntry).isFile()
          && entry.name.toLowerCase().endsWith('.md')
        ) {
          files.push(entry.name);
        }
      } catch {
        continue;
      }
    }

    files.sort(compareLexicographical);
    return files;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.warn(
      `[skillLoader] 跳过读取技能参考目录（${skillFolderName ?? 'unknown'}）`,
      typeof code === 'string' ? code : 'io_error',
    );
    return [];
  }
};

/**
 * 扫描 `<skillsRoot>/* /SKILL.md` 与 `references/*.md`，生成按 `name` 升序排列的确定性技能目录。
 */
export const loadSkillCatalog = (skillsRoot?: string): SkillCatalog => {
  const rootDir = path.resolve(skillsRoot ?? resolveDefaultSkillsRoot());
  let rootIsDirectory = false;
  try {
    rootIsDirectory = fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory();
  } catch {
    rootIsDirectory = false;
  }
  if (!rootIsDirectory) {
    throw new Error('技能根目录不存在或不是目录');
  }

  let entries: fs.Dirent[];
  try {
    entries = fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .sort((left, right) => compareLexicographical(left.name, right.name));
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.warn(
      '[skillLoader] 技能根目录读取失败，已降级为空目录',
      typeof code === 'string' ? code : 'io_error',
    );
    return {
      rootDir,
      skills: [],
      byName: new Map(),
    };
  }

  const realRootDir = fs.realpathSync(rootDir);
  const skills: LoadedSkillRecord[] = [];
  const seenNames = new Set<string>();

  for (const entry of entries) {
    const skillDir = path.join(rootDir, entry.name);
    const skillFilePath = path.join(skillDir, 'SKILL.md');
    try {
      const realSkillDir = fs.realpathSync(skillDir);
      if (!isWithinDirectory(realSkillDir, realRootDir)) {
        continue;
      }
      if (!fs.existsSync(skillFilePath)) {
        continue;
      }
      const realSkillFile = fs.realpathSync(skillFilePath);
      if (!isWithinDirectory(realSkillFile, realSkillDir) || !fs.statSync(realSkillFile).isFile()) {
        continue;
      }

      const rawMarkdown = fs.readFileSync(realSkillFile, 'utf8');
      const references = scanSkillReferences(realSkillDir, entry.name);
      const parsed = parseSkillMarkdown(rawMarkdown, entry.name, references);

      if (seenNames.has(parsed.summary.name)) {
        console.warn(`[skillLoader] 跳过重复技能名称「${parsed.summary.name}」（目录：${entry.name}）`);
        continue;
      }
      seenNames.add(parsed.summary.name);

      skills.push({
        summary: parsed.summary,
        body: parsed.body,
        skillDir,
        forbidWithEmotion: parsed.frontmatter.forbidWithEmotion ?? [],
        ...(parsed.frontmatter.maxEmotionAllowed !== undefined
          ? { maxEmotionAllowed: parsed.frontmatter.maxEmotionAllowed }
          : {}),
      });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      const reason = typeof code === 'string' ? code : 'invalid_skill';
      console.warn(`[skillLoader] 跳过损坏或无法读取的技能目录「${entry.name}」`, reason);
      continue;
    }
  }

  skills.sort((left, right) =>
    compareLexicographical(left.summary.name, right.summary.name),
  );

  const byName = new Map<string, LoadedSkillRecord>(
    skills.map((skill) => [skill.summary.name, skill] as const),
  );

  if (!skillsRoot && skills.length === 0) {
    console.error('[skillLoader] 未在默认技能目录发现任何内置技能，请检查打包配置 extraResources');
  }

  return {
    rootDir,
    skills,
    byName,
  };
};

/**
 * 生成紧凑、字节级稳定的 Level 1 技能索引提示词前缀，用于拼入静态 `systemPrompt`。
 */
export const buildLevel1SkillsIndexPrompt = (catalog: SkillCatalog): string => {
  if (catalog.skills.length === 0) {
    return '';
  }

  const lines = [
    '[可用技能目录]',
    '【必做】命中即第一步先调 `skills.load({ name })` 读全文，严禁跳过；限 1 primary+1 overlay，`distressed`/`crisis` 禁排版。',
  ];

  for (const skill of catalog.skills) {
    lines.push(
      `- ${skill.summary.name} (${skill.summary.composability}): ${skill.summary.description}`,
    );
  }

  return lines.join('\n');
};

/**
 * 读取 Level 2 技能正文（不修改系统前缀，供 `skills.load` 挂载至对话尾部工具结果）。
 */
export const loadSkillBody = (
  catalog: SkillCatalog,
  name: string,
): { summary: AgentSkillSummary; body: string } | null => {
  if (typeof name !== 'string') {
    return null;
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return null;
  }
  const record = catalog.byName.get(trimmed);
  if (!record) {
    return null;
  }

  return {
    summary: {
      ...record.summary,
      ...(record.summary.allowedTools ? { allowedTools: [...record.summary.allowedTools] } : {}),
      references: [...record.summary.references],
    },
    body: record.body,
  };
};

const isWithinDirectory = (candidate: string, parentDir: string): boolean => {
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const normalizedParent = caseInsensitive ? parentDir.toLowerCase() : parentDir;
  const normalizedCandidate = caseInsensitive ? candidate.toLowerCase() : candidate;
  const rel = path.relative(normalizedParent, normalizedCandidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/**
 * 读取 Level 3 技能参考模板（严格限定 `<skillDir>/references/<fileName>` 单级 `.md` 文件）。
 */
export const readSkillReference = (
  catalog: SkillCatalog,
  skillName: string,
  fileName: string,
): ReadSkillReferenceResult => {
  if (typeof fileName !== 'string') {
    return {
      ok: false,
      code: 'path_denied',
      message: '参考模板文件名必须是字符串',
    };
  }

  if (fileName.includes('\0')) {
    return {
      ok: false,
      code: 'path_denied',
      message: '参考模板文件名包含非法空字符，已拒绝访问',
    };
  }

  const trimmedFile = fileName.trim();
  if (!trimmedFile) {
    return {
      ok: false,
      code: 'path_denied',
      message: '参考模板文件名不能为空',
    };
  }

  if (
    trimmedFile.includes('/')
    || trimmedFile.includes('\\')
    || trimmedFile.includes('..')
    || trimmedFile.includes(':')
    || trimmedFile.startsWith('.')
    || path.isAbsolute(trimmedFile)
  ) {
    return {
      ok: false,
      code: 'path_denied',
      message: `禁止路径穿越或非单级文件名：${trimmedFile}`,
    };
  }

  if (!trimmedFile.toLowerCase().endsWith('.md') || trimmedFile.length <= 3) {
    return {
      ok: false,
      code: 'path_denied',
      message: '仅允许读取 .md 格式的参考模板文件',
    };
  }

  const normalizedSkillName = typeof skillName === 'string' ? skillName.trim() : '';
  const skill = normalizedSkillName ? catalog.byName.get(normalizedSkillName) : undefined;
  if (!skill) {
    return {
      ok: false,
      code: 'not_found',
      message: `未找到技能「${normalizedSkillName}」`,
    };
  }

  try {
    const refsDir = path.resolve(skill.skillDir, 'references');
    if (!fs.existsSync(refsDir) || !fs.statSync(refsDir).isDirectory()) {
      return {
        ok: false,
        code: 'not_found',
        message: `技能「${skill.summary.name}」不包含参考模板目录`,
      };
    }

    const candidatePath = path.resolve(refsDir, trimmedFile);
    if (path.dirname(candidatePath) !== refsDir || path.basename(candidatePath) !== trimmedFile) {
      return {
        ok: false,
        code: 'path_denied',
        message: '目标路径不在技能 references 目录内，已拒绝访问',
      };
    }

    if (!fs.existsSync(candidatePath)) {
      return {
        ok: false,
        code: 'not_found',
        message: `技能「${skill.summary.name}」下未找到参考模板「${trimmedFile}」`,
      };
    }

    const realRootDir = fs.realpathSync(catalog.rootDir);
    const realSkillDir = fs.realpathSync(skill.skillDir);
    const realRefsDir = fs.realpathSync(refsDir);
    const realCandidate = fs.realpathSync(candidatePath);
    if (
      !isWithinDirectory(realSkillDir, realRootDir)
      || !isWithinDirectory(realRefsDir, realSkillDir)
      || !isWithinDirectory(realCandidate, realRefsDir)
    ) {
      return {
        ok: false,
        code: 'path_denied',
        message: '检测到符号链接越界，已拒绝读取参考模板',
      };
    }

    if (!fs.statSync(realCandidate).isFile()) {
      return {
        ok: false,
        code: 'path_denied',
        message: '参考模板路径必须指向普通文件',
      };
    }

    const content = fs.readFileSync(realCandidate, 'utf8');
    return {
      ok: true,
      skillName: skill.summary.name,
      fileName: trimmedFile,
      resolvedPath: realCandidate,
      content,
    };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        ok: false,
        code: 'not_found',
        message: `技能「${skill.summary.name}」下未找到参考模板「${trimmedFile}」`,
      };
    }
    if (code === 'EACCES' || code === 'EPERM' || code === 'ELOOP') {
      return {
        ok: false,
        code: 'path_denied',
        message: '没有权限或检测到异常链接，暂时无法读取参考模板',
      };
    }
    return {
      ok: false,
      code: 'not_found',
      message: '读取参考模板时发生异常，请稍后重试',
    };
  }
};

/**
 * 创建单次 Agent 运行期技能状态容器。
 */
export const createRunSkillState = (
  emotionLevel?: AgentEmotionLevel,
): RunSkillState => ({
  activePrimary: null,
  activeOverlays: [],
  loadedHistory: [],
  effectiveAllowedTools: null,
  ...(emotionLevel !== undefined ? { emotionLevel } : {}),
});

/**
 * 读取当前运行态生效的技能工具权限白名单（`null` 表示技能层未额外收窄）。
 */
export const getEffectiveAllowedTools = (
  state: RunSkillState,
): ReadonlySet<string> | null => state.effectiveAllowedTools;

export interface SerializedRunSkillState {
  activePrimary: string | null;
  activeOverlays: string[];
  loadedHistory: string[];
  effectiveAllowedTools: string[] | null;
  emotionLevel?: AgentEmotionLevel;
}

/**
 * 将运行态技能状态转为可 JSON 持久化的纯对象（把 ReadonlySet 转为 string[]，避免 HITL 暂停序列化丢失）。
 */
export const serializeRunSkillState = (state: RunSkillState): SerializedRunSkillState => ({
  activePrimary: state.activePrimary,
  activeOverlays: [...state.activeOverlays],
  loadedHistory: [...state.loadedHistory],
  effectiveAllowedTools: state.effectiveAllowedTools
    ? [...state.effectiveAllowedTools]
    : null,
  ...(state.emotionLevel !== undefined ? { emotionLevel: state.emotionLevel } : {}),
});

const recomputeAllowedToolsFromCatalog = (
  activeNames: readonly string[],
  catalog: SkillCatalog,
): {
  allKnownInCatalog: boolean;
  anyDeclaredGuardrail: boolean;
  recomputed: Set<string> | null;
} => {
  let allKnownInCatalog = activeNames.length > 0;
  let anyDeclaredGuardrail = false;
  let recomputed: Set<string> | null = null;

  for (const skillName of activeNames) {
    const record = catalog.byName.get(skillName);
    if (!record) {
      allKnownInCatalog = false;
      continue;
    }
    const declared = record.summary.allowedTools;
    if (Array.isArray(declared)) {
      anyDeclaredGuardrail = true;
      const declaredSet = new Set(declared);
      if (recomputed === null) {
        recomputed = declaredSet;
      } else {
        const prevAllowed: Set<string> = recomputed;
        recomputed = new Set([...prevAllowed].filter((tool) => declaredSet.has(tool)));
      }
    }
  }

  return {
    allKnownInCatalog,
    anyDeclaredGuardrail,
    recomputed,
  };
};

/**
 * 从 HITL 检查点反序列化恢复运行态技能状态，兼容 string[]、Set 以及早期被 JSON 序列化成 `{}` 的旧检查点。
 * 仅声明了 `allowedTools` 的护栏技能（如 `local-recall`、`emotional-support`）会恢复收窄集合；
 * 普通流程指引技能（`allowedTools === undefined`）保持 `effectiveAllowedTools = null` 不被收窄。
 */
export const deserializeRunSkillState = (
  raw: unknown,
  catalog?: SkillCatalog,
): RunSkillState | null => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const activePrimary = typeof obj.activePrimary === 'string' && obj.activePrimary.trim()
    ? obj.activePrimary.trim()
    : null;
  const activeOverlays = Array.isArray(obj.activeOverlays)
    ? obj.activeOverlays.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const loadedHistory = Array.isArray(obj.loadedHistory)
    ? obj.loadedHistory.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const activeNames = [
    ...(activePrimary ? [activePrimary] : []),
    ...activeOverlays,
  ];
  const rawAllowed = obj.effectiveAllowedTools;
  let effectiveAllowedTools: ReadonlySet<string> | null = null;

  if (rawAllowed instanceof Set || Array.isArray(rawAllowed)) {
    const entries = [...rawAllowed].filter((item): item is string => typeof item === 'string');
    if (catalog && activeNames.length > 0) {
      const { allKnownInCatalog, anyDeclaredGuardrail, recomputed } = recomputeAllowedToolsFromCatalog(
        activeNames,
        catalog,
      );
      if (anyDeclaredGuardrail && recomputed) {
        effectiveAllowedTools = new Set(entries.filter((tool) => recomputed.has(tool)));
      } else {
        effectiveAllowedTools = allKnownInCatalog && !anyDeclaredGuardrail
          ? null
          : new Set(entries);
      }
    } else {
      effectiveAllowedTools = new Set(entries);
    }
  } else if (catalog && activeNames.length > 0) {
    // 兼容 null/undefined 或早期把 Set 直接 JSON.stringify 成 `{}` 的历史检查点：
    // 只要存在已激活护栏技能，就按护栏声明重新计算权限交集，防止丢失只读收窄。
    const { anyDeclaredGuardrail, recomputed } = recomputeAllowedToolsFromCatalog(
      activeNames,
      catalog,
    );
    effectiveAllowedTools = anyDeclaredGuardrail ? recomputed : null;
  }

  const emotionLevel =
    typeof obj.emotionLevel === 'string' && VALID_EMOTIONS.has(obj.emotionLevel as AgentEmotionLevel)
      ? (obj.emotionLevel as AgentEmotionLevel)
      : undefined;

  return {
    activePrimary,
    activeOverlays,
    loadedHistory,
    effectiveAllowedTools,
    ...(emotionLevel !== undefined ? { emotionLevel } : {}),
  };
};

export const isEmotionBlockedForSkillName = (
  catalog: SkillCatalog,
  skillName: string,
  emotionLevel: AgentEmotionLevel | undefined,
): string | null => {
  if (!emotionLevel) {
    return null;
  }
  const normalized = typeof skillName === 'string' ? skillName.trim() : '';
  const skill = normalized ? catalog.byName.get(normalized) : undefined;
  if (!skill) {
    return null;
  }
  return isEmotionBlockedForSkill(skill, emotionLevel);
};

const isEmotionBlockedForSkill = (
  skill: LoadedSkillRecord,
  emotionLevel: AgentEmotionLevel | undefined,
): string | null => {
  if (!emotionLevel) {
    return null;
  }

  if (Array.isArray(skill.forbidWithEmotion) && skill.forbidWithEmotion.includes(emotionLevel)) {
    return `你现在处于${EMOTION_LEVEL_LABELS[emotionLevel] ?? '比较疲惫'}状态，暂不开启「${formatSkillDisplayName(skill.summary.name)}」。`;
  }

  if (
    skill.maxEmotionAllowed !== undefined
    && EMOTION_SEVERITY[emotionLevel] > EMOTION_SEVERITY[skill.maxEmotionAllowed]
  ) {
    return `你现在${EMOTION_LEVEL_LABELS[emotionLevel] ?? '压力偏大'}，暂不开启「${formatSkillDisplayName(skill.summary.name)}」，先照顾好当下感受。`;
  }

  return null;
};

/**
 * 在当前运行态内激活技能：执行互斥叠加限制、情绪安全护栏及护栏技能工具权限交集收窄（绝不扩权）。
 * 仅声明了 `allowedTools` 的护栏技能会设置或收窄 `effectiveAllowedTools`；
 * 普通流程指引技能（`allowedTools === undefined`）保持既有权限状态不变。
 */
export const activateSkillInRun = (
  state: RunSkillState,
  skill: LoadedSkillRecord,
  options?: ActivateSkillOptions,
): SkillActivationResult => {
  const effectiveEmotion = options?.emotionLevel ?? state.emotionLevel;

  const emotionRejection = isEmotionBlockedForSkill(skill, effectiveEmotion);
  if (emotionRejection) {
    return {
      ok: false,
      code: 'emotion_blocked',
      message: emotionRejection,
    };
  }

  const effectiveName = skill.summary.name;

  const alreadyActive =
    state.activePrimary === effectiveName
    || state.activeOverlays.includes(effectiveName);

  if (alreadyActive) {
    if (effectiveEmotion !== undefined) {
      state.emotionLevel = effectiveEmotion;
    }
    return {
      ok: true,
      alreadyActive: true,
      state,
      effectiveAllowedTools: state.effectiveAllowedTools
        ? [...state.effectiveAllowedTools].sort(compareLexicographical)
        : null,
    };
  }

  if (skill.summary.composability === 'primary') {
    if (state.activePrimary !== null && state.activePrimary !== effectiveName) {
      return {
        ok: false,
        code: 'composability_conflict',
        message: `当前正在进行「${formatSkillDisplayName(state.activePrimary)}」，本轮暂不同时切换为「${formatSkillDisplayName(effectiveName)}」。`,
      };
    }
  } else if (state.activeOverlays.length >= 1) {
    return {
      ok: false,
      code: 'composability_conflict',
      message: `当前已启用「${formatSkillDisplayName(state.activeOverlays[0])}」，本轮暂不同时叠加「${formatSkillDisplayName(effectiveName)}」。`,
    };
  }

  let nextAllowedTools = state.effectiveAllowedTools;
  const declaredTools = skill.summary.allowedTools;
  if (Array.isArray(declaredTools)) {
    const declaredSet = new Set(declaredTools);
    if (nextAllowedTools === null) {
      nextAllowedTools = declaredSet;
    } else {
      const intersected = new Set<string>();
      for (const toolName of nextAllowedTools) {
        if (declaredSet.has(toolName)) {
          intersected.add(toolName);
        }
      }
      nextAllowedTools = intersected;
    }
  }

  if (skill.summary.composability === 'primary') {
    state.activePrimary = effectiveName;
  } else {
    state.activeOverlays.push(effectiveName);
  }
  state.loadedHistory.push(effectiveName);
  state.effectiveAllowedTools = nextAllowedTools;
  if (effectiveEmotion !== undefined) {
    state.emotionLevel = effectiveEmotion;
  }

  return {
    ok: true,
    alreadyActive: false,
    state,
    effectiveAllowedTools: nextAllowedTools
      ? [...nextAllowedTools].sort(compareLexicographical)
      : null,
  };
};
