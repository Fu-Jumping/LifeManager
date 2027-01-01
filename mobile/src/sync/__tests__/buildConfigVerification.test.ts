import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const INVASIVE_ANDROID_PERMISSIONS = [
  'READ_CONTACTS',
  'WRITE_CONTACTS',
  'ACCESS_FINE_LOCATION',
  'ACCESS_COARSE_LOCATION',
  'ACCESS_BACKGROUND_LOCATION',
  'RECORD_AUDIO',
  'READ_SMS',
  'SEND_SMS',
  'CALL_PHONE',
  'READ_CALL_LOG',
  'READ_PHONE_STATE',
  'SYSTEM_ALERT_WINDOW',
];

const REQUIRED_BLOCKED_ANDROID_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
];

interface AppJsonShape {
  expo: {
    name: string;
    slug: string;
    version: string;
    newArchEnabled: boolean;
    icon: string;
    splash: { image: string; backgroundColor: string };
    ios: {
      bundleIdentifier: string;
      infoPlist: Record<string, unknown>;
      privacyManifests: {
        NSPrivacyTracking: boolean;
        NSPrivacyTrackingDomains: string[];
        NSPrivacyCollectedDataTypes: unknown[];
        NSPrivacyAccessedAPITypes: Array<{
          NSPrivacyAccessedAPIType: string;
          NSPrivacyAccessedAPITypeReasons: string[];
        }>;
      };
    };
    android: {
      package: string;
      adaptiveIcon: { foregroundImage: string; backgroundColor: string };
      permissions: string[];
      blockedPermissions?: string[];
    };
    plugins: Array<string | [string, Record<string, unknown>]>;
  };
}

interface EasJsonShape {
  cli: { version: string; appVersionSource: string };
  build: Record<
    string,
    {
      developmentClient?: boolean;
      distribution?: string;
      android?: { buildType?: string };
      ios?: { simulator?: boolean };
    }
  >;
}

const MOBILE_ROOT = resolve(__dirname, '../../..');

const readJson = <T,>(relativePath: string): T =>
  JSON.parse(readFileSync(resolve(MOBILE_ROOT, relativePath), 'utf8')) as T;

const assertValidPngFile = (relativePath: string): void => {
  const fullPath = resolve(MOBILE_ROOT, relativePath);
  expect(existsSync(fullPath), `Missing image asset: ${fullPath}`).toBe(true);
  const bytes = readFileSync(fullPath);
  expect(bytes.length).toBeGreaterThan(PNG_SIGNATURE.length);
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    expect(bytes[i]).toBe(PNG_SIGNATURE[i]);
  }
};

describe('mobile build configuration (app.json & eas.json)', () => {
  it('validates app.json identity, minimal permissions, Chinese iOS descriptions, privacyManifests, and plugins', () => {
    const appJson = readJson<AppJsonShape>('app.json');
    const pkgJson = readJson<{ dependencies: Record<string, string> }>('package.json');
    const expo = appJson.expo;

    expect(expo.name).toBe('青竹');
    expect(expo.version).toBe('1.0.0');
    expect(expo.newArchEnabled).toBe(true);
    expect(expo.ios.bundleIdentifier).toBe('cn.qingzhuapp.mobile');
    expect(expo.android.package).toBe('cn.qingzhuapp.mobile');

    expect(expo.android.permissions).toEqual(['CAMERA', 'READ_MEDIA_IMAGES']);
    for (const badPerm of INVASIVE_ANDROID_PERMISSIONS) {
      expect(expo.android.permissions).not.toContain(badPerm);
    }
    for (const blocked of REQUIRED_BLOCKED_ANDROID_PERMISSIONS) {
      expect(expo.android.blockedPermissions).toContain(blocked);
    }

    const requiredIosDescriptions = [
      'NSCameraUsageDescription',
      'NSPhotoLibraryAddUsageDescription',
      'NSPhotoLibraryUsageDescription',
      'NSLocalNetworkUsageDescription',
    ];
    for (const key of requiredIosDescriptions) {
      const value = expo.ios.infoPlist[key];
      expect(typeof value).toBe('string');
      expect((value as string).trim().length).toBeGreaterThan(6);
      expect(/[\u4e00-\u9fff]/.test(value as string)).toBe(true);
    }
    expect(expo.ios.infoPlist.NSAppTransportSecurity).toEqual({
      NSAllowsLocalNetworking: true,
    });

    const privacy = expo.ios.privacyManifests;
    expect(privacy).toBeDefined();
    expect(privacy.NSPrivacyTracking).toBe(false);
    expect(Array.isArray(privacy.NSPrivacyAccessedAPITypes)).toBe(true);

    const apiTypeMap = new Map(
      privacy.NSPrivacyAccessedAPITypes.map((entry) => [
        entry.NSPrivacyAccessedAPIType,
        entry.NSPrivacyAccessedAPITypeReasons,
      ]),
    );
    expect(apiTypeMap.get('NSPrivacyAccessedAPICategoryUserDefaults')).toContain('CA92.1');
    expect(apiTypeMap.get('NSPrivacyAccessedAPICategoryFileTimestamp')).toContain('C617.1');

    expect(Array.isArray(expo.plugins)).toBe(true);
    expect(expo.plugins.length).toBeGreaterThan(0);
    const pluginConfigs = new Map<string, Record<string, unknown> | undefined>();
    for (const pluginEntry of expo.plugins) {
      const pluginName = Array.isArray(pluginEntry) ? pluginEntry[0] : pluginEntry;
      const pluginOpts = Array.isArray(pluginEntry) ? pluginEntry[1] : undefined;
      pluginConfigs.set(pluginName, pluginOpts);
      if (pluginName.startsWith('./')) {
        const pluginPath = resolve(MOBILE_ROOT, pluginName);
        expect(existsSync(pluginPath), `Missing local config plugin: ${pluginPath}`).toBe(true);
      } else {
        expect(
          Boolean(pkgJson.dependencies[pluginName]),
          `Plugin ${pluginName} is not declared in mobile/package.json dependencies`,
        ).toBe(true);
      }
    }

    expect(pluginConfigs.get('expo-secure-store')).toEqual({ faceIDPermission: false });
    expect(pluginConfigs.get('expo-camera')?.microphonePermission).toBe(false);
    expect(pluginConfigs.get('expo-camera')?.recordAudioAndroid).toBe(false);
    expect(pluginConfigs.get('expo-media-library')?.granularPermissions).toEqual(['photo']);
    expect(pluginConfigs.get('expo-audio')).toEqual({
      microphonePermission: false,
      recordAudioAndroid: false,
      enableBackgroundPlayback: false,
    });
    expect(pluginConfigs.get('expo-image-picker')?.microphonePermission).toBe(false);
    expect(pluginConfigs.get('expo-splash-screen')).toEqual({
      image: './assets/splash-icon.png',
      resizeMode: 'contain',
      backgroundColor: '#FBF9F6',
    });
    expect(pluginConfigs.has('./src/sync/withLanCleartextConfig.cjs')).toBe(true);
  });

  it('verifies icon, splash, and adaptiveIcon PNG assets exist with valid PNG headers', () => {
    const appJson = readJson<AppJsonShape>('app.json');
    assertValidPngFile(appJson.expo.icon);
    assertValidPngFile(appJson.expo.splash.image);
    assertValidPngFile(appJson.expo.android.adaptiveIcon.foregroundImage);
  });

  it('validates all 4 EAS build profiles and local appVersionSource', () => {
    const easJson = readJson<EasJsonShape>('eas.json');
    expect(easJson.cli.appVersionSource).toBe('local');

    expect(Object.keys(easJson.build).sort()).toEqual([
      'development',
      'ios-simulator',
      'preview-apk',
      'production',
    ]);

    expect(easJson.build.development.android?.buildType).toBe('apk');
    expect(easJson.build.development.ios?.simulator).toBe(true);
    expect(easJson.build.development.developmentClient).toBe(true);

    expect(easJson.build['preview-apk'].android?.buildType).toBe('apk');
    expect(easJson.build['preview-apk'].distribution).toBe('internal');

    expect(easJson.build['ios-simulator'].ios?.simulator).toBe(true);
    expect(easJson.build.production.android?.buildType).toBe('apk');
  });
});
