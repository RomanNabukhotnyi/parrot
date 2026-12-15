// Menu bar (macOS) / system tray (Windows, Linux) icon with a popover of sounds,
// so Parrot can live in the background like a menu bar utility.
import { BrowserWindow, Menu, Tray, nativeImage, nativeTheme, screen, shell } from 'electron'
import trayIconPath from '../../resources/trayTemplate.png?asset'
import trayDisabledIconPath from '../../resources/trayDisabledTemplate.png?asset'
import appIconPath from '../../resources/icon.png?asset'
import { checkForUpdates, getUpdateState } from './updater'
import { loadRenderer, lockNavigation, preloadPath } from './windows'

const SIZE = { width: 360, height: 540 }
/** The popover's height follows its content (see resizePopover), within these limits. */
const MIN_HEIGHT = 240
const MAX_HEIGHT = 640
const isMac = process.platform === 'darwin'

let tray: Tray | null = null
let popover: BrowserWindow | null = null
let hiddenAt = 0
/** Set while a dialog opened from the popover is showing; the popover then stays open. */
let keepOpen = false

export interface TrayActions {
  openSettings(): void
  stopAll(): void
  quit(): void
  isEnabled(): boolean
  setEnabled(enabled: boolean): void
  installUpdate(): void
  /** Without paths, asks for files. */
  addSounds(paths?: string[]): void
}

let actions: TrayActions | null = null

export const getPopover = (): BrowserWindow | null => popover

function createPopover(): BrowserWindow {
  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    ...(isMac
      ? {
          // A non-activating panel: it takes keyboard focus without activating Parrot,
          // so macOS doesn't jump to the desktop (Space) where the main window lives.
          type: 'panel',
          vibrancy: 'popover',
          visualEffectState: 'active',
          backgroundColor: '#00000000'
        }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#171717' : '#f5f5f5' }),
    webPreferences: { preload: preloadPath(), sandbox: true }
  })
  win.setAlwaysOnTop(true, 'pop-up-menu')
  // Show above full-screen apps too; the Dock icon is managed separately.
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  win.on('blur', () => {
    if (!keepOpen && !win.webContents.isDevToolsOpened()) hidePopover()
  })
  lockNavigation(win, (url) => shell.openExternal(url))
  loadRenderer(win, 'popover')
  return win
}

function position(win: BrowserWindow): void {
  const bounds = tray!.getBounds()
  // Some Linux trays report no bounds; fall back to the cursor.
  const anchor =
    bounds.width > 0
      ? { x: bounds.x + bounds.width / 2, y: bounds.y, bottom: bounds.y + bounds.height }
      : { ...screen.getCursorScreenPoint(), bottom: screen.getCursorScreenPoint().y }
  const area = screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y }).workArea
  const [width, height] = win.getSize()
  const below = anchor.y < area.y + area.height / 2 // menu bar / top panel vs. bottom taskbar
  const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(v, max))
  win.setPosition(
    Math.round(clamp(anchor.x - width / 2, area.x + 8, area.x + area.width - width - 8)),
    Math.round(
      clamp(
        below ? anchor.bottom + 6 : anchor.y - height - 6,
        area.y,
        area.y + area.height - height
      )
    ),
    false
  )
}

/** Whether this IPC sender is the popover. */
export const isPopover = (contents: Electron.WebContents): boolean =>
  !!popover && contents === popover.webContents

/**
 * Keeps the popover open (but below other windows) while `task` shows a dialog, e.g. the
 * file picker for "Add sounds…", then brings it back to the front.
 */
export async function withPopoverKeptOpen<T>(task: () => Promise<T>): Promise<T> {
  if (!popover?.isVisible()) return task()
  keepOpen = true
  popover.setAlwaysOnTop(false)
  try {
    return await task()
  } finally {
    keepOpen = false
    if (popover && !popover.isDestroyed()) {
      popover.setAlwaysOnTop(true, 'pop-up-menu')
      popover.show()
      popover.focus()
    }
  }
}

function showPopover(): void {
  if (!tray || !popover) return
  position(popover)
  popover.show()
  popover.focus()
}

/** Fits the popover to the height its content asks for, keeping it on screen. */
/** Resizes the popover (within limits) and returns the tallest it may be on this screen. */
export function resizePopover(height: number): number {
  if (!popover || !tray || !Number.isFinite(height)) return MAX_HEIGHT
  const area = screen.getDisplayMatching(popover.getBounds()).workArea
  const tallest = Math.min(MAX_HEIGHT, area.height - 16)
  const next = Math.round(Math.max(MIN_HEIGHT, Math.min(height, tallest)))
  const [width, current] = popover.getSize()
  if (next !== current) {
    popover.setSize(width, next, false)
    position(popover)
  }
  return tallest
}

export function hidePopover(): void {
  if (popover?.isVisible()) {
    popover.hide()
    hiddenAt = Date.now()
  }
}

function togglePopover(): void {
  if (popover?.isVisible()) return hidePopover()
  // Clicking the icon while open first blurs (and hides) the popover; don't reopen it.
  if (Date.now() - hiddenAt < 250) return
  showPopover()
}

/** An SF Symbol for a menu item (macOS only; other systems show menus without icons). */
export function menuIcon(symbol: string): Electron.NativeImage | undefined {
  return isMac ? nativeImage.createMenuSymbol(symbol) : undefined
}

function updateMenuItems(): Electron.MenuItemConstructorOptions[] {
  const update = getUpdateState()
  switch (update.status) {
    case 'unsupported':
      return []
    case 'ready':
      return [
        {
          label: `Restart to Update to ${update.version}`,
          icon: menuIcon('arrow.clockwise'),
          click: actions!.installUpdate
        },
        { type: 'separator' }
      ]
    case 'downloading':
      return [
        {
          label: `Downloading Update… ${update.percent}%`,
          icon: menuIcon('arrow.down.circle'),
          enabled: false
        },
        { type: 'separator' }
      ]
    default:
      return [
        {
          label: update.status === 'checking' ? 'Checking for Updates…' : 'Check for Updates…',
          icon: menuIcon('arrow.triangle.2.circlepath'),
          enabled: update.status !== 'checking',
          click: checkForUpdates
        },
        { type: 'separator' }
      ]
  }
}

function buildMenu(): Menu {
  const enabled = actions!.isEnabled()
  return Menu.buildFromTemplate([
    // A plain item rather than a checkbox: macOS puts the checkmark in the icon column,
    // where it doesn't line up with the other items' icons.
    {
      label: enabled ? 'Turn Parrot Off' : 'Turn Parrot On',
      icon: menuIcon(enabled ? 'mic.slash' : 'mic'),
      click: () => actions!.setEnabled(!enabled)
    },
    { type: 'separator' },
    { label: 'Show Sounds', icon: menuIcon('square.grid.2x2'), click: showPopover },
    { label: 'Add Sounds…', icon: menuIcon('plus'), click: () => actions!.addSounds() },
    { label: 'Settings…', icon: menuIcon('gearshape'), click: actions!.openSettings },
    { label: 'Stop All Sounds', icon: menuIcon('stop'), click: actions!.stopAll, enabled },
    { type: 'separator' },
    ...updateMenuItems(),
    { label: 'Quit Parrot', icon: menuIcon('power'), click: actions!.quit }
  ])
}

/** The popover's "…" menu: things you need now and then, kept out of the way. */
export function showPopoverMenu(x: number, y: number): void {
  if (!popover || !actions) return
  Menu.buildFromTemplate([
    {
      label: 'Settings…',
      icon: menuIcon('gearshape'),
      accelerator: 'CommandOrControl+,',
      click: actions.openSettings
    },
    { type: 'separator' },
    ...updateMenuItems(),
    {
      label: 'Quit Parrot',
      icon: menuIcon('power'),
      accelerator: 'CommandOrControl+Q',
      click: actions.quit
    }
  ]).popup({ window: popover, x: Math.round(x), y: Math.round(y) })
}

function trayImage(enabled: boolean): Electron.NativeImage {
  if (!isMac) {
    // Windows/Linux: the app icon, faded while off.
    const image = nativeImage.createFromPath(appIconPath).resize({ width: 16, height: 16 })
    if (enabled) return image
    const bitmap = image.toBitmap()
    for (let i = 3; i < bitmap.length; i += 4) bitmap[i] = Math.round(bitmap[i] * 0.4)
    return nativeImage.createFromBitmap(bitmap, image.getSize())
  }
  const image = nativeImage.createFromPath(enabled ? trayIconPath : trayDisabledIconPath)
  image.setTemplateImage(true)
  return image
}

/** Updates the icon, tooltip and menu after Parrot was turned on or off. */
export function updateTray(): void {
  if (!tray || !actions) return
  const enabled = actions.isEnabled()
  tray.setImage(trayImage(enabled))
  tray.setToolTip(enabled ? 'Parrot' : 'Parrot (off)')
  if (process.platform === 'linux') tray.setContextMenu(buildMenu())
}

export function createTray(trayActions: TrayActions): void {
  actions = trayActions
  tray = new Tray(trayImage(actions.isEnabled()))
  popover = createPopover()

  if (process.platform !== 'linux') {
    tray.on('click', togglePopover)
    // Built on every click so the "Enabled" checkmark is current.
    tray.on('right-click', () => tray?.popUpContextMenu(buildMenu()))
  }
  // macOS: drop audio files on the menu bar icon to add them (unsupported files are skipped).
  tray.on('drop-files', (_e, files) => actions?.addSounds(files))
  updateTray()
}
