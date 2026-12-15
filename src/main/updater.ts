// Auto-update: checks the release feed (see electron-builder.release.yml) at launch and
// every few hours, downloads in the background, then offers "Restart to update".
import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/types'

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

let state: UpdateState = { status: 'unsupported' }
let onChange: (state: UpdateState) => void = () => {}

export const getUpdateState = (): UpdateState => state

function set(next: UpdateState): void {
  state = next
  onChange(state)
}

/** Only release builds (with a publish config) contain app-update.yml. */
const isConfigured = (): boolean =>
  app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))

export function initUpdater(listener: (state: UpdateState) => void): void {
  onChange = listener
  if (!isConfigured()) return set({ status: 'unsupported' })

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => {
    // Don't hide a finished download behind "checking".
    if (state.status !== 'ready') set({ status: 'checking' })
  })
  autoUpdater.on('update-not-available', () => set({ status: 'up-to-date' }))
  autoUpdater.on('update-available', (info) =>
    set({ status: 'downloading', version: info.version, percent: 0 })
  )
  autoUpdater.on('download-progress', (progress) =>
    set({
      status: 'downloading',
      version: state.status === 'downloading' ? state.version : undefined,
      percent: Math.round(progress.percent)
    })
  )
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version }))
  autoUpdater.on('error', (err) => {
    console.error('Update check failed:', err)
    if (state.status !== 'ready') set({ status: 'error', message: describeError(err) })
  })

  checkForUpdates()
  setInterval(checkForUpdates, CHECK_EVERY_MS)
}

/**
 * A short, readable reason. electron-updater's own messages can include the whole HTTP
 * response (e.g. an HTML error page), which is useless in the UI.
 */
export function describeError(err: unknown): string {
  const e = err as { statusCode?: unknown; code?: unknown; message?: unknown }
  const status = typeof e?.statusCode === 'number' ? e.statusCode : undefined
  const code = typeof e?.code === 'string' ? e.code : ''
  const message = typeof e?.message === 'string' ? e.message : String(err)

  if (status !== undefined) {
    return status >= 500 || status === 401 || status === 403 || status === 404
      ? `the update server isn't available right now (HTTP ${status}).`
      : `the update server answered HTTP ${status}.`
  }
  if (
    /^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH)$/.test(code) ||
    /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK_CHANGED|CONNECTION_|TIMED_OUT)/.test(
      message
    )
  ) {
    return 'no connection to the update server.'
  }
  if (/sha512 checksum mismatch|signature|code sign/i.test(message)) {
    return "the downloaded update couldn't be verified."
  }
  const firstLine = message.split('\n')[0].trim()
  return firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine
}

export function checkForUpdates(): void {
  if (!isConfigured() || state.status === 'downloading' || state.status === 'ready') return
  autoUpdater.checkForUpdates().catch(() => {
    // Reported through the 'error' event.
  })
}

/** Quits and installs the downloaded update. `beforeQuit` lets the app allow its windows to close. */
export function installUpdate(beforeQuit: () => void): void {
  if (state.status !== 'ready') return
  beforeQuit()
  autoUpdater.quitAndInstall()
}
