const fs = require('node:fs/promises');
const path = require('node:path');

const POLL_INTERVAL_MS = 200;
const STABLE_POLLS_REQUIRED = 3;
const TIMEOUT_MS = 15_000;

const REQUIRED_ENTRIES = [
  'electron.exe',
  'resources.pak',
  'icudtl.dat',
  'v8_context_snapshot.bin',
  'ffmpeg.dll',
  'LICENSE.electron.txt',
  'locales',
];

const RETRYABLE_STAT_CODES = new Set(['ENOENT', 'EBUSY', 'EACCES', 'EPERM']);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const statEntry = async (targetPath) => {
  try {
    const stat = await fs.stat(targetPath);
    return {
      exists: true,
      isDirectory: stat.isDirectory(),
      size: stat.size,
      code: null,
    };
  } catch (error) {
    if (error && RETRYABLE_STAT_CODES.has(error.code)) {
      return {
        exists: false,
        isDirectory: false,
        size: -1,
        code: error.code,
      };
    }

    throw error;
  }
};

const buildSnapshot = async (appOutDir) => {
  const snapshot = new Map();

  await Promise.all(
    REQUIRED_ENTRIES.map(async (entry) => {
      snapshot.set(entry, await statEntry(path.join(appOutDir, entry)));
    }),
  );

  return snapshot;
};

const isReadySnapshot = (snapshot) => {
  return REQUIRED_ENTRIES.every((entry) => {
    const current = snapshot.get(entry);
    if (!current?.exists) {
      return false;
    }

    if (entry === 'locales') {
      return current.isDirectory;
    }

    return !current.isDirectory && current.size > 0;
  });
};

const isSameSnapshot = (left, right) => {
  return REQUIRED_ENTRIES.every((entry) => {
    const a = left.get(entry);
    const b = right.get(entry);

    return Boolean(a) &&
      Boolean(b) &&
      a.exists === b.exists &&
      a.isDirectory === b.isDirectory &&
      a.size === b.size;
  });
};

module.exports = async (context) => {
  if (context.electronPlatformName !== 'win32') {
    return;
  }

  const start = Date.now();
  let previous = await buildSnapshot(context.appOutDir);
  let stablePolls = isReadySnapshot(previous) ? 1 : 0;

  while (Date.now() - start < TIMEOUT_MS) {
    if (stablePolls >= STABLE_POLLS_REQUIRED) {
      if (stablePolls > 1) {
        console.log(
          `[electron-builder afterExtract] waited ${Date.now() - start}ms for unpacked files to stabilize.`,
        );
      }
      return;
    }

    await delay(POLL_INTERVAL_MS);

    const current = await buildSnapshot(context.appOutDir);
    if (isReadySnapshot(current) && isSameSnapshot(previous, current)) {
      stablePolls += 1;
    } else {
      stablePolls = isReadySnapshot(current) ? 1 : 0;
    }

    previous = current;
  }

  if (stablePolls >= STABLE_POLLS_REQUIRED) {
    if (stablePolls > 1) {
      console.log(
        `[electron-builder afterExtract] waited ${Date.now() - start}ms for unpacked files to stabilize.`,
      );
    }
    return;
  }

  const details = REQUIRED_ENTRIES.map((entry) => {
    const current = previous.get(entry);
    if (current?.exists) {
      return `${entry}=${current.isDirectory ? 'dir' : current.size}`;
    }
    return `${entry}=${current?.code && current.code !== 'ENOENT' ? current.code : 'missing'}`;
  }).join(', ');

  throw new Error(
    `[electron-builder afterExtract] unpacked Electron files did not stabilize within ${TIMEOUT_MS}ms: ${details}`,
  );
};
