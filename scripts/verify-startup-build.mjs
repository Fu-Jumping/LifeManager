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

const summary = {
  generatedAt: new Date().toISOString(),
  bootSplash: !failures.some((failure) => failure.includes('boot-splash')),
  rawDbReadPrewarm: !failures.some((failure) => failure.includes('raw dbRead')),
  mdxEditorEntryPreloadAbsent: !failures.some((failure) => failure.includes('vendor-mdxeditor')),
  staticChunkGraphAcyclic: !failures.some((failure) => failure.includes('循环依赖')),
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

for (const chunk of summary.largestChunks) {
  console.log(`- ${chunk.fileName}: ${chunk.kib} KiB`);
}

if (failures.length > 0) {
  failures.forEach((failure) => {
    console.error(`FAIL: ${failure}`);
  });
  process.exitCode = 1;
}
