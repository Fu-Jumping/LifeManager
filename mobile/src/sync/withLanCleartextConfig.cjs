'use strict';

const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

/**
 * Enable cleartext HTTP traffic on Android so Qingzhu mobile can sync with
 * the desktop client over the user's local Wi-Fi network (http://192.168.x.x).
 */
const withLanCleartextConfig = (config) =>
  withAndroidManifest(config, (modConfig) => {
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    mainApplication.$['android:usesCleartextTraffic'] = 'true';
    return modConfig;
  });

module.exports = withLanCleartextConfig;
