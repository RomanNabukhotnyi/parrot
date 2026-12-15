import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  shell,
  systemPreferences
} from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import * as driver from './driver'
import * as library from './library'
import { restoreSync, setSystemMic } from './systemMic'
import {
  createTray,
  getPopover,
  hidePopover,
  resizePopover,
  isPopover,
  updateTray,
  withPopoverKeptOpen,
  showPopoverMenu,
  menuIcon
} from './tray'
import { checkForUpdates, getUpdateState, initUpdater, installUpdate } from './updater'
import { loadRenderer, lockNavigation, preloadPath } from './windows'
import {
  SUPPORTED_EXTENSIONS,
  type Library,
  type PlayerCommand,
  type PlayerState,
  type Settings,
  type SoundPatch
} from '../shared/types'

const isMac = process.platform === 'darwin'

// Parrot is a menu bar app: the popover (tray.ts) is where sounds are played. This window
// is "Parrot Settings" (sound library, audio setup, general options). It also hosts the
// audio engine, so it is only ever hidden, never destroyed, until the app quits.
let mainWindow: BrowserWindow | null = null
let quitting = false
let playerState: PlayerState = { voices: [], systemMic: null, sentAt: 0 }

function createMainWindow(showOnReady: boolean): void {
  mainWindow = new BrowserWindow({
    width: 860,
    height: 580,
    minWidth: 740,
    minHeight: 480,
    show: false,
    title: 'Parrot Settings',
    fullscreenable: false,
    autoHideMenuBar: true,
    // macOS: no title bar, and a translucent sidebar like System Settings. The window
    // buttons sit in the sidebar, centered in the 52px header row (see App.tsx).
    ...(isMac
      ? {
          titleBarStyle: 'hidden' as const,
          trafficLightPosition: { x: 18, y: 18 },
          vibrancy: 'sidebar' as const,
          backgroundColor: '#00000000'
        }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#171717' : '#f5f5f5' }),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: preloadPath(),
      sandbox: true,
      // Keep audio and hotkeys responsive while the window is hidden.
      backgroundThrottling: false
    }
  })

  if (showOnReady) mainWindow.once('ready-to-show', () => showMainWindow())

  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })
  mainWindow.on('closed', () => (mainWindow = null))

  lockNavigation(mainWindow, (url) => shell.openExternal(url))
  loadRenderer(mainWindow)
}

/** Opens Parrot Settings, optionally with a sound selected for editing. */
function showMainWindow(soundId?: string): void {
  hidePopover()
  if (soundId) mainWindow?.webContents.send('sounds:select', soundId)
  if (!mainWindow) return createMainWindow(true)
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (isMac && mainWindow.isVisible()) {
    // Bring the window to the current desktop instead of switching to the one it is on.
    mainWindow.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true })
    mainWindow.show()
    mainWindow.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
  }
  mainWindow.show()
  // A menu bar app is never the active app on its own: bring it forward with the window.
  if (isMac) app.focus({ steal: true })
  mainWindow.focus()
}

/** The system accent color as "#rrggbb", or null where there is none (Linux). */
function accentColor(): string | null {
  if (process.platform === 'linux') return null
  try {
    const color = systemPreferences.getAccentColor()
    return /^[0-9a-f]{6}/i.test(color) ? `#${color.slice(0, 6)}` : null
  } catch {
    return null
  }
}

/** Follow accent color changes (System Settings → Appearance) while Parrot runs. */
function watchAccentColor(): void {
  const send = (): void => {
    const color = accentColor()
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('theme:accent', color)
  }
  if (isMac)
    systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', send)
  else systemPreferences.on('accent-color-changed', send)
  nativeTheme.on('updated', send)
}

const isEnabled = (): boolean => library.snapshot().settings.enabled

const sendCommand = (command: PlayerCommand): void => {
  // While Parrot is off nothing may play (stopping is always allowed).
  if (command.type === 'toggle' && !isEnabled()) return
  mainWindow?.webContents.send('player:command', command)
}

/** Applies the master switch: pause or resume everything that affects other apps. */
async function applyEnabled(enabled: boolean): Promise<void> {
  updateTray()
  if (enabled) {
    await driver.claimDevice()
  } else {
    sendCommand({ type: 'stop-all' })
    // Restore the real mic first, so macOS doesn't pick its own fallback when the device goes.
    await setSystemMic(false)
    await driver.releaseDevice()
  }
}

async function setEnabled(enabled: boolean): Promise<void> {
  if (enabled === isEnabled()) return
  broadcastLibrary(await library.updateSettings({ enabled }))
  await applyEnabled(enabled)
}

function broadcastLibrary(lib: Library): Library {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('library', lib)
  return lib
}

/**
 * Imports audio files (asking for them if `paths` is omitted) from the window, the menu bar
 * popover or the tray icon, and tells the main window which sounds are new so it can help
 * trim long ones.
 */
async function importSounds(paths?: string[]): Promise<Library> {
  if (!paths) {
    const options: Electron.OpenDialogOptions = {
      title: 'Add sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: SUPPORTED_EXTENSIONS }]
    }
    let result: Electron.OpenDialogReturnValue
    if (mainWindow?.isVisible()) {
      result = await dialog.showOpenDialog(mainWindow, options)
    } else {
      // From the menu bar: Parrot may be in the background, so bring the dialog to the front.
      app.focus({ steal: true })
      result = await dialog.showOpenDialog(options)
    }
    if (result.canceled) return library.snapshot()
    paths = result.filePaths
  }
  const before = new Set(library.snapshot().sounds.map((s) => s.id))
  const lib = broadcastLibrary(await library.importFiles(paths))
  const added = lib.sounds.filter((s) => !before.has(s.id)).map((s) => s.id)
  if (added.length) mainWindow?.webContents.send('sounds:imported', added)
  return lib
}

function registerIpc(): void {
  ipcMain.handle('library:get', () => library.snapshot())
  ipcMain.handle('sounds:import', (e, paths?: string[]) =>
    // From the menu bar popover: keep it open while the file picker is showing.
    isPopover(e.sender) ? withPopoverKeptOpen(() => importSounds(paths)) : importSounds(paths)
  )
  ipcMain.handle('sounds:update', async (_e, id: string, patch: SoundPatch) =>
    broadcastLibrary(await library.updateSound(id, patch))
  )
  ipcMain.handle('sounds:duplicate', async (_e, id: string, patch: SoundPatch) => {
    const result = await library.duplicateSound(id, patch)
    broadcastLibrary(result.library)
    return result
  })
  ipcMain.handle('sounds:remove', async (_e, id: string) =>
    broadcastLibrary(await library.removeSound(id))
  )
  ipcMain.handle('sounds:durations', async (_e, durations: Record<string, number>) =>
    broadcastLibrary(await library.setDurations(durations))
  )
  ipcMain.handle('sounds:reorder', async (_e, ids: string[]) =>
    broadcastLibrary(await library.reorderSounds(ids))
  )
  ipcMain.handle('sounds:read', (_e, id: string) => library.readSound(id))
  ipcMain.handle('settings:update', async (_e, patch: Partial<Settings>) => {
    const wasEnabled = isEnabled()
    const lib = broadcastLibrary(await library.updateSettings(patch))
    if (lib.settings.enabled !== wasEnabled) await applyEnabled(lib.settings.enabled)
    return lib
  })

  ipcMain.handle('driver:status', () => driver.status())
  // Installing restarts the system audio service, so reload the window afterwards
  // to give the renderer fresh audio contexts and the new device list.
  const reloadSoon = (): void => {
    setTimeout(() => mainWindow?.webContents.reload(), 1500)
  }
  ipcMain.handle('driver:install', async () => {
    const result = await driver.install()
    if (result.changed) {
      if (isEnabled()) await driver.claimDeviceWhenReady()
      reloadSoon()
    }
    return result.status
  })
  // The renderer asks again if the device vanished, e.g. after coreaudiod restarted.
  let lastClaim = 0
  ipcMain.handle('driver:claim', () => {
    if (!isEnabled() || Date.now() - lastClaim < 3000) return false
    lastClaim = Date.now()
    return driver.claimDevice()
  })
  ipcMain.handle('driver:uninstall', async () => {
    await setSystemMic(false)
    const result = await driver.uninstall()
    if (result.changed) reloadSoon()
    return result.status
  })
  ipcMain.handle('audio:guard-output', () => driver.guardDefaultOutput())
  ipcMain.handle('systemMic:set', (_e, enabled: boolean) => setSystemMic(enabled === true))
  ipcMain.handle('mic:request', async () => {
    if (!isMac) return true
    return systemPreferences.askForMediaAccess('microphone')
  })

  // Popover <-> audio engine (main window).
  ipcMain.on('player:command', (_e, command: PlayerCommand) => sendCommand(command))
  ipcMain.on('player:state', (_e, state: PlayerState) => {
    playerState = state
    getPopover()?.webContents.send('player:state', state)
  })
  ipcMain.handle('player:get-state', () => playerState)

  ipcMain.on('app:version', (e) => (e.returnValue = app.getVersion()))
  ipcMain.on('theme:accent', (e) => (e.returnValue = accentColor()))
  ipcMain.handle('update:get', () => getUpdateState())
  ipcMain.on('update:check', () => checkForUpdates())
  ipcMain.on('update:install', () => installUpdate(() => (quitting = true)))
  ipcMain.on('app:settings', (_e, soundId?: string) =>
    showMainWindow(typeof soundId === 'string' ? soundId : undefined)
  )
  // Right-click on a sound in the popover.
  ipcMain.on('sound:menu', (e, id: string) => {
    const sound = library.snapshot().sounds.find((s) => s.id === id)
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!sound || !win) return
    const playing = playerState.voices.some((v) => v.id === id)
    Menu.buildFromTemplate([
      {
        label: playing ? 'Stop' : 'Play',
        icon: menuIcon(playing ? 'stop' : 'play'),
        enabled: playing || isEnabled(),
        click: () => sendCommand({ type: 'toggle', id })
      },
      { type: 'separator' },
      { label: 'Edit…', icon: menuIcon('pencil'), click: () => showMainWindow(id) },
      {
        label: 'Duplicate',
        icon: menuIcon('plus.square.on.square'),
        click: async () => broadcastLibrary((await library.duplicateSound(id, {})).library)
      }
    ]).popup({ window: win })
  })
  ipcMain.on('popover:hide', hidePopover)
  ipcMain.handle('popover:resize', (_e, height: number) => resizePopover(height))
  ipcMain.on('popover:menu', (_e, x: number, y: number) => showPopoverMenu(x, y))
  ipcMain.on('app:quit', () => app.quit())
  ipcMain.handle('login:get', () => app.getLoginItemSettings().openAtLogin)
  ipcMain.handle('login:set', (_e, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: enabled === true })
    return app.getLoginItemSettings().openAtLogin
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  // Opening Parrot again (Finder, Start menu) while it runs in the background shows it.
  app.on('second-instance', () => showMainWindow())

  app.whenReady().then(async () => {
    electronApp.setAppUserModelId('com.nabukhotnyi.parrot')
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

    // Released builds get a minimal menu instead of Electron's default one, which
    // includes Reload and Developer Tools. (Development keeps the default.)
    // A menu bar app shows no menu bar, but its key equivalents still work in Parrot's
    // windows: ⌘, for Settings, ⌘W to close, and copy/paste in text fields.
    if (app.isPackaged) {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          ...(isMac
            ? [
                {
                  label: app.name,
                  submenu: [
                    { role: 'about' as const },
                    { type: 'separator' as const },
                    { label: 'Settings…', accelerator: 'Cmd+,', click: () => showMainWindow() },
                    { type: 'separator' as const },
                    { role: 'quit' as const }
                  ]
                }
              ]
            : []),
          { role: 'fileMenu' },
          { role: 'editMenu' },
          { role: 'windowMenu' }
        ])
      )
    }

    library.onHotkey(sendCommand)
    await library.load()
    // Make Parrot Microphone appear for as long as this process runs (unless turned off).
    if (isEnabled()) await driver.claimDevice()
    await driver.guardDefaultOutput()
    registerIpc()
    watchAccentColor()

    // Menu bar only, never in the Dock (release builds also set LSUIElement, so the icon
    // doesn't flash at launch). Settings open by themselves on first launch, to set up.
    if (isMac) app.dock?.hide()
    createMainWindow(is.dev || library.isFirstRun())
    createTray({
      openSettings: () => showMainWindow(),
      stopAll: () => sendCommand({ type: 'stop-all' }),
      quit: () => app.quit(),
      isEnabled,
      setEnabled: (enabled) => void setEnabled(enabled),
      installUpdate: () => installUpdate(() => (quitting = true)),
      addSounds: (paths) => void importSounds(paths)
    })

    initUpdater((state) => {
      updateTray()
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('update:state', state)
    })

    // Opening Parrot again from Finder or Spotlight.
    app.on('activate', () => showMainWindow())
  })
}

app.on('before-quit', () => (quitting = true))
app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  // Never leave the system mic pointing at Parrot Microphone once Parrot is gone,
  // then remove the device so it isn't listed while Parrot isn't running.
  restoreSync()
  driver.releaseDeviceSync()
})
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    restoreSync()
    driver.releaseDeviceSync()
    app.exit(0)
  })
}
// Keep running in the menu bar / tray when windows are closed.
app.on('window-all-closed', () => {})
