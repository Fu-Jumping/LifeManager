// 首页 v1 运行时素材清单
// 来源：.design/figma-refresh-v1/sources/home/assets/ 与 sources/icons/svg/263-20.svg
// 位图按显示尺寸 3 倍导出；原始文件名保留，归档节点见 homeV1AssetSources。
import appLogo from '../logo-128.webp';
import windowMinimize from './icons/imgMinus.svg';
import windowMaximize from './icons/imgExpandDiagonal.svg';
import windowClose from './icons/imgCross.svg';
import navSparkle from './icons/imgSparkle.svg';
import navBook from './icons/imgBookClosed.svg';
import navCalendarWeek from './icons/imgCalendarWeek.svg';
import navForkKnife from './icons/imgForkAndKnife.svg';
import navSuccess from './icons/imgSuccess.svg';
import navFire from './icons/imgFire1.svg';
import fireHot from './icons/imgFire2.svg';
import fireMuted from './icons/imgFire3.svg';
import navHourglass from './icons/imgHourglass.svg';
import navClock from './icons/imgClock.svg';
import navWeekly from './icons/imgWeeklySummary.svg';
import navNotebook from './icons/imgNotebook.svg';
import settingsIcon from './icons/imgSettings.svg';
import sidebarLeftIcon from './icons/imgSidebarLeft.svg';
import calendarIcon from './icons/imgCalendar.svg';
import chevronDownIcon from './icons/imgChevronDown.svg';
import trendUpIcon from './icons/imgTrendUp.svg';
import trendUpSmallIcon from './icons/imgTrendUp1.svg';
import trendDownIcon from './icons/imgTrendDown.svg';
import warningIcon from './icons/imgWarning.svg';
import plusIcon from './icons/imgPlus.svg';
import repeatIcon from './icons/imgRepeat.svg';
import focusIcon from './icons/imgFocus.svg';
import timeDividerIcon from './icons/imgTimeDivider.svg';
import checkboxCheckIcon from './icons/imgCheckboxCheckmark.svg';
import metricFocus from './cards/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV1.png';
import metricTasks from './cards/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV2.png';
import metricJournal from './cards/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV3.png';
import metricPlans from './cards/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV4.png';
import cardSleep from './cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG1.png';
import cardGoals from './cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG2.png';
import cardDiet from './cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG3.png';
import waterGlass from './cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG4.png';
import cardHabits from './cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG5.png';
import smileyIcon from './cards/img1F970SmilingFaceWithHearts1024Px01021.png';
import foodToast from './cards/img1F970SmilingFaceWithHearts1024Px1022.png';
import foodMilk from './cards/img1F970SmilingFaceWithHearts1024Px01022.png';
import foodCoffee from './cards/img1F970SmilingFaceWithHearts1024Px1023.png';
import foodBurger from './cards/img1F970SmilingFaceWithHearts1024Px1024.png';
import foodFries from './cards/img1F970SmilingFaceWithHearts1024Px1025.png';
import foodChicken from './cards/img1F970SmilingFaceWithHearts1024Px01023.png';
import foodTea from './cards/img1F970SmilingFaceWithHearts1024Px1026.png';
import foodHotpot from './cards/img1F970SmilingFaceWithHearts1024Px1027.png';
import foodIceCream from './cards/img1F970SmilingFaceWithHearts1024Px1028.png';
import palmShadow from './backgrounds/palm-shadow.webp';

export const homeV1Assets = {
  appLogo,
  windowMinimize,
  windowMaximize,
  windowClose,
  navSparkle,
  navBook,
  navCalendarWeek,
  navForkKnife,
  navSuccess,
  navFire,
  fireHot,
  fireMuted,
  navHourglass,
  navClock,
  navWeekly,
  navNotebook,
  settingsIcon,
  sidebarLeftIcon,
  calendarIcon,
  chevronDownIcon,
  trendUpIcon,
  trendUpSmallIcon,
  trendDownIcon,
  warningIcon,
  plusIcon,
  repeatIcon,
  focusIcon,
  timeDividerIcon,
  checkboxCheckIcon,
  metricFocus,
  metricTasks,
  metricJournal,
  metricPlans,
  cardSleep,
  cardGoals,
  cardDiet,
  waterGlass,
  cardHabits,
  smileyIcon,
  foodToast,
  foodMilk,
  foodCoffee,
  foodBurger,
  foodFries,
  foodChicken,
  foodTea,
  foodHotpot,
  foodIceCream,
  palmShadow,
} as const;

export type HomeV1AssetKey = keyof typeof homeV1Assets;

// 归档节点与原始文件名，供交付报告和后续追溯；运行时代码只引用 homeV1Assets。
export const homeV1AssetSources: Record<HomeV1AssetKey, { archive: string; node?: string; note?: string }> = {
  appLogo: { archive: 'src/assets/logo-128.webp', note: '统一对齐任务栏正式图标（与 build/icon.ico、public/logo-128.webp 同源），替代早期首页设计稿残留的 imgFrame11.png' },
  windowMinimize: { archive: 'assets/imgMinus.svg', node: 'I31:1808;31:1700' },
  windowMaximize: { archive: 'assets/imgExpandDiagonal.svg', node: 'I31:1808;31:1702' },
  windowClose: { archive: 'assets/imgCross.svg', node: 'I31:1808;31:1704' },
  navSparkle: { archive: 'assets/imgSparkle.svg', node: 'I157:1883;173:190;155:224' },
  navBook: { archive: 'assets/imgBookClosed.svg', node: 'I157:1883;157:1683;155:169' },
  navCalendarWeek: { archive: 'assets/imgCalendarWeek.svg', node: 'I157:1883;157:1684;155:224' },
  navForkKnife: { archive: 'assets/imgForkAndKnife.svg', node: 'I157:1883;157:1692;155:224' },
  navSuccess: { archive: 'assets/imgSuccess.svg', node: 'I157:1883;157:1698;155:224' },
  navFire: { archive: 'assets/imgFire1.svg', node: 'I157:1883;157:1704;155:224' },
  fireHot: { archive: 'assets/imgFire2.svg', node: '162:2551' },
  fireMuted: { archive: 'assets/imgFire3.svg', node: '162:2564' },
  navHourglass: { archive: 'assets/imgHourglass.svg', node: 'I157:1883;157:1710;155:224' },
  navClock: { archive: 'assets/imgClock.svg', node: 'I157:1883;157:1716;155:224' },
  navWeekly: { archive: 'assets/imgWeeklySummary.svg', node: 'I157:1883;157:1722;155:224' },
  navNotebook: { archive: 'sources/icons/svg/263-20.svg', node: '263:20', note: '图标库补取，用于保留“笔记/日记”入口' },
  settingsIcon: { archive: 'assets/imgSettings.svg', node: 'I157:1883;162:2892;2106:1321' },
  sidebarLeftIcon: { archive: 'assets/imgSidebarLeft.svg', node: 'I157:1883;162:2879;2106:1321' },
  calendarIcon: { archive: 'assets/imgCalendar.svg', node: '47:788' },
  chevronDownIcon: { archive: 'assets/imgChevronDown.svg', node: '47:791' },
  trendUpIcon: { archive: 'assets/imgTrendUp.svg', node: '76:1285' },
  trendUpSmallIcon: { archive: 'assets/imgTrendUp1.svg', node: '76:1310' },
  trendDownIcon: { archive: 'assets/imgTrendDown.svg', node: '76:1414' },
  warningIcon: { archive: 'assets/imgWarning.svg', node: '76:1291' },
  plusIcon: { archive: 'assets/imgPlus.svg', node: 'I148:324;2076:729' },
  repeatIcon: { archive: 'assets/imgRepeat.svg', node: '148:251' },
  focusIcon: { archive: 'assets/imgFocus.svg', node: 'I162:2570;2078:1293' },
  timeDividerIcon: { archive: 'assets/imgTimeDivider.svg', node: '106:1362' },
  checkboxCheckIcon: { archive: 'assets/imgCheckboxCheckmark.svg', node: 'I162:2546;2193:1682' },
  metricFocus: { archive: 'assets/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV1.png', node: '44:2580' },
  metricTasks: { archive: 'assets/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV2.png', node: '44:2584' },
  metricJournal: { archive: 'assets/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV3.png', node: '44:2592' },
  metricPlans: { archive: 'assets/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV4.png', node: '44:2600' },
  cardSleep: { archive: 'assets/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG1.png', node: '76:1274' },
  cardGoals: { archive: 'assets/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG2.png', node: '148:295' },
  cardDiet: { archive: 'assets/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG3.png', node: '76:1406' },
  waterGlass: { archive: 'assets/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG4.png', node: '76:1417' },
  cardHabits: { archive: 'assets/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG5.png', node: '162:2540' },
  smileyIcon: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px01021.png', node: '76:1288' },
  foodToast: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1022.png', node: '76:1430' },
  foodMilk: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px01022.png', node: '76:1431' },
  foodCoffee: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1023.png', node: '76:1435' },
  foodBurger: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1024.png', node: '76:1439' },
  foodFries: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1025.png', node: '76:1440' },
  foodChicken: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px01023.png', node: '76:1441' },
  foodTea: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1026.png', node: '76:1445' },
  foodHotpot: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1027.png', node: '76:1449' },
  foodIceCream: { archive: 'assets/img1F970SmilingFaceWithHearts1024Px1028.png', node: '76:1450' },
  palmShadow: { archive: 'assets/img202610122209041.png', node: '40:2288', note: '4096×2731 缩放到 1370×914，运行时 opacity 0.2' },
};

export default homeV1Assets;
