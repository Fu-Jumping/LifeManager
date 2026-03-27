import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const MainApp = lazy(() => import('./App.tsx'))
const NotesExportApp = lazy(() => import('./pages/Notes/NotesExportApp.tsx'))

const isNotesExportView = new URLSearchParams(window.location.search).get('notes-export') === '1';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isNotesExportView ? (
      <Suspense fallback={<div style={{ padding: '48px 56px', color: '#6b7280' }}>Preparing export…</div>}>
        <NotesExportApp />
      </Suspense>
    ) : (
      <Suspense fallback={null}>
        <MainApp />
      </Suspense>
    )}
  </StrictMode>
)
