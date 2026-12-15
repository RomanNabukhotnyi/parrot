import { BrowserWindow } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'

export const preloadPath = (): string => join(__dirname, '../preload/index.js')

/** Loads the renderer; `view` selects the UI (e.g. "popover") via the URL hash. */
export function loadRenderer(win: BrowserWindow, view?: string): void {
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'] + (view ? `#${view}` : ''))
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), view ? { hash: view } : undefined)
  }
}

/** External https links open in the browser; nothing navigates the app itself. */
export function lockNavigation(win: BrowserWindow, openExternal: (url: string) => void): void {
  win.webContents.setWindowOpenHandler((details) => {
    if (details.url.startsWith('https://')) openExternal(details.url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
}
