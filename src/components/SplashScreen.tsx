import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Typography } from 'antd';
import { CORE_SPIRIT } from '../shared/coreSpirit';
import { APP_BRAND_NAME } from '../shared/brand';
import { markStartupTrace } from '../services/startupTrace';
import { releaseBootSplash } from '../startup/bootSplashBridge';
import { getStartupReadiness } from '../startup/startupReadiness';
import { isImeComposingEvent } from '../utils/interactionGuards';
import QingzhuLogoMotion from './motion/QingzhuLogoMotion';
import './SplashScreen.css';

const { Title, Text } = Typography;

interface SplashScreenProps {
  onFinish: () => void;
}

const MIN_SPLASH_MS = 400;
const MAX_SPLASH_MS = 2500;
const EXIT_MS = 240;
const SKIP_EXIT_MS = 150;

const markRendererMounted = (): void => {
  if (typeof window === 'undefined') return;
  const win = window as Window & { __lmMarkRendererMounted?: () => void };
  win.__lmMarkRendererMounted?.();
};

const SplashScreen: React.FC<SplashScreenProps> = ({ onFinish }) => {
  const [isExiting, setIsExiting] = useState(false);
  const [exitMode, setExitMode] = useState<'normal' | 'skip'>('normal');
  const [isSkipWaitingReadiness, setIsSkipWaitingReadiness] = useState(false);
  const onFinishRef = useRef(onFinish);
  const triggerSkipRef = useRef<() => void>(() => undefined);
  const prefersReducedMotion =
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    releaseBootSplash();
    markRendererMounted();
    markStartupTrace('lm:renderer:splash-full-visible');

    let exitTimer: number | undefined;
    let minReached = false;
    let readinessSettled = false;
    let skipRequested = false;
    let finished = false;

    const beginExit = (skipped = false) => {
      if (finished || exitTimer !== undefined) return;
      const exitDelay = prefersReducedMotion
        ? 0
        : (skipped ? SKIP_EXIT_MS : EXIT_MS);

      markStartupTrace('lm:renderer:splash-exit-start');
      setExitMode(skipped ? 'skip' : 'normal');
      setIsExiting(true);
      exitTimer = window.setTimeout(() => {
        if (finished) return;
        finished = true;
        markStartupTrace('lm:renderer:splash-exit-end');
        onFinishRef.current();
      }, exitDelay);
    };

    const requestSkip = () => {
      if (finished || exitTimer !== undefined || skipRequested) return;
      skipRequested = true;
      if (readinessSettled) {
        beginExit(true);
      } else {
        setIsSkipWaitingReadiness(true);
      }
    };

    triggerSkipRef.current = requestSkip;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape'
        || finished
        || exitTimer !== undefined
        || event.repeat
        || event.defaultPrevented
        || isImeComposingEvent(event)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      requestSkip();
    };

    window.addEventListener('keydown', handleKeyDown, true);

    const minTimer = window.setTimeout(() => {
      minReached = true;
      if (readinessSettled) {
        beginExit(skipRequested);
      }
    }, MIN_SPLASH_MS);

    const maxTimer = window.setTimeout(() => {
      beginExit(skipRequested);
    }, MAX_SPLASH_MS);

    void Promise.resolve(getStartupReadiness()).then(() => {
      readinessSettled = true;
      if (skipRequested) {
        beginExit(true);
      } else if (minReached) {
        beginExit(false);
      }
    }, () => {
      readinessSettled = true;
      if (skipRequested) {
        beginExit(true);
      } else if (minReached) {
        beginExit(false);
      }
    });

    return () => {
      finished = true;
      triggerSkipRef.current = () => undefined;
      window.removeEventListener('keydown', handleKeyDown, true);
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
      if (exitTimer !== undefined) {
        window.clearTimeout(exitTimer);
      }
    };
  }, [prefersReducedMotion]);

  const handleRequestSkip = () => {
    triggerSkipRef.current();
  };

  const exitClassName = isExiting
    ? (exitMode === 'skip' ? ' lm-splash-screen--skip-exiting' : ' lm-splash-screen--exiting')
    : '';

  const splashNode = (
    <div
      role="dialog"
      aria-modal={!isExiting || undefined}
      aria-hidden={isExiting || undefined}
      aria-label={`${APP_BRAND_NAME} 启动画面`}
      data-testid="lm-splash-screen"
      className={`lm-splash-screen${exitClassName}`}
      onClick={handleRequestSkip}
    >
      <div className="lm-splash-screen__logo-stage">
        <QingzhuLogoMotion
          size={144}
          variant="splash"
          decorative
          showShadow
          elevated
          svgClassName="lm-splash-screen__logo-svg"
        />
      </div>

      <div className="lm-splash-screen__text-group">
        <div className="lm-splash-screen__text-item lm-splash-screen__text-item--brand">
          <Text
            style={{
              display: 'inline-block',
              marginBottom: 12,
              fontSize: 26,
              fontWeight: 700,
              color: 'var(--lm-paper-text)',
              letterSpacing: '0.12em',
            }}
          >
            {APP_BRAND_NAME}
          </Text>
        </div>

        <div className="lm-splash-screen__text-item lm-splash-screen__text-item--spirit">
          <Title
            level={2}
            style={{
              color: 'var(--lm-paper-text)',
              fontFamily: '"Noto Serif SC", "Songti SC", serif',
              fontWeight: 700,
              marginBottom: 8,
              fontSize: 'clamp(20px, 4vw, 32px)',
              maxWidth: '100%',
              textShadow: '0 2px 10px var(--lm-paper-ink-soft)',
            }}
          >
            “{CORE_SPIRIT}”
          </Title>
        </div>
      </div>

      <button
        type="button"
        data-testid="lm-splash-skip-button"
        aria-label="跳过启动动画"
        aria-busy={isSkipWaitingReadiness || undefined}
        disabled={isExiting || isSkipWaitingReadiness}
        className="lm-splash-screen__skip-btn"
        onClick={(event) => {
          event.stopPropagation();
          handleRequestSkip();
        }}
      >
        <span>{isSkipWaitingReadiness ? '正在进入' : '跳过'}</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M4 3.5L9.5 8L4 12.5M11.5 3.5V12.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(splashNode, document.body);
  }

  return splashNode;
};

export default SplashScreen;
