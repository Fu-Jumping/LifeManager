import React, { useEffect, useRef, useState } from 'react';
import { Space, Typography } from 'antd';
import { motion, type Variants } from 'framer-motion';
import { useCoreSpirit } from '../hooks/useAphorism';
import appIconUrl from '../assets/logo.ico';
import { markStartupTrace } from '../services/startupTrace';
import { releaseBootSplash } from '../startup/bootSplashBridge';
import { getStartupReadiness } from '../startup/startupReadiness';

const { Title, Text } = Typography;

interface SplashScreenProps {
  onFinish: () => void;
}

const containerVariants: Variants = {
  hidden: { opacity: 1 },
  exit: {
    opacity: 0,
    scale: 1.05,
    filter: 'blur(4px)',
    transition: { duration: 1.2, ease: 'easeInOut' },
  },
  skipExit: {
    opacity: 0,
    scale: 1.01,
    transition: { duration: 0.25, ease: 'easeOut' },
  },
};

const treeContainerVariants: Variants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.3,
      delayChildren: 0.2,
    },
  },
};

const drawVariants: Variants = {
  hidden: { pathLength: 0, opacity: 0 },
  visible: {
    pathLength: 1,
    opacity: 1,
    transition: { duration: 2, ease: [0.25, 0.1, 0.25, 1] },
  },
};

const leafVariants: Variants = {
  hidden: { scale: 0, opacity: 0 },
  visible: {
    scale: 1,
    opacity: 1,
    transition: { type: 'spring', stiffness: 80, damping: 14, mass: 1 },
  },
};

const floatVariants: Variants = {
  hidden: {},
  visible: {
    y: [0, -4, 0],
    transition: {
      y: {
        duration: 4,
        repeat: Infinity,
        ease: 'easeInOut',
        delay: 2.5,
      },
    },
  },
};

const textContainerVariants: Variants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.4,
      delayChildren: 2,
    },
  },
};

const textItemVariants: Variants = {
  hidden: { opacity: 0, y: 20, filter: 'blur(4px)' },
  visible: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 1.2, ease: [0.21, 0.47, 0.32, 0.98] },
  },
};

const MIN_SPLASH_MS = 4500;
const MAX_SPLASH_MS = 8000;
const EXIT_MS = 1200;
const SKIP_EXIT_MS = 250;

const SplashScreen: React.FC<SplashScreenProps> = ({ onFinish }) => {
  const coreSpirit = useCoreSpirit();
  const [isExiting, setIsExiting] = useState(false);
  const [exitMode, setExitMode] = useState<'normal' | 'skip'>('normal');
  const [isSkipWaitingReadiness, setIsSkipWaitingReadiness] = useState(false);
  const [isSkipHovered, setIsSkipHovered] = useState(false);
  const [isSkipFocused, setIsSkipFocused] = useState(false);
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
      if (event.key !== 'Escape') return;
      event.preventDefault();
      requestSkip();
    };

    window.addEventListener('keydown', handleKeyDown);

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
      window.removeEventListener('keydown', handleKeyDown);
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

  const rootVariants: Variants = prefersReducedMotion
    ? {
        hidden: { opacity: 1 },
        exit: { opacity: 0, transition: { duration: 0.01 } },
        skipExit: { opacity: 0, transition: { duration: 0.01 } },
      }
    : containerVariants;
  const resolvedTreeContainerVariants: Variants = prefersReducedMotion
    ? { hidden: {}, visible: {} }
    : treeContainerVariants;
  const resolvedDrawVariants: Variants = prefersReducedMotion
    ? { hidden: { pathLength: 1, opacity: 1 }, visible: { pathLength: 1, opacity: 1 } }
    : drawVariants;
  const resolvedLeafVariants: Variants = prefersReducedMotion
    ? { hidden: { scale: 1, opacity: 1 }, visible: { scale: 1, opacity: 1 } }
    : leafVariants;
  const resolvedFloatVariants: Variants = prefersReducedMotion
    ? { hidden: {}, visible: {} }
    : floatVariants;
  const resolvedTextContainerVariants: Variants = prefersReducedMotion
    ? { hidden: {}, visible: {} }
    : textContainerVariants;
  const resolvedTextItemVariants: Variants = prefersReducedMotion
    ? { hidden: { opacity: 1, y: 0 }, visible: { opacity: 1, y: 0 } }
    : textItemVariants;

  const rootStrokeColor = 'color-mix(in srgb, #96571E 65%, var(--lm-paper-text, #1B1C1A))';
  const trunkStrokeColor = 'color-mix(in srgb, #B56E2A 68%, var(--lm-paper-text, #1B1C1A))';

  return (
    <motion.div
      data-testid="lm-splash-screen"
      variants={rootVariants}
      initial={prefersReducedMotion ? false : 'hidden'}
      animate={isExiting ? (exitMode === 'skip' ? 'skipExit' : 'exit') : 'hidden'}
      onClick={handleRequestSkip}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'linear-gradient(135deg, var(--lm-paper-bg) 0%, var(--lm-paper-surface-subtle) 100%)',
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: isExiting ? 'none' : 'auto',
        cursor: isExiting ? 'default' : 'pointer',
        willChange: 'opacity, transform, filter',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: 300,
          height: 300,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: -40,
        }}
      >
        <motion.svg
          width="200"
          height="200"
          viewBox="0 0 200 200"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          variants={resolvedTreeContainerVariants}
          initial={prefersReducedMotion ? false : 'hidden'}
          animate="visible"
          style={{ willChange: 'transform' }}
        >
          <motion.path
            d="M85 180 C95 185 105 185 115 180"
            stroke={rootStrokeColor}
            strokeWidth="4"
            strokeLinecap="round"
            variants={resolvedDrawVariants}
            style={{ willChange: 'stroke-dashoffset' }}
          />

          <motion.path
            d="M100 180 V100"
            stroke={trunkStrokeColor}
            strokeWidth="8"
            strokeLinecap="round"
            variants={resolvedDrawVariants}
            style={{ willChange: 'stroke-dashoffset' }}
          />

          <motion.path
            d="M100 140 L75 115"
            stroke={trunkStrokeColor}
            strokeWidth="6"
            strokeLinecap="round"
            variants={resolvedDrawVariants}
            style={{ willChange: 'stroke-dashoffset' }}
          />

          <motion.path
            d="M100 115 L125 90"
            stroke={trunkStrokeColor}
            strokeWidth="6"
            strokeLinecap="round"
            variants={resolvedDrawVariants}
            style={{ willChange: 'stroke-dashoffset' }}
          />

          <motion.g variants={resolvedFloatVariants} style={{ transformOrigin: '100px 80px' }}>
            <motion.circle
              cx="100"
              cy="80"
              r="40"
              fill="var(--lm-paper-accent)"
              variants={resolvedLeafVariants}
              style={{ transformOrigin: '100px 80px', willChange: 'transform, opacity' }}
            />
          </motion.g>

          <motion.g variants={resolvedFloatVariants} style={{ transformOrigin: '70px 90px' }}>
            <motion.circle
              cx="70"
              cy="90"
              r="30"
              fill="var(--lm-paper-accent-hover)"
              variants={resolvedLeafVariants}
              style={{ transformOrigin: '70px 90px', willChange: 'transform, opacity' }}
            />
          </motion.g>

          <motion.g variants={resolvedFloatVariants} style={{ transformOrigin: '130px 90px' }}>
            <motion.circle
              cx="130"
              cy="90"
              r="30"
              fill="var(--lm-paper-accent-hover)"
              variants={resolvedLeafVariants}
              style={{ transformOrigin: '130px 90px', willChange: 'transform, opacity' }}
            />
          </motion.g>

          <motion.g variants={resolvedFloatVariants} style={{ transformOrigin: '100px 50px' }}>
            <motion.circle
              cx="100"
              cy="50"
              r="35"
              fill="var(--lm-paper-accent-hover)"
              variants={resolvedLeafVariants}
              style={{ transformOrigin: '100px 50px', willChange: 'transform, opacity' }}
            />
          </motion.g>
        </motion.svg>
      </div>

      <motion.div
        variants={resolvedTextContainerVariants}
        initial={prefersReducedMotion ? false : 'hidden'}
        animate="visible"
        style={{
          marginTop: 0,
          textAlign: 'center',
          width: '100%',
          padding: '0 40px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <motion.div variants={resolvedTextItemVariants} style={{ willChange: 'transform, opacity, filter' }}>
          <Space size={12} align="center" style={{ marginBottom: 16 }}>
            <img
              src={appIconUrl}
              width={48}
              height={48}
              style={{ borderRadius: 12, boxShadow: 'var(--lm-paper-shadow-card)' }}
              alt="Logo"
            />
            <Text style={{ fontSize: 24, fontWeight: 600, color: 'var(--lm-paper-text)', letterSpacing: '1px' }}>
              LifeManager
            </Text>
          </Space>
        </motion.div>

        <motion.div
          variants={resolvedTextItemVariants}
          style={{ width: '100%', display: 'flex', justifyContent: 'center', willChange: 'transform, opacity, filter' }}
        >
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
            “{coreSpirit}”
          </Title>
        </motion.div>
      </motion.div>

      <button
        type="button"
        data-testid="lm-splash-skip-button"
        aria-label="跳过启动动画"
        aria-busy={isSkipWaitingReadiness || undefined}
        disabled={isExiting || isSkipWaitingReadiness}
        onClick={(event) => {
          event.stopPropagation();
          handleRequestSkip();
        }}
        onMouseEnter={() => setIsSkipHovered(true)}
        onMouseLeave={() => setIsSkipHovered(false)}
        onFocus={() => setIsSkipFocused(true)}
        onBlur={() => setIsSkipFocused(false)}
        style={{
          position: 'absolute',
          right: 28,
          bottom: 24,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          height: 32,
          padding: '0 12px',
          borderRadius: 999,
          border: '1px solid var(--lm-paper-line-strong, rgba(27, 28, 26, 0.18))',
          backgroundColor: isSkipHovered
            ? 'var(--lm-paper-surface-hover, #F1EDE7)'
            : 'var(--lm-paper-surface, #FFFFFF)',
          color: 'var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.70))',
          fontSize: 13,
          fontWeight: 500,
          cursor: isExiting || isSkipWaitingReadiness ? 'default' : 'pointer',
          outline: isSkipFocused ? '2px solid var(--lm-paper-accent, #2A8851)' : 'none',
          outlineOffset: isSkipFocused ? 2 : 0,
          boxShadow: 'var(--lm-paper-shadow-card, 0 1px 2px rgba(43, 37, 30, 0.04))',
          transition: 'background-color 140ms ease, border-color 140ms ease',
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
    </motion.div>
  );
};

export default SplashScreen;
