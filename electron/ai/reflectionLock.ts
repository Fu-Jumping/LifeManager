let reflectionGenerationInFlight = false;

export const isReflectionGenerationInFlight = (): boolean => reflectionGenerationInFlight;

export const runWithReflectionLock = async <T>(
  task: () => Promise<T>,
): Promise<T | { busy: true }> => {
  if (reflectionGenerationInFlight) {
    return { busy: true };
  }
  reflectionGenerationInFlight = true;
  try {
    return await task();
  } finally {
    reflectionGenerationInFlight = false;
  }
};
