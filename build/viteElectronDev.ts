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
) => {
  // QA 场景可通过 LM_ELECTRON_EXTRA_ARGS 注入附加启动参数
  // （如 --remote-debugging-port=9334，供 Playwright CDP 视觉验收连接）。
  const extraArgs = (envSource.LM_ELECTRON_EXTRA_ARGS ?? '')
    .split(' ')
    .map((arg) => arg.trim())
    .filter(Boolean);
  const sandboxArgs = envSource.LM_ELECTRON_NO_SANDBOX === '1' ? ['--no-sandbox'] : [];
  return startup(['.', ...sandboxArgs, ...extraArgs], { env: createElectronDevEnv(envSource) });
};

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
