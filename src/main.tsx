import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const MainApp = lazy(() => import('./App.tsx'))
const NotesExportApp = lazy(() => import('./pages/Notes/NotesExportApp.tsx'))
const FocusFloatingWindowApp = lazy(() => import('./focus-floating/FocusFloatingWindowApp.tsx'))

const searchParams = new URLSearchParams(window.location.search);
const isNotesExportView = searchParams.get('notes-export') === '1';
const isFocusFloatingView = searchParams.get('focusFloating') === '1';

if (isFocusFloatingView && !isNotesExportView) {
  document.documentElement.classList.add('focus-floating-window-html');
  document.body.classList.add('focus-floating-window-body');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isNotesExportView ? (
      <Suspense fallback={<div style={{ padding: '48px 56px', color: '#6b7280' }}>正在准备导出…</div>}>
        <NotesExportApp />
      </Suspense>
    ) : isFocusFloatingView ? (
      <Suspense fallback={null}>
        <FocusFloatingWindowApp />
      </Suspense>
    ) : (
      <Suspense fallback={null}>
        <MainApp />
      </Suspense>
    )}
  </StrictMode>
)
