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
const TAG_RE = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>/g;
const ATTR_RE = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const SHAPE_TAG_NAMES = new Set(['path', 'circle', 'rect', 'polygon', 'polyline', 'line', 'ellipse']);
const MAX_STROKE_WIDTH_RATIO = 0.125;

function parseAttributes(attrString) {
  const attrs = {};
  ATTR_RE.lastIndex = 0;
  let match;
  while ((match = ATTR_RE.exec(attrString)) !== null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? '';
  }
  return attrs;
}

function parseSvgFile(content) {
  const trimmed = content.trim();
  const match = trimmed.match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>$/i);
  if (!match) {
    return null;
  }
  const attrs = parseAttributes(match[1]);
  return {
    viewBox: attrs.viewbox ?? '',
    inner: match[2].trim(),
  };
}

function validateIconSvgMarkup(label, markup, viewBox = '') {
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

  const viewBoxParts = viewBox.trim().split(/[\s,]+/).map(Number);
  const viewBoxWidth = viewBoxParts.length === 4 && Number.isFinite(viewBoxParts[2]) && viewBoxParts[2] > 0
    ? viewBoxParts[2]
    : null;

  const gStrokeStack = [];
  const seenPathD = new Set();
  TAG_RE.lastIndex = 0;
  let tagMatch;
  while ((tagMatch = TAG_RE.exec(markup)) !== null) {
    const isClosing = tagMatch[1] === '/';
    const tagName = tagMatch[2].toLowerCase();
    const attrString = tagMatch[3];
    const isSelfClosing = tagMatch[4] === '/';

    if (tagName === 'g') {
      if (isClosing) {
        gStrokeStack.pop();
      } else if (!isSelfClosing) {
        const attrs = parseAttributes(attrString);
        if (typeof attrs.stroke === 'string') {
          const strokeVal = attrs.stroke.trim().toLowerCase();
          gStrokeStack.push(strokeVal !== '' && strokeVal !== 'none');
        } else {
          gStrokeStack.push(undefined);
        }
      }
      continue;
    }

    if (isClosing) {
      continue;
    }

    const attrs = parseAttributes(attrString);

    if (attrs['stroke-width'] !== undefined && viewBoxWidth !== null) {
      const strokeWidth = Number.parseFloat(attrs['stroke-width']);
      if (Number.isFinite(strokeWidth) && strokeWidth / viewBoxWidth > MAX_STROKE_WIDTH_RATIO) {
        failures.push(
          `${label}: stroke-width ${strokeWidth} exceeds ${MAX_STROKE_WIDTH_RATIO * 100}% of viewBox width ${viewBoxWidth}`
        );
      }
    }

    if (SHAPE_TAG_NAMES.has(tagName)) {
      const fillVal = (attrs.fill ?? '').trim().toLowerCase();
      const strokeVal = (attrs.stroke ?? '').trim().toLowerCase();
      const hasOwnStroke = strokeVal !== '' && strokeVal !== 'none';
      let inheritedStroke = false;
      for (let i = gStrokeStack.length - 1; i >= 0; i -= 1) {
        if (gStrokeStack[i] !== undefined) {
          inheritedStroke = gStrokeStack[i];
          break;
        }
      }

      if (fillVal === 'none' && !hasOwnStroke && !inheritedStroke) {
        failures.push(`${label}: contains invisible <${tagName} fill="none"> without stroke`);
      }

      if (tagName === 'path' && typeof attrs.d === 'string') {
        const dVal = attrs.d.trim();
        if (seenPathD.has(dVal)) {
          failures.push(`${label}: contains duplicate <path d="...">`);
        } else {
          seenPathD.add(dVal);
        }
      }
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

function loadIconEntries() {
  const entriesPath = resolve(ROOT, 'src/assets/figma-icons/iconEntries.ts');
  const source = readFileSync(entriesPath, 'utf8');
  const entries = {};
  const lineRe = /^export const figmaIcon_([a-zA-Z0-9_]+):\s*FigmaIconEntry\s*=\s*(\{.*\});\s*$/gm;
  let match;
  while ((match = lineRe.exec(source)) !== null) {
    const key = match[1];
    try {
      entries[key] = JSON.parse(match[2]);
    } catch {
      failures.push(`iconEntries.ts: failed to parse figmaIcon_${key}`);
    }
  }
  return entries;
}

const registry = loadIconRegistry();
const registryNames = Object.keys(registry);
if (registryNames.length === 0) {
  failures.push('iconRegistry.ts: FIGMA_ICON_REGISTRY is empty');
}

const entries = loadIconEntries();
const entryKeys = Object.keys(entries);
if (entryKeys.length === 0) {
  failures.push('iconEntries.ts: no figmaIcon_* exports found');
}

const svgDir = resolve(ROOT, 'src/assets/figma-icons/svg');
const svgFiles = readdirSync(svgDir).filter((file) => file.endsWith('.svg'));
if (svgFiles.length === 0) {
  failures.push('src/assets/figma-icons/svg: no .svg files found');
}

const svgMap = new Map();
for (const file of svgFiles) {
  const name = file.slice(0, -4);
  const content = readFileSync(resolve(svgDir, file), 'utf8');
  const parsed = parseSvgFile(content);
  if (!parsed) {
    failures.push(`svg/${file}: failed to parse root <svg> markup`);
    continue;
  }
  svgMap.set(name, parsed);
  validateIconSvgMarkup(`svg/${file}`, parsed.inner, parsed.viewBox);
}

const expectedEntryKeys = new Set();
for (const name of registryNames) {
  const entry = registry[name];
  if (!entry || typeof entry.inner !== 'string' || typeof entry.viewBox !== 'string') {
    failures.push(`iconRegistry[${name}]: missing viewBox or inner SVG markup`);
    continue;
  }
  validateIconSvgMarkup(`iconRegistry[${name}]`, entry.inner, entry.viewBox);

  const entryKey = name.replace(/-/g, '_');
  expectedEntryKeys.add(entryKey);
  const exported = entries[entryKey];
  if (!exported) {
    failures.push(`iconEntries.ts: missing export figmaIcon_${entryKey} for registry icon "${name}"`);
  } else {
    if (exported.viewBox !== entry.viewBox || exported.inner !== entry.inner) {
      failures.push(`iconEntries[figmaIcon_${entryKey}]: out of parity with iconRegistry[${name}]`);
    }
  }

  const svgParsed = svgMap.get(name);
  if (!svgParsed) {
    failures.push(`svg/: missing ${name}.svg for registry icon "${name}"`);
  } else {
    if (svgParsed.viewBox !== entry.viewBox || svgParsed.inner !== entry.inner.trim()) {
      failures.push(`svg/${name}.svg: out of parity with iconRegistry[${name}]`);
    }
  }
}

for (const key of entryKeys) {
  if (!expectedEntryKeys.has(key)) {
    failures.push(`iconEntries.ts: extra export figmaIcon_${key} not present in FIGMA_ICON_REGISTRY`);
  }
}

for (const name of svgMap.keys()) {
  if (!Object.prototype.hasOwnProperty.call(registry, name)) {
    failures.push(`svg/${name}.svg: extra SVG file not present in FIGMA_ICON_REGISTRY`);
  }
}

if (failures.length > 0) {
  console.error('Icon clipping verification failed:');
  failures.forEach((failure) => {
    console.error(`- ${failure}`);
  });
  process.exit(1);
}

console.log(`Icon clipping verification passed (${registryNames.length} registry icons, ${svgFiles.length} SVG files).`);
