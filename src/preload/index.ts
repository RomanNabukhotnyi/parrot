import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Library, ParrotApi, PlayerCommand, PlayerState, UpdateState } from '../shared/types'

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_: unknown, value: T): void => callback(value)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: ParrotApi = {
  platform: process.platform,
  getLibrary: () => ipcRenderer.invoke('library:get'),
  importSounds: (paths) => ipcRenderer.invoke('sounds:import', paths),
  updateSound: (id, patch) => ipcRenderer.invoke('sounds:update', id, patch),
  duplicateSound: (id, patch) => ipcRenderer.invoke('sounds:duplicate', id, patch),
  removeSound: (id) => ipcRenderer.invoke('sounds:remove', id),
  setSoundDurations: (durations) => ipcRenderer.invoke('sounds:durations', durations),
  reorderSounds: (ids) => ipcRenderer.invoke('sounds:reorder', ids),
  readSound: (id) => ipcRenderer.invoke('sounds:read', id),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  requestMicAccess: () => ipcRenderer.invoke('mic:request'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  getDriverStatus: () => ipcRenderer.invoke('driver:status'),
  installDriver: () => ipcRenderer.invoke('driver:install'),
  uninstallDriver: () => ipcRenderer.invoke('driver:uninstall'),
  claimDevice: () => ipcRenderer.invoke('driver:claim'),
  guardDefaultOutput: () => ipcRenderer.invoke('audio:guard-output'),
  setSystemMic: (enabled) => ipcRenderer.invoke('systemMic:set', enabled),
  onCommand: (callback) => subscribe<PlayerCommand>('player:command', callback),
  sendCommand: (command) => ipcRenderer.send('player:command', command),
  publishPlayerState: (state) => ipcRenderer.send('player:state', state),
  getPlayerState: () => ipcRenderer.invoke('player:get-state'),
  onPlayerState: (callback) => subscribe<PlayerState>('player:state', callback),
  onSoundsImported: (callback) => subscribe<string[]>('sounds:imported', callback),
  onLibrary: (callback) => subscribe<Library>('library', callback),
  onSelectSound: (callback) => subscribe<string>('sounds:select', callback),
  openSettings: (soundId) => ipcRenderer.send('app:settings', soundId),
  showSoundMenu: (id) => ipcRenderer.send('sound:menu', id),
  hidePopover: () => ipcRenderer.send('popover:hide'),
  resizePopover: (height) => ipcRenderer.invoke('popover:resize', height),
  showPopoverMenu: (x, y) => ipcRenderer.send('popover:menu', x, y),
  quit: () => ipcRenderer.send('app:quit'),
  appVersion: ipcRenderer.sendSync('app:version'),
  accentColor: ipcRenderer.sendSync('theme:accent'),
  onAccentColor: (callback) => subscribe<string | null>('theme:accent', callback),
  getUpdateState: () => ipcRenderer.invoke('update:get'),
  onUpdateState: (callback) => subscribe<UpdateState>('update:state', callback),
  checkForUpdates: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  getOpenAtLogin: () => ipcRenderer.invoke('login:get'),
  setOpenAtLogin: (enabled) => ipcRenderer.invoke('login:set', enabled)
}

contextBridge.exposeInMainWorld('api', api)
