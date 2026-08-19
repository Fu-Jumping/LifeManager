import { prewarmDB } from './db';
import { markStartupTrace } from './startupTrace';
import { registerStartupReadiness } from '../startup/startupReadiness';

let startupWarmupStarted = false;

export const beginStartupWarmup = (): void => {
  if (startupWarmupStarted) return;
  startupWarmupStarted = true;

  markStartupTrace('lm:renderer:data-prewarm-start');

  const dataReadyPromise = prewarmDB()
    .then(() => {
      markStartupTrace('lm:renderer:data-prewarm-ready');
    })
    .catch((error) => {
      // Splash has a fixed max gate and pages keep their existing loading/error paths.
      console.warn('[startup-warmup] data prewarm failed', error);
    });

  registerStartupReadiness(dataReadyPromise);
};
