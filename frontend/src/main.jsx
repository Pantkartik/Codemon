import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/App.css'
import './design/tokens.css'
import './design/ui.css'
import { initTheme } from './ui/theme'

import App from './app/App'

initTheme()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
