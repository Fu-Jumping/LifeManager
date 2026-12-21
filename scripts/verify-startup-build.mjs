import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(repoRoot, 'dist');
const indexHtmlPath = path.join(distDir, 'index.html');
const artifactsDir = path.join(repoRoot, 'artifacts', 'startup');
const summaryPath = path.join(artifactsDir, 'build-summary.json');

const failures = [];

if (!fs.existsSync(indexHtmlPath)) {
  failures.push('dist/index.html 不存在，请先执行 npm run build');
} else {
  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');

  if (!indexHtml.includes('id="lm-boot-splash"')) {
    failures.push('dist/index.html 缺少原生 #lm-boot-splash');
  }

  if (indexHtml.includes('vendor-mdxeditor')) {
    failures.push('dist/index.html 仍预加载可避免的 vendor-mdxeditor 资源');
  }

  if (!indexHtml.includes('window.__lmRawDbSnapshotPromise')) {
    failures.push('dist/index.html 未保留启动阶段 raw dbRead 预发起逻辑');
  }
}

const assetsDir = path.join(distDir, 'assets');
const chunks = [];
if (fs.existsSync(assetsDir)) {
  for (const fileName of fs.readdirSync(assetsDir)) {
    if (!/\.(js|css)$/.test(fileName)) continue;

    const filePath = path.join(assetsDir, fileName);
    const stat = fs.statSync(filePath);
    chunks.push({
      fileName,
      bytes: stat.size,
      kib: Math.round((stat.size / 1024) * 10) / 10,
    });
  }
}

chunks.sort((left, right) => right.bytes - left.bytes);

const jsChunks = chunks.filter((chunk) => chunk.fileName.endsWith('.js'));
const chunkByName = new Map(jsChunks.map((chunk) => [chunk.fileName, chunk]));
const staticImportGraph = new Map();

for (const chunk of jsChunks) {
  const source = fs.readFileSync(path.join(assetsDir, chunk.fileName), 'utf8');
  const imports = [...source.matchAll(/import[\s\S]*?from"\.\/([^"]+)"/g)]
    .map((match) => match[1])
    .filter((fileName) => chunkByName.has(fileName));
  staticImportGraph.set(chunk.fileName, imports);

  if (
    chunk.fileName.startsWith('App-')
    && imports.some((fileName) => fileName.includes('vendor-mdxeditor'))
  ) {
    failures.push('App 入口 chunk 静态引用了 vendor-mdxeditor');
  }
}

const visitChunkGraph = (fileName, state, stack) => {
  state.set(fileName, 'visiting');
  stack.push(fileName);

  for (const dependency of staticImportGraph.get(fileName) ?? []) {
    const dependencyState = state.get(dependency);
    if (dependencyState === 'visiting') {
      const cycleStart = stack.indexOf(dependency);
      const cycle = [...stack.slice(cycleStart), dependency];
      failures.push(`检测到静态 chunk 循环依赖: ${cycle.join(' -> ')}`);
      continue;
    }
    if (dependencyState === undefined) {
      visitChunkGraph(dependency, state, stack);
    }
  }

  stack.pop();
  state.set(fileName, 'visited');
};

const chunkVisitState = new Map();
for (const chunk of jsChunks) {
  if (!chunkVisitState.has(chunk.fileName)) {
    visitChunkGraph(chunk.fileName, chunkVisitState, []);
  }
}

const collectRelativeFiles = (rootDir, predicate, currentRel = '') => {
  if (!fs.existsSync(rootDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const rel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRelativeFiles(full, predicate, rel));
    } else if (entry.isFile() && predicate(rel)) {
      results.push(rel);
    }
  }
  return results.sort();
};

const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const extraResources = packageJson.build?.extraResources ?? [];
const hasSkillsExtraResource = extraResources.some(
  (item) =>
    item
    && item.from === 'electron/ai/skills'
    && item.to === 'skills'
    && Array.isArray(item.filter)
    && item.filter.includes('**/*.md'),
);
if (!hasSkillsExtraResource) {
  failures.push('package.json build.extraResources 缺少 electron/ai/skills -> skills (**/*.md) 配置');
}

const sourceSkillsDir = path.join(repoRoot, 'electron', 'ai', 'skills');
const expectedSkillMdFiles = collectRelativeFiles(sourceSkillsDir, (rel) =>
  rel.toLowerCase().endsWith('.md'),
);
const unpackedDir = path.join(repoRoot, 'release', String(packageJson.version ?? ''), 'win-unpacked');
const unpackedSkillsDir = path.join(unpackedDir, 'resources', 'skills');
let packagedSkillsStatus = 'skipped_no_unpacked';
let packagedSkillMdCount = 0;
let packagedSkillLeakedTsFiles = [];

if (fs.existsSync(unpackedDir)) {
  if (!fs.existsSync(unpackedSkillsDir)) {
    packagedSkillsStatus = 'missing_dir';
    failures.push(`打包产物缺少内置技能目录: ${path.relative(repoRoot, unpackedSkillsDir)}`);
  } else {
    const packagedMdFiles = collectRelativeFiles(unpackedSkillsDir, (rel) =>
      rel.toLowerCase().endsWith('.md'),
    );
    packagedSkillLeakedTsFiles = collectRelativeFiles(unpackedSkillsDir, (rel) =>
      /\.(?:ts|tsx|mts|cts)$/i.test(rel),
    );
    const packagedMdSet = new Set(packagedMdFiles);
    const missingMdFiles = expectedSkillMdFiles.filter((rel) => !packagedMdSet.has(rel));
    packagedSkillMdCount = packagedMdFiles.length;

    if (missingMdFiles.length > 0) {
      packagedSkillsStatus = 'incomplete';
      failures.push(`打包产物 skills 目录缺失 Markdown 文件: ${missingMdFiles.join(', ')}`);
    } else if (packagedSkillLeakedTsFiles.length > 0) {
      packagedSkillsStatus = 'leaked_ts';
      failures.push(`打包产物 skills 目录意外包含 TypeScript 文件: ${packagedSkillLeakedTsFiles.join(', ')}`);
    } else {
      packagedSkillsStatus = 'ok';
    }
  }
}

const summary = {
  generatedAt: new Date().toISOString(),
  bootSplash: !failures.some((failure) => failure.includes('boot-splash')),
  rawDbReadPrewarm: !failures.some((failure) => failure.includes('raw dbRead')),
  mdxEditorEntryPreloadAbsent: !failures.some((failure) => failure.includes('vendor-mdxeditor')),
  staticChunkGraphAcyclic: !failures.some((failure) => failure.includes('循环依赖')),
  packagedSkills: {
    extraResourceConfigured: hasSkillsExtraResource,
    status: packagedSkillsStatus,
    expectedMarkdownCount: expectedSkillMdFiles.length,
    packagedMarkdownCount: packagedSkillMdCount,
    leakedTsCount: packagedSkillLeakedTsFiles.length,
  },
  indexPreloads: (() => {
    if (!fs.existsSync(indexHtmlPath)) return [];
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    return [...html.matchAll(/<link rel="modulepreload"[^>]+href="([^"]+)/g)].map((match) => match[1] ?? '');
  })(),
  largestChunks: chunks.slice(0, 12),
  failures,
};

fs.mkdirSync(artifactsDir, { recursive: true });
fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

console.log(`Startup build summary written to ${path.relative(repoRoot, summaryPath)}`);
console.log(`- boot splash: ${summary.bootSplash ? 'ok' : 'missing'}`);
console.log(`- raw dbRead prewarm: ${summary.rawDbReadPrewarm ? 'ok' : 'missing'}`);
console.log(`- mdxeditor entry preload absent: ${summary.mdxEditorEntryPreloadAbsent ? 'ok' : 'present'}`);
console.log(`- static chunk graph acyclic: ${summary.staticChunkGraphAcyclic ? 'ok' : 'cyclic'}`);
console.log(
  `- packaged skills: ${summary.packagedSkills.status} (${summary.packagedSkills.packagedMarkdownCount}/${summary.packagedSkills.expectedMarkdownCount} md, config=${summary.packagedSkills.extraResourceConfigured ? 'ok' : 'missing'})`,
);

for (const chunk of summary.largestChunks) {
  console.log(`- ${chunk.fileName}: ${chunk.kib} KiB`);
}

if (failures.length > 0) {
  failures.forEach((failure) => {
    console.error(`FAIL: ${failure}`);
  });
  process.exitCode = 1;
}
