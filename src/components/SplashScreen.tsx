import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Space, Typography } from 'antd';
import { CORE_SPIRIT } from '../shared/coreSpirit';
import { APP_BRAND_NAME } from '../shared/brand';
import { markStartupTrace } from '../services/startupTrace';
import { releaseBootSplash } from '../startup/bootSplashBridge';
import { getStartupReadiness } from '../startup/startupReadiness';
import { isImeComposingEvent } from '../utils/interactionGuards';
import './SplashScreen.css';

const appIconUrl = './logo-128.webp';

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

  const rootStrokeColor = 'color-mix(in srgb, #96571E 65%, var(--lm-paper-text, #1B1C1A))';
  const trunkStrokeColor = 'color-mix(in srgb, #B56E2A 68%, var(--lm-paper-text, #1B1C1A))';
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
      <div className="lm-splash-screen__tree-stage">
        <svg
          aria-hidden="true"
          focusable="false"
          width="200"
          height="200"
          viewBox="0 0 200 200"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="lm-splash-screen__tree-svg"
        >
          <path
            d="M85 180 C95 185 105 185 115 180"
            stroke={rootStrokeColor}
            strokeWidth="4"
            strokeLinecap="round"
            className="lm-splash-screen__stroke lm-splash-screen__stroke--root"
          />

          <path
            d="M100 180 V100"
            stroke={trunkStrokeColor}
            strokeWidth="8"
            strokeLinecap="round"
            className="lm-splash-screen__stroke lm-splash-screen__stroke--trunk"
          />

          <path
            d="M100 140 L75 115"
            stroke={trunkStrokeColor}
            strokeWidth="6"
            strokeLinecap="round"
            className="lm-splash-screen__stroke lm-splash-screen__stroke--branch-left"
          />

          <path
            d="M100 115 L125 90"
            stroke={trunkStrokeColor}
            strokeWidth="6"
            strokeLinecap="round"
            className="lm-splash-screen__stroke lm-splash-screen__stroke--branch-right"
          />

          <g className="lm-splash-screen__leaf-float" style={{ transformOrigin: '100px 80px' }}>
            <circle
              cx="100"
              cy="80"
              r="40"
              fill="var(--lm-paper-accent)"
              className="lm-splash-screen__leaf lm-splash-screen__leaf--1"
            />
          </g>

          <g className="lm-splash-screen__leaf-float" style={{ transformOrigin: '70px 90px' }}>
            <circle
              cx="70"
              cy="90"
              r="30"
              fill="var(--lm-paper-accent-hover)"
              className="lm-splash-screen__leaf lm-splash-screen__leaf--2"
            />
          </g>

          <g className="lm-splash-screen__leaf-float" style={{ transformOrigin: '130px 90px' }}>
            <circle
              cx="130"
              cy="90"
              r="30"
              fill="var(--lm-paper-accent-hover)"
              className="lm-splash-screen__leaf lm-splash-screen__leaf--3"
            />
          </g>

          <g className="lm-splash-screen__leaf-float" style={{ transformOrigin: '100px 50px' }}>
            <circle
              cx="100"
              cy="50"
              r="35"
              fill="var(--lm-paper-accent-hover)"
              className="lm-splash-screen__leaf lm-splash-screen__leaf--4"
            />
          </g>
        </svg>
      </div>

      <div className="lm-splash-screen__text-group">
        <div className="lm-splash-screen__text-item lm-splash-screen__text-item--brand">
          <Space size={12} align="center" style={{ marginBottom: 16 }}>
            <img
              src={appIconUrl}
              width={48}
              height={48}
              style={{ borderRadius: 12, boxShadow: 'var(--lm-paper-shadow-card)' }}
              alt=""
            />
            <Text style={{ fontSize: 24, fontWeight: 600, color: 'var(--lm-paper-text)', letterSpacing: '1px' }}>
              {APP_BRAND_NAME}
            </Text>
          </Space>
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
