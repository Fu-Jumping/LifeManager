import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import NotesExportApp from './pages/Notes/NotesExportApp.tsx'

const isNotesExportView = new URLSearchParams(window.location.search).get('notes-export') === '1';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isNotesExportView ? <NotesExportApp /> : <App />}
  </StrictMode>
)
