import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

const appCss = readFileSync(resolve(ROOT, 'src/index.css'), 'utf8');

const checks = [
  {
    name: 'Ant Design icon SVGs stay visually unclipped',
    pattern: /\.anticon\s+svg\s*\{[\s\S]*overflow:\s*visible\s*;/,
  },
  {
    name: 'Button icon wrappers do not shrink in tight layouts',
    pattern: /\.ant-btn\s+\.ant-btn-icon,\s*\r?\n\.ant-btn\s+\.anticon\s*\{[\s\S]*overflow:\s*visible\s*;[\s\S]*flex-shrink:\s*0\s*;/,
  },
];

const failures = checks
  .filter((check) => !check.pattern.test(appCss))
  .map((check) => check.name);

const SHAPE_ELEMENT_RE = /<(path|circle|rect|polygon|polyline|line|ellipse)\b/i;
const CLIP_PATH_BLOCK_RE = /<clipPath\b[^>]*>([\s\S]*?)<\/clipPath>/gi;
const SELF_CLOSING_CLIP_PATH_RE = /<clipPath\b[^>]*\/>/i;
const URL_REF_RE = /url\(\s*#([^)'"\s]+)\s*\)/gi;
const ID_ATTR_RE = /\bid\s*=\s*["']([^"']+)["']/gi;

function validateIconSvgMarkup(label, markup) {
  if (!SHAPE_ELEMENT_RE.test(markup)) {
    failures.push(`${label}: contains no drawable SVG shape elements`);
  }

  if (SELF_CLOSING_CLIP_PATH_RE.test(markup)) {
    failures.push(`${label}: contains empty self-closing <clipPath/>`);
  }

  CLIP_PATH_BLOCK_RE.lastIndex = 0;
  let clipMatch;
  while ((clipMatch = CLIP_PATH_BLOCK_RE.exec(markup)) !== null) {
    const clipBody = clipMatch[1];
    if (!/<(path|circle|rect|polygon|polyline|line|ellipse|use)\b/i.test(clipBody)) {
      failures.push(`${label}: contains empty <clipPath> without child geometry`);
    }
  }

  const definedIds = new Set();
  ID_ATTR_RE.lastIndex = 0;
  let idMatch;
  while ((idMatch = ID_ATTR_RE.exec(markup)) !== null) {
    definedIds.add(idMatch[1]);
  }

  URL_REF_RE.lastIndex = 0;
  let refMatch;
  while ((refMatch = URL_REF_RE.exec(markup)) !== null) {
    const targetId = refMatch[1];
    if (!definedIds.has(targetId)) {
      failures.push(`${label}: references missing id "#${targetId}" via url(#${targetId})`);
    }
  }
}

function loadIconRegistry() {
  const registryPath = resolve(ROOT, 'src/assets/figma-icons/iconRegistry.ts');
  const source = readFileSync(registryPath, 'utf8');
  const match = source.match(/export const FIGMA_ICON_REGISTRY = (\{[\s\S]*?\}) as const satisfies Record<string, FigmaIconEntry>;/);
  if (!match) {
    failures.push('iconRegistry.ts: failed to parse FIGMA_ICON_REGISTRY');
    return {};
  }
  return JSON.parse(match[1]);
}

const registry = loadIconRegistry();
const registryNames = Object.keys(registry);
if (registryNames.length === 0) {
  failures.push('iconRegistry.ts: FIGMA_ICON_REGISTRY is empty');
}

for (const name of registryNames) {
  const entry = registry[name];
  if (!entry || typeof entry.inner !== 'string') {
    failures.push(`iconRegistry[${name}]: missing inner SVG markup`);
    continue;
  }
  validateIconSvgMarkup(`iconRegistry[${name}]`, entry.inner);
}

const svgDir = resolve(ROOT, 'src/assets/figma-icons/svg');
const svgFiles = readdirSync(svgDir).filter((file) => file.endsWith('.svg'));
if (svgFiles.length === 0) {
  failures.push('src/assets/figma-icons/svg: no .svg files found');
}

for (const file of svgFiles) {
  const content = readFileSync(resolve(svgDir, file), 'utf8');
  validateIconSvgMarkup(`svg/${file}`, content);
}

if (failures.length > 0) {
  console.error('Icon clipping verification failed:');
  failures.forEach((failure) => {
    console.error(`- ${failure}`);
  });
  process.exit(1);
}

console.log(`Icon clipping verification passed (${registryNames.length} registry icons, ${svgFiles.length} SVG files).`);
