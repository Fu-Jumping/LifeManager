/** @jsxImportSource react */
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './style.css'
import './direction-system.css'
import './meter.css'
import './routes.css'
import './records.css'
import './forms.css'
import './focus.css'
import './health.css'
import './assistant.css'
import './poster.css'

import './study/study.css'
import './study/ambient.css'

import './study/navigation.css'
import './study/overview.css'
import './study/sections.css'
import './study/preferences.css'
import './study/connections.css'

createRoot(document.getElementById('root')).render(<App />)
