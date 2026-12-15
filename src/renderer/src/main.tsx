import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

/** Uses the system accent color, with black or white text on it, whichever reads better. */
function applyAccent(color: string | null): void {
  const style = document.documentElement.style
  if (!color) {
    style.removeProperty('--accent')
    style.removeProperty('--on-accent')
    return
  }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
  style.setProperty('--accent', color)
  style.setProperty('--on-accent', 0.299 * r + 0.587 * g + 0.114 * b > 0.65 ? '#000' : '#fff')
}
applyAccent(window.api.accentColor)
window.api.onAccentColor(applyAccent)

// The menu bar popover is a separate window. Import its UI lazily so it never loads
// the audio engine, which lives only in the main window.
const isPopover = window.location.hash === '#popover'
const { default: View } = isPopover ? await import('./Popover') : await import('./App')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <View />
  </StrictMode>
)
