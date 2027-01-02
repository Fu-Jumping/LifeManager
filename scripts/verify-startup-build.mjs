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

  const parseCspDirectives = (policy) => {
    const directives = new Map();
    const duplicates = new Set();
    for (const rawPart of String(policy ?? '').split(';')) {
      const part = rawPart.trim();
      if (!part) continue;
      const tokens = part.split(/\s+/).filter(Boolean);
      const name = tokens[0].toLowerCase();
      if (directives.has(name)) {
        duplicates.add(name);
        continue;
      }
      directives.set(name, tokens.slice(1).map((token) => token.toLowerCase()));
    }
    return { directives, duplicates };
  };

  const indexHtmlWithoutComments = indexHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!--[\s\S]*$/, '');
  const cspPolicies = [];
  for (const metaMatch of indexHtmlWithoutComments.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = metaMatch[0];
    const httpEquivMatch = tag.match(/(?:^|[\s/])http-equiv\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const httpEquiv = (httpEquivMatch?.[1] ?? httpEquivMatch?.[2] ?? httpEquivMatch?.[3] ?? '').trim().toLowerCase();
    if (httpEquiv !== 'content-security-policy') continue;
    const contentMatch = tag.match(/(?:^|[\s/])content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    cspPolicies.push(contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? contentMatch[3] ?? '') : '');
  }

  if (cspPolicies.length === 0) {
    failures.push('dist/index.html 缺少 Content-Security-Policy 元标签');
  } else {
    cspPolicies.forEach((cspContent, idx) => {
      const labelSuffix = cspPolicies.length > 1 ? `（第 ${idx + 1} 条）` : '';
      const { directives, duplicates } = parseCspDirectives(cspContent);
      if (duplicates.size > 0) {
        failures.push(
          `dist/index.html 生产 CSP${labelSuffix} 存在重复指令（按首次生效原则请移除重复项）: ${Array.from(duplicates).join(', ')}`,
        );
      }
      const defaultSrc = directives.get('default-src');
      if (
        !defaultSrc
        || defaultSrc.length === 0
        || defaultSrc.includes('*')
        || defaultSrc.includes("'unsafe-inline'")
        || defaultSrc.includes("'unsafe-eval'")
      ) {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} default-src 过宽或缺失（严禁 */unsafe-inline/unsafe-eval）`);
      }
      const hasForbiddenScriptSrcToken = (tokens) =>
        !tokens
        || tokens.length === 0
        || tokens.includes("'unsafe-inline'")
        || tokens.includes("'unsafe-eval'")
        || tokens.includes('*')
        || tokens.includes('data:')
        || tokens.includes('blob:');
      const scriptSrc = directives.get('script-src');
      if (hasForbiddenScriptSrcToken(scriptSrc)) {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} script-src 严禁包含 unsafe-inline/unsafe-eval/*/data:/blob:`);
      }
      for (const scriptDirectiveName of ['script-src-elem', 'script-src-attr']) {
        if (!directives.has(scriptDirectiveName)) continue;
        if (hasForbiddenScriptSrcToken(directives.get(scriptDirectiveName))) {
          failures.push(
            `dist/index.html 生产 CSP${labelSuffix} ${scriptDirectiveName} 严禁包含 unsafe-inline/unsafe-eval/*/data:/blob:`,
          );
        }
      }
      const objectSrc = directives.get('object-src');
      if (!objectSrc || objectSrc.length !== 1 || objectSrc[0] !== "'none'") {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} object-src 必须为 'none'`);
      }
      const frameSrc = directives.get('frame-src');
      if (!frameSrc || frameSrc.length !== 1 || frameSrc[0] !== "'none'") {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} frame-src 必须为 'none'`);
      }
      const connectSrc = directives.get('connect-src');
      if (
        !connectSrc
        || connectSrc.length === 0
        || connectSrc.some((token) => token === '*' || /^wss?(?::|$)/i.test(token) || /^https?:$/i.test(token))
      ) {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} connect-src 严禁包含 ws:/wss:/*/http:/https:`);
      }
      const baseUri = directives.get('base-uri');
      if (!baseUri || baseUri.length === 0 || baseUri.includes('*')) {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} base-uri 缺失或包含通配符 *`);
      }
      const formAction = directives.get('form-action');
      if (!formAction || formAction.length !== 1 || formAction[0] !== "'none'") {
        failures.push(`dist/index.html 生产 CSP${labelSuffix} form-action 必须为 'none'`);
      }
    });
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
  for (const match of source.matchAll(/\b(?:import|export)\s*(?:\*[^;]*?\bfrom|[\w${},\s]+?\bfrom)\s*["']\.\/([^"']+)["']/g)) {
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

const appChunks = jsChunks.filter((chunk) => chunk.fileName.startsWith('App-'));
if (appChunks.length === 0) {
  failures.push('dist/assets/ 未匹配到关键分块前缀（请核对 Vite 分块命名）: App-');
}
for (const chunk of appChunks) {
  const transitiveImports = collectTransitiveImports(chunk.fileName);
  const reachedMdx = Array.from(transitiveImports).filter((dep) => dep.includes('vendor-mdxeditor'));
  if (reachedMdx.length > 0) {
    failures.push(`App 入口 chunk 静态引用了 vendor-mdxeditor: ${reachedMdx.join(', ')}`);
  }
}

const chartIsolatedPrefixes = [
  'App-',
  'SidebarMenuDnd-',
  'TaskManager-',
  'TomorrowPlanningModal-',
];

for (const prefix of chartIsolatedPrefixes) {
  const matchedChunks = jsChunks.filter((chunk) => chunk.fileName.startsWith(prefix));
  if (matchedChunks.length === 0) {
    if (prefix !== 'App-') {
      failures.push(`dist/assets/ 未匹配到关键分块前缀（请核对 Vite 分块命名）: ${prefix}`);
    }
    continue;
  }
  for (const chunk of matchedChunks) {
    const transitiveImports = collectTransitiveImports(chunk.fileName);
    const reachedCharts = Array.from(transitiveImports).filter((dep) => dep.startsWith('vendor-charts-'));
    if (reachedCharts.length > 0) {
      failures.push(`${chunk.fileName} 存在静态传递依赖到达图表块: ${reachedCharts.join(', ')}`);
    }
  }
}

const splashChunks = jsChunks.filter((chunk) => chunk.fileName.startsWith('SplashScreen-'));
if (splashChunks.length === 0) {
  failures.push('dist/assets/ 未匹配到关键分块前缀（请核对 Vite 分块命名）: SplashScreen-');
}
for (const chunk of splashChunks) {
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
const hasBetterSqlite3Unpack = asarUnpack.some(
  (item) => typeof item === 'string' && /^(?:\*\*\/)?node_modules\/better-sqlite3(?:\/\*\*|\/\*|\/)?$/.test(item),
);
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
  && hasBetterSqlite3Unpack
  && hasKoffiNativeUnpack
  && badBroadKoffiUnpack.length === 0
  && badDistElectronUnpack.length === 0;

if (!hasDistCliFile) {
  failures.push('package.json build.files 缺少 dist-cli/**/* 配置');
}
if (!hasDistCliUnpack) {
  failures.push('package.json build.asarUnpack 缺少 dist-cli/**/* 配置');
}
if (!hasBetterSqlite3Unpack) {
  failures.push('package.json build.asarUnpack 缺少 **/node_modules/better-sqlite3/** 原生数据库解包配置');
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

const validateFocusExtensionDir = (extDir, label) => {
  if (!fs.existsSync(extDir)) {
    failures.push(`${label}缺少浏览器伴侣插件目录: ${path.relative(repoRoot, extDir)}`);
    return { status: 'missing_dir', fileCount: 0, leakedTests: [] };
  }
  const packagedExtFiles = collectRelativeFiles(extDir, () => true);
  const leakedTests = packagedExtFiles.filter((rel) => /\.test\.[a-z]+$/i.test(rel));
  const packagedExtSet = new Set(packagedExtFiles);
  const missingExtFiles = EXPECTED_FOCUS_EXTENSION_FILES.filter((rel) => !packagedExtSet.has(rel));
  const fileCount = EXPECTED_FOCUS_EXTENSION_FILES.filter((rel) => packagedExtSet.has(rel)).length;

  let manifestValid = false;
  const packagedManifestPath = path.join(extDir, 'manifest.json');
  if (fs.existsSync(packagedManifestPath)) {
    try {
      const parsedManifest = JSON.parse(fs.readFileSync(packagedManifestPath, 'utf8'));
      manifestValid = parsedManifest?.manifest_version === 3;
    } catch {
      manifestValid = false;
    }
  }

  if (missingExtFiles.length > 0) {
    failures.push(`${label} focus-guard-extension 目录缺失必需文件: ${missingExtFiles.join(', ')}`);
    return { status: 'incomplete', fileCount, leakedTests };
  }
  if (leakedTests.length > 0) {
    failures.push(`${label} focus-guard-extension 目录意外包含测试文件: ${leakedTests.join(', ')}`);
    return { status: 'leaked_test', fileCount, leakedTests };
  }
  if (!manifestValid) {
    failures.push(`${label} focus-guard-extension/manifest.json 解析失败或 manifest_version !== 3`);
    return { status: 'invalid_manifest', fileCount, leakedTests };
  }
  return { status: 'ok', fileCount, leakedTests };
};

const checkNonEmptyFile = (absPath, label) => {
  if (!fs.existsSync(absPath)) {
    failures.push(`${label}缺失: ${path.relative(repoRoot, absPath)}`);
    return false;
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile() || stat.size <= 0) {
    failures.push(`${label}为空或不是文件: ${path.relative(repoRoot, absPath)}`);
    return false;
  }
  return true;
};

const prebuiltMainOk = checkNonEmptyFile(path.join(repoRoot, 'dist-electron', 'main.js'), '预打包主进程产物');
const prebuiltPreloadOk = checkNonEmptyFile(path.join(repoRoot, 'dist-electron', 'preload.mjs'), '预打包预加载脚本');
const prebuiltCliOk = checkNonEmptyFile(path.join(repoRoot, 'dist-cli', 'lm-cli.mjs'), '预打包 CLI 产物');
const prebuiltFocusExtensionResult = validateFocusExtensionDir(
  path.join(repoRoot, 'dist-extension', 'focus-guard-chromium'),
  '预打包产物 ',
);

const resolveExpectedNativeTargets = (bundleRel) => {
  const normalized = bundleRel.replace(/\\/g, '/');
  const segments = normalized.split('/');
  const winSeg = segments.find((seg) => /^win(?:-(x64|arm64|ia32))?-unpacked$/i.test(seg));
  if (winSeg) {
    const match = winSeg.match(/^win(?:-(x64|arm64|ia32))?-unpacked$/i);
    return [`win32-${(match?.[1] ?? 'x64').toLowerCase()}`];
  }
  const linuxSeg = segments.find((seg) => /^linux(?:-(x64|arm64|ia32))?-unpacked$/i.test(seg));
  if (linuxSeg) {
    const match = linuxSeg.match(/^linux(?:-(x64|arm64|ia32))?-unpacked$/i);
    return [`linux-${(match?.[1] ?? 'x64').toLowerCase()}`];
  }
  const macSeg = segments.find((seg) => /^mac(?:-(x64|arm64|universal))?$/i.test(seg));
  if (macSeg) {
    const match = macSeg.match(/^mac(?:-(x64|arm64|universal))?$/i);
    const arch = (match?.[1] ?? 'x64').toLowerCase();
    if (arch === 'universal') return ['darwin-x64', 'darwin-arm64'];
    return [`darwin-${arch}`];
  }
  return [];
};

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
    const macEntries = fs
      .readdirSync(releaseVersionDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('mac'))
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of macEntries) {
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

const MAX_ASAR_HEADER_BYTES = 64 * 1024 * 1024;

const readAsarHeader = (asarPath) => {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size < 16) {
      throw new Error('app.asar 头部长度不足 16 字节');
    }
    const sizeBuf = Buffer.alloc(16);
    const headerMetaRead = fs.readSync(fd, sizeBuf, 0, 16, 0);
    if (headerMetaRead !== 16) {
      throw new Error('app.asar 头部长度不足 16 字节');
    }
    const headerSize = sizeBuf.readUInt32LE(12);
    if (headerSize === 0 || headerSize > MAX_ASAR_HEADER_BYTES || 16 + headerSize > stat.size) {
      throw new Error(`app.asar JSON 头部长度异常 (${headerSize} bytes, fileSize=${stat.size})`);
    }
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
let packagedSkillsStatus = 'skipped_no_unpacked';
let packagedSkillMdCount = 0;
let packagedSkillLeakedTsFiles = [];
let packagedFocusExtensionStatus = 'skipped_no_unpacked';
let packagedFocusExtensionFileCount = 0;
let packagedFocusExtensionLeakedTestFiles = [];
let packagedAsarStatus = 'skipped_no_unpacked';
let packagedAsarDetails = {};
const packagedBundles = [];
const recordAggregatedStatus = (current, next) => {
  if (current === 'skipped_no_unpacked') return next;
  if (current === 'ok' && next !== 'ok') return next;
  return current;
};

if (unpackedResourcesDirs.length === 0) {
  if (requireUnpacked) {
    packagedSkillsStatus = 'missing_unpacked';
    packagedFocusExtensionStatus = 'missing_unpacked';
    packagedAsarStatus = 'missing_unpacked';
    failures.push(`未找到已解包的打包产物目录（${path.relative(repoRoot, releaseVersionDir)}）`);
  }
} else {
  let allSkillsOk = true;
  let allExtOk = true;
  let allAsarOk = true;
  let minSkillMdCount = Infinity;
  let minExtFileCount = Infinity;
  const aggregatedAsarBoolFields = {
    mainPackedOk: true,
    preloadPackedOk: true,
    cliBinExists: true,
    cliBundleExists: true,
    koffiNativeUnpacked: true,
    koffiPlatformMatch: true,
    betterSqlite3NativeUnpacked: true,
    betterSqlite3PlatformMatch: true,
  };

  for (const unpackedResourcesDir of unpackedResourcesDirs) {
    const bundleRel = path.relative(repoRoot, unpackedResourcesDir);
    const expectedTargets = resolveExpectedNativeTargets(bundleRel);
    const unpackedSkillsDir = path.join(unpackedResourcesDir, 'skills');
    const unpackedFocusExtensionDir = path.join(unpackedResourcesDir, 'focus-guard-extension');
    let bundleSkillsStatus = 'ok';
    let bundleSkillMdCount = 0;
    let bundleLeakedTs = [];
    let bundleAsarStatus = 'ok';

    if (!fs.existsSync(unpackedSkillsDir)) {
      bundleSkillsStatus = 'missing_dir';
      allSkillsOk = false;
      failures.push(`打包产物缺少内置技能目录: ${path.relative(repoRoot, unpackedSkillsDir)}`);
    } else {
      const packagedMdFiles = collectRelativeFiles(unpackedSkillsDir, (rel) =>
        rel.toLowerCase().endsWith('.md'),
      );
      bundleLeakedTs = collectRelativeFiles(unpackedSkillsDir, (rel) =>
        /\.(?:ts|tsx|mts|cts)$/i.test(rel),
      );
      packagedSkillLeakedTsFiles.push(...bundleLeakedTs);
      const packagedMdSet = new Set(packagedMdFiles);
      const missingMdFiles = expectedSkillMdFiles.filter((rel) => !packagedMdSet.has(rel));
      bundleSkillMdCount = packagedMdFiles.length;

      if (missingMdFiles.length > 0) {
        bundleSkillsStatus = 'incomplete';
        allSkillsOk = false;
        failures.push(
          `打包产物 skills 目录缺失 Markdown 文件 (${bundleRel}): ${missingMdFiles.join(', ')}`,
        );
      } else if (bundleLeakedTs.length > 0) {
        bundleSkillsStatus = 'leaked_ts';
        allSkillsOk = false;
        failures.push(
          `打包产物 skills 目录意外包含 TypeScript 文件 (${bundleRel}): ${bundleLeakedTs.join(', ')}`,
        );
      }
    }
    minSkillMdCount = Math.min(minSkillMdCount, bundleSkillMdCount);
    packagedSkillsStatus = recordAggregatedStatus(packagedSkillsStatus, bundleSkillsStatus);

    const extResult = validateFocusExtensionDir(unpackedFocusExtensionDir, `打包产物 (${bundleRel}) `);
    const bundleExtStatus = extResult.status;
    packagedFocusExtensionLeakedTestFiles.push(...extResult.leakedTests);
    minExtFileCount = Math.min(minExtFileCount, extResult.fileCount);
    if (bundleExtStatus !== 'ok') {
      allExtOk = false;
    }
    packagedFocusExtensionStatus = recordAggregatedStatus(packagedFocusExtensionStatus, bundleExtStatus);

    const asarPath = path.join(unpackedResourcesDir, 'app.asar');
    const unpackedCliBin = path.join(unpackedResourcesDir, 'app.asar.unpacked', 'bin', 'lm.mjs');
    const unpackedCliBundle = path.join(
      unpackedResourcesDir,
      'app.asar.unpacked',
      'dist-cli',
      'lm-cli.mjs',
    );
    const unpackedKoromixDir = path.join(
      unpackedResourcesDir,
      'app.asar.unpacked',
      'node_modules',
      '@koromix',
    );
    const unpackedBetterSqlite3Dir = path.join(
      unpackedResourcesDir,
      'app.asar.unpacked',
      'node_modules',
      'better-sqlite3',
    );
    let bundleAsarDetails = {};
    if (!fs.existsSync(asarPath)) {
      bundleAsarStatus = 'missing_asar';
      allAsarOk = false;
      for (const key of Object.keys(aggregatedAsarBoolFields)) {
        aggregatedAsarBoolFields[key] = false;
      }
      failures.push(`打包产物缺少 app.asar: ${path.relative(repoRoot, asarPath)}`);
    } else {
      let header = null;
      try {
        header = readAsarHeader(asarPath);
      } catch (error) {
        bundleAsarStatus = 'invalid';
        allAsarOk = false;
        for (const key of Object.keys(aggregatedAsarBoolFields)) {
          aggregatedAsarBoolFields[key] = false;
        }
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`打包产物 app.asar 解析失败 (${path.relative(repoRoot, asarPath)}): ${message}`);
      }

      if (header) {
        const mainEntry = getAsarEntry(header, 'dist-electron/main.js');
        const preloadEntry = getAsarEntry(header, 'dist-electron/preload.mjs');
        const mainPackedOk = Boolean(
          mainEntry && !mainEntry.unpacked && typeof mainEntry.offset === 'string',
        );
        const preloadPackedOk = Boolean(
          preloadEntry && !preloadEntry.unpacked && typeof preloadEntry.offset === 'string',
        );
        const cliBinExists = fs.existsSync(unpackedCliBin);
        const cliBundleExists = fs.existsSync(unpackedCliBundle);
        const unpackedKoffiNodeFiles = collectRelativeFiles(unpackedKoromixDir, (rel) =>
          /^koffi-[^/]+\/.*\.node$/i.test(rel),
        );
        const koffiNativeUnpacked = unpackedKoffiNodeFiles.length > 0;
        const koffiPlatformMatch =
          koffiNativeUnpacked
          && expectedTargets.length > 0
          && expectedTargets.every((target) =>
            unpackedKoffiNodeFiles.some((rel) => rel.toLowerCase().startsWith(`koffi-${target}/`)),
          );
        const unpackedBetterSqlite3NodeFiles = collectRelativeFiles(unpackedBetterSqlite3Dir, (rel) =>
          /\.node$/i.test(rel),
        );
        const betterSqlite3NativeUnpacked = unpackedBetterSqlite3NodeFiles.length > 0;
        const betterSqlite3BuildReleaseNodes = unpackedBetterSqlite3NodeFiles.filter((rel) =>
          /^build\/Release\/.*\.node$/i.test(rel),
        );
        const betterSqlite3PrebuildNodes = unpackedBetterSqlite3NodeFiles.filter((rel) =>
          /^prebuilds\/(?:[^/]+\/)*[^/]+\.node$/i.test(rel),
        );
        const betterSqlite3PlatformMatch =
          betterSqlite3NativeUnpacked
          && expectedTargets.length > 0
          && (
            betterSqlite3BuildReleaseNodes.length > 0
            || expectedTargets.every((target) =>
              betterSqlite3PrebuildNodes.some((rel) => {
                const lower = rel.toLowerCase();
                return (
                  lower === `prebuilds/${target}.node`
                  || lower.startsWith(`prebuilds/${target}/`)
                );
              }),
            )
          );

        bundleAsarDetails = {
          expectedTargets,
          mainPackedOk,
          preloadPackedOk,
          cliBinExists,
          cliBundleExists,
          koffiNativeUnpacked,
          koffiPlatformMatch,
          koffiNativeFiles: unpackedKoffiNodeFiles,
          betterSqlite3NativeUnpacked,
          betterSqlite3PlatformMatch,
          betterSqlite3NativeFiles: unpackedBetterSqlite3NodeFiles,
        };
        for (const key of Object.keys(aggregatedAsarBoolFields)) {
          aggregatedAsarBoolFields[key] = aggregatedAsarBoolFields[key] && Boolean(bundleAsarDetails[key]);
        }

        if (!mainPackedOk) {
          failures.push(`app.asar 头部中的 dist-electron/main.js 缺失或被误标为 unpacked (${bundleRel})`);
        }
        if (!preloadPackedOk) {
          failures.push(`app.asar 头部中的 dist-electron/preload.mjs 缺失或被误标为 unpacked (${bundleRel})`);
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
        } else if (!koffiPlatformMatch) {
          failures.push(
            `打包产物 koffi 原生模块平台/架构不匹配 (${bundleRel}, 预期 ${expectedTargets.join(', ') || 'unknown'}): ${unpackedKoffiNodeFiles.join(', ')}`,
          );
        }
        if (!betterSqlite3NativeUnpacked) {
          failures.push(
            `打包产物缺少 app.asar.unpacked/node_modules/better-sqlite3/**/*.node 原生模块: ${path.relative(repoRoot, unpackedBetterSqlite3Dir)}`,
          );
        } else if (!betterSqlite3PlatformMatch) {
          failures.push(
            `打包产物 better-sqlite3 原生模块平台/架构不匹配 (${bundleRel}, 预期 ${expectedTargets.join(', ') || 'unknown'}): ${unpackedBetterSqlite3NodeFiles.join(', ')}`,
          );
        }

        const bundleOk =
          mainPackedOk
          && preloadPackedOk
          && cliBinExists
          && cliBundleExists
          && koffiNativeUnpacked
          && koffiPlatformMatch
          && betterSqlite3NativeUnpacked
          && betterSqlite3PlatformMatch;
        bundleAsarStatus = bundleOk ? 'ok' : 'invalid';
        if (!bundleOk) {
          allAsarOk = false;
        }
      }
    }
    packagedAsarStatus = recordAggregatedStatus(packagedAsarStatus, bundleAsarStatus);

    packagedBundles.push({
      resourcesDir: bundleRel,
      expectedTargets,
      skillsStatus: bundleSkillsStatus,
      skillMdCount: bundleSkillMdCount,
      leakedTsCount: bundleLeakedTs.length,
      focusExtensionStatus: bundleExtStatus,
      focusExtensionFileCount: extResult.fileCount,
      focusExtensionLeakedTestCount: extResult.leakedTests.length,
      asarStatus: bundleAsarStatus,
      asarDetails: bundleAsarDetails,
    });
  }

  packagedSkillMdCount = Number.isFinite(minSkillMdCount) ? minSkillMdCount : 0;
  packagedFocusExtensionFileCount = Number.isFinite(minExtFileCount) ? minExtFileCount : 0;
  packagedAsarDetails = aggregatedAsarBoolFields;
  if (allSkillsOk) packagedSkillsStatus = 'ok';
  if (allExtOk) packagedFocusExtensionStatus = 'ok';
  if (allAsarOk) packagedAsarStatus = 'ok';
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
  const addClosureFile = (cleanUrl, direct) => {
    if (!cleanUrl.toLowerCase().endsWith('.js')) return;
    if (seenRelPaths.has(cleanUrl)) return;
    seenRelPaths.add(cleanUrl);
    const fullPath = path.join(distDir, cleanUrl);
    if (!fs.existsSync(fullPath)) {
      failures.push(`dist/index.html 引用的启动 JS 资源不存在: ${cleanUrl}`);
      return;
    }
    const content = fs.readFileSync(fullPath);
    const gzipBytes = zlib.gzipSync(content).length;
    startupClosureJsFiles.push({
      file: cleanUrl,
      direct,
      rawBytes: content.length,
      gzipBytes,
    });
    startupClosureRawBytes += content.length;
    startupClosureGzipBytes += gzipBytes;
  };

  for (const rawUrl of candidateUrls) {
    const cleanUrl = rawUrl.split(/[?#]/)[0].replace(/^\.\//, '').replace(/^\/+/, '');
    if (!cleanUrl.toLowerCase().endsWith('.js')) continue;
    addClosureFile(cleanUrl, true);
    if (cleanUrl.startsWith('assets/')) {
      const entryName = cleanUrl.slice('assets/'.length);
      if (chunkByName.has(entryName)) {
        for (const dep of collectTransitiveImports(entryName)) {
          addClosureFile(`assets/${dep}`, false);
        }
      }
    }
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
    directFileCount: startupClosureJsFiles.filter((item) => item.direct).length,
    transitiveFileCount: startupClosureJsFiles.length,
    rawBytes: startupClosureRawBytes,
    rawMiB: Math.round((startupClosureRawBytes / 1024 / 1024) * 1000) / 1000,
    gzipBytes: startupClosureGzipBytes,
    gzipKiB: Math.round((startupClosureGzipBytes / 1024) * 10) / 10,
    maxRawBytes: MAX_STARTUP_CLOSURE_RAW_BYTES,
    maxGzipBytes: MAX_STARTUP_CLOSURE_GZIP_BYTES,
  },
  prebuiltArtifacts: {
    mainJsOk: prebuiltMainOk,
    preloadMjsOk: prebuiltPreloadOk,
    cliMjsOk: prebuiltCliOk,
    focusExtensionStatus: prebuiltFocusExtensionResult.status,
    focusExtensionFileCount: prebuiltFocusExtensionResult.fileCount,
  },
  icoAssets: {
    logoIcoCount: logoIcoFiles.length,
    logoIcoFiles,
  },
  packagedAsar: {
    configOk: asarConfigOk,
    status: packagedAsarStatus,
    checkedBundles: packagedBundles.length,
    ...packagedAsarDetails,
  },
  packagedBundles,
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
