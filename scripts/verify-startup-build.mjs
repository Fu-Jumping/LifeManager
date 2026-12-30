import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(repoRoot, 'dist');
const indexHtmlPath = path.join(distDir, 'index.html');
const lmBootJsPath = path.join(distDir, 'lm-boot.js');
const artifactsDir = path.join(repoRoot, 'artifacts', 'startup');
const summaryPath = path.join(artifactsDir, 'build-summary.json');
const requireUnpacked = process.argv.includes('--require-unpacked');
const skipUnpacked = process.argv.includes('--skip-unpacked');

const failures = [];

if (!fs.existsSync(indexHtmlPath)) {
  failures.push('dist/index.html 不存在，请先执行 npm run build');
} else {
  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');

  if (!indexHtml.includes('id="lm-boot-splash"')) {
    failures.push('dist/index.html 缺少原生 #lm-boot-splash');
  }

  if (!indexHtml.includes('./lm-boot.js')) {
    failures.push('dist/index.html 未引用外部启动脚本 ./lm-boot.js');
  }

  if (indexHtml.includes('vendor-mdxeditor')) {
    failures.push('dist/index.html 仍预加载可避免的 vendor-mdxeditor 资源');
  }

  if (!indexHtml.includes('<html lang="zh-CN">')) {
    failures.push('dist/index.html 缺少 <html lang="zh-CN">');
  }

  if (!indexHtml.includes('<title>青竹</title>')) {
    failures.push('dist/index.html 标题必须为 <title>青竹</title>');
  }

  if (indexHtml.includes('fonts.googleapis.com') || indexHtml.includes('fonts.gstatic.com')) {
    failures.push('dist/index.html 不得包含外部 Google Fonts 引用');
  }

  const cspMatch = indexHtml.match(
    /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i,
  );
  if (!cspMatch) {
    failures.push('dist/index.html 缺少 Content-Security-Policy 元标签');
  } else {
    const cspContent = cspMatch[1];
    const scriptSrcMatch = cspContent.match(/(?:^|;)\s*script-src\s+([^;]+)/i);
    if (!scriptSrcMatch || /'unsafe-inline'/i.test(scriptSrcMatch[1])) {
      failures.push('dist/index.html 生产 CSP script-src 严禁包含 unsafe-inline');
    }
    const connectSrcMatch = cspContent.match(/(?:^|;)\s*connect-src\s+([^;]+)/i);
    if (!connectSrcMatch || /\bws:/i.test(connectSrcMatch[1]) || /\bws:\/\//i.test(connectSrcMatch[1])) {
      failures.push('dist/index.html 生产 CSP connect-src 严禁包含 ws:');
    }
  }
}

if (!fs.existsSync(lmBootJsPath)) {
  failures.push('dist/lm-boot.js 不存在，请检查 public/lm-boot.js 是否已打包输出');
} else {
  const lmBootSource = fs.readFileSync(lmBootJsPath, 'utf8');
  if (!lmBootSource.includes('window.__lmRawDbSnapshotPromise')) {
    failures.push('dist/lm-boot.js 未保留启动阶段 raw dbRead 预发起逻辑');
  }
}

const assetsDir = path.join(distDir, 'assets');
const chunks = [];
const MAX_FONT_ASSET_BYTES = 2 * 1024 * 1024;
if (fs.existsSync(assetsDir)) {
  for (const fileName of fs.readdirSync(assetsDir)) {
    const filePath = path.join(assetsDir, fileName);
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) continue;

    if (/\.otf$/i.test(fileName)) {
      failures.push(`dist/assets/ 禁止包含未子集化的 .otf 字体产物: ${fileName}`);
    }

    if (/\.(woff2?|ttf|otf|eot)$/i.test(fileName) && stat.size > MAX_FONT_ASSET_BYTES) {
      failures.push(
        `dist/assets/ 字体资源体积超过 2 MiB 上限: ${fileName} (${Math.round((stat.size / 1024 / 1024) * 100) / 100} MiB)`,
      );
    }

    if (!/\.(js|css)$/.test(fileName)) continue;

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

const extractStaticImports = (source) => {
  const deps = new Set();
  for (const match of source.matchAll(/\bimport\s*(?:\*[^;]*?\bfrom|[\w${},\s]+?\bfrom)\s*["']\.\/([^"']+)["']/g)) {
    if (chunkByName.has(match[1])) {
      deps.add(match[1]);
    }
  }
  for (const match of source.matchAll(/\bimport\s*["']\.\/([^"']+)["']/g)) {
    if (chunkByName.has(match[1])) {
      deps.add(match[1]);
    }
  }
  return Array.from(deps);
};

for (const chunk of jsChunks) {
  const source = fs.readFileSync(path.join(assetsDir, chunk.fileName), 'utf8');
  const imports = extractStaticImports(source);
  staticImportGraph.set(chunk.fileName, imports);

  if (
    chunk.fileName.startsWith('App-')
    && imports.some((fileName) => fileName.includes('vendor-mdxeditor'))
  ) {
    failures.push('App 入口 chunk 静态引用了 vendor-mdxeditor');
  }
}

const collectTransitiveImports = (entryFileName) => {
  const visited = new Set();
  const queue = [...(staticImportGraph.get(entryFileName) ?? [])];
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next || visited.has(next)) continue;
    visited.add(next);
    for (const dep of staticImportGraph.get(next) ?? []) {
      if (!visited.has(dep)) {
        queue.push(dep);
      }
    }
  }
  return visited;
};

const chartIsolatedPrefixes = [
  'App-',
  'SidebarMenuDnd-',
  'TaskManager-',
  'TomorrowPlanningModal-',
];

for (const chunk of jsChunks) {
  if (!chartIsolatedPrefixes.some((prefix) => chunk.fileName.startsWith(prefix))) {
    continue;
  }
  const transitiveImports = collectTransitiveImports(chunk.fileName);
  const reachedCharts = Array.from(transitiveImports).filter((dep) => dep.startsWith('vendor-charts-'));
  if (reachedCharts.length > 0) {
    failures.push(`${chunk.fileName} 存在静态传递依赖到达图表块: ${reachedCharts.join(', ')}`);
  }
}

for (const chunk of jsChunks) {
  if (!chunk.fileName.startsWith('SplashScreen-')) {
    continue;
  }
  const transitiveImports = collectTransitiveImports(chunk.fileName);
  const reachedApp = Array.from(transitiveImports).filter((dep) => dep.startsWith('App-'));
  if (reachedApp.length > 0) {
    failures.push(`${chunk.fileName} 存在静态传递依赖到达 App 入口块: ${reachedApp.join(', ')}`);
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
const buildFiles = Array.isArray(packageJson.build?.files) ? packageJson.build.files : [];
const asarUnpack = Array.isArray(packageJson.build?.asarUnpack) ? packageJson.build.asarUnpack : [];
const hasDistCliFile = buildFiles.includes('dist-cli/**/*');
const hasDistCliUnpack =
  asarUnpack.includes('dist-cli/**/*') || asarUnpack.includes('dist-cli/lm-cli.mjs');
const hasKoffiNativeUnpack = asarUnpack.includes('**/node_modules/@koromix/koffi-*/**');
const badBroadKoffiUnpack = asarUnpack.filter(
  (item) => typeof item === 'string' && /^(?:\*\*\/)?node_modules\/koffi(?:\/\*\*|\/\*|\/)?$/.test(item),
);
const badDistElectronUnpack = asarUnpack.filter(
  (item) => typeof item === 'string' && item.startsWith('dist-electron/'),
);
const asarConfigOk =
  hasDistCliFile
  && hasDistCliUnpack
  && hasKoffiNativeUnpack
  && badBroadKoffiUnpack.length === 0
  && badDistElectronUnpack.length === 0;

if (!hasDistCliFile) {
  failures.push('package.json build.files 缺少 dist-cli/**/* 配置');
}
if (!hasDistCliUnpack) {
  failures.push('package.json build.asarUnpack 缺少 dist-cli/**/* 配置');
}
if (!hasKoffiNativeUnpack) {
  failures.push('package.json build.asarUnpack 缺少 **/node_modules/@koromix/koffi-*/** 原生二进制解包配置');
}
if (badBroadKoffiUnpack.length > 0) {
  failures.push(
    `package.json build.asarUnpack 应精确解包 **/node_modules/@koromix/koffi-*/** 而非整包 koffi: ${badBroadKoffiUnpack.join(', ')}`,
  );
}
if (badDistElectronUnpack.length > 0) {
  failures.push(
    `package.json build.asarUnpack 严禁包含 dist-electron/ 子路径（会触发父目录 unpacked 传播 bug）: ${badDistElectronUnpack.join(', ')}`,
  );
}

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

const EXPECTED_FOCUS_EXTENSION_FILES = [
  'manifest.json',
  'background.js',
  'ruleBuilder.js',
  'blocked.html',
  'blocked.css',
  'blocked.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
];

const hasFocusExtensionExtraResource = extraResources.some(
  (item) =>
    item
    && item.from === 'dist-extension/focus-guard-chromium'
    && item.to === 'focus-guard-extension',
);
if (!hasFocusExtensionExtraResource) {
  failures.push(
    'package.json build.extraResources 缺少 dist-extension/focus-guard-chromium -> focus-guard-extension 配置',
  );
}

const sourceSkillsDir = path.join(repoRoot, 'electron', 'ai', 'skills');
const expectedSkillMdFiles = collectRelativeFiles(sourceSkillsDir, (rel) =>
  rel.toLowerCase().endsWith('.md'),
);
const releaseVersionDir = path.join(repoRoot, 'release', String(packageJson.version ?? ''));
const findUnpackedResourcesDirs = () => {
  const dirs = [];
  const winResources = path.join(releaseVersionDir, 'win-unpacked', 'resources');
  if (fs.existsSync(winResources)) dirs.push(winResources);
  const linuxResources = path.join(releaseVersionDir, 'linux-unpacked', 'resources');
  if (fs.existsSync(linuxResources)) dirs.push(linuxResources);
  if (fs.existsSync(releaseVersionDir)) {
    for (const entry of fs.readdirSync(releaseVersionDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('mac')) continue;
      const macResources = path.join(
        releaseVersionDir,
        entry.name,
        `${packageJson.build?.productName ?? '青竹'}.app`,
        'Contents',
        'Resources',
      );
      if (fs.existsSync(macResources)) dirs.push(macResources);
    }
  }
  return dirs;
};

const readAsarHeader = (asarPath) => {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const sizeBuf = Buffer.alloc(16);
    const headerMetaRead = fs.readSync(fd, sizeBuf, 0, 16, 0);
    if (headerMetaRead !== 16) {
      throw new Error('app.asar 头部长度不足 16 字节');
    }
    const headerSize = sizeBuf.readUInt32LE(12);
    const headerBuf = Buffer.alloc(headerSize);
    const headerRead = fs.readSync(fd, headerBuf, 0, headerSize, 16);
    if (headerRead !== headerSize) {
      throw new Error('app.asar JSON 头部读取不完整');
    }
    return JSON.parse(headerBuf.toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
};

const getAsarEntry = (header, relPath) => {
  let current = header;
  for (const segment of relPath.split('/')) {
    if (!current || !current.files || !Object.prototype.hasOwnProperty.call(current.files, segment)) {
      return null;
    }
    current = current.files[segment];
  }
  return current;
};

const unpackedResourcesDirs = skipUnpacked ? [] : findUnpackedResourcesDirs();
const unpackedResourcesDir = unpackedResourcesDirs[0] ?? null;
let packagedSkillsStatus = 'skipped_no_unpacked';
let packagedSkillMdCount = 0;
let packagedSkillLeakedTsFiles = [];
let packagedFocusExtensionStatus = 'skipped_no_unpacked';
let packagedFocusExtensionFileCount = 0;
let packagedFocusExtensionLeakedTestFiles = [];
let packagedAsarStatus = 'skipped_no_unpacked';
let packagedAsarDetails = {};

if (unpackedResourcesDirs.length === 0) {
  if (requireUnpacked) {
    packagedSkillsStatus = 'missing_unpacked';
    packagedFocusExtensionStatus = 'missing_unpacked';
    packagedAsarStatus = 'missing_unpacked';
    failures.push(`未找到已解包的打包产物目录（${path.relative(repoRoot, releaseVersionDir)}）`);
  }
} else {
  for (const currentUnpackedResourcesDir of unpackedResourcesDirs) {
    const unpackedSkillsDir = path.join(currentUnpackedResourcesDir, 'skills');
    const unpackedFocusExtensionDir = path.join(currentUnpackedResourcesDir, 'focus-guard-extension');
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

  if (!fs.existsSync(unpackedFocusExtensionDir)) {
    packagedFocusExtensionStatus = 'missing_dir';
    failures.push(`打包产物缺少浏览器伴侣插件目录: ${path.relative(repoRoot, unpackedFocusExtensionDir)}`);
  } else {
    const packagedExtFiles = collectRelativeFiles(unpackedFocusExtensionDir, () => true);
    packagedFocusExtensionLeakedTestFiles = packagedExtFiles.filter((rel) =>
      /\.test\.[a-z]+$/i.test(rel),
    );
    const packagedExtSet = new Set(packagedExtFiles);
    const missingExtFiles = EXPECTED_FOCUS_EXTENSION_FILES.filter((rel) => !packagedExtSet.has(rel));
    packagedFocusExtensionFileCount = EXPECTED_FOCUS_EXTENSION_FILES.filter((rel) =>
      packagedExtSet.has(rel),
    ).length;

    let manifestValid = false;
    const packagedManifestPath = path.join(unpackedFocusExtensionDir, 'manifest.json');
    if (fs.existsSync(packagedManifestPath)) {
      try {
        const parsedManifest = JSON.parse(fs.readFileSync(packagedManifestPath, 'utf8'));
        manifestValid = parsedManifest?.manifest_version === 3;
      } catch {
        manifestValid = false;
      }
    }

    if (missingExtFiles.length > 0) {
      packagedFocusExtensionStatus = 'incomplete';
      failures.push(`打包产物 focus-guard-extension 目录缺失必需文件: ${missingExtFiles.join(', ')}`);
    } else if (packagedFocusExtensionLeakedTestFiles.length > 0) {
      packagedFocusExtensionStatus = 'leaked_test';
      failures.push(
        `打包产物 focus-guard-extension 目录意外包含测试文件: ${packagedFocusExtensionLeakedTestFiles.join(', ')}`,
      );
    } else if (!manifestValid) {
      packagedFocusExtensionStatus = 'invalid_manifest';
      failures.push('打包产物 focus-guard-extension/manifest.json 解析失败或 manifest_version !== 3');
    } else {
      packagedFocusExtensionStatus = 'ok';
    }
  }

  const asarPath = path.join(currentUnpackedResourcesDir, 'app.asar');
  const unpackedCliBin = path.join(currentUnpackedResourcesDir, 'app.asar.unpacked', 'bin', 'lm.mjs');
  const unpackedCliBundle = path.join(
    currentUnpackedResourcesDir,
    'app.asar.unpacked',
    'dist-cli',
    'lm-cli.mjs',
  );
  const unpackedKoromixDir = path.join(
    currentUnpackedResourcesDir,
    'app.asar.unpacked',
    'node_modules',
    '@koromix',
  );
  if (!fs.existsSync(asarPath)) {
    packagedAsarStatus = 'missing_asar';
    failures.push(`打包产物缺少 app.asar: ${path.relative(repoRoot, asarPath)}`);
  } else {
    const header = readAsarHeader(asarPath);
    const mainEntry = getAsarEntry(header, 'dist-electron/main.js');
    const preloadEntry = getAsarEntry(header, 'dist-electron/preload.mjs');
    const mainPackedOk = Boolean(mainEntry && !mainEntry.unpacked && typeof mainEntry.offset === 'string');
    const preloadPackedOk = Boolean(
      preloadEntry && !preloadEntry.unpacked && typeof preloadEntry.offset === 'string',
    );
    const cliBinExists = fs.existsSync(unpackedCliBin);
    const cliBundleExists = fs.existsSync(unpackedCliBundle);
    const unpackedKoffiNodeFiles = collectRelativeFiles(unpackedKoromixDir, (rel) =>
      /^koffi-[^/]+\/.*\.node$/i.test(rel),
    );
    const koffiNativeUnpacked = unpackedKoffiNodeFiles.length > 0;
    packagedAsarDetails = {
      mainPackedOk,
      preloadPackedOk,
      cliBinExists,
      cliBundleExists,
      koffiNativeUnpacked,
    };

    if (!mainPackedOk) {
      failures.push('app.asar 头部中的 dist-electron/main.js 缺失或被误标为 unpacked');
    }
    if (!preloadPackedOk) {
      failures.push('app.asar 头部中的 dist-electron/preload.mjs 缺失或被误标为 unpacked');
    }
    if (!cliBinExists) {
      failures.push(`打包产物缺少 app.asar.unpacked/bin/lm.mjs: ${path.relative(repoRoot, unpackedCliBin)}`);
    }
    if (!cliBundleExists) {
      failures.push(
        `打包产物缺少 app.asar.unpacked/dist-cli/lm-cli.mjs: ${path.relative(repoRoot, unpackedCliBundle)}`,
      );
    }
    if (!koffiNativeUnpacked) {
      failures.push(
        `打包产物缺少 app.asar.unpacked/node_modules/@koromix/koffi-*/**/*.node 原生模块: ${path.relative(repoRoot, unpackedKoromixDir)}`,
      );
    }

    packagedAsarStatus =
      mainPackedOk && preloadPackedOk && cliBinExists && cliBundleExists && koffiNativeUnpacked
        ? 'ok'
        : 'invalid';
  }
  }
}

const MAX_STARTUP_CLOSURE_RAW_BYTES = Math.round(1.8 * 1024 * 1024);
const MAX_STARTUP_CLOSURE_GZIP_BYTES = 600 * 1024;
const startupClosureJsFiles = [];
let startupClosureRawBytes = 0;
let startupClosureGzipBytes = 0;

if (fs.existsSync(indexHtmlPath)) {
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const seenRelPaths = new Set();
  const candidateUrls = [];
  for (const match of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    if (match[1]) candidateUrls.push(match[1]);
  }
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel=["']modulepreload["']/i.test(tag)) continue;
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    if (hrefMatch?.[1]) candidateUrls.push(hrefMatch[1]);
  }
  for (const rawUrl of candidateUrls) {
    const cleanUrl = rawUrl.split(/[?#]/)[0].replace(/^\.\//, '').replace(/^\/+/, '');
    if (!cleanUrl.toLowerCase().endsWith('.js')) continue;
    if (seenRelPaths.has(cleanUrl)) continue;
    seenRelPaths.add(cleanUrl);
    const fullPath = path.join(distDir, cleanUrl);
    if (!fs.existsSync(fullPath)) {
      failures.push(`dist/index.html 引用的启动 JS 资源不存在: ${cleanUrl}`);
      continue;
    }
    const content = fs.readFileSync(fullPath);
    const gzipBytes = zlib.gzipSync(content).length;
    startupClosureJsFiles.push({
      file: cleanUrl,
      rawBytes: content.length,
      gzipBytes,
    });
    startupClosureRawBytes += content.length;
    startupClosureGzipBytes += gzipBytes;
  }

  if (startupClosureRawBytes > MAX_STARTUP_CLOSURE_RAW_BYTES) {
    failures.push(
      `启动闭包 JS 原始体积超标: ${(startupClosureRawBytes / 1024 / 1024).toFixed(2)} MiB > 1.80 MiB`,
    );
  }
  if (startupClosureGzipBytes > MAX_STARTUP_CLOSURE_GZIP_BYTES) {
    failures.push(
      `启动闭包 JS gzip 体积超标: ${(startupClosureGzipBytes / 1024).toFixed(1)} KiB > 600.0 KiB`,
    );
  }
}

const MAX_ASSET_ICO_BYTES = 100 * 1024;
const distIcoFiles = collectRelativeFiles(distDir, (rel) => rel.toLowerCase().endsWith('.ico'));
const logoIcoFiles = distIcoFiles.filter((rel) => /^logo.*\.ico$/i.test(path.posix.basename(rel)));
if (logoIcoFiles.length > 1) {
  failures.push(`dist/ 下存在重复的 logo*.ico 产物 (>1): ${logoIcoFiles.join(', ')}`);
}
if (fs.existsSync(assetsDir)) {
  for (const fileName of fs.readdirSync(assetsDir)) {
    if (!fileName.toLowerCase().endsWith('.ico')) continue;
    const filePath = path.join(assetsDir, fileName);
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size > MAX_ASSET_ICO_BYTES) {
      failures.push(
        `dist/assets/ 存在超大 .ico 产物 (> 100 KiB): ${fileName} (${Math.round((stat.size / 1024) * 10) / 10} KiB)`,
      );
    }
  }
}

const summary = {
  generatedAt: new Date().toISOString(),
  bootSplash: !failures.some((failure) => failure.includes('boot-splash')),
  rawDbReadPrewarm: !failures.some(
    (failure) => failure.includes('raw dbRead') || failure.includes('lm-boot.js'),
  ),
  mdxEditorEntryPreloadAbsent: !failures.some((failure) => failure.includes('vendor-mdxeditor')),
  splashIsolatedFromApp: !failures.some((failure) => failure.includes('SplashScreen-')),
  staticChunkGraphAcyclic: !failures.some((failure) => failure.includes('循环依赖')),
  startupClosureJs: {
    files: startupClosureJsFiles,
    rawBytes: startupClosureRawBytes,
    rawMiB: Math.round((startupClosureRawBytes / 1024 / 1024) * 1000) / 1000,
    gzipBytes: startupClosureGzipBytes,
    gzipKiB: Math.round((startupClosureGzipBytes / 1024) * 10) / 10,
    maxRawBytes: MAX_STARTUP_CLOSURE_RAW_BYTES,
    maxGzipBytes: MAX_STARTUP_CLOSURE_GZIP_BYTES,
  },
  icoAssets: {
    logoIcoCount: logoIcoFiles.length,
    logoIcoFiles,
  },
  packagedAsar: {
    configOk: asarConfigOk,
    status: packagedAsarStatus,
    ...packagedAsarDetails,
  },
  packagedSkills: {
    extraResourceConfigured: hasSkillsExtraResource,
    status: packagedSkillsStatus,
    expectedMarkdownCount: expectedSkillMdFiles.length,
    packagedMarkdownCount: packagedSkillMdCount,
    leakedTsCount: packagedSkillLeakedTsFiles.length,
  },
  packagedFocusExtension: {
    extraResourceConfigured: hasFocusExtensionExtraResource,
    status: packagedFocusExtensionStatus,
    expectedFileCount: EXPECTED_FOCUS_EXTENSION_FILES.length,
    packagedFileCount: packagedFocusExtensionFileCount,
    leakedTestCount: packagedFocusExtensionLeakedTestFiles.length,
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
console.log(`- splash isolated from App: ${summary.splashIsolatedFromApp ? 'ok' : 'coupled'}`);
console.log(`- static chunk graph acyclic: ${summary.staticChunkGraphAcyclic ? 'ok' : 'cyclic'}`);
console.log(
  `- startup closure JS: ${summary.startupClosureJs.rawMiB} MiB raw (${summary.startupClosureJs.gzipKiB} KiB gzip, ${summary.startupClosureJs.files.length} files)`,
);
console.log(`- logo*.ico count: ${summary.icoAssets.logoIcoCount}`);
console.log(
  `- packaged asar: ${summary.packagedAsar.status} (config=${summary.packagedAsar.configOk ? 'ok' : 'invalid'})`,
);
console.log(
  `- packaged skills: ${summary.packagedSkills.status} (${summary.packagedSkills.packagedMarkdownCount}/${summary.packagedSkills.expectedMarkdownCount} md, config=${summary.packagedSkills.extraResourceConfigured ? 'ok' : 'missing'})`,
);
console.log(
  `- packaged focus-guard-extension: ${summary.packagedFocusExtension.status} (${summary.packagedFocusExtension.packagedFileCount}/${summary.packagedFocusExtension.expectedFileCount} files, config=${summary.packagedFocusExtension.extraResourceConfigured ? 'ok' : 'missing'})`,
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
