// src/App.tsx
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Alert,
  Layout,
  Space,
  App as AntdApp,
  Drawer,
  FloatButton,
} from 'antd';
import { ThemeProvider } from './context/ThemeProvider';
import { useTheme } from './context/ThemeContext';
import './index.css';
import './styles/overlay-scrollbars.css';
import { homeV1Assets } from './assets/home-v1/homeV1AssetManifest';
import { APP_BRAND_NAME } from './shared/brand';
import PageLoadingState from './components/PageLoadingState';
import { PageErrorBoundary, SectionErrorBoundary } from './components/ErrorBoundary';
import SidebarMenuStatic from './components/SidebarMenuStatic';
import DailySummary from './pages/DailySummary';
import { DB_UPDATED_EVENT, dispatchDBUpdated } from './services/dbEvents';
import {
  getExternalAgentLeaseState,
  isExternalAgentWriteBlocked,
  runWithForceExternalUndoTransaction,
  setExternalAgentLeaseState,
  syncDirtyRendererStateNow,
} from './services/externalAgentLeaseState';
import { hasVisibleOverlay } from './utils/overlayVisibility';
import {
  safeLocalStorageGetItem,
  safeLocalStorageRemoveItem,
  safeLocalStorageSetItem,
  safeSessionStorageGetItem,
  safeSessionStorageSetItem,
} from './utils/storage';
import { SpectatorModeBanner } from './components/SpectatorModeBanner';
import { GlobalOverlayScrollbars } from './components/GlobalOverlayScrollbars';
import { registerGlobalToastHandler } from './services/globalToast';
import { subscribeFocusCompletionReminder } from './services/focusCompletionReminder';
import { readSettingsSnapshot } from './services/settingsSnapshot';
import {
  hasCoveringReflectionLetter,
  isWeeklyReflectionDue,
  weekdayToDayOfWeek,
} from './services/weeklyReflectionSchedule';
import { WEEKLY_REFLECTION_COMMAND_TEXT } from './services/reflectionWindow';
import { markStartupTrace } from './services/startupTrace';
import { releaseBootSplash } from './startup/bootSplashBridge';
import { scheduleStartupPreload } from './startup/startupPreload';
import type { AppSettings } from './types';
import type { AIProviderPreset } from './shared/ai/providerTypes';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockRecoveryNotice,
  type FocusLockSnapshot,
  type FocusLockUnlockRequest,
  type FocusLockUnlockResult,
} from './shared/focusLockTypes';
import type { ExternalAgentLeaseState, ExternalWriteReceipt } from './shared/externalAgentTypes';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantHealthRecordSourceState,
  AIAssistantDietRecordSourceState,
  AIAssistantEntryContext,
  AIAssistantLaunchRequest,
  AIAssistantTaskManagerSourceState,
  AIAssistantCalendarSourceState,
} from './types/ai';
import { DEFAULT_AVATAR } from './constants/assets';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from './shared/ai/entrySourceUi';
import {
  buildHealthRecordAIContextSummary,
} from './shared/ai/entryContextSummary';
import { resolveAppAssetUrl } from './utils/urlUtils';
import { formatLogicalDate } from './utils/logicalDate';
import {
  resolvePageTransitionDirection,
  type PageTransitionDirection,
} from './utils/pageTransitionDirection';
import { clampAudioVolume } from './utils/audioVolume';
import type { SidebarDragResult, SidebarMenuNavItem } from './components/sidebarMenuTypes';
import { DSAvatar, DSButton, DSGhostButton, FigmaIcon } from './components/design-system';
import { paperModalCompatClassNames } from './components/paper';
import { toAppUserFriendlyError } from './shared/userFacingErrors';
import { mergeSettings } from './shared/settings';
import { FocusLockUnlockModal } from './pages/focus-timer/FocusLockUnlockModal';

type RecoveryNoticeConsumer = () => Promise<FocusLockRecoveryNotice | null>;
const consumedRecoveryNoticeMap = new WeakMap<
  RecoveryNoticeConsumer,
  Promise<FocusLockRecoveryNotice | null>
>();
const dismissedRecoveryNoticeConsumers = new WeakSet<RecoveryNoticeConsumer>();

interface ResettableLazyComponent<P extends object> extends React.FC<P> {
  reset: () => void;
}

const lazyRetryRegistry = new Set<() => void>();

const resetLazyRetries = (): void => {
  lazyRetryRegistry.forEach((resetFn) => resetFn());
};

function lazyWithRetry<P extends object>(
  loader: () => Promise<{ default: React.ComponentType<P> }>,
  maxAttempts = 2,
  retryDelayMs = 150,
): ResettableLazyComponent<P> {
  let hasRejected = false;

  const loadWithRetry = async (): Promise<{ default: React.ComponentType<P> }> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const loaded = await loader();
        hasRejected = false;
        return loaded;
      } catch (error) {
        lastError = error;
        if (attempt < maxAttempts) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, retryDelayMs * attempt);
          });
        }
      }
    }
    hasRejected = true;
    throw lastError;
  };

  let currentLazy = React.lazy(loadWithRetry);
  const reset = () => {
    if (!hasRejected) return;
    hasRejected = false;
    currentLazy = React.lazy(loadWithRetry);
  };
  lazyRetryRegistry.add(reset);

  const LazyRetryWrapper: ResettableLazyComponent<P> = (props) =>
    React.createElement(currentLazy as React.ComponentType<P>, props);

  LazyRetryWrapper.reset = reset;
  return LazyRetryWrapper;
}

const loadTaskManagerPage = () => import('./pages/TaskManager');
const loadFocusTimerPage = () => import('./pages/FocusTimer');
const loadStatisticsPage = () => import('./pages/Statistics');
const loadCalendarPage = () => import('./pages/Calendar');
const loadDietRecordPage = () => import('./pages/DietRecord');
const loadNotesPage = () => import('./pages/Notes');
const loadProjectCompanionPage = () => import('./pages/ProjectCompanion');
const loadAIAssistantPage = () => import('./pages/AIAssistant');

const TaskManager = lazyWithRetry(loadTaskManagerPage);
const FocusTimer = lazyWithRetry(loadFocusTimerPage);
const Statistics = lazyWithRetry(loadStatisticsPage);
const CalendarPage = lazyWithRetry(loadCalendarPage);
const DietRecordPage = lazyWithRetry(loadDietRecordPage);
const NotesPage = lazyWithRetry(loadNotesPage);
const ProjectCompanion = lazyWithRetry(loadProjectCompanionPage);
const AIAssistantPage = lazyWithRetry(loadAIAssistantPage);
const UserOptionsModal = lazyWithRetry(() => import('./components/UserOptionsModal'));
const ExternalAgentHubModal = lazyWithRetry(() => import('./components/settings/ExternalAgentHubModal'));
const AppMemoryCenterHost = lazyWithRetry(() => import('./components/AppMemoryCenterHost'));
const SplashScreen = lazyWithRetry(() => import('./components/SplashScreen'));
const UpdateNotification = lazyWithRetry(() => import('./components/UpdateNotification'));
const SidebarMenuDnd = lazyWithRetry(() => import('./components/SidebarMenuDnd'));

const { Header, Content, Sider } = Layout;

const SIDEBAR_ORDER_STORAGE_KEY = 'sidebarOrder';
const SIDEBAR_ORDER_VERSION_KEY = 'sidebarOrderVersion';
const SIDEBAR_ORDER_VERSION = '2';
const LEGACY_DEFAULT_SIDEBAR_ORDER = ['1', '7', '9', '11', '8', '2', '12', '3', '4'];

const isSameKeyOrder = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((key, index) => key === right[index]);

const sidebarItems: SidebarMenuNavItem[] = [
  {
    key: '11',
    icon: (
      <svg className="nav-ai-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M12 3.2L14.15 9.15L20.1 11.3L14.15 13.45L12 19.4L9.85 13.45L3.9 11.3L9.85 9.15L12 3.2Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M18.6 3.8V6.8M17.1 5.3H20.1"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
    ),
    label: 'AI 助手',
  },
  {
    key: '1',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M14.9187 2.0625C15.3238 2.0625 15.6726 2.06191 15.9577 2.08712C16.252 2.11313 16.5438 2.17065 16.8203 2.32546C17.1521 2.51132 17.4262 2.78538 17.612 3.11725C17.7668 3.39369 17.8244 3.6855 17.8504 3.97976C17.8756 4.26493 17.875 4.61369 17.875 5.01884V16.5C17.875 16.5554 17.8677 16.6091 17.8553 16.6607C17.853 16.6703 17.8506 16.6798 17.8479 16.6893C17.8448 16.7001 17.8414 16.7108 17.8378 16.7213C17.8351 16.7295 17.832 16.7376 17.8289 16.7457C17.8252 16.7554 17.8216 16.7651 17.8175 16.7746C17.81 16.7917 17.802 16.8086 17.7931 16.8252C17.7907 16.8296 17.788 16.8338 17.7855 16.8382C17.7787 16.8502 17.7714 16.862 17.7638 16.8737C17.7588 16.8815 17.7536 16.8891 17.7483 16.8966C17.7423 16.9051 17.736 16.9135 17.7295 16.9219C17.7236 16.9295 17.7177 16.9371 17.7114 16.9445C17.6993 16.9587 17.6869 16.9727 17.6736 16.9861C17.1827 17.477 17.1827 18.273 17.6736 18.7639C17.8702 18.9605 17.929 19.2563 17.8226 19.5132C17.7162 19.77 17.4655 19.9375 17.1875 19.9375H6.1875C5.04841 19.9375 4.125 19.0141 4.125 17.875V5.77504C4.125 5.23068 4.12426 4.77748 4.15678 4.40967C4.1901 4.03279 4.26234 3.68017 4.44637 3.35156C4.67353 2.94595 5.00845 2.61103 5.41406 2.38387C5.74267 2.19984 6.09529 2.1276 6.47217 2.09428C6.83998 2.06176 7.29318 2.0625 7.83754 2.0625H14.9187ZM6.1875 17.1875C5.8078 17.1875 5.5 17.4953 5.5 17.875C5.5 18.2547 5.8078 18.5625 6.1875 18.5625H16.022C15.9007 18.1127 15.9007 17.6373 16.022 17.1875H6.1875ZM7.10417 3.66667C6.85104 3.66667 6.64583 3.87187 6.64583 4.125V15.125C6.64583 15.3781 6.85104 15.5833 7.10417 15.5833C7.3573 15.5833 7.5625 15.3781 7.5625 15.125V4.125C7.5625 3.87187 7.35729 3.66667 7.10417 3.66667Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
        />
      </svg>
    ),
    label: '每日总结',
  },
  {
    key: '7',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M7.26463 8.70833C7.54294 8.70833 7.68217 8.70831 7.78652 8.76674C7.86024 8.80804 7.92113 8.86893 7.96242 8.94265C8.02086 9.04699 8.02083 9.18622 8.02083 9.46454V14.598C8.02083 14.8763 8.02086 15.0155 7.96242 15.1199C7.92113 15.1936 7.86024 15.2545 7.78652 15.2958C7.68217 15.3542 7.54294 15.3542 7.26463 15.3542H6.02704C5.74872 15.3542 5.60949 15.3542 5.50515 15.2958C5.43143 15.2545 5.37054 15.1936 5.32924 15.1199C5.27081 15.0155 5.27083 14.8763 5.27083 14.598V9.46454C5.27083 9.18622 5.27081 9.04699 5.32924 8.94265C5.37054 8.86893 5.43143 8.80804 5.50515 8.76674C5.60949 8.70831 5.74872 8.70833 6.02704 8.70833H7.26463Z"
          fill="currentColor"
        />
        <path
          d="M11.6188 8.70833C11.8971 8.70833 12.0363 8.70831 12.1407 8.76674C12.2144 8.80804 12.2753 8.86893 12.3166 8.94265C12.375 9.04699 12.375 9.18622 12.375 9.46454V14.598C12.375 14.8763 12.375 15.0155 12.3166 15.1199C12.2753 15.1936 12.2144 15.2545 12.1407 15.2958C12.0363 15.3542 11.8971 15.3542 11.6188 15.3542H10.3812C10.1029 15.3542 9.96366 15.3542 9.85931 15.2958C9.7856 15.2545 9.7247 15.1936 9.68341 15.1199C9.62497 15.0155 9.625 14.8763 9.625 14.598V9.46454C9.625 9.18622 9.62497 9.04699 9.68341 8.94265C9.7247 8.86893 9.7856 8.80804 9.85931 8.76674C9.96366 8.70831 10.1029 8.70833 10.3812 8.70833H11.6188Z"
          fill="currentColor"
        />
        <path
          d="M15.973 8.70833C16.2513 8.70833 16.3905 8.70831 16.4949 8.76674C16.5686 8.80804 16.6295 8.86893 16.6708 8.94265C16.7292 9.04699 16.7292 9.18622 16.7292 9.46454V14.598C16.7292 14.8763 16.7292 15.0155 16.6708 15.1199C16.6295 15.1936 16.5686 15.2545 16.4949 15.2958C16.3905 15.3542 16.2513 15.3542 15.973 15.3542H14.7354C14.4571 15.3542 14.3178 15.3542 14.2135 15.2958C14.1398 15.2545 14.0789 15.1936 14.0376 15.1199C13.9791 15.0155 13.9792 14.8763 13.9792 14.598V9.46454C13.9792 9.18622 13.9791 9.04699 14.0376 8.94265C14.0789 8.86893 14.1398 8.80804 14.2135 8.76674C14.3178 8.70831 14.4571 8.70833 14.7354 8.70833H15.973Z"
          fill="currentColor"
        />
        <path
          d="M15.3886 3.4375C16.0025 3.4375 16.5078 3.43691 16.9169 3.47308C17.3351 3.51006 17.7181 3.58955 18.0728 3.78819C18.5153 4.036 18.8807 4.40133 19.1285 4.84383C19.3271 5.19853 19.4066 5.58154 19.4436 5.99973C19.4797 6.40885 19.4792 6.91412 19.4792 7.52803V14.472C19.4792 15.0859 19.4797 15.5911 19.4436 16.0003C19.4066 16.4185 19.3271 16.8015 19.1285 17.1562C18.8807 17.5987 18.5153 17.964 18.0728 18.2118C17.7181 18.4105 17.3351 18.4899 16.9169 18.5269C16.5078 18.5631 16.0025 18.5625 15.3886 18.5625H6.61137C5.99746 18.5625 5.49218 18.5631 5.08307 18.5269C4.66487 18.4899 4.28187 18.4105 3.92716 18.2118C3.48467 17.964 3.11933 17.5987 2.87152 17.1562C2.67288 16.8015 2.59339 16.4185 2.55642 16.0003C2.52025 15.5911 2.52083 15.0859 2.52083 14.472V7.52803C2.52083 6.91412 2.52025 6.40885 2.55642 5.99973C2.59339 5.58154 2.67288 5.19853 2.87152 4.84383C3.11933 4.40133 3.48467 4.036 3.92716 3.78819C4.28187 3.58955 4.66487 3.51006 5.08307 3.47308C5.49218 3.43691 5.99746 3.4375 6.61137 3.4375H15.3886ZM6.16467 6.875C5.32968 6.875 4.91205 6.87494 4.599 7.05023C4.37775 7.17414 4.19497 7.35692 4.07106 7.57816C3.89578 7.89121 3.89583 8.30885 3.89583 9.14384V14.9187C3.89583 15.7536 3.89578 16.1713 4.07106 16.4843C4.19497 16.7056 4.37775 16.8884 4.599 17.0123C4.91205 17.1876 5.32968 17.1875 6.16467 17.1875H15.8353C16.6703 17.1875 17.088 17.1876 17.401 17.0123C17.6222 16.8884 17.805 16.7056 17.9289 16.4843C18.1042 16.1713 18.1042 15.7536 18.1042 14.9187V9.14384C18.1042 8.30885 18.1042 7.89121 17.9289 7.57816C17.805 7.35692 17.6222 7.17414 17.401 7.05023C17.088 6.87494 16.6703 6.875 15.8353 6.875H6.16467Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
        />
      </svg>
    ),
    label: '周历面板',
  },
  {
    key: '9',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
        <path
          d="M35.85 84H60.15C65.6157 84 68.3485 84 70.3976 82.8525C71.8458 82.0415 73.0415 80.8458 73.8525 79.3976C75 77.3485 75 74.6157 75 69.15V26.85C75 21.3843 75 18.6515 73.8525 16.6024C73.0415 15.1542 71.8458 13.9585 70.3976 13.1475C68.3485 12 65.6157 12 60.15 12H35.85C30.3843 12 27.6515 12 25.6024 13.1475C24.1542 13.9585 22.9585 15.1542 22.1475 16.6024C21 18.6515 21 21.3843 21 26.85V69.15C21 74.6157 21 77.3485 22.1475 79.3976C22.9585 80.8458 24.1542 82.0415 25.6024 82.8525C27.6515 84 30.3843 84 35.85 84Z"
          strokeWidth="6"
          stroke="currentColor"
          fill="none"
        />
        <path
          d="M35 27H61M35 42H61M35 57H48"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
          stroke="currentColor"
          fill="none"
        />
      </svg>
    ),
    label: '笔记/日记',
  },
  {
    key: '8',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M7.79167 1.73324C7.93975 1.73324 8.08207 1.79213 8.18958 1.89684C8.21277 1.91947 8.2335 1.94423 8.25246 1.97002C8.32135 2.05148 8.3644 2.15829 8.36458 2.29094V2.29161C8.36468 2.29542 8.36471 2.29922 8.36481 2.30303C8.36483 2.30415 8.36478 2.30527 8.36481 2.30638L8.38405 3.05722C8.38485 3.08847 8.38572 3.11973 8.38652 3.15099C8.40029 3.69464 8.41432 4.23835 8.42814 4.78201L8.47939 6.77513C8.48747 7.08854 8.74597 7.3373 9.05947 7.33328C9.37297 7.32924 9.625 7.0739 9.625 6.76036V2.29094C9.62579 1.60435 10.7503 1.58811 10.7706 2.27483C10.8252 4.26245 10.8787 6.24992 10.8854 8.24995C10.8859 8.43865 10.8409 8.62178 10.7737 8.77564C10.4221 9.48201 9.91211 9.74762 9.43858 10.0235C9.15119 10.1677 8.88535 10.2988 8.57719 10.3939C8.65121 13.1358 8.72538 15.8778 8.79964 18.6197C8.8074 18.9062 8.81517 19.1927 8.82292 19.4791C8.83041 19.7526 8.72834 20.0149 8.53489 20.2082C8.34162 20.4016 8.07267 20.5104 7.79167 20.5104C7.51067 20.5104 7.24171 20.4016 7.04844 20.2082C6.85499 20.0149 6.75292 19.7526 6.76042 19.4791C6.76816 19.1927 6.77593 18.9062 6.78369 18.6197C6.85775 15.8853 6.93143 13.1508 7.00525 10.4163C6.55359 10.2896 6.14701 10.0997 5.74819 9.83979C5.33133 9.53222 4.7346 9.1604 4.68874 8.24995C4.6945 8.05673 4.69886 7.85879 4.70038 7.66495C4.71081 6.4454 4.73715 5.23075 4.7664 4.01641C4.78062 3.43605 4.79606 2.85152 4.81272 2.27483L4.81787 2.21239C4.90232 1.58973 5.95756 1.62583 5.95833 2.29094V6.76036C5.95833 7.0739 6.21036 7.32924 6.52386 7.33328C6.83736 7.3373 7.09586 7.08854 7.10394 6.77513L7.21853 2.30638C7.21855 2.30527 7.21828 2.30414 7.2183 2.30303C7.2184 2.29922 7.21865 2.29542 7.21875 2.29161V2.29094C7.21894 2.15829 7.26199 2.05148 7.33087 1.97002C7.34984 1.94423 7.37056 1.91947 7.39376 1.89684C7.50126 1.79213 7.64358 1.73324 7.79167 1.73324Z"
          fill="currentColor"
        />
        <path
          d="M14.7712 1.92727C14.9337 1.66723 15.2489 1.54621 15.5437 1.63075C15.8383 1.71524 16.0413 1.98455 16.0417 2.29094V2.29161C16.0474 2.57805 16.0532 2.86455 16.0589 3.15099C16.162 8.30721 16.2651 13.4635 16.3682 18.6197C16.3739 18.9062 16.3797 19.1927 16.3854 19.4791C16.391 19.7526 16.2871 20.0148 16.0936 20.2082C15.9003 20.4016 15.6332 20.5104 15.3542 20.5104C15.0751 20.5104 14.808 20.4016 14.6147 20.2082C14.4213 20.0148 14.3174 19.7526 14.3229 19.4791C14.3286 19.1927 14.3344 18.9062 14.3401 18.6197C14.369 17.177 14.3977 15.7343 14.4265 14.2915C14.254 14.2028 14.0604 14.0998 13.8657 13.9878C13.5673 13.8163 13.242 13.6113 12.9831 13.3977C12.8546 13.2917 12.7201 13.1655 12.6122 13.0226C12.5137 12.8921 12.375 12.6662 12.375 12.3749C12.375 9.08392 12.9629 6.48961 13.5562 4.70972C13.8528 3.82 14.1507 3.13363 14.3773 2.66535C14.4906 2.43122 14.5862 2.25136 14.6548 2.1278C14.6891 2.06605 14.7167 2.01827 14.7365 1.98479C14.7464 1.96806 14.7544 1.95477 14.7602 1.94518C14.7631 1.94044 14.7655 1.93651 14.7674 1.93354C14.7683 1.93209 14.769 1.93076 14.7696 1.92974L14.771 1.92772C14.771 1.92772 14.7727 1.92876 14.779 1.93265L14.7792 1.9322L14.7712 1.92727Z"
          fill="currentColor"
        />
      </svg>
    ),
    label: '健康记录',
  },
  {
    key: '2',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M13.7012 7.41681C13.8977 7.09196 14.3205 6.98783 14.6454 7.18429C14.9702 7.38079 15.0743 7.80362 14.8779 8.12848L10.9904 14.557C10.665 15.095 9.90692 15.1532 9.50326 14.6711L7.05918 11.7517C6.81551 11.4606 6.85401 11.0269 7.14512 10.7831C7.43627 10.5395 7.87 10.578 8.11371 10.8691L10.1458 13.2966L13.7012 7.41681Z"
          fill="currentColor"
        />
        <path
          d="M11 2.0625C15.936 2.0625 19.9375 6.06396 19.9375 11C19.9375 15.936 15.936 19.9375 11 19.9375C6.06396 19.9375 2.0625 15.936 2.0625 11C2.0625 6.06396 6.06396 2.0625 11 2.0625ZM11 3.4375C6.82335 3.4375 3.4375 6.82335 3.4375 11C3.4375 15.1767 6.82335 18.5625 11 18.5625C15.1767 18.5625 18.5625 15.1767 18.5625 11C18.5625 6.82335 15.1767 3.4375 11 3.4375Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
        />
      </svg>
    ),
    label: '任务管理',
  },
  {
    key: '12',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M10.6254 11.111C10.8367 10.9737 11.1063 10.963 11.3279 11.0833C11.5494 11.2035 11.6875 11.4354 11.6875 11.6875C11.6875 12.533 12.0753 12.961 12.5986 13.4188C12.8444 13.6339 13.2003 13.9168 13.4602 14.2265C13.7481 14.5696 13.9792 15.0071 13.9792 15.5833C13.9792 16.2122 13.5845 16.7924 13.0862 17.1839C12.5643 17.594 11.8418 17.875 11 17.875C9.37798 17.875 8.02084 16.8854 8.02083 15.3542C8.02083 14.0227 8.71766 12.9482 9.34033 12.2477C9.65765 11.8907 9.97334 11.6107 10.2098 11.4196C10.3285 11.3237 10.4286 11.2489 10.5007 11.1972C10.5367 11.1713 10.566 11.1511 10.5871 11.1367C10.5976 11.1296 10.6062 11.1238 10.6126 11.1195L10.6234 11.1123C10.6237 11.1121 10.6242 11.1119 10.6245 11.1117L10.6249 11.1112C10.6252 11.1112 10.6305 11.119 11 11.6875L10.6254 11.111ZM11.3751 12.2636L11.3758 12.2633L11.376 12.2631C11.3758 12.2632 11.3755 12.2633 11.3751 12.2636Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
        />
        <path
          d="M16.9583 13.0625C16.9583 12.1799 16.5877 11.0408 16.0352 9.94525C15.6907 9.2622 15.2963 8.63728 14.924 8.14526C14.7978 8.55759 14.6037 8.94302 14.318 9.27498C13.795 9.88268 13.0394 10.2264 12.0829 10.2982C11.3614 10.3523 10.9631 9.63616 11.1631 9.07446L11.2097 8.93929C11.6428 7.63542 11.9656 5.33532 10.174 3.43884C9.75859 5.44783 8.48252 6.86843 7.38928 8.15377C6.1092 9.65878 5.04167 11.0091 5.04167 13.0625C5.04167 14.9125 5.80357 16.2663 6.90924 17.1709C8.03139 18.0891 9.53338 18.5625 11 18.5625C12.4666 18.5625 13.9686 18.0891 15.0908 17.1709C16.1964 16.2663 16.9583 14.9125 16.9583 13.0625ZM18.3333 13.0625C18.3333 15.3374 17.3764 17.0775 15.9613 18.2353C14.5627 19.3796 12.7417 19.9375 11 19.9375C9.25832 19.9375 7.43735 19.3796 6.03868 18.2353C4.62356 17.0775 3.66667 15.3374 3.66667 13.0625C3.66667 10.4545 5.07165 8.75605 6.3417 7.26284C7.64461 5.73098 8.7868 4.42563 8.92385 2.45817L8.93034 2.39663C9.01697 1.78565 9.74292 1.3294 10.3492 1.74807L10.4094 1.79283L10.5591 1.91569C13.2173 4.14748 13.1211 7.01974 12.6843 8.78107C12.9495 8.68015 13.1379 8.53851 13.276 8.37801C13.527 8.0863 13.6885 7.64635 13.7357 7.033C13.762 6.69089 13.9699 6.40209 14.2636 6.26583C14.5528 6.1317 14.9158 6.15436 15.1953 6.3831L15.2501 6.43166L15.3748 6.55542C16.0035 7.19941 16.7062 8.22221 17.2629 9.32601C17.8535 10.497 18.3333 11.8641 18.3333 13.0625Z"
          fill="currentColor"
        />
      </svg>
    ),
    label: '项目陪跑',
  },
  {
    key: '3',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M11.2292 4.8125C11.6089 4.8125 11.9167 5.1203 11.9167 5.5V11.2292C11.9167 11.6089 11.6089 11.9167 11.2292 11.9167H6.875C6.4953 11.9167 6.1875 11.6089 6.1875 11.2292C6.1875 10.8495 6.4953 10.5417 6.875 10.5417H10.5417V5.5C10.5417 5.1203 10.8495 4.8125 11.2292 4.8125Z"
          fill="currentColor"
        />
        <path
          d="M11 2.0625C15.936 2.0625 19.9375 6.06396 19.9375 11C19.9375 15.936 15.936 19.9375 11 19.9375C6.06396 19.9375 2.0625 15.936 2.0625 11C2.0625 6.06396 6.06396 2.0625 11 2.0625ZM11 3.4375C6.82335 3.4375 3.4375 6.82335 3.4375 11C3.4375 15.1767 6.82335 18.5625 11 18.5625C15.1767 18.5625 18.5625 15.1767 18.5625 11C18.5625 6.82335 15.1767 3.4375 11 3.4375Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
        />
      </svg>
    ),
    label: '专注时钟',
  },
  {
    key: '4',
    icon: (
      <svg className="nav-svg-icon" viewBox="0 0 22 22" fill="none" aria-hidden="true" focusable="false">
        <path
          d="M18.5625 16.5C18.9422 16.5 19.25 16.8078 19.25 17.1875C19.25 17.5672 18.9422 17.875 18.5625 17.875H3.4375C3.0578 17.875 2.75 17.5672 2.75 17.1875C2.75 16.8078 3.0578 16.5 3.4375 16.5H18.5625Z"
          fill="currentColor"
        />
        <path
          d="M5.05308 8.9375C5.4706 8.9375 5.67939 8.93757 5.83592 9.02523C5.94652 9.08718 6.03782 9.17848 6.09977 9.28908C6.18743 9.44561 6.1875 9.6544 6.1875 10.0719V13.9906C6.1875 14.4081 6.18743 14.6169 6.09977 14.7734C6.03782 14.884 5.94652 14.9753 5.83592 15.0373C5.67939 15.1249 5.4706 15.125 5.05308 15.125H4.34275C3.92524 15.125 3.71644 15.1249 3.55992 15.0373C3.44931 14.9753 3.35801 14.884 3.29606 14.7734C3.2084 14.6169 3.20833 14.4081 3.20833 13.9906V10.0719C3.20833 9.6544 3.2084 9.44561 3.29606 9.28908C3.35801 9.17848 3.44931 9.08718 3.55992 9.02523C3.71644 8.93757 3.92524 8.9375 4.34275 8.9375H5.05308Z"
          fill="currentColor"
        />
        <path
          d="M9.17808 6.875C9.5956 6.875 9.80439 6.87507 9.96092 6.96273C10.0715 7.02468 10.1628 7.11598 10.2248 7.22658C10.3124 7.38311 10.3125 7.5919 10.3125 8.00942V13.9906C10.3125 14.4081 10.3124 14.6169 10.2248 14.7734C10.1628 14.884 10.0715 14.9753 9.96092 15.0373C9.80439 15.1249 9.5956 15.125 9.17808 15.125H8.46775C8.05024 15.125 7.84144 15.1249 7.68492 15.0373C7.57431 14.9753 7.48301 14.884 7.42106 14.7734C7.3334 14.6169 7.33333 14.4081 7.33333 13.9906V8.00942C7.33333 7.5919 7.3334 7.38311 7.42106 7.22658C7.48301 7.11598 7.57431 7.02468 7.68492 6.96273C7.84144 6.87507 8.05024 6.875 8.46775 6.875H9.17808Z"
          fill="currentColor"
        />
        <path
          d="M13.3031 4.125C13.7206 4.125 13.9294 4.12507 14.0859 4.21273C14.1965 4.27468 14.2878 4.36598 14.3498 4.47658C14.4374 4.63311 14.4375 4.8419 14.4375 5.25942V13.9906C14.4375 14.4081 14.4374 14.6169 14.3498 14.7734C14.2878 14.884 14.1965 14.9753 14.0859 15.0373C13.9294 15.1249 13.7206 15.125 13.3031 15.125H12.5928C12.1752 15.125 11.9664 15.1249 11.8099 15.0373C11.6993 14.9753 11.608 14.884 11.5461 14.7734C11.4584 14.6169 11.4583 14.4081 11.4583 13.9906V5.25942C11.4583 4.8419 11.4584 4.63311 11.5461 4.47658C11.608 4.36598 11.6993 4.27468 11.8099 4.21273C11.9664 4.12507 12.1752 4.125 12.5928 4.125H13.3031Z"
          fill="currentColor"
        />
        <path
          d="M17.4281 6.1875C17.8456 6.1875 18.0544 6.18757 18.2109 6.27523C18.3215 6.33718 18.4128 6.42848 18.4748 6.53908C18.5624 6.69561 18.5625 6.9044 18.5625 7.32192V13.9906C18.5625 14.4081 18.5624 14.6169 18.4748 14.7734C18.4128 14.884 18.3215 14.9753 18.2109 15.0373C18.0544 15.1249 17.8456 15.125 17.4281 15.125H16.7178C16.3002 15.125 16.0914 15.1249 15.9349 15.0373C15.8243 14.9753 15.733 14.884 15.6711 14.7734C15.5834 14.6169 15.5833 14.4081 15.5833 13.9906V7.32192C15.5833 6.9044 15.5834 6.69561 15.6711 6.53908C15.733 6.42848 15.8243 6.33718 15.9349 6.27523C16.0914 6.18757 16.3002 6.1875 16.7178 6.1875H17.4281Z"
          fill="currentColor"
        />
      </svg>
    ),
    label: '数据统计',
  },
];

const isVisibleSidebarKey = (key: string) => sidebarItems.some((item) => item.key === key);

const pageLoadingFallback = <PageLoadingState size={48} />;
const scenicPageLoadingFallback = <PageLoadingState size={48} />;

const AI_DRAWER_WIDTH = 'min(560px, calc(100dvw - 32px))';
const NARROW_SHELL_SIDEBAR_BREAKPOINT = 1024;
const COMPACT_AI_DRAWER_BREAKPOINT = 680;
const VISUAL_PREVIEW_FIXTURE_DATE = '2026-05-10';
const DEFAULT_TASK_MANAGER_AI_SOURCE_STATE: AIAssistantTaskManagerSourceState = {
  activeView: 'table',
  activeDate: '',
};
const FULL_BLEED_PAGE_KEYS = new Set(['1', '2', '3', '4', '7', '8', '9', '10', '11', '12']);
const PAGE_KEYS_WITH_CONTEXTUAL_AI_ENTRY = new Set(['7']);

const preloadAppPages = (): (() => void) => {
  const pageLoaders = [
    loadTaskManagerPage,
    loadFocusTimerPage,
    loadStatisticsPage,
    loadCalendarPage,
    loadNotesPage,
  ];

  const cancels = pageLoaders.map((loadPage, index) =>
    scheduleStartupPreload(loadPage, {
      priority: 'background',
      delayMs: 1500 + index * 500,
      concurrency: 1,
    }),
  );

  return () => {
    cancels.forEach((cancel) => cancel());
  };
};

const areEntryValuesEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }

  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((item, index) => areEntryValuesEqual(item, right[index]));
  }

  const leftObj = left as Record<string, unknown>;
  const rightObj = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftObj).filter((key) => leftObj[key] !== undefined);
  const rightKeys = Object.keys(rightObj).filter((key) => rightObj[key] !== undefined);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every((key) => (
    Object.prototype.hasOwnProperty.call(rightObj, key)
    && areEntryValuesEqual(leftObj[key], rightObj[key])
  ));
};

const dispatchAISurfaceSync = (): void => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('lifemanager:ai-surface-sync'));
  }
};

const readVisualPreviewPage = (): string | null => {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null;
  }

  return new URLSearchParams(window.location.search).get('lmVisualPage');
};

const readVisualPreviewKind = (): string | null => {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null;
  }

  return new URLSearchParams(window.location.search).get('lmVisualPreview');
};

const readStartupSnapshotSplashPreference = (): boolean => {
  try {
    const snapshot = window.electronAPI?.getStartupSnapshot?.() ?? null;
    return snapshot?.showSplashScreen !== false;
  } catch {
    return true;
  }
};

const SummaryExportVisualPreview: React.FC<{ kind: string }> = ({ kind }) => {
  const [previewNode, setPreviewNode] = useState<React.ReactNode>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const params = React.useMemo(() => new URLSearchParams(window.location.search), []);
  const colorMode = params.get('mode') === 'dark' ? 'dark' : 'light';
  const rawTheme = params.get('theme') ?? 'emerald';
  const validThemes = ['mist', 'sunrise', 'sky', 'emerald', 'sunset', 'soil'] as const;
  const resolvedTheme = (validThemes as readonly string[]).includes(rawTheme)
    ? (rawTheme as (typeof validThemes)[number])
    : 'emerald';

  useEffect(() => {
    document.documentElement.setAttribute('data-color-mode', colorMode);
    document.documentElement.setAttribute('data-theme', resolvedTheme);
  }, [colorMode, resolvedTheme]);

  useEffect(() => {
    let cancelled = false;

    const loadPreview = async () => {
      const fixtures = await import('./test/visualFixtures');
      const longParam = params.get('long');
      const fixtureMode = longParam === '2' ? 'ultra' : longParam === '1';
      const spanParam = Number(params.get('span'));
      const rangeSpan = spanParam === 365 ? 365 : spanParam === 20 ? 20 : 8;
      const variantParam = params.get('variant') ?? 'default';

      if (kind === 'weekly-summary-export') {
        const { default: WeeklySummaryExport } = await import('./components/WeeklySummaryExport');
        const weeklyVariant = (
          variantParam === 'heavy-tags-100h' || variantParam === 'snapshot-zero'
            ? variantParam
            : 'default'
        );
        const props = fixtures.buildVisualWeeklyExportVariantProps(weeklyVariant);
        if (!cancelled) {
          setPreviewNode(<WeeklySummaryExport {...props} theme={resolvedTheme} colorMode={colorMode} />);
        }
        return;
      }

      if (kind === 'monthly-summary-export') {
        const { default: MonthlySummaryExport } = await import('./components/MonthlySummaryExport');
        const monthlyVariant = variantParam === 'odd-peak' ? 'odd-peak' : 'default';
        const props = fixtures.buildVisualMonthlyExportVariantProps(monthlyVariant);
        if (!cancelled) {
          setPreviewNode(<MonthlySummaryExport {...props} theme={resolvedTheme} colorMode={colorMode} />);
        }
        return;
      }

      if (kind === 'range-summary-export') {
        const { default: RangeSummaryExport } = await import('./components/RangeSummaryExport');
        const rangeVariant = (
          variantParam === 'compact-12d'
          || variantParam === 'single-point'
          || variantParam === 'zero'
            ? variantParam
            : 'default'
        );
        const props = fixtures.buildVisualRangeExportVariantProps(rangeVariant, rangeSpan);
        if (!cancelled) {
          setPreviewNode(<RangeSummaryExport {...props} theme={resolvedTheme} colorMode={colorMode} />);
        }
        return;
      }

      const { default: DailySummaryExport } = await import('./components/DailySummaryExport');
      const dailyVariant = (
        variantParam === 'rich-media'
        || variantParam === 'broken-images'
        || variantParam === 'cross-midnight'
        || variantParam === 'zero'
          ? variantParam
          : 'default'
      );
      const props = fixtures.buildVisualDailyExportVariantProps(dailyVariant, fixtureMode);
      if (!cancelled) {
        setPreviewNode(<DailySummaryExport {...props} theme={resolvedTheme} colorMode={colorMode} />);
      }
    };

    void loadPreview();

    return () => {
      cancelled = true;
    };
  }, [colorMode, kind, params, resolvedTheme]);

  useEffect(() => {
    const win = window as unknown as {
      __lmCaptureExportPreviewPng?: () => Promise<{ dataUrl: string; width: number; height: number }>;
    };
    win.__lmCaptureExportPreviewPng = async () => {
      const target = hostRef.current?.querySelector<HTMLElement>('.lm-export-poster');
      if (!target) {
        throw new Error('export poster not mounted');
      }
      const { buildExportHtml2CanvasOptions, captureElementToPngDataUrl } = await import('./utils/exportCapture');
      const options = buildExportHtml2CanvasOptions(target);
      const dataUrl = await captureElementToPngDataUrl(target, { html2canvas: options });
      return {
        dataUrl,
        width: Math.ceil(target.getBoundingClientRect().width),
        height: Math.ceil(target.scrollHeight),
      };
    };
    return () => {
      delete win.__lmCaptureExportPreviewPng;
    };
  }, []);

  return (
    <div
      ref={hostRef}
      data-testid="daily-summary-export-preview"
      data-export-capture-host="true"
      style={{
        minHeight: '100vh',
        background: colorMode === 'dark' ? '#161513' : '#FBF9F6',
        padding: 0,
        margin: 0,
        overflow: 'visible',
        width: 1080,
      }}
    >
      {previewNode || <PageLoadingState size={48} />}
    </div>
  );
};

const resolveInitialPageKey = (visualPage: string | null): string => {
  if (visualPage === 'calendar') {
    return '7';
  }

  if (visualPage === 'focus') {
    return '3';
  }

  if (visualPage === 'task-manager') {
    return '2';
  }

  if (visualPage === 'statistics') {
    return '4';
  }

  if (visualPage === 'notes' || visualPage === 'journals') {
    return '9';
  }

  if (visualPage === 'health-sleep' || visualPage === 'health-diet') {
    return '8';
  }

  if (visualPage === 'project-companion-progress') {
    return '12';
  }

  if (visualPage === 'project-companion-habits' || visualPage === 'project-companion-countdowns') {
    return '12';
  }

  return '1';
};

const resolveInitialProjectCompanionSection = (
  visualPage: string | null,
): 'progress' | 'habits' | 'countdowns' => {
  if (visualPage === 'project-companion-habits') return 'habits';
  if (visualPage === 'project-companion-countdowns') return 'countdowns';
  return 'progress';
};

const resolveInitialHealthRecordRestoreState = (
  visualPage: string | null,
): AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null => {
  if (visualPage === 'health-sleep') {
    return {
      selectedDate: VISUAL_PREVIEW_FIXTURE_DATE,
      activeSection: 'sleep',
    };
  }

  if (visualPage === 'health-diet') {
    return {
      selectedDate: VISUAL_PREVIEW_FIXTURE_DATE,
      activeSection: 'diet',
    };
  }

  return null;
};

const resolveInitialNotesEntryMode = (
  visualPage: string | null,
): 'notes' | 'journals' | undefined => {
  if (visualPage === 'notes') {
    return 'notes';
  }

  if (visualPage === 'journals') {
    return 'journals';
  }

  return undefined;
};

const resolveHealthRecordActiveSection = (
  restoreState: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null,
): 'sleep' | 'diet' => (
  restoreState && 'activeSection' in restoreState
    ? restoreState.activeSection
    : 'sleep'
);

const extractSidebarItemKey = (element: Element | null): string | null => {
  const itemEl = element?.closest?.('[data-sidebar-key], [data-testid^="sidebar-nav-"]');
  if (!itemEl) return null;
  const explicitKey = itemEl.getAttribute('data-sidebar-key');
  if (explicitKey) return explicitKey;
  const testId = itemEl.getAttribute('data-testid');
  if (testId && testId.startsWith('sidebar-nav-')) {
    return testId.slice('sidebar-nav-'.length);
  }
  return null;
};

const markRendererMounted = (): void => {
  if (typeof window === 'undefined') return;
  const win = window as Window & { __lmMarkRendererMounted?: () => void };
  win.__lmMarkRendererMounted?.();
};

const SplashMountTracker: React.FC<{ onMounted: () => void }> = ({ onMounted }) => {
  useLayoutEffect(() => {
    onMounted();
  }, [onMounted]);

  return null;
};

const SidebarMenuMountNotifier: React.FC<{ onMounted: () => void }> = ({ onMounted }) => {
  useLayoutEffect(() => {
    onMounted();
  }, [onMounted]);

  return null;
};

const AppInner: React.FC = () => {
  const visualPage = readVisualPreviewPage();
  const visualPreview = readVisualPreviewKind();
  // Splash Screen State
  const [showSplash, setShowSplash] = useState(() => {
      if (visualPage || visualPreview) {
        return false;
      }
      // Show only once per session and honour the startup snapshot preference.
      return readStartupSnapshotSplashPreference()
        && !safeSessionStorageGetItem('splashShown');
  });

  const [pageTransition, setPageTransition] = useState<{
    key: string;
    direction: PageTransitionDirection;
  }>(() => ({
    key: resolveInitialPageKey(visualPage),
    direction: 'neutral',
  }));
  const currentKey = pageTransition.key;
  const pageTransitionDirection = pageTransition.direction;
  const menuOrderKeysRef = useRef<string[]>(sidebarItems.map((item) => item.key));
  const setCurrentKey = useCallback((nextKey: string) => {
    setPageTransition((prev) => {
      if (prev.key === nextKey) {
        return prev;
      }
      return {
        key: nextKey,
        direction: resolvePageTransitionDirection(prev.key, nextKey, menuOrderKeysRef.current),
      };
    });
  }, []);
  const [aiDrawerEntry, setAiDrawerEntry] = useState<AIAssistantEntryContext | null>(null);
  const [aiWorkbenchEntry, setAiWorkbenchEntry] = useState<AIAssistantEntryContext | null>(null);
  const [isAIDrawerOpen, setIsAIDrawerOpen] = useState(false);
  const aiDrawerTriggerRef = useRef<HTMLElement | null>(null);
  const reflectionConfirmOpenRef = useRef(false);
  const [dailySummaryRestoreState, setDailySummaryRestoreState] = useState<AIAssistantDailySummarySourceState | null>(null);
  const [dailySummaryAIContextState, setDailySummaryAIContextState] = useState<{
    date: string;
    summary: string;
  } | null>(null);
  const [taskManagerRestoreState, setTaskManagerRestoreState] = useState<AIAssistantTaskManagerSourceState | null>(null);
  const [taskManagerAIContextState, setTaskManagerAIContextState] = useState<{
    activeView: AIAssistantTaskManagerSourceState['activeView'];
    activeDate: string;
    contextSummary: string;
  } | null>(null);
  const [calendarRestoreState, setCalendarRestoreState] = useState<AIAssistantCalendarSourceState | null>(() => (
    visualPage === 'calendar'
      ? { viewedDate: VISUAL_PREVIEW_FIXTURE_DATE }
      : null
  ));
  const [calendarAIContextState, setCalendarAIContextState] = useState<{
    activeDate: string;
    weekStart: string;
    weekEnd: string;
    contextSummary: string;
  } | null>(null);
  const [healthRecordRestoreState, setHealthRecordRestoreState] = useState<
    AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null
  >(() => resolveInitialHealthRecordRestoreState(visualPage));
  const [healthRecordAIContextState, setHealthRecordAIContextState] = useState<
    AIAssistantHealthRecordSourceState | null
  >(null);
  const [statisticsInitialCategory, setStatisticsInitialCategory] = useState<'diet' | null>(null);
  const [notesEntryMode, setNotesEntryMode] = useState<'notes' | 'journals' | undefined>(() => (
    resolveInitialNotesEntryMode(visualPage)
  ));
  const [menuItems, setMenuItems] = useState<SidebarMenuNavItem[]>(() => {
    const savedOrder = safeLocalStorageGetItem(SIDEBAR_ORDER_STORAGE_KEY);
    if (savedOrder) {
      try {
        const orderKeys = JSON.parse(savedOrder) as string[];
        const savedVersion = safeLocalStorageGetItem(SIDEBAR_ORDER_VERSION_KEY);
        if (
          Array.isArray(orderKeys)
          && savedVersion !== SIDEBAR_ORDER_VERSION
          && isSameKeyOrder(orderKeys, LEGACY_DEFAULT_SIDEBAR_ORDER)
        ) {
          safeLocalStorageSetItem(SIDEBAR_ORDER_VERSION_KEY, SIDEBAR_ORDER_VERSION);
          safeLocalStorageRemoveItem(SIDEBAR_ORDER_STORAGE_KEY);
          return sidebarItems;
        }

        if (Array.isArray(orderKeys)) {
          const uniqueOrderKeys = Array.from(
            new Set(orderKeys.filter((k): k is string => typeof k === 'string')),
          );
          const orderedItems = uniqueOrderKeys
            .map((k) => sidebarItems.find((i) => i.key === k))
            .filter((item): item is SidebarMenuNavItem => Boolean(item));
          const seenKeys = new Set(orderedItems.map((item) => item.key));
          // Add any new items that weren't in saved order
          const newItems = sidebarItems.filter((i) => !seenKeys.has(i.key));
          return [...orderedItems, ...newItems];
        }
        safeLocalStorageRemoveItem(SIDEBAR_ORDER_STORAGE_KEY);
      } catch {
        // Ignore corrupted sidebar order and fall back to defaults.
        safeLocalStorageRemoveItem(SIDEBAR_ORDER_STORAGE_KEY);
      }
    }
    return sidebarItems;
  });
  menuOrderKeysRef.current = menuItems.map((item) => item.key);

  const [isFocusFullscreen, setIsFocusFullscreen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => (
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1200
  ));
  const [collapsed, setCollapsed] = useState(() => {
    const saved = safeLocalStorageGetItem('sidebarCollapsed');
    return saved === null ? true : saved === 'true'; // Default to true (collapsed)
  });
  const [manualNarrowExpand, setManualNarrowExpand] = useState(false);
  const prevCollapsedBeforeAIRef = useRef<boolean | null>(null);
  const isNarrowShell = viewportWidth < NARROW_SHELL_SIDEBAR_BREAKPOINT;
  const prevNarrowShellRef = useRef(isNarrowShell);
  const isCompactAIDrawer = viewportWidth < COMPACT_AI_DRAWER_BREAKPOINT;
  const effectiveCollapsed = isNarrowShell ? !manualNarrowExpand : collapsed;

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleViewportResize = () => {
      const nextWidth = window.innerWidth;
      if (Number.isFinite(nextWidth)) {
        const nextNarrow = nextWidth < NARROW_SHELL_SIDEBAR_BREAKPOINT;
        setViewportWidth(nextWidth);
        if (prevNarrowShellRef.current !== nextNarrow) {
          prevNarrowShellRef.current = nextNarrow;
          setManualNarrowExpand(false);
        }
      }
    };
    const visualViewport = window.visualViewport;
    window.addEventListener('resize', handleViewportResize);
    visualViewport?.addEventListener('resize', handleViewportResize);
    handleViewportResize();
    return () => {
      window.removeEventListener('resize', handleViewportResize);
      visualViewport?.removeEventListener('resize', handleViewportResize);
    };
  }, []);

  const [isFocusActive, setIsFocusActive] = useState(false);
  const isFocusActiveRef = useRef(isFocusActive);
  isFocusActiveRef.current = isFocusActive;
  const [focusLockSnapshot, setFocusLockSnapshot] = useState<FocusLockSnapshot>(
    () => createInactiveFocusLockSnapshot(),
  );
  const focusLockSnapshotRef = useRef<FocusLockSnapshot>(focusLockSnapshot);
  focusLockSnapshotRef.current = focusLockSnapshot;
  const lastFocusLockSeqRef = useRef(-1);
  const [isFocusLockEnforcing, setIsFocusLockEnforcing] = useState(false);
  const isFocusLockEnforcingRef = useRef(false);
  isFocusLockEnforcingRef.current = isFocusLockEnforcing;
  const [isOffscreenLockEnforcing, setIsOffscreenLockEnforcing] = useState(false);
  const isOffscreenLockEnforcingRef = useRef(false);
  isOffscreenLockEnforcingRef.current = isOffscreenLockEnforcing;
  const [isFocusUnlockModalOpen, setIsFocusUnlockModalOpen] = useState(false);
  const [focusLockRecoveryNotice, setFocusLockRecoveryNotice] = useState<FocusLockRecoveryNotice | null>(null);
  const recoveryNoticeConsumerRef = useRef<RecoveryNoticeConsumer | null>(null);
  const focusPageCrashedRef = useRef(false);
  const isMountedRef = useRef(true);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isUserOptionsVisible, setIsUserOptionsVisible] = useState(false);
  const [userOptionsInitialTab, setUserOptionsInitialTab] = useState('profile');
  const [userOptionsInitialAiProviderPreset, setUserOptionsInitialAiProviderPreset] = useState<AIProviderPreset | undefined>(undefined);
  const [isExternalAgentHubOpen, setIsExternalAgentHubOpen] = useState(false);
  const [isAppMemoryCenterOpen, setIsAppMemoryCenterOpen] = useState(false);
  const [healthInitialSection, setHealthInitialSection] = useState<'sleep' | 'diet' | undefined>(undefined);
  const [taskManagerInitialSelectedTaskId, setTaskManagerInitialSelectedTaskId] = useState<string | undefined>(undefined);
  const [userSettings, setUserSettings] = useState<AppSettings | null>(null);
  const formatCurrentDate = useCallback(
    (): string => formatLogicalDate(new Date(), userSettings?.schedule?.dayStartHour ?? 0),
    [userSettings?.schedule?.dayStartHour],
  );
  const [sidebarMenuInteractive, setSidebarMenuInteractive] = useState(false);
  const [updateNotificationReady, setUpdateNotificationReady] = useState(false);
  const splashMountedRef = useRef(false);
  const [externalMutatedCount, setExternalMutatedCount] = useState(0);
  const [recentExternalReceipt, setRecentExternalReceipt] = useState<ExternalWriteReceipt | null>(null);
  const recentExternalReceiptRef = useRef<ExternalWriteReceipt | null>(null);
  recentExternalReceiptRef.current = recentExternalReceipt;
  const undoingReceiptRef = useRef<{ receipt: ExternalWriteReceipt; batchId: string } | null>(null);
  const receiptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showSplashRef = useRef(showSplash);
  showSplashRef.current = showSplash;
  const deferredToastsRef = useRef<
    Array<Parameters<Parameters<typeof registerGlobalToastHandler>[0]>[0]>
  >([]);
  const flushPendingPromptedDateRef = useRef<(() => void) | null>(null);

  const { message: messageApi, modal: modalApi } = AntdApp.useApp();
  const {
    isDarkMode,
    colorModePref,
    tempColorOverride,
    toggleTempColorMode,
  } = useTheme();

  const buttonSfxEnabledRef = useRef(true);
  const sfxVolumeRef = useRef(0.5);
  const buttonSfxPoolRef = useRef<Record<string, HTMLAudioElement>>({});

  const handleSplashMounted = useCallback(() => {
    splashMountedRef.current = true;
  }, []);

  const activateSidebarMenuInteractive = useCallback(() => {
    setSidebarMenuInteractive(true);
  }, []);

  useEffect(() => {
    if (!showSplash) {
      splashMountedRef.current = false;
      releaseBootSplash();
      markRendererMounted();
      return undefined;
    }

    const failsafeTimer = window.setTimeout(() => {
      if (splashMountedRef.current) return;
      console.warn('[LifeManager] 开屏模块加载超时，已自动跳过');
      releaseBootSplash();
      markRendererMounted();
      setShowSplash(false);
      safeSessionStorageSetItem('splashShown', 'true');
    }, 2000);

    return () => {
      window.clearTimeout(failsafeTimer);
    };
  }, [showSplash]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.dbSubscribeUpdated?.(({ key, value }) => {
      dispatchDBUpdated(key, value);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let receivedLivePush = false;
    let syncSeq = 0;
    let receiptSeq = 0;
    let currentBatchId: string | null = null;
    let prevLease: ExternalAgentLeaseState = getExternalAgentLeaseState();
    const api = window.electronAPI;

    const clearReceiptTimer = () => {
      if (receiptTimerRef.current) {
        clearTimeout(receiptTimerRef.current);
        receiptTimerRef.current = null;
      }
    };

    const showCompletionReceipt = async (finishedLease: ExternalAgentLeaseState) => {
      const batchId = finishedLease.batchId;
      if (!batchId) {
        return;
      }
      const seq = ++receiptSeq;
      let mutatedCount = 1;
      let actionSummary = finishedLease.currentActionSummary ?? null;
      try {
        if (api?.externalAgentListAuditBatches) {
          const batches = await api.externalAgentListAuditBatches(10);
          const matched = batches.find((item) => item.batchId === batchId);
          if (matched) {
            if (matched.status !== 'committed' || !matched.undoAvailable || matched.entries.length === 0) {
              return;
            }
            mutatedCount = matched.entries.length;
            actionSummary = matched.summary || actionSummary;
          }
        }
      } catch {
        // 读取审计批次失败时仍展示基础完成回执
      }
      if (
        cancelled
        || !isMountedRef.current
        || seq !== receiptSeq
        || getExternalAgentLeaseState().mode !== 'idle'
        || currentBatchId !== null
      ) {
        return;
      }
      clearReceiptTimer();
      const nextReceipt: ExternalWriteReceipt = {
        batchId,
        clientId: finishedLease.clientId,
        clientDisplayName: finishedLease.clientDisplayName,
        actionSummary,
        mutatedCount,
        completedAt: new Date().toISOString(),
      };
      recentExternalReceiptRef.current = nextReceipt;
      setRecentExternalReceipt(nextReceipt);
      receiptTimerRef.current = setTimeout(() => {
        receiptTimerRef.current = null;
        if (isMountedRef.current) {
          setRecentExternalReceipt(null);
        }
      }, 5_000);
    };

    const syncMutatedCountForBatch = async (
      batchId: string | null | undefined,
      mode: ExternalAgentLeaseState['mode'],
    ) => {
      const seq = ++syncSeq;
      if (!batchId || mode === 'idle' || mode === 'deferred_focus_active') {
        if (!cancelled && seq === syncSeq) {
          setExternalMutatedCount(0);
        }
        return;
      }

      try {
        let matchedCount: number | null = null;
        if (api?.externalAgentListAuditBatches) {
          const batches = await api.externalAgentListAuditBatches(10);
          const matched = batches.find((item) => item.batchId === batchId);
          if (matched) {
            matchedCount = matched.entries.length;
          }
        } else if (api?.externalAgentGetStatus) {
          const status = await api.externalAgentGetStatus();
          const matched = status?.recentBatches?.find((item) => item.batchId === batchId);
          if (matched) {
            matchedCount = matched.entries.length;
          }
        }
        if (!cancelled && seq === syncSeq && matchedCount !== null) {
          setExternalMutatedCount(matchedCount);
        }
      } catch {
        // 忽略渲染层辅助计数读取异常，不阻塞观战状态同步。
      }
    };

    const applyLeaseState = (nextState: ExternalAgentLeaseState | null | undefined) => {
      if (!nextState || cancelled) return;
      const previous = prevLease;
      prevLease = nextState;

      const nextBatchId = nextState.batchId ?? null;
      if (nextBatchId !== currentBatchId) {
        currentBatchId = nextBatchId;
        setExternalMutatedCount(0);
      }

      setExternalAgentLeaseState(nextState);

      if (nextState.mode !== 'idle') {
        receiptSeq += 1;
        clearReceiptTimer();
        const isSameBatchUndoRollback =
          nextState.mode === 'rolling_back'
          && Boolean(undoingReceiptRef.current)
          && (nextState.batchId ?? null) === undoingReceiptRef.current?.batchId;
        if (!isSameBatchUndoRollback) {
          undoingReceiptRef.current = null;
          recentExternalReceiptRef.current = null;
          setRecentExternalReceipt(null);
        }
      } else if (previous.mode === 'active_write_lease' && previous.batchId) {
        void showCompletionReceipt(previous);
      }

      void syncMutatedCountForBatch(nextBatchId, nextState.mode);
    };

    if (api?.externalAgentGetLeaseState) {
      void api.externalAgentGetLeaseState()
        .then((initialLeaseState) => {
          if (!receivedLivePush) {
            applyLeaseState(initialLeaseState);
          }
        })
        .catch(() => undefined);
    }

    const unsubscribeLease = api?.externalAgentSubscribeLeaseState?.((nextState) => {
      receivedLivePush = true;
      applyLeaseState(nextState);
      if (nextState.mode === 'idle') {
        flushPendingPromptedDateRef.current?.();
      }
    });

    const unsubscribeHub = api?.externalAgentSubscribeHubUpdated?.(() => {
      const currentLease = getExternalAgentLeaseState();
      void syncMutatedCountForBatch(currentLease.batchId, currentLease.mode);
    });

    return () => {
      cancelled = true;
      clearReceiptTimer();
      unsubscribeLease?.();
      unsubscribeHub?.();
    };
  }, []);

  useEffect(() => {
    markStartupTrace('lm:renderer:react-commit');
  }, []);

  useEffect(() => {
    return registerGlobalToastHandler((payload) => {
      if (showSplashRef.current && payload.type !== 'error') {
        const queue = deferredToastsRef.current;
        if (payload.key !== undefined) {
          const existingIdx = queue.findIndex((item) => item.key === payload.key);
          if (existingIdx >= 0) {
            queue.splice(existingIdx, 1);
          }
        }
        if (queue.length >= 10) {
          queue.shift();
        }
        queue.push(payload);
        return;
      }
      void messageApi.open({
        type: payload.type ?? 'info',
        content: payload.content,
        duration: payload.duration,
        key: payload.key,
      });
    });
  }, [messageApi]);

  useEffect(() => {
    if (showSplash || deferredToastsRef.current.length === 0) {
      return;
    }
    const pendingToasts = deferredToastsRef.current.splice(0);
    for (const payload of pendingToasts) {
      void messageApi.open({
        type: payload.type ?? 'info',
        content: payload.content,
        duration: payload.duration,
        key: payload.key,
      });
    }
  }, [messageApi, showSplash]);

  useEffect(() => subscribeFocusCompletionReminder(), []);

  useEffect(() => {
    if (showSplash) {
      return undefined;
    }
    return preloadAppPages();
  }, [showSplash]);

  useEffect(() => {
    let cancelled = false;

    const fetchSettings = async () => {
      try {
        const settings = await readSettingsSnapshot();
        if (cancelled) return;
        setUserSettings(settings);
        if (settings.interface?.showSplashScreen === false) {
          setShowSplash(false);
          safeSessionStorageSetItem('splashShown', 'true');
        }
      } catch {
        // 忽略初始化设置读取异常，保留默认界面配置。
      }
    };
    void fetchSettings();

    const handleDbUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail as { key?: string; value?: AppSettings } | undefined;
      if (detail?.key === 'settings') {
        setUserSettings(
          detail.value && typeof detail.value === 'object'
            ? detail.value
            : mergeSettings(),
        );
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    };
  }, []);

  useEffect(() => {
    buttonSfxEnabledRef.current = userSettings?.interface?.buttonSfxEnabled ?? true;
    sfxVolumeRef.current = clampAudioVolume(userSettings?.focus?.sounds?.volume, 50);
  }, [userSettings]);

  const sidebarMenuScrollRef = useRef<HTMLDivElement | null>(null);
  const focusedSidebarKeyRef = useRef<string | null>(null);
  const prefetchedSidebarPagesRef = useRef<Set<string>>(new Set());

  const prefetchSidebarPage = useCallback((key: string | null) => {
    if (!key || prefetchedSidebarPagesRef.current.has(key)) {
      return;
    }
    const loaderMap: Record<string, () => Promise<unknown>> = {
      '2': loadTaskManagerPage,
      '3': loadFocusTimerPage,
      '4': loadStatisticsPage,
      '7': loadCalendarPage,
      '8': loadDietRecordPage,
      '9': loadNotesPage,
      '11': loadAIAssistantPage,
      '12': loadProjectCompanionPage,
    };
    const loader = loaderMap[key];
    if (!loader) {
      return;
    }
    prefetchedSidebarPagesRef.current.add(key);
    void loader().catch(() => {
      prefetchedSidebarPagesRef.current.delete(key);
    });
  }, []);

  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Element | null;
      const container = sidebarMenuScrollRef.current;
      if (!target || !container || !container.contains(target)) {
        focusedSidebarKeyRef.current = null;
        return;
      }
      focusedSidebarKeyRef.current = extractSidebarItemKey(target);
    };

    const handleFocusOut = (event: FocusEvent) => {
      const container = sidebarMenuScrollRef.current;
      const target = event.target as Element | null;
      if (!container || !target || !target.isConnected || !container.contains(target)) {
        return;
      }
      const nextTarget = event.relatedTarget as Element | null;
      if (nextTarget && container.contains(nextTarget)) {
        return;
      }
      if (nextTarget) {
        focusedSidebarKeyRef.current = null;
        return;
      }
      queueMicrotask(() => {
        if (!target.isConnected) return;
        const currentActive = document.activeElement;
        if (currentActive && currentActive !== document.body && container.contains(currentActive)) {
          return;
        }
        focusedSidebarKeyRef.current = null;
      });
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  const restoreSidebarFocusAfterSwap = useCallback(() => {
    const key = focusedSidebarKeyRef.current;
    const container = sidebarMenuScrollRef.current;
    if (!key || !container) return;

    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && container.contains(activeEl)) {
      return;
    }

    const items = container.querySelectorAll<HTMLElement>(
      '[data-sidebar-key], [data-testid^="sidebar-nav-"]',
    );
    for (const item of Array.from(items)) {
      if (extractSidebarItemKey(item) === key) {
        item.focus({ preventScroll: true });
        break;
      }
    }
  }, []);

  useLayoutEffect(() => {
    if (sidebarMenuInteractive) {
      restoreSidebarFocusAfterSwap();
    }
  }, [sidebarMenuInteractive, restoreSidebarFocusAfterSwap]);

  useEffect(() => {
    if (showSplash || updateNotificationReady) {
      return undefined;
    }

    const cancelPreload = scheduleStartupPreload(
      () => {
        setUpdateNotificationReady(true);
      },
      { priority: 'background', delayMs: 400 },
    );

    const fallbackTimer = window.setTimeout(() => {
      setUpdateNotificationReady(true);
    }, 400);

    return () => {
      cancelPreload();
      window.clearTimeout(fallbackTimer);
    };
  }, [showSplash, updateNotificationReady]);

  useEffect(() => {
    if (showSplash || sidebarMenuInteractive) {
      return undefined;
    }

    const cancelPreload = scheduleStartupPreload(
      () => {
        setSidebarMenuInteractive(true);
      },
      { priority: 'background', delayMs: 1200 },
    );

    const fallbackTimer = window.setTimeout(() => {
      setSidebarMenuInteractive(true);
    }, 1200);

    return () => {
      cancelPreload();
      window.clearTimeout(fallbackTimer);
    };
  }, [showSplash, sidebarMenuInteractive]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!buttonSfxEnabledRef.current) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest('.lm-ds-btn, .lm-ds-ghost-btn, .ant-btn') as HTMLButtonElement | null;
      if (!btn) return;
      if (btn.classList.contains('lm-ds-btn--disabled') || btn.classList.contains('ant-btn-disabled')) return;
      if (btn.getAttribute('aria-disabled') === 'true') return;
      if ('disabled' in btn && (btn as HTMLButtonElement).disabled) return;

      const text = (btn.textContent || '').trim();
      const hasIcon = (antdName: string, figmaName: string) =>
        Boolean(btn.querySelector(`.anticon-${antdName}, [data-figma-icon="${figmaName}"]`));
      const isDanger = btn.classList.contains('lm-ds-btn--danger') || btn.classList.contains('ant-btn-dangerous');

      let key: string = 'tick';
      if (isDanger || hasIcon('delete', 'trash') || text.includes('删除') || text.includes('清除')) key = 'delete';
      else if (hasIcon('close', 'close') || hasIcon('close-circle', 'close-circle') || text === '取消' || text.includes('关闭')) key = 'gong';
      else if (hasIcon('plus', 'plus') || text.includes('新建') || text.includes('新增') || text.includes('添加') || text.includes('创建')) key = 'bell';
      else if (hasIcon('download', 'download') || text.includes('导出')) key = 'nature';
      else if (hasIcon('upload', 'upload') || text.includes('导入')) key = 'alarm';
      else if (hasIcon('filter', 'filter') || text.includes('筛选') || text.includes('过滤')) key = 'nature';
      else if (btn.classList.contains('lm-ds-btn--primary') || btn.classList.contains('ant-btn-primary') || text === '确定' || text.includes('保存') || text.includes('完成')) key = 'bell';

      let audio = buttonSfxPoolRef.current[key];
      if (!audio) {
        const ext = key === 'delete' ? 'ogg' : 'wav';
        audio = new Audio(resolveAppAssetUrl(`sounds/${key}.${ext}`));
        buttonSfxPoolRef.current[key] = audio;
      }
      try {
        audio.volume = clampAudioVolume(sfxVolumeRef.current * 100, 50);
        audio.currentTime = 0;
        audio.play().catch(() => void 0);
      } catch {
        // Ignore SFX playback errors before media metadata is loaded.
      }
    };
    document.addEventListener('click', handler, true);
    return () => {
      document.removeEventListener('click', handler, true);
      for (const audio of Object.values(buttonSfxPoolRef.current)) {
        try {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        } catch {
          // Ignore cleanup errors in headless environments.
        }
      }
      buttonSfxPoolRef.current = {};
    };
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (receiptTimerRef.current) {
        clearTimeout(receiptTimerRef.current);
        receiptTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    // 清理旧版遗留的 focus_active 标记，改为直接以主进程实时运行态为准。
    safeLocalStorageRemoveItem('focus_active');
    const api = window.electronAPI;
    let cancelled = false;
    let receivedLivePush = false;

    const applySnapshot = (snapshot: { status?: string } | null | undefined) => {
      if (cancelled || !snapshot) return;
      const nextActive = snapshot.status === 'running' || snapshot.status === 'paused';
      isFocusActiveRef.current = nextActive;
      setIsFocusActive(nextActive);
    };

    const unsubscribe = api?.focusSessionSubscribe?.((snapshot) => {
      receivedLivePush = true;
      applySnapshot(snapshot);
    });

    if (api?.focusSessionGetSnapshot) {
      void api.focusSessionGetSnapshot()
        .then((snapshot) => {
          if (!receivedLivePush) {
            applySnapshot(snapshot);
          }
        })
        .catch(() => undefined);
    }

    const handleFocusStatus = (e: Event) => {
      if (receivedLivePush) return;
      const customEvent = e as CustomEvent;
      const nextActive = Boolean(customEvent.detail?.isActive);
      isFocusActiveRef.current = nextActive;
      setIsFocusActive(nextActive);
    };
    window.addEventListener('focus-timer-status', handleFocusStatus);
    return () => {
      cancelled = true;
      unsubscribe?.();
      window.removeEventListener('focus-timer-status', handleFocusStatus);
    };
  }, []);

  useEffect(() => {
    const handleStartFocusTask = (e: Event) => {
        if (isFocusActiveRef.current) {
            messageApi.warning('请先结束当前专注');
            return;
        }
        const customEvent = e as CustomEvent;
        const task = customEvent.detail;
        if (task) {
            aiDrawerTriggerRef.current = null;
            setIsAIDrawerOpen(false);
            setAiDrawerEntry(null);
            handleNavigateRef.current('3');
            if (task.id) {
                safeLocalStorageSetItem('pendingFocusTaskId', String(task.id));
            }
            safeLocalStorageSetItem('focus_initial_task', JSON.stringify(task));
            window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
        }
    };

    window.addEventListener('start-focus-task', handleStartFocusTask);
    return () => {
        window.removeEventListener('start-focus-task', handleStartFocusTask);
    };
  }, [messageApi]);

  useEffect(() => {
    const handleStartFocusHabit = (e: Event) => {
        if (isFocusActiveRef.current) {
            messageApi.warning('请先结束当前专注');
            return;
        }
        const customEvent = e as CustomEvent;
        const habit = customEvent.detail;
        if (habit) {
            aiDrawerTriggerRef.current = null;
            setIsAIDrawerOpen(false);
            setAiDrawerEntry(null);
            handleNavigateRef.current('3');
            if (habit.id) {
                safeLocalStorageSetItem('pendingFocusHabitId', String(habit.id));
            }
            safeLocalStorageSetItem('focus_initial_habit', JSON.stringify(habit));
            window.dispatchEvent(new CustomEvent('focus-timer-start-habit', { detail: habit }));
        }
    };

    window.addEventListener('start-focus-habit', handleStartFocusHabit);
    return () => {
        window.removeEventListener('start-focus-habit', handleStartFocusHabit);
    };
  }, [messageApi]);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    const cleanups: Array<() => void> = [];
    let cancelled = false;
    let receivedMaximizedPush = false;
    
    // Zoom handling
    const isMacPlatform =
      typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent || '');
    if (api?.onZoomChanged) {
      const dispose = api.onZoomChanged(({ percent, silent, viewportCompressed }) => {
        if (silent) return;
        messageApi.open({
          key: 'zoom-percent',
          content: viewportCompressed
            ? `缩放：${percent}%（当前窗口较窄，可按 ${isMacPlatform ? '⌘0' : 'Ctrl+0'} 恢复默认）`
            : `缩放：${percent}%`,
          duration: viewportCompressed ? 2.5 : 1.1,
        });
      });
      if (dispose) {
        cleanups.push(dispose);
      }
    }

    // Window maximization handling
    if (api?.onMaximizedChange) {
      const cleanup = api.onMaximizedChange((isMax) => {
        receivedMaximizedPush = true;
        setIsMaximized(isMax);
      });
      if (cleanup) {
        cleanups.push(cleanup);
      }
    }
    if (api?.isMaximized) {
      void api.isMaximized()
        .then((isMax) => {
          if (!cancelled && !receivedMaximizedPush) {
            setIsMaximized(Boolean(isMax));
          }
        })
        .catch(() => undefined);
    }

    if (api?.onFocusPersistError) {
      const cleanup = api.onFocusPersistError((payload) => {
        const detail = toAppUserFriendlyError(
          payload?.message,
          '刚才完成的专注记录暂未写入本地数据，请稍后到专注页检查。',
        );
        void messageApi.open({
          key: 'focus-persist-error',
          type: 'warning',
          content: `后台专注保存失败：${detail}`,
          duration: 5,
        });
      });
      if (cleanup) {
        cleanups.push(cleanup);
      }
    }

    if (api?.focusLockSubscribe || api?.focusLockGetSnapshot) {
      let receivedLiveLock = false;
      const applyLockSnapshot = (snap: FocusLockSnapshot | null | undefined) => {
        if (!snap) return;
        if (typeof snap.seq === 'number') {
          if (snap.seq < lastFocusLockSeqRef.current) {
            return;
          }
          lastFocusLockSeqRef.current = snap.seq;
        }
        focusLockSnapshotRef.current = snap;
        setFocusLockSnapshot(snap);
        const enforcing = Boolean(snap.enforcing);
        const offscreen = Boolean(snap.enforcing && snap.mode === 'offscreen');
        isFocusLockEnforcingRef.current = enforcing;
        isOffscreenLockEnforcingRef.current = offscreen;
        setIsFocusLockEnforcing(enforcing);
        setIsOffscreenLockEnforcing(offscreen);
        if (enforcing) {
          setIsUserOptionsVisible(false);
          setIsAppMemoryCenterOpen(false);
          setIsExternalAgentHubOpen(false);
        } else {
          const isBreakGraceWindow = Boolean(
            snap.active
            && snap.phase === 'break-paused'
            && snap.graceRemainingSeconds > 0,
          );
          if (!isBreakGraceWindow) {
            setIsFocusUnlockModalOpen(false);
          }
          if (focusPageCrashedRef.current) {
            setIsFocusFullscreen(false);
            void api?.setWindowFullscreen?.(false)?.catch?.(() => undefined);
          }
        }
        if (offscreen) {
          aiDrawerTriggerRef.current = null;
          setIsAIDrawerOpen(false);
          setAiDrawerEntry(null);
          setCurrentKey('3');
        }
      };

      const unsubLock = api.focusLockSubscribe?.((snap) => {
        receivedLiveLock = true;
        applyLockSnapshot(snap);
      });
      if (unsubLock) {
        cleanups.push(unsubLock);
      }
      if (api.focusLockGetSnapshot) {
        void api.focusLockGetSnapshot()
          .then((snap) => {
            if (!cancelled && !receivedLiveLock) {
              applyLockSnapshot(snap);
            }
          })
          .catch(() => undefined);
      }
    }

    if (api?.focusLockOnOpenUnlockModal) {
      const unsubOpenUnlock = api.focusLockOnOpenUnlockModal(() => {
        setCurrentKey('3');
        setIsFocusUnlockModalOpen(true);
      });
      if (unsubOpenUnlock) {
        cleanups.push(unsubOpenUnlock);
      }
    }

    const handleCustomOpenUnlockModal = () => {
      setIsFocusUnlockModalOpen(true);
    };
    window.addEventListener('focus-lock-open-unlock-modal', handleCustomOpenUnlockModal);
    cleanups.push(() => {
      window.removeEventListener('focus-lock-open-unlock-modal', handleCustomOpenUnlockModal);
    });

    if (api?.focusLockConsumeRecoveryNotice) {
      const consumeFn = api.focusLockConsumeRecoveryNotice;
      recoveryNoticeConsumerRef.current = consumeFn;
      if (!dismissedRecoveryNoticeConsumers.has(consumeFn)) {
        let promise = consumedRecoveryNoticeMap.get(consumeFn);
        if (!promise) {
          promise = Promise.resolve(consumeFn()).catch(() => null);
          consumedRecoveryNoticeMap.set(consumeFn, promise);
        }
        void promise.then((notice) => {
          if (!cancelled && notice && !dismissedRecoveryNoticeConsumers.has(consumeFn)) {
            setFocusLockRecoveryNotice(notice);
          }
        });
      }
    }

    return () => {
      cancelled = true;
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [messageApi, setCurrentKey]);

  useEffect(() => {
    if (currentKey !== '3' && isFocusFullscreen) {
      setIsFocusFullscreen(false);
    }
  }, [currentKey, isFocusFullscreen]);

  useEffect(() => {
    if (isFocusFullscreen) {
      aiDrawerTriggerRef.current = null;
      setIsAIDrawerOpen(false);
      setAiDrawerEntry(null);
      setIsUserOptionsVisible(false);
      setIsExternalAgentHubOpen(false);
      setIsAppMemoryCenterOpen(false);
    }
  }, [isFocusFullscreen]);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    if (!api) return;

    let cancelled = false;
    let receivedLiveOpenPage = false;

    const applyOpenPageTarget = (page: string | null | undefined) => {
      if (!page || cancelled) return;
      if (isOffscreenLockEnforcingRef.current && page !== 'focus-timer' && page !== '3') {
        return;
      }
      if (page === 'daily-summary') {
        aiDrawerTriggerRef.current = null;
        setIsAIDrawerOpen(false);
        setAiDrawerEntry(null);
        handleNavigateRef.current('1');
        return;
      }

      if (page === 'focus-timer') {
        aiDrawerTriggerRef.current = null;
        setIsAIDrawerOpen(false);
        setAiDrawerEntry(null);
        handleNavigateRef.current('3');
        return;
      }

      if (isVisibleSidebarKey(page)) {
        aiDrawerTriggerRef.current = null;
        setIsAIDrawerOpen(false);
        setAiDrawerEntry(null);
        handleNavigateRef.current(page);
      }
    };

    const cleanup = api.onOpenPage?.((page) => {
      receivedLiveOpenPage = true;
      applyOpenPageTarget(page);
    });

    if (api.consumePendingOpenPage) {
      void api.consumePendingOpenPage()
        .then((pendingPage) => {
          if (!cancelled && !receivedLiveOpenPage && pendingPage) {
            applyOpenPageTarget(pendingPage);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      if (cleanup) cleanup();
    };
  }, []);

  const handleCollapse = (value: boolean) => {
      prevCollapsedBeforeAIRef.current = null;
      if (isNarrowShell) {
        // 窄视口临时展开/收起不覆盖大屏侧栏偏好
        setManualNarrowExpand(!value);
        return;
      }
      setManualNarrowExpand(false);
      setCollapsed(value);
      safeLocalStorageSetItem('sidebarCollapsed', String(value));
  };

  const handleMinimize = () => {
    window.electronAPI?.minimize();
  };

  const handleMaximize = () => {
    window.electronAPI?.toggleMaximize();
  };

  const handleClose = () => {
    window.electronAPI?.close();
  };

  const onDragEnd = (result: SidebarDragResult) => {
    if (!result.destination || result.destination.index === result.source.index) return;
    if (
      result.source.index < 0
      || result.source.index >= menuItems.length
      || result.destination.index < 0
      || result.destination.index >= menuItems.length
    ) {
      return;
    }

    const items = Array.from(menuItems);
    const [reorderedItem] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, reorderedItem);

    setMenuItems(items);
    safeLocalStorageSetItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify(items.map((i) => i.key)));
    safeLocalStorageSetItem(SIDEBAR_ORDER_VERSION_KEY, SIDEBAR_ORDER_VERSION);
  };

  const restoreSidebarAfterAI = useCallback(() => {
    if (prevCollapsedBeforeAIRef.current !== null) {
      setCollapsed(prevCollapsedBeforeAIRef.current);
      prevCollapsedBeforeAIRef.current = null;
    }
  }, []);

  const prevCurrentKeyRef = useRef(currentKey);
  useEffect(() => {
    const prevKey = prevCurrentKeyRef.current;
    prevCurrentKeyRef.current = currentKey;
    if (prevKey !== currentKey) {
      resetLazyRetries();
    }
    if (prevKey === '11' && currentKey !== '11') {
      restoreSidebarAfterAI();
      setAiWorkbenchEntry(null);
    }
    if (currentKey !== '1') {
      setDailySummaryAIContextState(null);
    }
    if (currentKey !== '2') {
      setTaskManagerAIContextState(null);
    }
    if (currentKey !== '7') {
      setCalendarAIContextState(null);
    }
    if (currentKey !== '8') {
      setHealthRecordAIContextState(null);
    }
  }, [currentKey, restoreSidebarAfterAI]);

  const handleNavigate = (key: string) => {
    if (isOffscreenLockEnforcingRef.current && key !== '3') {
      void messageApi.warning({
        key: 'focus-lock-nav-blocked',
        content: '离屏锁屏专注进行中，请先点击「紧急解锁」后再切换页面',
      });
      return;
    }
    if (key === '10') {
      if (isNarrowShell && manualNarrowExpand) {
        setManualNarrowExpand(false);
      }
      if (currentKey === '11') {
        restoreSidebarAfterAI();
        setAiWorkbenchEntry(null);
      }
      setNotesEntryMode('journals');
      setCurrentKey('9');
      return;
    }

    if (!isVisibleSidebarKey(key)) {
      return;
    }

    if (isNarrowShell && manualNarrowExpand) {
      setManualNarrowExpand(false);
    }

    if (key === '9') {
      setNotesEntryMode(undefined);
    }

    if (key === '11') {
      if (isNarrowShell) {
        setManualNarrowExpand(false);
      }
      if (currentKey !== '11' || !aiWorkbenchEntry) {
        setAiWorkbenchEntry(buildAutomaticAIAssistantEntry());
      }
      aiDrawerTriggerRef.current = null;
      setIsAIDrawerOpen(false);
      setAiDrawerEntry(null);
      // 进入 AI 工作台时自动收窄主导航为图标轨，把横向空间让给对话主舞台
      if (currentKey !== '11' && !collapsed) {
        prevCollapsedBeforeAIRef.current = false;
        setCollapsed(true);
      }
    } else if (currentKey === '11') {
      restoreSidebarAfterAI();
      setAiWorkbenchEntry(null);
    }

    setCurrentKey(key);
  };
  const handleNavigateRef = useRef(handleNavigate);
  handleNavigateRef.current = handleNavigate;

  const captureAIDrawerTrigger = useCallback(() => {
    if (typeof document === 'undefined') {
      aiDrawerTriggerRef.current = null;
      return;
    }
    const active = document.activeElement;
    aiDrawerTriggerRef.current = active instanceof HTMLElement
      && active !== document.body
      && active !== document.documentElement
      && !active.closest('.ant-drawer')
      ? active
      : null;
  }, []);

  const handleOpenAIAssistant = (request: AIAssistantLaunchRequest) => {
    if (isOffscreenLockEnforcingRef.current) {
      void messageApi.warning({
        key: 'focus-lock-ai-blocked',
        content: '离屏锁屏专注进行中，暂不可打开 AI 助手',
      });
      return;
    }
    if (!isAIDrawerOpen) {
      captureAIDrawerTrigger();
    }
    setAiDrawerEntry(createAIAssistantEntryContext(request));
    setIsAIDrawerOpen(true);
  };

  const clearRestoreStates = () => {
    setDailySummaryRestoreState(null);
    setTaskManagerRestoreState(null);
    setCalendarRestoreState(null);
    setHealthRecordRestoreState(null);
  };

  const handleReturnFromAIAssistant = (entryContext?: AIAssistantEntryContext | null) => {
    if (isOffscreenLockEnforcingRef.current) {
      clearRestoreStates();
      aiDrawerTriggerRef.current = null;
      setAiDrawerEntry(null);
      setAiWorkbenchEntry(null);
      setIsAIDrawerOpen(false);
      setCurrentKey('3');
      return;
    }
    const sourcePage = entryContext?.currentPage;
    clearRestoreStates();
    aiDrawerTriggerRef.current = null;
    setAiDrawerEntry(null);
    setAiWorkbenchEntry(null);
    setIsAIDrawerOpen(false);

    if (sourcePage === 'daily-summary') {
      if (entryContext?.source === 'daily-summary' && entryContext.sourceState) {
        setDailySummaryRestoreState(entryContext.sourceState);
      }
      setCurrentKey('1');
      return;
    }

    if (sourcePage === 'task-manager') {
      if (entryContext?.source === 'task-manager' && entryContext.sourceState) {
        setTaskManagerRestoreState(entryContext.sourceState);
      }
      setCurrentKey('2');
      return;
    }

    if (sourcePage === 'calendar') {
      if (entryContext?.source === 'calendar' && entryContext.sourceState) {
        setCalendarRestoreState(entryContext.sourceState);
      }
      setCurrentKey('7');
      return;
    }

    if (sourcePage === 'weekly-review') {
      if (entryContext?.source === 'weekly-review' && entryContext.sourceState) {
        setCalendarRestoreState({
          viewedDate: entryContext.sourceState.weekStartDate,
        });
      }
      setCurrentKey('7');
      return;
    }

    if (sourcePage === 'health-record') {
      if (entryContext?.source === 'health-record' && entryContext.sourceState) {
        setHealthRecordRestoreState(entryContext.sourceState);
        setHealthRecordAIContextState(entryContext.sourceState);
      }
      setCurrentKey('8');
      return;
    }

    if (sourcePage === 'diet-record') {
      if (entryContext?.source === 'diet-record' && entryContext.sourceState) {
        const nextHealthRestoreState: AIAssistantHealthRecordSourceState = {
          selectedDate: entryContext.sourceState.selectedDate,
          activeSection: 'diet',
        };
        setHealthRecordRestoreState(nextHealthRestoreState);
        setHealthRecordAIContextState(nextHealthRestoreState);
      }
      setCurrentKey('8');
      return;
    }

    if (sourcePage === '10') {
      setNotesEntryMode('journals');
      setCurrentKey('9');
      return;
    }

    if (sourcePage === 'focus-timer') {
      setCurrentKey('3');
      return;
    }

    if (sourcePage === 'statistics') {
      setCurrentKey('4');
      return;
    }

    if (sourcePage === 'notes') {
      setCurrentKey('9');
      return;
    }

    if (sourcePage === 'project-companion') {
      setCurrentKey('12');
      return;
    }

    if (sourcePage && sourcePage !== '11' && isVisibleSidebarKey(sourcePage)) {
      setCurrentKey(sourcePage);
    }
  };

  const openUserOptions = useCallback((initialTab: string = 'profile', aiProviderPreset?: AIProviderPreset) => {
    if (isFocusLockEnforcingRef.current) {
      void messageApi.warning({
        key: 'focus-lock-settings-blocked',
        content: '专注锁定生效期间暂不允许修改设置，请先解除锁定',
      });
      return;
    }
    setUserOptionsInitialTab(initialTab);
    setUserOptionsInitialAiProviderPreset(initialTab === 'ai' ? aiProviderPreset : undefined);
    setIsUserOptionsVisible(true);
  }, [messageApi]);

  const openExternalAgentHub = useCallback(() => {
    if (isFocusLockEnforcingRef.current) {
      void messageApi.warning({
        key: 'focus-lock-external-hub-blocked',
        content: '专注锁定生效期间暂不允许修改外部协同设置，请先解除锁定',
      });
      return;
    }
    setIsExternalAgentHubOpen(true);
  }, [messageApi]);

  const handleOpenHealthFromHome = (tab?: 'sleep' | 'diet') => {
    if (tab) {
      setHealthInitialSection(tab);
    }
    handleNavigate('8');
  };

  const handleOpenTaskInManager = (taskId: string) => {
    setTaskManagerInitialSelectedTaskId(taskId);
    handleNavigate('2');
  };

  const handleOpenMemoryCenterFromSettings = () => {
    if (isFocusLockEnforcingRef.current) {
      void messageApi.warning({
        key: 'focus-lock-settings-blocked',
        content: '专注锁定生效期间暂不允许修改设置，请先解除锁定',
      });
      return;
    }
    setIsUserOptionsVisible(false);
    setIsAppMemoryCenterOpen(true);
  };

  const handleOpenShellFocusUnlockModal = useCallback(() => {
    setIsFocusUnlockModalOpen(true);
  }, []);

  const handleConfirmShellFocusUnlock = useCallback(async (
    request: FocusLockUnlockRequest,
  ): Promise<FocusLockUnlockResult> => {
    const api = window.electronAPI;
    if (!api?.focusLockRequestUnlock) {
      return {
        ok: false,
        error: '当前环境不支持专注锁定解锁接口',
        snapshot: focusLockSnapshotRef.current,
      };
    }
    const result = await api.focusLockRequestUnlock(request);
    if (result?.snapshot) {
      const nextSnap = result.snapshot;
      if (typeof nextSnap.seq === 'number' && nextSnap.seq >= lastFocusLockSeqRef.current) {
        lastFocusLockSeqRef.current = nextSnap.seq;
      }
      focusLockSnapshotRef.current = nextSnap;
      setFocusLockSnapshot(nextSnap);
      const enforcing = Boolean(nextSnap.enforcing);
      const offscreen = Boolean(nextSnap.enforcing && nextSnap.mode === 'offscreen');
      isFocusLockEnforcingRef.current = enforcing;
      isOffscreenLockEnforcingRef.current = offscreen;
      setIsFocusLockEnforcing(enforcing);
      setIsOffscreenLockEnforcing(offscreen);
      if (!enforcing && focusPageCrashedRef.current) {
        setIsFocusFullscreen(false);
        void api.setWindowFullscreen?.(false)?.catch?.(() => undefined);
      }
    }
    return result;
  }, []);

  const handleDismissRecoveryNotice = useCallback(() => {
    if (recoveryNoticeConsumerRef.current) {
      dismissedRecoveryNoticeConsumers.add(recoveryNoticeConsumerRef.current);
    }
    setFocusLockRecoveryNotice(null);
  }, []);

  const isUserOptionsVisibleRef = useRef(isUserOptionsVisible);
  isUserOptionsVisibleRef.current = isUserOptionsVisible;
  const isFocusFullscreenRef = useRef(isFocusFullscreen);
  isFocusFullscreenRef.current = isFocusFullscreen;

  useEffect(() => {
    const handleGlobalSettingsShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.key === ',' || event.code === 'Comma')) {
        if (
          showSplashRef.current
          || isUserOptionsVisibleRef.current
          || isFocusFullscreenRef.current
          || isFocusLockEnforcingRef.current
        ) return;
        if (hasVisibleOverlay()) return;
        event.preventDefault();
        openUserOptions('profile');
      }
    };
    window.addEventListener('keydown', handleGlobalSettingsShortcut);
    return () => window.removeEventListener('keydown', handleGlobalSettingsShortcut);
  }, [openUserOptions]);

  useEffect(() => {
    if (!isNarrowShell || !manualNarrowExpand || isFocusFullscreen) return undefined;
    const handleNarrowSidebarEsc = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      if (event.key !== 'Escape') return;
      if (
        isUserOptionsVisibleRef.current
        || isAIDrawerOpen
        || isFocusUnlockModalOpen
        || isExternalAgentHubOpen
        || isAppMemoryCenterOpen
        || hasVisibleOverlay()
      ) {
        return;
      }
      event.preventDefault();
      setManualNarrowExpand(false);
    };
    window.addEventListener('keydown', handleNarrowSidebarEsc);
    return () => window.removeEventListener('keydown', handleNarrowSidebarEsc);
  }, [
    isAIDrawerOpen,
    isAppMemoryCenterOpen,
    isExternalAgentHubOpen,
    isFocusFullscreen,
    isFocusUnlockModalOpen,
    isNarrowShell,
    manualNarrowExpand,
  ]);

  const createAIAssistantEntryContext = (
    request: AIAssistantLaunchRequest,
  ): AIAssistantEntryContext => ({
    ...request,
    requestId: `ai-entry:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
  });

  const buildAutomaticAIAssistantEntry = (): AIAssistantEntryContext => {
    const activeDate = formatCurrentDate();

    if (currentKey === '1') {
      const resolvedDate = dailySummaryAIContextState?.date
        ?? dailySummaryRestoreState?.activeDate
        ?? activeDate;
      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('daily-summary', {
        activeDate: resolvedDate,
        contextSummary: dailySummaryAIContextState?.summary ?? '已了解你当前在「每日总结」页面的内容。',
        sourceState: {
          activeDate: resolvedDate,
        },
      }));
    }

    if (currentKey === '2') {
      const resolvedView = taskManagerAIContextState?.activeView
        ?? taskManagerRestoreState?.activeView
        ?? DEFAULT_TASK_MANAGER_AI_SOURCE_STATE.activeView;
      const resolvedDate = taskManagerAIContextState?.activeDate
        ?? taskManagerRestoreState?.activeDate
        ?? activeDate;
      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('task-manager', {
        activeDate: resolvedDate,
        suggestedInput: '请结合当前任务视图，帮我整理任务、分析优先级，或直接告诉我要调整哪条任务：\n\n',
        contextSummary: taskManagerAIContextState?.contextSummary ?? '已了解你当前在「任务管理」页面的内容。',
        sourceState: {
          activeView: resolvedView,
          activeDate: resolvedDate,
        },
      }));
    }

    if (currentKey === '7') {
      const viewedDate = calendarAIContextState?.activeDate
        ?? calendarRestoreState?.viewedDate
        ?? activeDate;
      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('calendar', {
        initialIntent: 'coach',
        activeDate,
        contextSummary: calendarAIContextState?.contextSummary
          ?? '已了解你当前在「周历」页面（本周统计尚在加载中）。',
        sourceState: {
          viewedDate,
        },
      }));
    }

    if (currentKey === '8') {
      const selectedDate = (
        healthRecordAIContextState?.selectedDate
        ?? healthRecordRestoreState?.selectedDate
        ?? activeDate
      );
      const activeSection = healthRecordAIContextState?.activeSection
        ?? resolveHealthRecordActiveSection(healthRecordRestoreState);

      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('health-record', {
        activeDate: selectedDate,
        suggestedInput: activeSection === 'sleep'
          ? `请结合 ${selectedDate} 的睡眠记录，帮我补记、回看或分析睡眠和恢复感：\n\n`
          : `请结合 ${selectedDate} 的饮食和饮水记录，帮我补记、回看或分析健康情况：\n\n`,
        contextSummary: buildHealthRecordAIContextSummary({
          selectedDate,
          activeSection,
        }),
        sourceState: {
          selectedDate,
          activeSection,
        },
      }));
    }

    const currentMenuItem = menuItems.find((item) => item.key === currentKey);
    const sourceLabel = typeof currentMenuItem?.label === 'string'
      ? currentMenuItem.label
      : '当前页面';

    return {
      source: 'ai-assistant',
      currentPage: currentKey,
      sourceLabel,
      description: '已了解当前页面内容，可直接开始对话。',
      contextSummary: `当前页面：${sourceLabel}`,
      suggestedInput: '',
      requestId: `ai-entry:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    };
  };

  const ensureAIDrawerEntry = (): AIAssistantEntryContext => {
    const automatic = buildAutomaticAIAssistantEntry();
    if (!aiDrawerEntry || aiDrawerEntry.currentPage !== automatic.currentPage) {
      return automatic;
    }
    if ((aiDrawerEntry.activeDate ?? undefined) !== (automatic.activeDate ?? undefined)) {
      return automatic;
    }
    const currentSourceState = 'sourceState' in aiDrawerEntry ? aiDrawerEntry.sourceState : undefined;
    const automaticSourceState = 'sourceState' in automatic ? automatic.sourceState : undefined;
    if (!areEntryValuesEqual(currentSourceState, automaticSourceState)) {
      return automatic;
    }
    return aiDrawerEntry;
  };

  const handleOpenGlobalAIDrawer = () => {
    if (isOffscreenLockEnforcingRef.current) {
      void messageApi.warning({
        key: 'focus-lock-ai-blocked',
        content: '离屏锁屏专注进行中，暂不可打开 AI 助手',
      });
      return;
    }
    if (isAIDrawerOpen) {
      return;
    }
    captureAIDrawerTrigger();
    const nextEntry = ensureAIDrawerEntry();
    setAiDrawerEntry(nextEntry);
    setIsAIDrawerOpen(true);
  };

  // 等 React 提交 isSurfaceActive=true 后再派发 AI 表面同步事件，彻底消除先派发后提交导致的事件丢弃竞态。
  const activeAISurfaceKey = isAIDrawerOpen
    ? `drawer:${aiDrawerEntry?.requestId ?? 'default'}`
    : currentKey === '11'
      ? `workbench:${aiWorkbenchEntry?.requestId ?? 'default'}`
      : null;
  const prevActiveAISurfaceKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const prevKey = prevActiveAISurfaceKeyRef.current;
    prevActiveAISurfaceKeyRef.current = activeAISurfaceKey;
    if (activeAISurfaceKey && activeAISurfaceKey !== prevKey) {
      dispatchAISurfaceSync();
    }
  }, [activeAISurfaceKey]);

  // 周复盘定时提醒：到点检查（挂载时 + 每 30 分钟），命中即提示一次并记录当日已提示。
  const [weeklyReflectionDue, setWeeklyReflectionDue] = useState(false);
  const weeklyReflectionDueDateRef = useRef<string | null>(null);
  const promptedInMemoryDateRef = useRef<string | null>(null);
  const pendingPromptPersistDateRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let checkSeq = 0;
    const flushPendingPromptedDate = async () => {
      const pendingDate = pendingPromptPersistDateRef.current;
      if (!pendingDate || isExternalAgentWriteBlocked()) {
        return;
      }
      try {
        const { updateDeviceSettings } = await import('./commands/settings');
        await updateDeviceSettings({
          ai: {
            weeklyReflectionSchedule: {
              lastPromptedDate: pendingDate,
            },
          },
        });
        if (pendingPromptPersistDateRef.current === pendingDate) {
          pendingPromptPersistDateRef.current = null;
        }
      } catch {
        // 写入失败继续保留待补记日期，等待下次轮询或锁释放后重试。
      }
    };

    const checkWeeklyReflectionDue = async () => {
      const seq = ++checkSeq;
      const isStale = () => cancelled || seq !== checkSeq;
      try {
        await flushPendingPromptedDate();
        if (isStale()) {
          return;
        }
        // App.tsx 自身不直接静态导入 ./services/db（由首屏 DailySummary 使用；定时周复盘检查在此动态导入并延后首查）。
        const [{ getDB }, { updateDeviceSettings }] = await Promise.all([
          import('./services/db'),
          import('./commands/settings'),
        ]);
        if (isStale()) {
          return;
        }
        const [settings, snapshot] = await Promise.all([readSettingsSnapshot(), getDB()]);
        if (isStale()) {
          return;
        }
        const today = formatLogicalDate(new Date(), settings.schedule?.dayStartHour ?? 0);
        const schedule = settings.ai.weeklyReflectionSchedule;
        const [todayYear, todayMonth, todayDay] = today.split('-').map(Number);
        const todayWeekdayMatches = Boolean(
          schedule
          && Number.isFinite(todayYear)
          && Number.isFinite(todayMonth)
          && Number.isFinite(todayDay)
          && weekdayToDayOfWeek(schedule.weekday) === new Date(Date.UTC(todayYear, todayMonth - 1, todayDay)).getUTCDay(),
        );
        if (
          !schedule?.enabled
          || promptedInMemoryDateRef.current === today
          || !isWeeklyReflectionDue(schedule, today, snapshot.reflectionLetters)
        ) {
          const isSameDayPrompted = (
            weeklyReflectionDueDateRef.current === today
            && Boolean(schedule?.enabled)
            && todayWeekdayMatches
            && (
              promptedInMemoryDateRef.current === today
              || Boolean(schedule?.lastPromptedDate && schedule.lastPromptedDate >= today)
            )
            && !(
              typeof hasCoveringReflectionLetter === 'function'
                ? hasCoveringReflectionLetter(today, snapshot.reflectionLetters)
                : false
            )
          );
          if (!isStale() && !isSameDayPrompted) {
            if (promptedInMemoryDateRef.current && promptedInMemoryDateRef.current !== today) {
              promptedInMemoryDateRef.current = null;
            }
            weeklyReflectionDueDateRef.current = null;
            setWeeklyReflectionDue(false);
          }
          return;
        }
        const latestSettings = await readSettingsSnapshot();
        if (isStale() || !latestSettings.ai.weeklyReflectionSchedule?.enabled) {
          return;
        }
        const latestToday = formatLogicalDate(new Date(), latestSettings.schedule?.dayStartHour ?? 0);
        if (
          promptedInMemoryDateRef.current === latestToday
          || !isWeeklyReflectionDue(
            latestSettings.ai.weeklyReflectionSchedule,
            latestToday,
            snapshot.reflectionLetters,
          )
        ) {
          return;
        }
        promptedInMemoryDateRef.current = latestToday;
        weeklyReflectionDueDateRef.current = latestToday;
        setWeeklyReflectionDue(true);
        if (isExternalAgentWriteBlocked()) {
          pendingPromptPersistDateRef.current = latestToday;
          return;
        }
        try {
          await updateDeviceSettings({
            ai: {
              weeklyReflectionSchedule: {
                lastPromptedDate: latestToday,
              },
            },
          });
          if (pendingPromptPersistDateRef.current === latestToday) {
            pendingPromptPersistDateRef.current = null;
          }
        } catch {
          pendingPromptPersistDateRef.current = latestToday;
        }
      } catch {
        // 提醒检查失败静默跳过，不影响主流程。
      }
    };

    // 复用 App 顶部唯一的 externalAgentSubscribeLeaseState 订阅，避免重复注册覆盖单回调测试替身。
    flushPendingPromptedDateRef.current = () => {
      void flushPendingPromptedDate();
    };
    const handleDbUpdatedForReflection = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key === 'settings' || detail?.key === 'reflectionLetters') {
        void checkWeeklyReflectionDue();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdatedForReflection);
    const unsubscribePowerResumeForReflection = window.electronAPI?.onPowerResume?.(() => {
      void checkWeeklyReflectionDue();
    });
    const initialTimer = window.setTimeout(() => {
      void checkWeeklyReflectionDue();
    }, 5_000);
    const timer = window.setInterval(() => {
      void checkWeeklyReflectionDue();
    }, 30 * 60 * 1000);
    return () => {
      cancelled = true;
      checkSeq += 1;
      flushPendingPromptedDateRef.current = null;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdatedForReflection);
      unsubscribePowerResumeForReflection?.();
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, []);

  const handleLaunchReflectionFromSchedule = () => {
    if (isOffscreenLockEnforcingRef.current) {
      void messageApi.warning({
        key: 'focus-lock-reflection-blocked',
        content: '离屏锁屏专注进行中，请先结束专注或解除锁定后再发起周复盘',
      });
      return;
    }
    if (!weeklyReflectionDueDateRef.current) {
      return;
    }
    const activeDate = weeklyReflectionDueDateRef.current;
    const entry = createAIAssistantEntryContext({
      source: 'ai-assistant',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
      description: '定时提醒：到设定的周复盘日了',
      initialIntent: 'weekly-reflection',
      suggestedInput: WEEKLY_REFLECTION_COMMAND_TEXT,
      contextSummary: '来自周复盘定时提醒：今天是设定的复盘日。',
      activeDate,
    });
    if (currentKey === '11') {
      if (reflectionConfirmOpenRef.current) {
        return;
      }
      reflectionConfirmOpenRef.current = true;
      modalApi.confirm({
        title: '切换到周复盘对话？',
        content: '你当前正在 AI 工作台中，继续后会切换当前工作台的入口上下文到「周复盘」。',
        okText: '切换并开始复盘',
        cancelText: '暂不切换',
        onOk: () => {
          reflectionConfirmOpenRef.current = false;
          if (isOffscreenLockEnforcingRef.current) {
            return;
          }
          weeklyReflectionDueDateRef.current = null;
          setWeeklyReflectionDue(false);
          aiDrawerTriggerRef.current = null;
          setIsAIDrawerOpen(false);
          setAiDrawerEntry(null);
          setAiWorkbenchEntry(entry);
        },
        onCancel: () => {
          reflectionConfirmOpenRef.current = false;
        },
      });
      return;
    }
    if (!isAIDrawerOpen) {
      captureAIDrawerTrigger();
    }
    weeklyReflectionDueDateRef.current = null;
    setWeeklyReflectionDue(false);
    setAiDrawerEntry(entry);
    setIsAIDrawerOpen(true);
  };

  const handleStatisticsInitialCategoryConsumed = useCallback(() => {
    setStatisticsInitialCategory(null);
  }, []);

  const handleDismissRecentExternalReceipt = useCallback(() => {
    if (receiptTimerRef.current) {
      clearTimeout(receiptTimerRef.current);
      receiptTimerRef.current = null;
    }
    undoingReceiptRef.current = null;
    recentExternalReceiptRef.current = null;
    if (isMountedRef.current) {
      setRecentExternalReceipt(null);
    }
  }, []);

  const handleCancelForceUndo = useCallback(() => {
    if (receiptTimerRef.current) {
      clearTimeout(receiptTimerRef.current);
      receiptTimerRef.current = null;
    }
    if (!isMountedRef.current) return;
    receiptTimerRef.current = setTimeout(() => {
      handleDismissRecentExternalReceipt();
    }, 5_000);
  }, [handleDismissRecentExternalReceipt]);

  const handleUndoRecentExternalReceipt = useCallback(async (
    batchId: string,
    options?: { force?: boolean },
  ) => {
    if (receiptTimerRef.current) {
      clearTimeout(receiptTimerRef.current);
      receiptTimerRef.current = null;
    }
    const currentReceipt = recentExternalReceiptRef.current;
    const activeUndo =
      currentReceipt && currentReceipt.batchId === batchId
        ? { receipt: currentReceipt, batchId }
        : null;
    undoingReceiptRef.current = activeUndo;
    const restoreReceiptIfStillActive = (restartTimer: boolean) => {
      if (!isMountedRef.current) return;
      if (activeUndo && undoingReceiptRef.current === activeUndo) {
        recentExternalReceiptRef.current = activeUndo.receipt;
        setRecentExternalReceipt(activeUndo.receipt);
      }
      if (restartTimer && (!activeUndo || undoingReceiptRef.current === activeUndo)) {
        receiptTimerRef.current = setTimeout(() => {
          handleDismissRecentExternalReceipt();
        }, 5_000);
      }
    };
    try {
      let result;
      if (options?.force) {
        result = await runWithForceExternalUndoTransaction(() =>
          window.electronAPI?.externalAgentUndoBatch?.(batchId, { force: true }) ?? Promise.resolve(undefined),
        );
      } else {
        await syncDirtyRendererStateNow();
        result = await window.electronAPI?.externalAgentUndoBatch?.(batchId);
      }
      if (!result) {
        restoreReceiptIfStillActive(true);
        void messageApi.error('整批撤销暂不可用，请稍后重试。');
        return undefined;
      }
      const isConflict = Boolean(
        !result.ok && (result.conflict || result.errorCode === 'POST_BATCH_CONFLICT'),
      );
      if (isConflict && !options?.force) {
        restoreReceiptIfStillActive(false);
        return result;
      }
      if (!result.ok) {
        restoreReceiptIfStillActive(true);
        void messageApi.error(
          isConflict
            ? '检测到后续仍有新改动，暂无法完成强制撤销，请稍后重试。'
            : toAppUserFriendlyError(result.errorMessage, '整批撤销失败，请稍后重试。'),
        );
        return result;
      }
      if (activeUndo && undoingReceiptRef.current === activeUndo) {
        undoingReceiptRef.current = null;
      }
      handleDismissRecentExternalReceipt();
      void messageApi.success('已整批撤销刚完成的外部协同修改。');
      return result;
    } catch (error) {
      restoreReceiptIfStillActive(true);
      void messageApi.error(
        toAppUserFriendlyError(error, '整批撤销失败，请稍后重试。'),
      );
      return undefined;
    } finally {
      if (activeUndo && undoingReceiptRef.current === activeUndo) {
        undoingReceiptRef.current = null;
      }
    }
  }, [handleDismissRecentExternalReceipt, messageApi]);

  const handleForceAbortExternalLease = useCallback(async () => {
    try {
      const result = await window.electronAPI?.externalAgentForceAbortLease?.();
      if (!result) return;
      if (result.ok) {
        void messageApi.success(
          result.restored
            ? '已收回外部协同修改权，并恢复到修改前状态。'
            : '已收回外部协同修改权。',
        );
        const latestLease = await window.electronAPI?.externalAgentGetLeaseState?.();
        if (latestLease) {
          setExternalAgentLeaseState(latestLease);
        }
      } else {
        void messageApi.error(
          toAppUserFriendlyError(result.errorMessage, '收回外部协同修改权失败，请稍后重试。'),
        );
      }
    } catch (error) {
      void messageApi.error(
        toAppUserFriendlyError(error, '收回外部协同修改权失败，请稍后重试。'),
      );
    }
  }, [messageApi]);

  const handleApproveDeferredExternalWrite = useCallback(async (approve: boolean) => {
    try {
      const result = await window.electronAPI?.externalAgentApproveDeferredWrite?.(approve);
      if (!result) return;
      if (result.leaseState) {
        setExternalAgentLeaseState(result.leaseState);
      }
      if (result.ok) {
        void messageApi.info(
          approve
            ? '已放行外部写入，本次专注完成后将自动延后保存。'
            : '已暂缓本次外部写入请求。',
        );
      } else {
        void messageApi.error(toAppUserFriendlyError(result.errorMessage, '处理外部写入请求失败。'));
      }
    } catch (error) {
      void messageApi.error(
        toAppUserFriendlyError(error, '处理外部写入请求失败。'),
      );
    }
  }, [messageApi]);

  const closeAIDrawer = useCallback((options?: { restoreFocus?: boolean }) => {
    const shouldRestoreFocus = options?.restoreFocus !== false;
    const trigger = aiDrawerTriggerRef.current;
    aiDrawerTriggerRef.current = null;
    setIsAIDrawerOpen(false);
    setAiDrawerEntry(null);
    if (!shouldRestoreFocus || !trigger || typeof document === 'undefined') {
      return;
    }
    const active = document.activeElement;
    const canRestore = !active
      || active === document.body
      || active === document.documentElement
      || Boolean(active.closest('.ant-drawer'));
    if (!canRestore) {
      return;
    }
    queueMicrotask(() => {
      if (
        trigger.isConnected
        && !(trigger as HTMLButtonElement).disabled
        && !trigger.closest('[hidden], [inert], [aria-hidden="true"]')
      ) {
        trigger.focus();
      }
    });
  }, []);

  const handleCloseAIDrawer = useCallback(() => {
    closeAIDrawer({ restoreFocus: true });
  }, [closeAIDrawer]);

  const handleOpenAIDrawerSettings = () => {
    closeAIDrawer({ restoreFocus: false });
    openUserOptions('ai');
  };

  const renderContent = (pageKey: string) => {
    if (pageKey === '1') {
      return (
        <DailySummary
          onNavigate={handleNavigate}
          onOpenFocus={() => handleNavigate('3')}
          onOpenHealth={handleOpenHealthFromHome}
          onOpenTaskManager={() => handleNavigate('2')}
          onOpenAIAssistant={handleOpenAIAssistant}
          restoreState={dailySummaryRestoreState}
          onAIContextStateChange={setDailySummaryAIContextState}
          onRestoreStateApplied={() => setDailySummaryRestoreState(null)}
        />
      );
    }
    if (pageKey === '2') {
      return (
        <TaskManager
          onOpenAIAssistant={handleOpenAIAssistant}
          initialSelectedTaskId={taskManagerInitialSelectedTaskId}
          onInitialSelectedTaskConsumed={() => setTaskManagerInitialSelectedTaskId(undefined)}
          restoreState={taskManagerRestoreState}
          onAIContextStateChange={setTaskManagerAIContextState}
          onRestoreStateApplied={() => setTaskManagerRestoreState(null)}
        />
      );
    }
    if (pageKey === '12') {
      return <ProjectCompanion initialSection={resolveInitialProjectCompanionSection(visualPage)} />;
    }
    if (pageKey === '3') {
      return (
        <FocusTimer
          onFullscreenChange={setIsFocusFullscreen}
          onOpenEmergencyUnlock={handleOpenShellFocusUnlockModal}
        />
      );
    }
    if (pageKey === '7') {
      return (
        <CalendarPage
          onOpenAIAssistant={handleOpenAIAssistant}
          onOpenTaskInManager={handleOpenTaskInManager}
          restoreState={calendarRestoreState}
          onAIContextStateChange={setCalendarAIContextState}
          onRestoreStateApplied={() => setCalendarRestoreState(null)}
        />
      );
    }
    if (pageKey === '8') {
      return (
        <DietRecordPage
          onOpenAIAssistant={handleOpenAIAssistant}
          initialSection={healthInitialSection}
          onInitialSectionConsumed={() => setHealthInitialSection(undefined)}
          restoreState={healthRecordRestoreState}
          onAIContextStateChange={setHealthRecordAIContextState}
          onRestoreStateApplied={() => setHealthRecordRestoreState(null)}
          onNavigateToStatistics={() => {
            setStatisticsInitialCategory('diet');
            handleNavigate('4');
          }}
        />
      );
    }
    if (pageKey === '4') {
      return (
        <Statistics
          initialCategoryKey={statisticsInitialCategory}
          onInitialCategoryConsumed={handleStatisticsInitialCategoryConsumed}
        />
      );
    }
    if (pageKey === '11') {
      return (
        <AIAssistantPage
          surfaceMode="workbench"
          isSurfaceActive={!isAIDrawerOpen}
          entryContext={aiWorkbenchEntry}
          onOpenSettings={() => openUserOptions('ai')}
          onOpenAISettings={(presetId) => openUserOptions('ai', presetId)}
          onOpenExternalAgentHub={openExternalAgentHub}
          onReturnToSource={handleReturnFromAIAssistant}
          onNavigateToPage={handleNavigate}
        />
      );
    }
    if (pageKey === '9') {
      return <NotesPage onNavigate={handleNavigate} requestedLibraryMode={notesEntryMode} />;
    }
    return (
      <DailySummary
        onNavigate={handleNavigate}
        onOpenFocus={() => handleNavigate('3')}
        onOpenHealth={handleOpenHealthFromHome}
        onOpenTaskManager={() => handleNavigate('2')}
        onOpenAIAssistant={handleOpenAIAssistant}
        restoreState={dailySummaryRestoreState}
        onAIContextStateChange={setDailySummaryAIContextState}
        onRestoreStateApplied={() => setDailySummaryRestoreState(null)}
      />
    );
  };

  const isFullBleedPage = !isFocusFullscreen && FULL_BLEED_PAGE_KEYS.has(currentKey);
  const aiDrawerSourceUi = getAIAssistantEntrySourceUi(aiDrawerEntry?.source ?? 'ai-assistant');
  const showGlobalAIFloat = !isFocusFullscreen
    && !isOffscreenLockEnforcing
    && currentKey !== '11'
    && !PAGE_KEYS_WITH_CONTEXTUAL_AI_ENTRY.has(currentKey);
  const sidebarMenuFallback = (
    <SidebarMenuStatic
      items={menuItems}
      currentKey={currentKey}
      collapsed={effectiveCollapsed}
      onNavigate={handleNavigate}
    />
  );

  // Window control button styles
  const controlButtonStyle: React.CSSProperties = {
    WebkitAppRegion: 'no-drag',
    height: 26,
    width: 34,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    transition: 'background-color 140ms ease, color 140ms ease',
    borderRadius: 6,
    border: 'none',
    background: 'transparent',
    color: 'var(--lm-paper-text-secondary)',
    padding: 0,
  } as React.CSSProperties;

  const colorModeToggleLabel = (() => {
    if (colorModePref === 'schedule') {
      return tempColorOverride
        ? `当前已临时切为${isDarkMode ? '深色' : '浅色'}（点击恢复昼夜自动）`
        : `昼夜自动中 · 当前${isDarkMode ? '深色' : '浅色'}（点击本半天临时切换）`;
    }
    if (colorModePref === 'system') {
      return tempColorOverride
        ? `当前已临时切为${isDarkMode ? '深色' : '浅色'}（点击恢复跟随系统）`
        : `跟随系统中 · 当前${isDarkMode ? '深色' : '浅色'}（点击临时切换）`;
    }
    return isDarkMode ? '切换到浅色模式' : '切换到深色模式';
  })();

  const handleToggleQuickColorMode = async () => {
    const result = await toggleTempColorMode();
    if (result.blocked) {
      return;
    }
    void messageApi.open({
      key: 'appearance-mode-toggle',
      type: 'info',
      content: result.message,
      duration: 2,
    });
  };

  const handleSplashFinish = useCallback(() => {
      setShowSplash(false);
      safeSessionStorageSetItem('splashShown', 'true');
  }, []);

  if (
    visualPreview === 'daily-summary-export'
    || visualPreview === 'weekly-summary-export'
    || visualPreview === 'monthly-summary-export'
    || visualPreview === 'range-summary-export'
  ) {
    return <SummaryExportVisualPreview kind={visualPreview} />;
  }

  return (
      <>
        {showSplash ? (
          <SectionErrorBoundary
            fallback={null}
            onError={(error) => {
              console.error('[LifeManager] 开屏动画异常，已跳过：', error);
              releaseBootSplash();
              markRendererMounted();
              setShowSplash(false);
              safeSessionStorageSetItem('splashShown', 'true');
            }}
          >
            <Suspense fallback={null}>
              <SplashMountTracker onMounted={handleSplashMounted} />
              <SplashScreen onFinish={handleSplashFinish} />
            </Suspense>
          </SectionErrorBoundary>
        ) : null}
        <Layout
          className={`lm-app-shell lm-app-shell--ambient-chrome${isFocusFullscreen ? ' lm-app-shell--fullscreen' : (effectiveCollapsed ? ' lm-app-shell--sidebar-collapsed' : ' lm-app-shell--sidebar-expanded')}`}
          data-testid="lm-app-shell"
          data-platform={typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent || '') ? 'darwin' : undefined}
          style={{
            height: '100dvh',
            overflow: 'hidden',
          } as React.CSSProperties}
        >
          <div
            className={`lm-content-surface${isFocusFullscreen ? ' lm-content-surface--fullscreen' : ' lm-content-surface--with-chrome'}${isFullBleedPage ? ' lm-content-surface--scenic' : ' lm-content-surface--standard'}`}
            data-testid="lm-content-surface"
          >
            <Content
              className={`lm-app-content${isFullBleedPage ? ' lm-app-content--scenic' : ''}`}
              data-testid="lm-app-content"
              style={{
                margin: 0,
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
              }}
            >
              <div
                className={`lm-page-viewport${isFullBleedPage ? ' lm-page-viewport--scenic' : ''}`}
                data-testid="lm-page-viewport"
                style={{
                  flex: 1,
                  overflowY: (isFocusFullscreen || isFullBleedPage) ? 'hidden' : 'auto',
                  overflowX: 'hidden',
                  paddingRight: (isFocusFullscreen || isFullBleedPage) ? 0 : 8,
                  paddingTop: (isFocusFullscreen || isFullBleedPage) ? 0 : 16,
                  paddingBottom: (isFocusFullscreen || isFullBleedPage) ? 0 : 12,
                  minHeight: 0,
                }}
              >
                <div
                  key={currentKey}
                  className="lm-page-transition-layer"
                  data-testid="lm-page-transition-layer"
                  data-page-key={currentKey}
                  data-transition-direction={pageTransitionDirection}
                >
                  <PageErrorBoundary
                    resetKey={currentKey}
                    onReset={() => {
                      focusPageCrashedRef.current = false;
                      resetLazyRetries();
                    }}
                    secondaryActionLabel={
                      isOffscreenLockEnforcing
                        ? '紧急解锁'
                        : (currentKey !== '1' ? '返回每日总结' : undefined)
                    }
                    onSecondaryAction={
                      isOffscreenLockEnforcing
                        ? handleOpenShellFocusUnlockModal
                        : (currentKey !== '1' ? () => handleNavigate('1') : undefined)
                    }
                    onError={(error) => {
                      console.error('[LifeManager] 页面渲染异常：', error);
                      if (currentKey === '3') {
                        focusPageCrashedRef.current = true;
                        if (!isOffscreenLockEnforcingRef.current) {
                          setIsFocusFullscreen(false);
                        }
                      }
                    }}
                  >
                    <Suspense fallback={scenicPageLoadingFallback}>
                      {renderContent(currentKey)}
                    </Suspense>
                  </PageErrorBoundary>
                </div>
              </div>
            </Content>
          </div>

          {!isFocusFullscreen ? (
            <div className="lm-app-chrome" data-testid="lm-app-chrome">
              <Sider
                className="lm-app-sidebar"
                data-testid="lm-app-sidebar"
                collapsible
                collapsed={effectiveCollapsed}
                onCollapse={handleCollapse}
                trigger={null}
                width={232}
                collapsedWidth={74}
                style={{
                  zIndex: 10,
                  overflow: 'hidden',
                  display: 'block',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                  {/* Menu Area - Flex Grow to take available space */}
                  <div
                    ref={sidebarMenuScrollRef}
                    className="lm-sidebar-menu-scroll"
                    data-testid="lm-sidebar-menu-scroll"
                    onPointerEnter={activateSidebarMenuInteractive}
                    onMouseOver={(event) => {
                      prefetchSidebarPage(extractSidebarItemKey(event.target as Element | null));
                    }}
                    onFocusCapture={(event) => {
                      const key = extractSidebarItemKey(event.target as Element | null);
                      if (key) {
                        focusedSidebarKeyRef.current = key;
                        prefetchSidebarPage(key);
                      }
                    }}
                    style={{
                      flex: 1,
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      WebkitAppRegion: 'no-drag',
                    } as React.CSSProperties}
                  >
                    {sidebarMenuInteractive ? (
                      <SectionErrorBoundary
                        fallback={sidebarMenuFallback}
                        onError={(error) => {
                          console.error('[LifeManager] 可拖拽侧边栏异常，已回退静态导航：', error);
                        }}
                      >
                        <Suspense fallback={sidebarMenuFallback}>
                          <SidebarMenuDnd
                            items={menuItems}
                            currentKey={currentKey}
                            collapsed={effectiveCollapsed}
                            onNavigate={handleNavigate}
                            onDragEnd={onDragEnd}
                          />
                          <SidebarMenuMountNotifier onMounted={restoreSidebarFocusAfterSwap} />
                        </Suspense>
                      </SectionErrorBoundary>
                    ) : sidebarMenuFallback}
                  </div>

                  {/* 底部：头像 + 深浅切换 + 设置 */}
                  <div className="lm-sidebar-footer">
                    <div className="lm-sidebar-bottom-row">
                      <button
                        type="button"
                        className="lm-sidebar-user-hitarea"
                        data-testid="lm-sidebar-user-entry"
                        aria-label={`${userSettings?.general.username || '用户'} 设置`}
                        style={{
                          cursor: 'pointer',
                          WebkitAppRegion: 'no-drag',
                        } as React.CSSProperties}
                        onClick={() => openUserOptions()}
                      >
                        <div
                          className={`lm-sidebar-user-entry ${effectiveCollapsed ? 'lm-sidebar-user-entry--collapsed' : 'lm-sidebar-user-entry--expanded'}`}
                          style={{
                            WebkitAppRegion: 'no-drag',
                          } as React.CSSProperties}
                          title={userSettings?.general.username || '用户设置'}
                        >
                          <DSAvatar
                            variant="image"
                            size="medium"
                            src={userSettings?.general.avatar || DEFAULT_AVATAR}
                            style={{ backgroundColor: 'var(--lm-ds-theme-base)', flexShrink: 0 }}
                          />
                          <div className="lm-sidebar-user-copy">
                            <div className="lm-sidebar-user-name">
                              {userSettings?.general.username || '用户'}
                            </div>
                            <div className="lm-sidebar-user-signature">
                              {userSettings?.general.signature?.trim() ? userSettings.general.signature.trim() : '设置个性签名'}
                            </div>
                          </div>
                          <div
                            className="lm-sidebar-user-options-indicator"
                            data-testid="sidebar-user-options-entry-hint"
                            aria-hidden="true"
                          >
                            <FigmaIcon name="more" size={12} />
                          </div>
                        </div>
                      </button>

                      <div className="lm-sidebar-footer-actions">
                        <button
                          type="button"
                          className="lm-sidebar-color-mode-button"
                          data-testid="sidebar-color-mode-toggle"
                          aria-pressed={isDarkMode}
                          aria-label={colorModeToggleLabel}
                          title={colorModeToggleLabel}
                          onClick={() => void handleToggleQuickColorMode()}
                          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                        >
                          <span key={isDarkMode ? 'sun' : 'moon'} className="lm-color-mode-icon-swap" aria-hidden="true">
                            {isDarkMode ? <FigmaIcon name="sun" size={18} /> : <FigmaIcon name="moon" size={18} />}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="lm-sidebar-settings-button"
                          aria-label="打开设置"
                          title="设置"
                          onClick={() => openUserOptions()}
                          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                        >
                          <FigmaIcon name="settings" size={18} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </Sider>

              <Header
                className="lm-shell-titlebar lm-app-header"
                data-testid="lm-shell-titlebar"
                aria-label="窗口控制栏"
                onDoubleClick={(event) => {
                  const target = event.target as HTMLElement | null;
                  if (target?.closest('button, [role="button"], input, a')) return;
                  handleMaximize();
                }}
              >
                <div className="lm-shell-titlebar__left" data-testid="lm-shell-titlebar-left">
                  <div className="lm-sidebar-brand-shell" data-testid="lm-shell-brand">
                    <img
                      className="lm-sidebar-brand-icon"
                      src={homeV1Assets.appLogo}
                      alt={`${APP_BRAND_NAME} Logo`}
                      width={18}
                      height={18}
                      draggable={false}
                      style={{ display: 'block' }}
                    />
                    <span className="lm-sidebar-brand-text">
                      {APP_BRAND_NAME}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="lm-sidebar-collapse-button"
                    data-testid="sidebar-collapse-toggle"
                    aria-expanded={!effectiveCollapsed}
                    aria-label={effectiveCollapsed ? '展开侧边栏' : '收起侧边栏'}
                    title={effectiveCollapsed ? '展开侧边栏' : '收起侧边栏'}
                    onClick={() => handleCollapse(!effectiveCollapsed)}
                    style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                  >
                    <span aria-hidden="true" className="lm-sidebar-collapse-button__chevron">
                      <FigmaIcon name={effectiveCollapsed ? 'sidebar-left' : 'sidebar-left-filled'} size={15} />
                    </span>
                  </button>
                </div>

                <div
                  className="lm-shell-titlebar__actions"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0,
                    minWidth: 0,
                    pointerEvents: 'auto',
                    WebkitAppRegion: 'no-drag',
                  } as React.CSSProperties}
                >
                  <div
                    className="window-controls"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 2,
                      flexShrink: 0,
                      pointerEvents: 'auto',
                      WebkitAppRegion: 'no-drag',
                    } as React.CSSProperties}
                  >
                    <button
                      type="button"
                      onClick={handleMinimize}
                      className="window-control-btn"
                      style={{ ...controlButtonStyle, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title="最小化"
                      aria-label="最小化"
                    >
                      <img src={homeV1Assets.windowMinimize} width={14} height={14} decoding="async" alt="" />
                    </button>

                    <button
                      type="button"
                      onClick={handleMaximize}
                      className="window-control-btn"
                      style={{ ...controlButtonStyle, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title={isMaximized ? "向下还原" : "最大化"}
                      aria-label={isMaximized ? "向下还原" : "最大化"}
                    >
                      {isMaximized ? (
                        <FigmaIcon name="minimize" size={14} />
                      ) : (
                        <img src={homeV1Assets.windowMaximize} width={14} height={14} decoding="async" alt="" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleClose}
                      className="window-control-close"
                      style={{ ...controlButtonStyle, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title="关闭"
                      aria-label="关闭"
                    >
                      <img src={homeV1Assets.windowClose} width={14} height={14} decoding="async" alt="" />
                    </button>
                  </div>
                </div>
              </Header>
            </div>
          ) : null}

          <div className="lm-top-banners-stack" data-testid="lm-top-banners-stack">
            {!isFocusFullscreen && !isOffscreenLockEnforcing ? (
              <SpectatorModeBanner
                mutatedCount={externalMutatedCount}
                recentReceipt={recentExternalReceipt}
                onForceAbort={handleForceAbortExternalLease}
                onApproveDeferred={handleApproveDeferredExternalWrite}
                onUndoRecentReceipt={handleUndoRecentExternalReceipt}
                onDismissRecentReceipt={handleDismissRecentExternalReceipt}
                onCancelForceUndo={handleCancelForceUndo}
              />
            ) : null}
            {!isFocusFullscreen && !isOffscreenLockEnforcing && focusLockRecoveryNotice ? (
              <div
                className="weekly-reflection-due-banner"
                data-testid="focus-lock-recovery-banner"
              >
                <Alert
                  type={focusLockRecoveryNotice.status === 'failed' ? 'warning' : 'info'}
                  showIcon
                  title={
                    focusLockRecoveryNotice.status === 'failed'
                      ? '上次异常退出前的专注记录暂未能写入'
                      : '上次异常退出前的专注已自动结算且未重新锁屏'
                  }
                  description={
                    focusLockRecoveryNotice.status === 'failed'
                      ? `「${focusLockRecoveryNotice.selectionLabel || '上次专注'}」（约 ${focusLockRecoveryNotice.focusedMinutes} 分钟）暂未能写入数据库，草稿已保留，将在下次启动时重试。`
                      : focusLockRecoveryNotice.focusedMinutes > 0
                        ? `已安全保留${focusLockRecoveryNotice.selectionLabel ? `「${focusLockRecoveryNotice.selectionLabel}」` : ''} ${focusLockRecoveryNotice.focusedMinutes} 分钟的专注记录，你可以随时重新开始专注。`
                        : '未满计入时长的片段已安全清理，应用不会自动死锁，可随时前往专注页重新开始。'
                  }
                  action={(
                    <Space size={8}>
                      <DSButton
                        size="sm"
                        intent="themed"
                        mode="primary"
                        onClick={() => {
                          handleDismissRecoveryNotice();
                          handleNavigate('3');
                        }}
                        data-testid="focus-lock-recovery-go-focus"
                      >
                        前往专注页重新开始
                      </DSButton>
                      <DSButton
                        size="sm"
                        intent="solid"
                        mode="outlined"
                        onClick={handleDismissRecoveryNotice}
                        data-testid="focus-lock-recovery-dismiss"
                      >
                        知道了
                      </DSButton>
                    </Space>
                  )}
                  closable
                  onClose={handleDismissRecoveryNotice}
                />
              </div>
            ) : null}
            {!isFocusFullscreen && !isOffscreenLockEnforcing && weeklyReflectionDue ? (
              <div
                className="weekly-reflection-due-banner"
                data-testid="weekly-reflection-due-banner"
              >
                <Alert
                  type="info"
                  showIcon
                  title="今天是设定的周复盘日"
                  description="可以花几分钟，让 AI 基于最近 7 天的记录陪你做一次周复盘。"
                  action={(
                    <Space size={8}>
                      <DSButton
                        size="sm"
                        intent="themed"
                        mode="primary"
                        onClick={handleLaunchReflectionFromSchedule}
                        data-testid="weekly-reflection-due-launch"
                      >
                        发起复盘
                      </DSButton>
                      <DSButton
                        size="sm"
                        intent="solid"
                        mode="outlined"
                        onClick={() => {
                          weeklyReflectionDueDateRef.current = null;
                          setWeeklyReflectionDue(false);
                        }}
                        data-testid="weekly-reflection-due-dismiss"
                      >
                        今天不再提醒
                      </DSButton>
                    </Space>
                  )}
                  closable
                  onClose={() => {
                    weeklyReflectionDueDateRef.current = null;
                    setWeeklyReflectionDue(false);
                  }}
                />
              </div>
            ) : null}
          </div>
          {updateNotificationReady ? (
            <SectionErrorBoundary
              fallback={null}
              onError={(error) => {
                console.error('[LifeManager] 更新提示组件异常：', error);
              }}
            >
              <Suspense fallback={null}>
                <UpdateNotification isFocusFullscreen={isFocusFullscreen} />
              </Suspense>
            </SectionErrorBoundary>
          ) : null}
        </Layout>
      <SectionErrorBoundary
        portalFallback
        resetKeys={[isUserOptionsVisible, userOptionsInitialTab]}
        onReset={resetLazyRetries}
        title="设置面板暂时无法显示"
        description="设置窗口加载时出了点问题，点击重新加载试一下。"
        secondaryActionLabel="关闭"
        onSecondaryAction={() => setIsUserOptionsVisible(false)}
        style={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          width: 360,
          maxWidth: 'calc(100dvw - 32px)',
          zIndex: 1300,
        }}
        onError={(error) => {
          console.error('[LifeManager] 设置弹窗渲染异常：', error);
        }}
      >
        <Suspense fallback={null}>
          <UserOptionsModal
            visible={isUserOptionsVisible}
            onClose={() => {
              setIsUserOptionsVisible(false);
              setUserOptionsInitialAiProviderPreset(undefined);
            }}
            initialTab={userOptionsInitialTab}
            initialAiProviderPreset={userOptionsInitialAiProviderPreset}
            onOpenMemoryCenter={handleOpenMemoryCenterFromSettings}
          />
        </Suspense>
      </SectionErrorBoundary>
      {isExternalAgentHubOpen ? (
        <SectionErrorBoundary
          resetKeys={[isExternalAgentHubOpen]}
          onReset={resetLazyRetries}
          title="外部协同中心暂时无法显示"
          description="外部 AI 连接设置加载出错，点击重新加载试一下。"
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            width: 360,
            maxWidth: 'calc(100dvw - 32px)',
            zIndex: 1300,
          }}
          onError={(error) => {
            console.error('[LifeManager] 外部协同中心弹窗渲染异常：', error);
          }}
        >
          <Suspense fallback={null}>
            <ExternalAgentHubModal
              open={isExternalAgentHubOpen}
              onClose={() => setIsExternalAgentHubOpen(false)}
              stackLevel={1}
            />
          </Suspense>
        </SectionErrorBoundary>
      ) : null}
      {isAppMemoryCenterOpen ? (
        <SectionErrorBoundary
          portalFallback
          resetKeys={[isAppMemoryCenterOpen]}
          onReset={resetLazyRetries}
          title="记忆中心暂时无法显示"
          description="记忆与画像加载出错，点击重新加载试一下。"
          secondaryActionLabel="关闭"
          onSecondaryAction={() => setIsAppMemoryCenterOpen(false)}
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            width: 360,
            maxWidth: 'calc(100dvw - 32px)',
            zIndex: 1300,
          }}
          onError={(error) => {
            console.error('[LifeManager] 记忆中心弹窗渲染异常：', error);
          }}
        >
          <Suspense fallback={null}>
            <AppMemoryCenterHost
              open={isAppMemoryCenterOpen}
              onClose={() => setIsAppMemoryCenterOpen(false)}
              onError={(msg) => void messageApi.error(msg)}
            />
          </Suspense>
        </SectionErrorBoundary>
      ) : null}
      {showGlobalAIFloat ? (
        <FloatButton
          className="lm-global-ai-float"
          data-testid="global-ai-float-button"
          aria-label="打开 AI 助手"
          icon={<FigmaIcon name="assistant" size={16} />}
          tooltip="打开 AI 助手"
          onClick={handleOpenGlobalAIDrawer}
          style={{ right: 14, bottom: 14, zIndex: 955, width: 36, height: 36 }}
        />
      ) : null}
      <Drawer
        title={null}
        aria-label={aiDrawerSourceUi.sourceLabel || 'AI 助手'}
        placement="right"
        size={AI_DRAWER_WIDTH}
        open={isAIDrawerOpen}
        onClose={handleCloseAIDrawer}
        closable={false}
        destroyOnHidden
        rootClassName={paperModalCompatClassNames.drawer}
        styles={{
          header: {
            display: 'none',
          },
          body: {
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            position: 'relative',
          },
        }}
      >
        <SectionErrorBoundary
          resetKeys={[isAIDrawerOpen, aiDrawerEntry?.requestId]}
          onReset={resetLazyRetries}
          title="AI 助手暂时无法显示"
          description="右侧 AI 对话加载时出了点问题，点击重新加载试一下。"
          style={{ margin: 16, width: 'calc(100% - 32px)' }}
          onError={(error) => {
            console.error('[LifeManager] AI 抽屉渲染异常：', error);
          }}
        >
          <Suspense fallback={pageLoadingFallback}>
            <AIAssistantPage
              surfaceMode="drawer"
              isSurfaceActive={isAIDrawerOpen}
              entryContext={aiDrawerEntry}
              drawerSourceLabel={aiDrawerSourceUi.sourceLabel || 'AI 助手'}
              isCompactDrawer={isCompactAIDrawer}
              onOpenFullWorkbench={() => {
                closeAIDrawer({ restoreFocus: false });
                handleNavigate('11');
              }}
              onOpenSettings={handleOpenAIDrawerSettings}
              onOpenAISettings={(presetId) => {
                closeAIDrawer({ restoreFocus: false });
                openUserOptions('ai', presetId);
              }}
              onOpenExternalAgentHub={() => {
                handleCloseAIDrawer();
                openExternalAgentHub();
              }}
              onReturnToSource={handleReturnFromAIAssistant}
              onNavigateToPage={(pageKey) => {
                closeAIDrawer({ restoreFocus: false });
                handleNavigate(pageKey);
              }}
            />
          </Suspense>
        </SectionErrorBoundary>
        <DSGhostButton
          size="sm"
          iconOnly
          data-testid="ai-drawer-close-button"
          aria-label="关闭 AI 助手"
          title="关闭 AI 助手"
          icon="close"
          onClick={handleCloseAIDrawer}
          style={{ position: 'absolute', top: 5, right: 10, zIndex: 28, width: 32, height: 32 }}
        />
      </Drawer>
      <FocusLockUnlockModal
        open={isFocusUnlockModalOpen}
        lockSnapshot={focusLockSnapshot}
        onClose={() => setIsFocusUnlockModalOpen(false)}
        onConfirmUnlock={handleConfirmShellFocusUnlock}
        zIndex={1500}
      />
      </>
  );
};

const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AntdApp>
        <div className="app-texture-overlay" />
        <AppInner />
        <SectionErrorBoundary
          fallback={null}
          onError={(error) => {
            console.error('[LifeManager] 全局滚动条渲染异常：', error);
          }}
        >
          <GlobalOverlayScrollbars />
        </SectionErrorBoundary>
      </AntdApp>
    </ThemeProvider>
  );
};

export default App;
