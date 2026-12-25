const parseBooleanFlag = (value: unknown): boolean | undefined => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

const readProcessEnvFlag = (): unknown => {
  if (typeof process === 'undefined' || !process.env) return undefined;
  return process.env.VITE_UPDATES_ENABLED ?? process.env.LIFEMANAGER_UPDATES_ENABLED;
};

const readViteEnvFlag = (): unknown =>
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_UPDATES_ENABLED
    : undefined;

export const UPDATES_ENABLED: boolean =
  parseBooleanFlag(readProcessEnvFlag())
  ?? parseBooleanFlag(readViteEnvFlag())
  ?? false;


