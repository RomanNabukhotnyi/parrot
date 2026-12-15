import { app, globalShortcut } from 'electron'
import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import { basename, extname, join } from 'path'
import {
  MAX_SOUND_SECONDS,
  SUPPORTED_EXTENSIONS,
  type Library,
  type PlayerCommand,
  type Settings,
  type Sound,
  type SoundPatch
} from '../shared/types'

const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  outputDeviceId: 'default',
  monitorEnabled: true,
  monitorDeviceId: 'default',
  masterVolume: 1,
  monitorVolume: 0.6,
  micEnabled: false,
  micDeviceId: 'default',
  micVolume: 1,
  stopHotkey: null,
  useAsSystemMic: true,
  oneAtATime: true
}

interface Stored {
  sounds: Sound[]
  settings: Settings
}

const dataDir = (): string => app.getPath('userData')
const soundsDir = (): string => join(dataDir(), 'sounds')
const libraryFile = (): string => join(dataDir(), 'library.json')

let state: Stored = { sounds: [], settings: { ...DEFAULT_SETTINGS } }
let failedHotkeys: string[] = []
let writeQueue: Promise<void> = Promise.resolve()
let hotkeyHandler: (command: PlayerCommand) => void = () => {}
let firstRun = false

/** True if there was no library file yet, i.e. Parrot is launched for the first time. */
export const isFirstRun = (): boolean => firstRun

export function onHotkey(handler: typeof hotkeyHandler): void {
  hotkeyHandler = handler
}

export function snapshot(): Library {
  return { sounds: state.sounds, settings: state.settings, failedHotkeys }
}

export async function load(): Promise<void> {
  await fs.mkdir(soundsDir(), { recursive: true })
  try {
    const raw = JSON.parse(await fs.readFile(libraryFile(), 'utf8')) as Partial<Stored>
    state = {
      // Older libraries have no `trim` or `duration`.
      sounds: Array.isArray(raw.sounds)
        ? raw.sounds.map((s) => ({ ...s, trim: s.trim ?? null, duration: s.duration ?? null }))
        : [],
      settings: { ...DEFAULT_SETTINGS, ...raw.settings }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      firstRun = true
    } else {
      console.error('Could not read library, starting fresh:', err)
    }
  }
  registerHotkeys()
}

function persist(): Promise<void> {
  const json = JSON.stringify(state, null, 2)
  writeQueue = writeQueue.then(async () => {
    const tmp = libraryFile() + '.tmp'
    await fs.writeFile(tmp, json)
    await fs.rename(tmp, libraryFile())
  })
  return writeQueue
}

function registerHotkeys(): void {
  globalShortcut.unregisterAll()
  failedHotkeys = []
  if (!state.settings.enabled) return
  const bind = (accelerator: string, fn: () => void): void => {
    let ok: boolean
    try {
      ok = globalShortcut.register(accelerator, fn)
    } catch {
      ok = false
    }
    if (!ok) failedHotkeys.push(accelerator)
  }
  for (const sound of state.sounds) {
    if (sound.hotkey) bind(sound.hotkey, () => hotkeyHandler({ type: 'toggle', id: sound.id }))
  }
  if (state.settings.stopHotkey) {
    bind(state.settings.stopHotkey, () => hotkeyHandler({ type: 'stop-all' }))
  }
  // With "one at a time", each hotkey plus ⇧ layers its sound on top. Best effort: skipped
  // when that combination is another hotkey or taken by another app.
  if (state.settings.oneAtATime) {
    const taken = new Set([...state.sounds.map((s) => s.hotkey), state.settings.stopHotkey])
    for (const sound of state.sounds) {
      const layered = sound.hotkey && withShift(sound.hotkey)
      if (!layered || taken.has(layered)) continue
      try {
        globalShortcut.register(layered, () =>
          hotkeyHandler({ type: 'toggle', id: sound.id, layer: true })
        )
      } catch {
        // ignore: the plain hotkey still works
      }
    }
  }
}

/** "CommandOrControl+1" → "CommandOrControl+Shift+1"; null if it already uses Shift. */
function withShift(accelerator: string): string | null {
  const parts = accelerator.split('+')
  if (parts.some((p) => p.toLowerCase() === 'shift')) return null
  return [...parts.slice(0, -1), 'Shift', parts[parts.length - 1]].join('+')
}

function hotkeyOwner(accelerator: string): string | null {
  const sound = state.sounds.find((s) => s.hotkey === accelerator)
  if (sound) return `"${sound.name}"`
  if (state.settings.stopHotkey === accelerator) return '"Stop all"'
  return null
}

/** Applies `mutate`, re-registers hotkeys and rolls back if `accelerator` could not be bound. */
async function withHotkey(
  accelerator: string | null | undefined,
  mutate: () => void
): Promise<void> {
  const before = structuredClone(state)
  mutate()
  registerHotkeys()
  if (accelerator && failedHotkeys.includes(accelerator)) {
    state = before
    registerHotkeys()
    throw new Error(`${accelerator} is already used by another app or the system.`)
  }
  await persist()
}

const round = (seconds: number): number => Math.round(seconds * 1000) / 1000

function validTrim(trim: Sound['trim']): Sound['trim'] {
  if (trim === null) return null
  const { start, end } = trim
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new Error('Invalid trim range.')
  }
  // Small tolerance for floating-point drift from dragging.
  if (end - start > MAX_SOUND_SECONDS + 0.01) {
    throw new Error(`Sounds can be at most ${MAX_SOUND_SECONDS} seconds long.`)
  }
  return { start: round(start), end: round(end) }
}

function findSound(id: string): Sound {
  const sound = state.sounds.find((s) => s.id === id)
  if (!sound) throw new Error('Sound not found.')
  return sound
}

function isSupported(path: string): boolean {
  return SUPPORTED_EXTENSIONS.includes(extname(path).slice(1).toLowerCase())
}

export async function importFiles(paths: string[]): Promise<Library> {
  for (const path of paths.filter(isSupported)) {
    const id = randomUUID()
    const file = id + extname(path).toLowerCase()
    await fs.copyFile(path, join(soundsDir(), file))
    state.sounds.push({
      id,
      name: basename(path, extname(path)),
      file,
      volume: 1,
      hotkey: null,
      color: null,
      trim: null,
      duration: null
    })
  }
  await persist()
  return snapshot()
}

/** Validated copy of everything in `patch` except the hotkey. */
function cleanPatch(patch: SoundPatch): Omit<SoundPatch, 'hotkey'> {
  const clean: SoundPatch = {}
  if (typeof patch.name === 'string' && patch.name.trim()) clean.name = patch.name.trim()
  if (typeof patch.volume === 'number') clean.volume = Math.min(1, Math.max(0, patch.volume))
  if (patch.color !== undefined) clean.color = patch.color
  if (patch.trim !== undefined) clean.trim = validTrim(patch.trim)
  return clean
}

export async function updateSound(id: string, patch: SoundPatch): Promise<Library> {
  const sound = findSound(id)
  const clean: SoundPatch = cleanPatch(patch)
  if (patch.hotkey !== undefined && patch.hotkey !== sound.hotkey) {
    const owner = patch.hotkey && hotkeyOwner(patch.hotkey)
    if (owner) throw new Error(`${patch.hotkey} is already assigned to ${owner}.`)
    clean.hotkey = patch.hotkey
  }
  await withHotkey(clean.hotkey, () => Object.assign(sound, clean))
  return snapshot()
}

/**
 * Forks a sound: a new sound placed right after it that shares the same audio file,
 * with `patch` applied (e.g. a different trim). Hotkeys must be unique, so the copy has none.
 */
export async function duplicateSound(
  id: string,
  patch: SoundPatch
): Promise<{ library: Library; id: string }> {
  const original = findSound(id)
  const copy: Sound = {
    ...original,
    name: `${original.name} copy`,
    ...cleanPatch(patch),
    id: randomUUID(),
    hotkey: null
  }
  state.sounds.splice(state.sounds.indexOf(original) + 1, 0, copy)
  await persist()
  return { library: snapshot(), id: copy.id }
}

/** Records file lengths (copies share a file, so they get the same length). */
export async function setDurations(durations: Record<string, number>): Promise<Library> {
  const byFile = new Map<string, number>()
  for (const [id, seconds] of Object.entries(durations)) {
    const sound = state.sounds.find((s) => s.id === id)
    if (sound && Number.isFinite(seconds) && seconds > 0) byFile.set(sound.file, seconds)
  }
  let changed = false
  for (const sound of state.sounds) {
    const seconds = byFile.get(sound.file)
    if (seconds !== undefined && sound.duration !== seconds) {
      sound.duration = seconds
      changed = true
    }
  }
  if (changed) await persist()
  return snapshot()
}

export async function removeSound(id: string): Promise<Library> {
  const sound = findSound(id)
  state.sounds = state.sounds.filter((s) => s.id !== id)
  registerHotkeys()
  await persist()
  // Duplicates share the file; delete it only when the last sound using it is gone.
  if (!state.sounds.some((s) => s.file === sound.file)) {
    await fs.rm(join(soundsDir(), sound.file), { force: true })
  }
  return snapshot()
}

export async function reorderSounds(ids: string[]): Promise<Library> {
  const byId = new Map(state.sounds.map((s) => [s.id, s]))
  const ordered = ids.map((id) => byId.get(id)).filter((s): s is Sound => !!s)
  const rest = state.sounds.filter((s) => !ids.includes(s.id))
  state.sounds = [...ordered, ...rest]
  await persist()
  return snapshot()
}

export async function readSound(id: string): Promise<Buffer> {
  return fs.readFile(join(soundsDir(), findSound(id).file))
}

export async function updateSettings(patch: Partial<Settings>): Promise<Library> {
  const clean: Partial<Settings> = {}
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (key in patch && typeof patch[key] === typeof DEFAULT_SETTINGS[key]) {
      ;(clean as Record<string, unknown>)[key] = patch[key]
    }
  }
  if ('stopHotkey' in patch && patch.stopHotkey !== state.settings.stopHotkey) {
    const owner = patch.stopHotkey && hotkeyOwner(patch.stopHotkey)
    if (owner) throw new Error(`${patch.stopHotkey} is already assigned to ${owner}.`)
    clean.stopHotkey = patch.stopHotkey ?? null
  }
  // Re-registers hotkeys too, which picks up "one at a time" (the ⇧ layering hotkeys).
  await withHotkey(clean.stopHotkey, () => Object.assign(state.settings, clean))
  return snapshot()
}
