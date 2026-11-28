import { describe, expect, it } from 'vitest';
import {
  figmaGreenhouseAssets,
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssetNames,
  figmaGreenhouseExcludedAssetNames,
} from './figmaAssetManifest';

type AssetModule = keyof typeof figmaGreenhouseAssetNames;

const expectedCounts: Record<AssetModule, number> = {
  notes: 40,
  dailySummaryExport: 24,
  focus: 24,
  health: 65,
  projectCompanion: 76,
};

const expectedReferenceCounts: Record<AssetModule, number> = {
  notes: 40,
  dailySummaryExport: 24,
  focus: 45,
  health: 95,
  projectCompanion: 76,
};

const figmaReferencedAssetNames: Record<AssetModule, string[]> = {
  notes: [
    'mpjtg4ly-0aqb0wq.svg',
    'mpjtg4ly-0kmq1kd.svg',
    'mpjtg4ly-468nitv.svg',
    'mpjtg4ly-5i18t21.svg',
    'mpjtg4ly-5l9ee8m.svg',
    'mpjtg4ly-6v9hkgl.svg',
    'mpjtg4ly-7d164ck.svg',
    'mpjtg4ly-80fublo.svg',
    'mpjtg4ly-9feozly.svg',
    'mpjtg4ly-a5n9nz4.svg',
    'mpjtg4ly-b8vo327.svg',
    'mpjtg4ly-bk3ov1m.svg',
    'mpjtg4ly-cdukofn.svg',
    'mpjtg4ly-f7wlo43.svg',
    'mpjtg4ly-jjand99.png',
    'mpjtg4ly-l2kbsuf.svg',
    'mpjtg4ly-moep7oy.png',
    'mpjtg4ly-nsxy0i3.svg',
    'mpjtg4ly-pvr93ji.svg',
    'mpjtg4ly-r86uq95.svg',
    'mpjtg4ly-sfxpj7a.svg',
    'mpjtg4ly-stixvv6.svg',
    'mpjtg4ly-titg370.svg',
    'mpjtg4ly-u23i3k6.svg',
    'mpjtg4ly-x1qefwd.svg',
    'mpjtg4ly-yd3iu1h.svg',
    'mpjtg4ly-ywpv5mn.svg',
    'mpjtg4m6-4ugm21a.png',
    'mpjtg4m6-67i6maa.png',
    'mpjtg4m6-7se8k3i.png',
    'mpjtg4m6-957boqj.png',
    'mpjtg4m6-k02gqhv.png',
    'mpjtg4m6-kdvnjcm.png',
    'mpjtg4m6-n5zabe2.png',
    'mpjtg4m6-nl901fm.png',
    'mpjtg4m6-np9wdwe.png',
    'mpjtg4m6-riccuck.png',
    'mpjtg4m6-szdcp2g.png',
    'mpjtg4m6-t5fb76f.png',
    'mpjtg4m6-we1xh68.png',
  ],
  dailySummaryExport: [
    'ExportedImageBackground.png',
    'mpjtpwxv-2o8hwpg.svg',
    'mpjtpwxv-54wxp9r.svg',
    'mpjtpwxv-71eb511.svg',
    'mpjtpwxv-7ssni72.svg',
    'mpjtpwxv-7xi3vs3.svg',
    'mpjtpwxv-cz5v00j.svg',
    'mpjtpwxv-dy6wyx1.svg',
    'mpjtpwxv-fpouza7.svg',
    'mpjtpwxv-k49jaru.svg',
    'mpjtpwxv-l35etev.svg',
    'mpjtpwxv-rpe23xx.svg',
    'mpjtpwxv-rxym1sx.svg',
    'mpjtpwxv-seqz5gs.svg',
    'mpjtpwxv-tpavq7h.svg',
    'mpjtpwxv-y0abchs.png',
    'mpjtpwy3-8snie78.png',
    'mpjtpwy3-8wrbwfh.png',
    'mpjtpwy3-dfep8ba.png',
    'mpjtpwy3-hr2dql0.png',
    'mpjtpwy3-jyafsjv.png',
    'mpjtpwy3-l2obz9k.png',
    'mpjtpwy3-ssqjzg9.png',
    'mpjtpwy3-zy41aen.png',
  ],
  focus: [
    'mpnkv0zk-2av1z2e.svg',
    'mpnkv0zk-4ipm082.svg',
    'mpnkv0zk-5xcp5uz.svg',
    'mpnkv0zk-7vmgwau.svg',
    'mpnkv0zk-9z0nqz1.svg',
    'mpnkv0zk-a95876p.svg',
    'mpnkv0zk-atb82ur.svg',
    'mpnkv0zk-em0v33f.svg',
    'mpnkv0zk-hmca576.svg',
    'mpnkv0zk-htv96nm.svg',
    'mpnkv0zk-l5md8f3.svg',
    'mpnkv0zk-oazlrza.svg',
    'mpnkv0zk-tf57o9l.svg',
    'mpnkv0zk-u43er0g.svg',
    'mpnkv0zk-zpqpc0s.svg',
    'mpnkv0zl-1r01z4k.svg',
    'mpnkv0zl-6056cba.svg',
    'mpnkv0zl-66ysgqh.svg',
    'mpnkv0zl-6fh60of.png',
    'mpnkv0zl-eqf47w0.svg',
    'mpnkv0zl-pxio261.svg',
    'mpnkv0zl-shkuls9.svg',
    'mpnkv0zl-smkjubv.svg',
    'mpnkv0zl-u0yda4t.svg',
    'mpnkv0zl-uhvsdum.png',
    'mpnkv0zl-ydjla22.png',
    'mpnkv0zl-z71efwx.svg',
    'mpnkv0zt-gvfap97.png',
    'mpnkv0zu-8tq7kas.png',
    'mpnkv0zu-btfsqga.png',
    'mpnkv0zu-c4ua86m.png',
    'mpnkv0zu-d1w8whw.png',
    'mpnkv0zu-ey0ex9e.png',
    'mpnkv0zu-fu4329x.png',
    'mpnkv0zu-giaj6in.png',
    'mpnkv0zu-jjjualy.png',
    'mpnkv0zu-jyc86sx.png',
    'mpnkv0zu-nark7vl.png',
    'mpnkv0zu-qggw76n.png',
    'mpnkv0zu-v4qpckq.png',
    'mpnkv0zu-v5xi83e.png',
    'mpnkv0zu-vhh5w3e.png',
    'mpnkv0zu-wp2o2qb.png',
    'mpnkv0zu-z56w2up.png',
    'mpnkv0zu-zl78zq4.png',
  ],
  health: [
    'ms1yl0nr-26ivlob.svg',
    'ms1yl0nr-7r52o5h.svg',
    'ms1yl0nr-8mjzw80.svg',
    'ms1yl0nr-bqdyb5a.svg',
    'ms1yl0nr-bxrgilo.svg',
    'ms1yl0nr-kvr8r27.svg',
    'ms1yl0nr-onv5eu3.svg',
    'ms1yl0nr-ptpmzuj.png',
    'ms1yl0nr-ui0anu5.svg',
    'ms1yl0nr-yilp2gn.svg',
    'ms1yl0ns-0x40qac.svg',
    'ms1yl0ns-1jmv42r.svg',
    'ms1yl0ns-1o25smu.svg',
    'ms1yl0ns-1zomf4c.svg',
    'ms1yl0ns-3vbf4xa.svg',
    'ms1yl0ns-4gmh8bz.svg',
    'ms1yl0ns-4lne169.svg',
    'ms1yl0ns-872xbz0.svg',
    'ms1yl0ns-a4wpyu3.svg',
    'ms1yl0ns-ahlnitr.svg',
    'ms1yl0ns-aq0xacj.svg',
    'ms1yl0ns-az7fkrm.svg',
    'ms1yl0ns-b47fsb4.svg',
    'ms1yl0ns-d8iwka2.svg',
    'ms1yl0ns-hg71tkc.svg',
    'ms1yl0ns-hxot3f7.png',
    'ms1yl0ns-l8btrna.svg',
    'ms1yl0ns-mo9lw18.svg',
    'ms1yl0ns-nwxm15r.svg',
    'ms1yl0ns-rd8yftl.svg',
    'ms1yl0ns-u53ig06.png',
    'ms1yl0ns-wpenug5.svg',
    'ms1yl0ns-ycdtb50.svg',
    'ms1yl0ns-yg92nq7.svg',
    'ms1yl0ns-z0r2c5p.svg',
    'ms1yl0ns-z2o6crs.png',
    'ms1yl0ns-zvyn4os.svg',
    'ms1yl0o3-28yxo45.png',
    'ms1yl0o3-5175bgt.png',
    'ms1yl0o3-59bztup.png',
    'ms1yl0o3-ite4zpf.png',
    'ms1yl0o3-mw6z7uq.png',
    'ms1yl0o3-t5d5tcq.png',
    'ms1yl0o3-tywttd3.png',
    'ms1yl0o3-wl6fbs2.png',
    'ms1yl0o3-y1np6x3.png',
    'ms1ylwks-02mmzmd.svg',
    'ms1ylwks-04n7da2.svg',
    'ms1ylwks-4gz1g9b.svg',
    'ms1ylwks-4s26cov.svg',
    'ms1ylwks-5r3a1pr.svg',
    'ms1ylwks-6twvszp.svg',
    'ms1ylwks-7mhlmb1.png',
    'ms1ylwks-7obrq38.svg',
    'ms1ylwks-8e63cas.svg',
    'ms1ylwks-97ypzq4.svg',
    'ms1ylwks-avs7pou.svg',
    'ms1ylwks-ce9jbez.svg',
    'ms1ylwks-cqg5wo7.svg',
    'ms1ylwks-dqpmqvn.svg',
    'ms1ylwks-dzbafxu.svg',
    'ms1ylwks-feiialp.svg',
    'ms1ylwks-fsa5ruk.svg',
    'ms1ylwks-g43fsnl.svg',
    'ms1ylwks-grjn8oh.svg',
    'ms1ylwks-htvoiac.svg',
    'ms1ylwks-j0ncdkw.svg',
    'ms1ylwks-kbw5glk.svg',
    'ms1ylwks-kf5dudb.svg',
    'ms1ylwks-lxhodim.svg',
    'ms1ylwks-m3hrt4d.svg',
    'ms1ylwks-mfk49gh.svg',
    'ms1ylwks-mjh0q0p.png',
    'ms1ylwks-n5qiwgc.svg',
    'ms1ylwks-nazmkw5.svg',
    'ms1ylwks-nftkzqr.svg',
    'ms1ylwks-nous9od.svg',
    'ms1ylwks-o62sjcx.svg',
    'ms1ylwks-qgkwxz8.svg',
    'ms1ylwks-ra8lxwo.png',
    'ms1ylwks-slm8lfw.svg',
    'ms1ylwks-ua1jv6n.svg',
    'ms1ylwks-ul2fhpu.svg',
    'ms1ylwks-vcvtgw8.svg',
    'ms1ylwks-vtx54gf.svg',
    'ms1ylwks-xshr8v7.svg',
    'ms1ylwks-y2kxzjg.svg',
    'ms1ylwks-yxp0ant.svg',
    'ms1ylwks-z31pxa6.svg',
    'ms1ylwks-zh9kqe7.svg',
    'ms1ylwks-zwqm5yu.svg',
    'ms1ylwks-zy8rz49.svg',
    'ms1ylwl2-f3o1s2c.png',
    'ms1ylwl2-l6lb7of.png',
    'ms1ylwl2-ndvbxcz.png',
  ],
  projectCompanion: [...figmaGreenhouseAssetNames.projectCompanion],
};

const runtimeAssetGlobs = {
  notes: import.meta.glob('./notes/*.{png,svg}', { eager: true, query: '?url', import: 'default' }),
  dailySummaryExport: import.meta.glob('./daily-summary-export/*.{png,svg}', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
  focus: import.meta.glob('./focus/*.{png,svg}', { eager: true, query: '?url', import: 'default' }),
  health: import.meta.glob('./health/*.{png,svg}', { eager: true, query: '?url', import: 'default' }),
  projectCompanion: import.meta.glob('./project-companion/*.{png,svg}', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
} satisfies Record<AssetModule, Record<string, unknown>>;

const flattenGroupAssetNames = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap(flattenGroupAssetNames);
  }

  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(flattenGroupAssetNames);
  }

  return [];
};

describe('figma greenhouse asset manifest', () => {
  it.each(Object.keys(figmaReferencedAssetNames) as AssetModule[])(
    'keeps %s runtime assets in 1:1 parity with Figma references',
    (moduleName) => {
      const figmaAssets = [...figmaReferencedAssetNames[moduleName]].sort();
      const manifestAssets = [...figmaGreenhouseAssetNames[moduleName]].sort();
      const semanticAssets = flattenGroupAssetNames(figmaGreenhouseAssetGroups[moduleName]);
      const runtimeAssets = Object.keys(runtimeAssetGlobs[moduleName]).map((assetPath) => assetPath.split('/').pop());

      const excludedAssets = [...(figmaGreenhouseExcludedAssetNames[moduleName] ?? [])].sort();
      const trackedAssets = [...manifestAssets, ...excludedAssets].sort();

      expect(figmaAssets).toHaveLength(expectedReferenceCounts[moduleName]);
      expect(manifestAssets).toHaveLength(expectedCounts[moduleName]);
      expect(trackedAssets).toEqual(figmaAssets);

      manifestAssets.forEach((assetName) => {
        expect(runtimeAssets).toContain(assetName);
        expect(semanticAssets).toContain(assetName);
      });

      excludedAssets.forEach((assetName) => {
        expect(runtimeAssets).not.toContain(assetName);
      });
    },
  );

  it('excludes Focus shell and removed tip assets from runtime migration', () => {
    expect(figmaGreenhouseExcludedAssetNames.focus).toEqual([
      'mpnkv0zk-2av1z2e.svg',
      'mpnkv0zk-4ipm082.svg',
      'mpnkv0zk-5xcp5uz.svg',
      'mpnkv0zk-7vmgwau.svg',
      'mpnkv0zk-9z0nqz1.svg',
      'mpnkv0zk-a95876p.svg',
      'mpnkv0zk-atb82ur.svg',
      'mpnkv0zk-em0v33f.svg',
      'mpnkv0zk-hmca576.svg',
      'mpnkv0zk-htv96nm.svg',
      'mpnkv0zk-l5md8f3.svg',
      'mpnkv0zk-oazlrza.svg',
      'mpnkv0zk-tf57o9l.svg',
      'mpnkv0zk-u43er0g.svg',
      'mpnkv0zk-zpqpc0s.svg',
      'mpnkv0zl-6fh60of.png',
      'mpnkv0zl-u0yda4t.svg',
      'mpnkv0zl-uhvsdum.png',
      'mpnkv0zu-btfsqga.png',
      'mpnkv0zu-c4ua86m.png',
      'mpnkv0zu-wp2o2qb.png',
    ]);
  });

  it('keeps DailySummaryExport on the original vertical export background and rejects app-page backdrops', () => {
    const dailySummaryExportGroups = figmaGreenhouseAssetGroups.dailySummaryExport;
    const dailySummaryExportManifestSource = JSON.stringify(dailySummaryExportGroups);

    expect(figmaGreenhouseAssetNames.dailySummaryExport).toContain('ExportedImageBackground.png');
    expect(dailySummaryExportGroups.mainContentBackground).toBe('ExportedImageBackground.png');
    expect(dailySummaryExportGroups.posterTopBackground).toBe('mpjtpwxv-dy6wyx1.svg');
    expect(dailySummaryExportGroups.sectionBackground).toBe('mpjtpwxv-y0abchs.png');
    expect(dailySummaryExportManifestSource).toContain('ExportedImageBackground.png');
    expect(dailySummaryExportManifestSource).not.toContain('DailySummaryGardenScene');
    expect(dailySummaryExportManifestSource).not.toContain('garden-ground');
  });

  it('names critical Focus assets by their real visual role', () => {
    const focusGroups = figmaGreenhouseAssetGroups.focus;
    const focusManifestSource = JSON.stringify(focusGroups);

    expect(focusGroups.sceneBackground).toBe('mpnkv0zt-gvfap97.png');
    expect(focusGroups.timerScene.boardBackground).toBe('mpnkv0zu-ey0ex9e.png');
    expect(focusGroups.timerScene.timerRing).toBe('mpnkv0zl-z71efwx.svg');
    expect(focusGroups.sceneDecor.lowerRightWateringCan).toBe('mpnkv0zu-zl78zq4.png');
    expect(focusGroups.leftCardDecor.foregroundPlant).toBe('mpnkv0zu-nark7vl.png');
    expect(figmaGreenhouseExcludedAssetNames.focus).toContain('mpnkv0zl-6fh60of.png');
    expect(figmaGreenhouseExcludedAssetNames.focus).toContain('mpnkv0zu-c4ua86m.png');
    expect(figmaGreenhouseAssetNames.focus).not.toContain('mpnkv0zu-c4ua86m.png');
    expect(focusManifestSource).not.toContain('bottomVine');
    expect(focusManifestSource).not.toContain('glassDome');
    expect(focusManifestSource).not.toContain('taskSprout');
  });

  it('keeps migrated TaskManager assets out of the eager runtime manifest', () => {
    expect(Object.keys(figmaGreenhouseAssets)).not.toContain('taskManager');
    expect(Object.keys(figmaGreenhouseAssetNames)).not.toContain('taskManager');
    expect(Object.keys(figmaGreenhouseAssetGroups)).not.toContain('taskManager');
  });

  it('keeps migrated Statistics assets out of the eager runtime manifest', () => {
    expect(Object.keys(figmaGreenhouseAssets)).not.toContain('statistics');
    expect(Object.keys(figmaGreenhouseAssetNames)).not.toContain('statistics');
    expect(Object.keys(figmaGreenhouseAssetGroups)).not.toContain('statistics');
    expect(Object.keys(figmaGreenhouseExcludedAssetNames)).not.toContain('statistics');
  });

  it('keeps HealthRecord sleep and diet assets split between runtime content and App shell exclusions', () => {
    const healthGroups = figmaGreenhouseAssetGroups.health;
    const healthAssets = figmaGreenhouseAssetNames.health;
    const excludedAssets = figmaGreenhouseExcludedAssetNames.health;
    const sleepReferences = figmaReferencedAssetNames.health.filter((assetName) => assetName.startsWith('ms1yl0'));
    const dietReferences = figmaReferencedAssetNames.health.filter((assetName) => assetName.startsWith('ms1ylw'));
    const healthManifestSource = JSON.stringify(healthGroups);

    expect(sleepReferences).toHaveLength(46);
    expect(dietReferences).toHaveLength(49);
    expect(healthAssets).toHaveLength(65);
    expect(excludedAssets).toHaveLength(30);
    expect(healthGroups.sleep.sceneBackground).toBe('ms1yl0nr-ptpmzuj.png');
    expect(healthGroups.sleep.heroPlant).toBe('ms1yl0o3-tywttd3.png');
    expect(healthGroups.sleep.mainRecord.bedBackground).toBe('ms1yl0ns-u53ig06.png');
    expect(healthGroups.diet.sceneBackground).toBe('ms1ylwks-ra8lxwo.png');
    expect(healthGroups.diet.heroPlant).toBe('ms1ylwl2-f3o1s2c.png');
    expect(healthGroups.diet.water.progressBackdrop).toBe('ms1ylwks-mjh0q0p.png');
    expect(excludedAssets).toEqual(
      expect.arrayContaining([
        'ms1yl0ns-1zomf4c.svg',
        'ms1yl0o3-28yxo45.png',
        'ms1ylwks-zwqm5yu.svg',
        'ms1ylwl2-ndvbxcz.png',
      ]),
    );
    expect(healthManifestSource).not.toContain('.figma');
  });

  it('keeps Project Companion habit and countdown assets in the runtime manifest', () => {
    const groups = figmaGreenhouseAssetGroups.projectCompanion;
    const assets = figmaGreenhouseAssetNames.projectCompanion;
    const manifestSource = JSON.stringify(groups);

    expect(groups.sceneBackground).toBe('msx4i7cr-k9hzbmf.png');
    expect(groups.headerPlant).toBe('msx4i7d8-axxvsx2.png');
    expect(groups.habits.completeIcon).toBe('msx4i7cs-m5bzhmv.svg');
    expect(groups.habits.overviewDecor).toBe('msx4i7d8-xcfat1g.png');
    expect(groups.habits.projectsDecor).toBe('msx4i7d8-qkx2udp.png');
    expect(groups.countdowns.headerPlant).toBe('msx4irtb-veb0014.png');
    expect(groups.countdowns.featureIcon).toBe('msx4irtb-ypuarj6.png');
    expect(groups.countdowns.calendarPlaque).toBe('msx4irtb-z7dtq61.png');
    expect(groups.countdowns.featureBottomPlants).toBe('msx4irtb-ometmxz.png');
    expect(groups.countdowns.featureLeftVine).toBe('msx4irtb-5olkm5v.png');
    expect(groups.countdowns.featureRightFlowers).toBe('msx4irtb-n7crii1.png');
    expect(groups.countdowns.cardIcons).toEqual([
      'msx4irtb-pbj86xe.png',
      'msx4irtb-9j8oz4c.png',
      'msx4irtb-s8rrevy.png',
      'msx4irtb-sgrhhp5.png',
    ]);
    expect(groups.countdowns.figmaSceneBackground).toBe('msx4irt4-m3nxmx3.png');
    expect(assets).toHaveLength(76);
    expect(figmaGreenhouseExcludedAssetNames.projectCompanion).toEqual([]);
    expect(manifestSource).not.toContain('.figma');
  });

  it('does not leave placeholder markers in the manifest', () => {
    const manifestSource = JSON.stringify(figmaGreenhouseAssetNames) + JSON.stringify(figmaGreenhouseAssetGroups);

    expect(manifestSource).not.toMatch(/\.\.\.|TODO|TBD|placeholder|later/i);
  });

  it('keeps migrated Calendar assets out of the eager runtime manifest', () => {
    expect(Object.keys(figmaGreenhouseAssets)).not.toContain('calendar');
    expect(Object.keys(figmaGreenhouseAssetNames)).not.toContain('calendar');
    expect(Object.keys(figmaGreenhouseAssetGroups)).not.toContain('calendar');
    expect(Object.keys(figmaGreenhouseExcludedAssetNames)).not.toContain('calendar');
  });
});
