let startupReadinessPromise: Promise<void> = Promise.resolve();

export const registerStartupReadiness = (promise: Promise<unknown>): void => {
  startupReadinessPromise = Promise.resolve(promise).then(() => undefined);
};

export const getStartupReadiness = (): Promise<void> => startupReadinessPromise;

export const resetStartupReadinessForTests = (): void => {
  startupReadinessPromise = Promise.resolve();
};
