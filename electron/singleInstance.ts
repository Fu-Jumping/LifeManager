export type SingleInstanceApp = {
  requestSingleInstanceLock: () => boolean;
  quit: () => void;
  on: (event: 'second-instance', listener: () => void) => void;
};

export function registerSingleInstanceGuard(
  app: SingleInstanceApp,
  restoreMainWindow: () => void,
): boolean {
  const acquiredLock = app.requestSingleInstanceLock();

  if (!acquiredLock) {
    app.quit();
    return false;
  }

  app.on('second-instance', () => {
    restoreMainWindow();
  });

  return true;
}
