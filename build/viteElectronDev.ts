import type { SpawnOptions } from 'node:child_process';

export type ElectronStartup = (
  argv?: string[],
  options?: SpawnOptions,
  customElectronPkg?: string,
) => Promise<void>;

export const createElectronDevEnv = (
  envSource: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv => {
  const env = { ...envSource };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
};

export const startElectronDevApp = (
  startup: ElectronStartup,
  envSource: NodeJS.ProcessEnv = process.env,
) => startup(['.', '--no-sandbox'], { env: createElectronDevEnv(envSource) });

export const reloadOrStartElectronDevApp = (
  args: {
    reload: () => void;
    startup: ElectronStartup;
  },
  options: {
    envSource?: NodeJS.ProcessEnv;
    electronApp?: unknown;
  } = {},
) => {
  if (options.electronApp) {
    args.reload();
    return;
  }

  return startElectronDevApp(args.startup, options.envSource);
};
