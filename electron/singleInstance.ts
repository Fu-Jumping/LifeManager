export type SingleInstanceListener = (
  event: unknown,
  commandLine?: string[],
  workingDirectory?: string,
) => void;

export type SingleInstanceApp = {
  requestSingleInstanceLock: () => boolean;
  quit: () => void;
  on: (event: 'second-instance', listener: SingleInstanceListener) => void;
};

export type SecondInstanceCallback = (
  commandLine: string[],
  workingDirectory: string,
) => void;

export function registerSingleInstanceGuard(
  app: SingleInstanceApp,
  onSecondInstance: SecondInstanceCallback,
): boolean {
  const acquiredLock = app.requestSingleInstanceLock();

  if (!acquiredLock) {
    app.quit();
    return false;
  }

  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    onSecondInstance(
      Array.isArray(commandLine) ? commandLine : [],
      typeof workingDirectory === 'string' ? workingDirectory : '',
    );
  });

  return true;
}
