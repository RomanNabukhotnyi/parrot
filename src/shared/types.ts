export interface Sound {
  id: string
  name: string
  /** File name inside the app's sounds directory. */
  file: string
  /** 0..1 */
  volume: number
  /** Electron accelerator, e.g. "CommandOrControl+Shift+1". */
  hotkey: string | null
  color: string | null
  /** Part of the file to play, in seconds (the file itself is never modified). null = from the start. */
  trim: { start: number; end: number } | null
  /** Length of the whole file in seconds, once the audio engine has decoded it. */
  duration: number | null
}

/** Longest a sound may play. Longer files play only their trimmed (or first) 10 seconds. */
export const MAX_SOUND_SECONDS = 10

/** Seconds a sound plays (its trimmed part, at most MAX_SOUND_SECONDS), if its length is known. */
export function playLength(sound: Pick<Sound, 'trim' | 'duration'>): number | null {
  if (sound.duration === null) return null
  const { start, end } = playRange(sound.trim, sound.duration)
  return end - start
}

/** The part of a sound that actually plays, given the decoded file's duration. */
export function playRange(trim: Sound['trim'], duration: number): { start: number; end: number } {
  const start = Math.min(Math.max(trim?.start ?? 0, 0), duration)
  const end = Math.min(duration, trim?.end ?? duration, start + MAX_SOUND_SECONDS)
  return { start, end }
}

export interface Settings {
  /**
   * Master switch (menu bar). Off = as if Parrot weren't running: no hotkeys or sounds,
   * the real mic is restored and Parrot Microphone is removed.
   */
  enabled: boolean
  /** Device that receives sounds + mic, usually a virtual cable. "default" = system default. */
  outputDeviceId: string
  /** Play sounds on a second device so you hear them yourself. */
  monitorEnabled: boolean
  monitorDeviceId: string
  /** 0..1 */
  masterVolume: number
  /** 0..1 */
  monitorVolume: number
  /** Mix your real microphone into the output device. */
  micEnabled: boolean
  micDeviceId: string
  /** 0..1 */
  micVolume: number
  stopHotkey: string | null
  /** macOS: make Parrot Microphone the system default input while Parrot runs. */
  useAsSystemMic: boolean
  /** A new sound stops the ones playing. ⇧ (click or hotkey) layers it on top instead. */
  oneAtATime: boolean
}

export interface Library {
  sounds: Sound[]
  settings: Settings
  /** Hotkeys that are saved but could not be registered (used by another app). */
  failedHotkeys: string[]
}

export type SoundPatch = Partial<Pick<Sound, 'name' | 'volume' | 'hotkey' | 'color' | 'trim'>>

/** Sent to the window that owns the audio engine (from hotkeys, the tray, or the popover). */
/** `layer`: play on top of what is playing, even with "one at a time" on. */
export type PlayerCommand = { type: 'toggle'; id: string; layer?: boolean } | { type: 'stop-all' }

/** Published by the audio window so the menu bar popover can mirror it. */
export interface PlayerState {
  voices: { id: string; duration: number; /** seconds played when sent */ elapsed: number }[]
  systemMic: SystemMicStatus | null
  /** Date.now() when published, to correct `elapsed` on arrival. */
  sentAt: number
}

/** Name of the virtual microphone device created by Parrot's macOS driver. */
export const PARROT_MIC_NAME = 'Parrot Microphone'

/** Core Audio UID of the Parrot Microphone device (see driver/src/ParrotMicrophone.cpp). */
export const PARROT_MIC_UID = 'com.nabukhotnyi.parrot.microphone'

export interface AudioDevice {
  uid: string
  name: string
}

export interface SystemMicStatus {
  /** Parrot Microphone exists and the helper can switch the default input. */
  available: boolean
  /** Parrot Microphone is currently the system default input. */
  active: boolean
  /** The user's real microphone: the one Parrot replaced, or the current default. */
  realInput: AudioDevice | null
}

export interface DriverStatus {
  /** Only macOS has a bundled driver. */
  supported: boolean
  /** Version installed in /Library/Audio/Plug-Ins/HAL, if any. */
  installedVersion: string | null
  /** Version shipped with this build of Parrot (null in dev until `pnpm build:driver`). */
  bundledVersion: string | null
}

export const SUPPORTED_EXTENSIONS = [
  'mp3',
  'wav',
  'ogg',
  'oga',
  'opus',
  'flac',
  'm4a',
  'aac',
  'webm'
]

export type UpdateState =
  | { status: 'unsupported' } // dev or non-release build
  | { status: 'checking' | 'up-to-date' }
  | { status: 'downloading'; version?: string; percent: number }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string }

/** API exposed to the renderer as `window.api` by the preload script. */
export interface ParrotApi {
  platform: string
  getLibrary(): Promise<Library>
  /** Without paths, shows a file picker. */
  importSounds(paths?: string[]): Promise<Library>
  updateSound(id: string, patch: SoundPatch): Promise<Library>
  /** Copy of a sound sharing its audio file, with `patch` applied. Returns the copy's id. */
  duplicateSound(id: string, patch: SoundPatch): Promise<{ library: Library; id: string }>
  removeSound(id: string): Promise<Library>
  /** Saves file lengths measured by the audio engine (seconds, by sound id). */
  setSoundDurations(durations: Record<string, number>): Promise<Library>
  reorderSounds(ids: string[]): Promise<Library>
  readSound(id: string): Promise<Uint8Array>
  updateSettings(patch: Partial<Settings>): Promise<Library>
  requestMicAccess(): Promise<boolean>
  pathForFile(file: File): string
  getDriverStatus(): Promise<DriverStatus>
  /** Asks for an admin password. Resolves with the unchanged status if the user cancels. */
  installDriver(): Promise<DriverStatus>
  uninstallDriver(): Promise<DriverStatus>
  /** Ask the driver to show Parrot Microphone again (it only exists while Parrot runs). */
  claimDevice(): Promise<boolean>
  /** Make sure macOS isn't sending all sound into Parrot Microphone. */
  guardDefaultOutput(): Promise<void>
  /** Switch the system default input to Parrot Microphone, or back to the real mic. */
  setSystemMic(enabled: boolean): Promise<SystemMicStatus>
  /** Commands for the audio engine. Returns an unsubscribe function. */
  onCommand(callback: (command: PlayerCommand) => void): () => void
  sendCommand(command: PlayerCommand): void
  /** Called by the main window whenever playback or mic state changes. */
  publishPlayerState(state: PlayerState): void
  getPlayerState(): Promise<PlayerState>
  onPlayerState(callback: (state: PlayerState) => void): () => void
  /** IDs of sounds just added (from any window or the tray). Returns an unsubscribe function. */
  onSoundsImported(callback: (ids: string[]) => void): () => void
  /** Library changes made from any window. */
  onLibrary(callback: (library: Library) => void): () => void
  /** A sound to show in Parrot Settings (e.g. "Edit…" in the popover). Returns an unsubscribe function. */
  onSelectSound(callback: (id: string) => void): () => void
  /** Opens Parrot Settings, optionally with a sound selected for editing. */
  openSettings(soundId?: string): void
  /** Native right-click menu for a sound in the popover. */
  showSoundMenu(id: string): void
  hidePopover(): void
  /**
   * Asks for the popover window to be this tall (it is clamped to fit the screen).
   * Resolves to the tallest the popover may be.
   */
  resizePopover(height: number): Promise<number>
  /** Opens the popover's "…" menu (Settings, updates, Quit) at this point in the window. */
  showPopoverMenu(x: number, y: number): void
  quit(): void
  appVersion: string
  /** System accent color ("#rrggbb") at startup, or null to use Parrot's blue. */
  accentColor: string | null
  /** Accent color changes. Returns an unsubscribe function. */
  onAccentColor(callback: (color: string | null) => void): () => void
  getUpdateState(): Promise<UpdateState>
  onUpdateState(callback: (state: UpdateState) => void): () => void
  checkForUpdates(): void
  /** Quit and install a downloaded update. */
  installUpdate(): void
  getOpenAtLogin(): Promise<boolean>
  setOpenAtLogin(enabled: boolean): Promise<boolean>
}
