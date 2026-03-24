const { spawnSync } = require('node:child_process');

const DEFAULT_DATABASE_URL =
  'postgresql://lifemanager:lifemanager@127.0.0.1:5432/lifemanager';

const args = process.argv.slice(2);

if (args.length === 0) {
  console.error('Prisma command is required.');
  process.exit(1);
}

const prismaCliPath = require.resolve('prisma/build/index.js');

const result = spawnSync(
  process.execPath,
  [prismaCliPath, ...args],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
    },
  },
);

if (result.error) {
  console.error(result.error);
}

if (typeof result.status === 'number') {
  process.exit(result.status);
}

if (result.signal) {
  console.error(`Prisma command terminated by signal: ${result.signal}`);
}

process.exit(1);
