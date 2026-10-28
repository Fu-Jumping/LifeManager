import { StrictMode, Suspense, lazy, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { markStartupTrace } from './services/startupTrace';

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

const NotesExportApp = lazy(() => import('./pages/Notes/NotesExportApp.tsx'))
const FocusFloatingWindowApp = lazy(() => import('./focus-floating/FocusFloatingWindowApp.tsx'))

const searchParams = new URLSearchParams(window.location.search);
const isNotesExportView = searchParams.get('notes-export') === '1';
const isFocusFloatingView = searchParams.get('focusFloating') === '1';

if (isFocusFloatingView && !isNotesExportView) {
  document.documentElement.classList.add('focus-floating-window-html');
  document.body.classList.add('focus-floating-window-body');
}

const root = createRoot(document.getElementById('root')!);
const renderRoot = (node: ReactNode) => {
  root.render(
    <StrictMode>
      {node}
    </StrictMode>,
  );
};

if (isNotesExportView) {
  renderRoot(
      <Suspense fallback={<div style={{ padding: '48px 56px', color: '#6b7280' }}>正在准备导出…</div>}>
        <NotesExportApp />
      </Suspense>,
  );
} else if (isFocusFloatingView) {
  renderRoot(
      <Suspense fallback={null}>
        <FocusFloatingWindowApp />
      </Suspense>,
  );
} else {
  void import('./services/startupWarmup').then(({ beginStartupWarmup }) => {
    beginStartupWarmup();
  });

  markStartupTrace('lm:renderer:app-import-start');
  const { default: MainApp } = await import('./App.tsx');
  markStartupTrace('lm:renderer:app-import-ready');
  renderRoot(<MainApp />);
}
