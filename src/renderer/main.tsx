import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { installTauriBridge } from './tauri-bridge'
import { App } from './App'
import './index.css'

installTauriBridge()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
