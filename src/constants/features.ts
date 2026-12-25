const parseBooleanFlag = (value: unknown): boolean | undefined => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

const readProcessEnvFlag = (): unknown => {
  if (typeof process === 'undefined' || !process.env) return undefined;
  return process.env.VITE_UPDATES_ENABLED ?? process.env.LIFEMANAGER_UPDATES_ENABLED;
};

export const UPDATES_ENABLED: boolean =
  parseBooleanFlag(import.meta.env.VITE_UPDATES_ENABLED)
  ?? parseBooleanFlag(readProcessEnvFlag())
  ?? false;


