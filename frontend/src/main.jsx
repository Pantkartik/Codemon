import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/App.css'
import './design/tokens.css'
import './design/ui.css'
import { initTheme } from './ui/theme'

import App from './app/App'
import { ErrorBoundary } from './ui'

initTheme()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary label="Codemon">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
