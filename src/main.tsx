import { StrictMode, Suspense, lazy, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import dayjs from 'dayjs'
import customParseFormat from 'dayjs/plugin/customParseFormat'
import './index.css'
import { ErrorBoundary, ErrorFallbackView } from './components/ErrorBoundary';
import { toAppUserFriendlyError } from './shared/userFacingErrors';
import { markStartupTrace } from './services/startupTrace';
import { releaseBootSplash } from './startup/bootSplashBridge';
import { registerPendingStartupReadiness } from './startup/startupReadiness';

dayjs.extend(customParseFormat);

markStartupTrace('lm:renderer:entry-start');

// 阶段 1（H1 诊断兜底）：页面层 void 掉的 Promise（如回合收尾）若被拒绝，
// 此前完全静默——「改了数据但界面装作没发生」的窗口之一。这里至少留下可见日志，
// 不改变既有错误传播语义（各链路自身的 catch 仍优先）。
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  console.error(
    '[LifeManager] 未处理的 Promise 拒绝：',
    reason instanceof Error ? `${reason.message}\n${reason.stack ?? ''}` : reason,
  );
});

window.addEventListener('error', (event) => {
  const err = event.error;
  console.error(
    '[LifeManager] 未捕获的全局错误：',
    err instanceof Error
      ? `${err.message}\n${err.stack ?? ''}`
      : (event.message || err || '未知错误'),
  );
});

const NotesExportApp = lazy(() => import('./pages/Notes/NotesExportApp.tsx'))
const SummaryExportApp = lazy(() => import('./pages/SummaryExport/SummaryExportApp.tsx'))
const FocusFloatingWindowApp = lazy(() => import('./focus-floating/FocusFloatingWindowApp.tsx'))
const FocusLockOverlayApp = lazy(() => import('./focus-lock-overlay/FocusLockOverlayApp.tsx'))

const searchParams = new URLSearchParams(window.location.search);
const isNotesExportView = searchParams.get('notes-export') === '1';
const isSummaryExportView = searchParams.get('summary-export') === '1';
const isFocusFloatingView = searchParams.get('focusFloating') === '1';
const isFocusLockOverlayView = searchParams.get('focusLockOverlay') === '1';

if (isFocusFloatingView && !isNotesExportView && !isSummaryExportView) {
  document.documentElement.classList.add('focus-floating-window-html');
  document.body.classList.add('focus-floating-window-body');
}

const markRendererMounted = () => {
  const win = window as Window & { __lmMarkRendererMounted?: () => void };
  win.__lmMarkRendererMounted?.();
};

const root = createRoot(document.getElementById('root')!);
const renderRoot = (node: ReactNode, markMountedImmediately = false) => {
  if (markMountedImmediately) {
    markRendererMounted();
  }
  root.render(
    <StrictMode>
      {node}
    </StrictMode>,
  );
};

if (isNotesExportView) {
  renderRoot(
    <ErrorBoundary
      title="导出页面加载失败"
      description="准备导出内容时遇到问题，请关闭后重试。"
      retryLabel="重试导出"
      onError={(error) => {
        markRendererMounted();
        releaseBootSplash();
        window.notesExportInternal?.notifyError?.(
          toAppUserFriendlyError(error, '导出页面加载失败'),
        );
      }}
    >
      <Suspense fallback={<div style={{ padding: '48px 56px', color: '#6b7280' }}>正在准备导出…</div>}>
        <NotesExportApp />
      </Suspense>
    </ErrorBoundary>,
    true,
  );
} else if (isSummaryExportView) {
  renderRoot(
    <ErrorBoundary
      title="总结导出页面加载失败"
      description="准备总结图导出时遇到问题，请关闭后重试。"
      retryLabel="重试导出"
      onError={(error) => {
        markRendererMounted();
        releaseBootSplash();
        const win = window as Window & {
          summaryExportInternal?: {
            submitError?: (payload: {
              jobId: string;
              errorCode: string;
              errorMessage: string;
            }) => void;
          };
        };
        win.summaryExportInternal?.submitError?.({
          jobId: searchParams.get('jobId') || '',
          errorCode: 'RENDERER_CRASHED',
          errorMessage: toAppUserFriendlyError(error, '总结导出页面加载失败'),
        });
      }}
    >
      <Suspense fallback={<div style={{ padding: '48px 56px', color: '#6b7280' }}>正在准备总结图…</div>}>
        <SummaryExportApp />
      </Suspense>
    </ErrorBoundary>,
    true,
  );
} else if (isFocusLockOverlayView) {
  renderRoot(
    <ErrorBoundary
      variant="section"
      title="专注锁定遮罩暂时无法显示"
      description="遮罩层加载时遇到问题，可重试或直接关闭遮罩前往主界面紧急解锁。"
      retryLabel="重试"
      secondaryActionLabel="关闭遮罩并前往解锁"
      onSecondaryAction={() => {
        void Promise.resolve(window.electronAPI?.focusLockRevealMain?.({ openUnlockModal: true })).catch(() => undefined);
        void Promise.resolve(window.electronAPI?.focusLockDismissBlockedPrompt?.()).catch(() => undefined);
      }}
      onError={(error) => {
        markRendererMounted();
        releaseBootSplash();
        console.error('[LifeManager] 专注锁定遮罩渲染异常：', error);
      }}
    >
      <Suspense fallback={null}>
        <FocusLockOverlayApp />
      </Suspense>
    </ErrorBoundary>,
    true,
  );
} else if (isFocusFloatingView) {
  renderRoot(
    <ErrorBoundary
      variant="section"
      title="悬浮窗暂时无法显示"
      description="专注悬浮窗加载时遇到问题，请点重试恢复。"
      retryLabel="重试"
      onError={(error) => {
        markRendererMounted();
        releaseBootSplash();
        console.error('[LifeManager] 专注悬浮窗渲染异常：', error);
      }}
    >
      <Suspense fallback={null}>
        <FocusFloatingWindowApp />
      </Suspense>
    </ErrorBoundary>,
    true,
  );
} else {
  const releasePendingReadiness = registerPendingStartupReadiness();
  void import('./services/startupWarmup')
    .then(({ beginStartupWarmup }) => {
      beginStartupWarmup();
    })
    .catch((error) => {
      console.warn('[startup-warmup] module import failed', error);
    })
    .finally(() => {
      releasePendingReadiness();
    });

  markStartupTrace('lm:renderer:app-import-start');
  try {
    const { default: MainApp } = await import('./App.tsx');
    markStartupTrace('lm:renderer:app-import-ready');
    renderRoot(
      <ErrorBoundary
        title="应用界面暂时无法显示"
        description="界面遇到意外问题，可以点击重新加载，或刷新整个窗口。"
        retryLabel="重新加载"
        secondaryActionLabel="刷新窗口"
        onSecondaryAction={() => {
          window.location.reload();
        }}
        onError={(error) => {
          markRendererMounted();
          releaseBootSplash();
          console.error('[LifeManager] 应用界面渲染异常：', error);
        }}
      >
        <MainApp />
      </ErrorBoundary>,
    );
  } catch (error) {
    releaseBootSplash();
    console.error('[LifeManager] 主界面模块加载失败：', error);
    renderRoot(
      <ErrorFallbackView
        testId="lm-startup-import-error"
        title="应用启动失败"
        description="主界面文件未能正常加载，请点击重新加载重试。"
        retryLabel="重新加载"
        onRetry={() => {
          window.location.reload();
        }}
      />,
      true,
    );
  }
}
