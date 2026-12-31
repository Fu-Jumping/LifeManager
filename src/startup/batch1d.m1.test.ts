import { describe, expect, it } from 'vitest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => typeof import('node:fs');
  }
).getBuiltinModule('fs');

const nodePath = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'path') => typeof import('node:path');
  }
).getBuiltinModule('path');

const nodeCp = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'child_process') => typeof import('node:child_process');
  }
).getBuiltinModule('child_process');

const ROOT = nodePath.resolve('.');

const readRepoFile = (relPath: string): string =>
  nodeFs.readFileSync(nodePath.join(ROOT, relPath), 'utf8');

describe('Batch 1D M1 — Chunk isolation, font subsetting, and offline HTML/font stacks', () => {
  it('AUD-032: isolates redux/react-redux/tiny-invariant into vendor-state and enforces chart isolation in verify-startup-build.mjs', () => {
    const viteConfig = readRepoFile('vite.config.ts');
    expect(viteConfig).toContain("'/node_modules/redux/'");
    expect(viteConfig).toContain("'/node_modules/react-redux/'");
    expect(viteConfig).toContain("'/node_modules/tiny-invariant/'");
    expect(viteConfig).toContain("return 'vendor-state'");

    const verifyScript = readRepoFile('scripts/verify-startup-build.mjs');
    for (const prefix of ['App-', 'SidebarMenuDnd-', 'TaskManager-', 'TomorrowPlanningModal-']) {
      expect(verifyScript).toContain(`'${prefix}'`);
    }
    expect(verifyScript).toContain("vendor-charts-");
  });

  it('AUD-034: replaces 15 MiB OTF with < 1.5 MiB WOFF subset, shares one @font-face, and reserves title line-height', () => {
    const woffPath = nodePath.join(ROOT, 'src/assets/home-v1/fonts/ChillJinshuSong_CompactRegular.woff');
    const otfPath = nodePath.join(ROOT, 'src/assets/home-v1/fonts/ChillJinshuSong_CompactRegular.otf');

    expect(nodeFs.existsSync(woffPath)).toBe(true);
    expect(nodeFs.existsSync(otfPath)).toBe(false);

    const woffSize = nodeFs.statSync(woffPath).size;
    expect(woffSize).toBeLessThan(1.5 * 1024 * 1024);
    expect(woffSize).toBeGreaterThan(200 * 1024);

    const sharedFontCss = readRepoFile('src/styles/chill-jinshu-font.css');
    expect(sharedFontCss).toContain("font-family: 'ChillJinshuSong Compact';");
    expect(sharedFontCss).toContain("ChillJinshuSong_CompactRegular.woff') format('woff')");

    const homeSceneCss = readRepoFile('src/pages/home/HomeSummaryScene.css');
    const exportCss = readRepoFile('src/components/summary-export/SummaryExport.css');
    expect(homeSceneCss).not.toContain('@font-face');
    expect(exportCss).not.toContain('@font-face');
    expect(homeSceneCss).toContain('chill-jinshu-font.css');
    expect(exportCss).toContain('chill-jinshu-font.css');
    expect(homeSceneCss).toMatch(/\.lm-home-hero__title\s*\{[^}]*min-height:\s*1\.24em/);

    // Verify with Python fontTools if available in the environment
    let checkOut: string | null = null;
    try {
      checkOut = nodeCp
        .execFileSync(
          'python',
          [
            '-c',
            [
              'import json',
              'from fontTools.ttLib import TTFont',
              `f = TTFont(${JSON.stringify(woffPath)})`,
              'cmap = f.getBestCmap()',
              'fmt14 = [t for t in f["cmap"].tables if t.format == 14]',
              'fmt14_count = sum(len(getattr(t, "uvsDict", {})) for t in fmt14)',
              `aph = json.load(open(${JSON.stringify(nodePath.join(ROOT, 'src/assets/data/aphorisms.json'))}, encoding="utf-8"))`,
              'chars = set("今日总结任务专注习惯睡眠饮水饮食笔记周历统计")',
              'def walk(v):',
              '    if isinstance(v, str): chars.update(c for c in v if ord(c) > 127)',
              '    elif isinstance(v, list):',
              '        for item in v: walk(item)',
              '    elif isinstance(v, dict):',
              '        for item in v.values(): walk(item)',
              'walk(aph)',
              'missing = [c for c in chars if ord(c) not in cmap]',
              'print(json.dumps({"glyphs": len(f.getGlyphOrder()), "fmt14": fmt14_count, "missing": len(missing)}))',
            ].join('\n'),
          ],
          { encoding: 'utf8', timeout: 15_000 },
        )
        .trim();
    } catch {
      checkOut = null;
    }

    if (checkOut) {
      const parsed = JSON.parse(checkOut) as { glyphs: number; fmt14: number; missing: number };
      expect(parsed.glyphs).toBeGreaterThan(3500);
      expect(parsed.fmt14).toBe(0);
      expect(parsed.missing).toBe(0);
    }
  });

  it('AUD-035: enforces lang="zh-CN", <title>青竹</title>, and offline system font stacks without external fonts', () => {
    const indexHtml = readRepoFile('index.html');
    expect(indexHtml).toContain('<html lang="zh-CN">');
    expect(indexHtml).toContain('<title>青竹</title>');
    expect(indexHtml).not.toContain('fonts.googleapis.com');
    expect(indexHtml).not.toContain('fonts.gstatic.com');

    const filesToCheck = [
      'index.html',
      'src/styles/home-v1-frame.css',
      'src/components/summary-export/SummaryExport.css',
      'src/focus-floating/FocusFloatingWindowApp.css',
      'src/pages/Calendar/calendar-paper.css',
    ];
    for (const relPath of filesToCheck) {
      const content = readRepoFile(relPath);
      expect(content, `${relPath} must not reference OPPO Sans 4.0`).not.toContain('OPPO Sans 4.0');
      expect(content, `${relPath} must not reference Google Sans Flex`).not.toContain('Google Sans Flex');
    }
  });

  it('R4: keeps sync-figma-icons stripFillOpacity/iconEntries parity, multi-arch startup build checks, and safe release.yml packaging', () => {
    const syncScript = readRepoFile('scripts/sync-figma-icons.mjs');
    expect(syncScript).toContain('iconEntries.ts');
    for (const iconName of [
      'chevron-down',
      'success',
      'sparkle',
      'calendar',
      'clock',
      'timer',
      'repeat',
      'utensils',
      'calendar-week-illustration',
      'weekly-summary-illustration',
    ]) {
      expect(syncScript).toMatch(new RegExp(`'${iconName}':\\s*\\{[^}]*stripFillOpacity:\\s*true`));
    }

    const verifyScript = readRepoFile('scripts/verify-startup-build.mjs');
    expect(verifyScript).toContain('findUnpackedResourcesDirs');
    expect(verifyScript).toContain('MAX_ASAR_HEADER_BYTES');

    const releaseYml = readRepoFile('.github/workflows/release.yml');
    const heapMatches = releaseYml.match(/NODE_OPTIONS:\s*'--max-old-space-size=4096'/g) ?? [];
    expect(heapMatches).toHaveLength(2);
    expect(releaseYml).toContain('shopt -s nullglob');
  });
});
