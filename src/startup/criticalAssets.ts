import dietWater from '../assets/daily-summary-garden/diet-water.png';
import focusSprout from '../assets/daily-summary-garden/focus-sprout.png';
import focusWateringCan from '../assets/daily-summary-garden/focus-watering-can-new.png';
import gardenGround from '../assets/daily-summary-garden/garden-ground.png';
import goalsBottomPlant from '../assets/daily-summary-garden/goals-bottom-plant.png';
import goalsEmptyPlant from '../assets/daily-summary-garden/goals-empty-plant.png';
import heroWeather from '../assets/daily-summary-garden/hero-weather.png';
import heroWindow from '../assets/daily-summary-garden/hero-window.png';
import journalBottomLeaves from '../assets/daily-summary-garden/journal-bottom-leaves.png';
import sleepBird from '../assets/daily-summary-garden/sleep-bird.png';
import tomorrowFlowersFence from '../assets/daily-summary-garden/tomorrow-flowers-fence.png';
import tomorrowPlanPot from '../assets/daily-summary-garden/tomorrow-plan-pot.png';
import tomorrowVineChain from '../assets/daily-summary-garden/tomorrow-vine-chain.png';
import tomorrowVineChainAlt from '../assets/daily-summary-garden/tomorrow-vine-chain-alt.png';
import vineFlowerTrail from '../assets/daily-summary-garden/vine-flower-trail.png';
import vineLeftSprig from '../assets/daily-summary-garden/vine-left-sprig.png';
import vineThinTrail from '../assets/daily-summary-garden/vine-thin-trail.png';
import journalCornerVine from '../assets/daily-summary-garden/woodleaf/vine-curl-thin.png';
import tomorrowCornerVine from '../assets/daily-summary-garden/woodleaf/vine-slim.png';
import type { StartupPreloadPriority } from './startupPreload';

export interface CriticalStartupAsset {
  url: string;
  priority: StartupPreloadPriority;
}

export const CRITICAL_STARTUP_ASSETS: CriticalStartupAsset[] = [
  { url: gardenGround, priority: 'high' },
  { url: heroWindow, priority: 'background' },
  { url: heroWeather, priority: 'background' },
  { url: goalsBottomPlant, priority: 'background' },
  { url: goalsEmptyPlant, priority: 'background' },
  { url: journalBottomLeaves, priority: 'background' },
  { url: journalCornerVine, priority: 'background' },
  { url: tomorrowCornerVine, priority: 'background' },
  { url: sleepBird, priority: 'background' },
  { url: dietWater, priority: 'background' },
  { url: focusSprout, priority: 'background' },
  { url: focusWateringCan, priority: 'background' },
  { url: tomorrowFlowersFence, priority: 'background' },
  { url: tomorrowPlanPot, priority: 'background' },
  { url: tomorrowVineChain, priority: 'background' },
  { url: tomorrowVineChainAlt, priority: 'background' },
  { url: vineFlowerTrail, priority: 'background' },
  { url: vineLeftSprig, priority: 'background' },
  { url: vineThinTrail, priority: 'background' },
];
