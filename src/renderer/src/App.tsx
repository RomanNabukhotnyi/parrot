import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type {
  DriverStatus,
  Library,
  Settings,
  SoundPatch,
  SystemMicStatus
} from '../../shared/types'
import { MAX_SOUND_SECONDS, SUPPORTED_EXTENSIONS } from '../../shared/types'
import { engine } from './lib/audioEngine'
import { formatAccelerator } from './lib/accelerator'
import { errorMessage } from './lib/errors'
import { useUpdateState } from './lib/useUpdateState'
import { findParrotMicOutput, isParrotMic, resolveMicDevice, useDevices } from './lib/useDevices'
import { AudioSettings, GeneralSettings } from './components/SettingsPanel'
import { SoundEditor, type SoundEditorHandle } from './components/SoundEditor'
import { SoundRow, type DropPlace } from './components/SoundRow'
import {
  CheckIcon,
  MicIcon,
  MusicIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  StopIcon
} from './components/icons'
import { Button } from './components/ui'
import iconUrl from '../../../resources/icon.png'

const isMac = window.api.platform === 'darwin'

type Page = 'sounds' | 'audio' | 'general'
const PAGES: {
  id: Page
  label: string
  Icon: (props: { className?: string }) => React.JSX.Element
}[] = [
  { id: 'sounds', label: 'Sounds', Icon: MusicIcon },
  { id: 'audio', label: 'Audio', Icon: MicIcon },
  { id: 'general', label: 'General', Icon: SettingsIcon }
]
/** Set while installing the driver; the window reloads afterwards and then selects the device. */
const AUTO_SELECT_KEY = 'parrot.selectMicAfterInstall'

function App(): React.JSX.Element {
  const [library, setLibrary] = useState<Library | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<Page>('sounds')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [driver, setDriver] = useState<DriverStatus | null>(null)
  const [driverBusy, setDriverBusy] = useState(false)
  const [systemMic, setSystemMic] = useState<SystemMicStatus | null>(null)
  const devices = useDevices()
  const update = useUpdateState()

  // Translucent sidebar on macOS (the window has vibrancy).
  useEffect(() => {
    if (isMac) document.documentElement.classList.add('vibrant')
  }, [])

  // Moving away from the sound being edited saves its changes first. If they can't be saved
  // (e.g. the hotkey is taken), stay so the error is visible and nothing is lost.
  const editorRef = useRef<SoundEditorHandle>(null)
  const leaveEditor = useCallback(
    async (): Promise<boolean> => (await editorRef.current?.saveIfDirty()) ?? true,
    []
  )
  const selectSound = useCallback(
    (id: string) => void leaveEditor().then((ok) => ok && setSelectedId(id)),
    [leaveEditor]
  )
  const goTo = useCallback(
    (next: Page) => void leaveEditor().then((ok) => ok && setPage(next)),
    [leaveEditor]
  )

  // "Edit…" in the menu bar popover.
  const showSound = useCallback(
    (id: string) =>
      void leaveEditor().then((ok) => {
        if (!ok) return
        setPage('sounds')
        setSelectedId(id)
      }),
    [leaveEditor]
  )
  useEffect(() => window.api.onSelectSound(showSound), [showSound])

  const voices = useSyncExternalStore(engine.subscribe, engine.getVoices)
  const status = useSyncExternalStore(engine.subscribe, engine.getStatus)

  const libraryRef = useRef(library)
  useEffect(() => {
    libraryRef.current = library
  }, [library])

  /** Runs a library mutation; returns an error message instead of throwing. */
  const run = useCallback(async (action: () => Promise<Library>): Promise<string | null> => {
    try {
      setLibrary(await action())
      return null
    } catch (err) {
      return errorMessage(err)
    }
  }, [])

  const notify = useCallback((message: string | null) => message && setToast(message), [])

  /** Imports files (or asks for them); see the onSoundsImported effect for what happens next. */
  const addSounds = useCallback(async (paths?: string[]) => {
    try {
      setLibrary(await window.api.importSounds(paths))
    } catch (err) {
      setToast(errorMessage(err))
    }
  }, [])

  // Newly added sounds (from here, the menu bar popover or the tray icon): help trim long ones.
  useEffect(
    () =>
      window.api.onSoundsImported(async (ids) => {
        const lib = await window.api.getLibrary()
        setLibrary(lib)
        const added = lib.sounds.filter((s) => ids.includes(s.id))
        const durations = await Promise.all(
          added.map((s) =>
            engine.getBuffer(s.id).then(
              (b) => b.duration,
              () => 0
            )
          )
        )
        const long = added.filter((_, i) => durations[i] > MAX_SOUND_SECONDS)
        if (added.length === 1 && long.length === 1) {
          showSound(long[0].id) // pick the part to play right away
          window.api.openSettings() // it may have come from the menu bar
        } else if (added.length) {
          showSound(added[0].id)
        }
        if (long.length && !(added.length === 1 && long.length === 1)) {
          setToast(
            `${long.length} sound${long.length > 1 ? 's are' : ' is'} longer than ${MAX_SOUND_SECONDS}s ` +
              `and will play the first ${MAX_SOUND_SECONDS}s. Edit to choose another part.`
          )
        }
      }),
    [showSound]
  )

  useEffect(() => {
    window.api.getDriverStatus().then(setDriver)
    window.api.getLibrary().then(setLibrary)
    // Commands from global hotkeys, the tray menu and the menu bar popover.
    const offCommand = window.api.onCommand((command) => {
      if (command.type === 'stop-all') return engine.stopAll()
      const sound = libraryRef.current?.sounds.find((s) => s.id === command.id)
      if (sound) engine.toggle(sound, command.layer).catch((err) => setToast(errorMessage(err)))
    })
    // Changes made in the popover.
    const offLibrary = window.api.onLibrary(setLibrary)
    return () => {
      offCommand()
      offLibrary()
    }
  }, [])

  // Route audio, and on macOS make Parrot Microphone the system default input when it is
  // what Parrot plays into and the real mic is mixed in (otherwise callers would hear nothing).
  const currentSettings = library?.settings
  useEffect(() => {
    if (!currentSettings || !devices.loaded) return
    const settings = currentSettings
    let cancelled = false
    const sync = async (): Promise<void> => {
      let status: SystemMicStatus | null = null
      if (window.api.platform === 'darwin') {
        const parrotOut = devices.outputs.find((d) => isParrotMic(d.label))
        // Installed but not listed: the audio service restarted and dropped it. Ask again.
        if (settings.enabled && driver?.installedVersion && !parrotOut) window.api.claimDevice()
        // Devices changed (e.g. AirPods reconnected): macOS may have picked Parrot Microphone
        // as the default output. Undo that.
        if (parrotOut) window.api.guardDefaultOutput()
        const want =
          settings.enabled &&
          settings.useAsSystemMic &&
          settings.micEnabled &&
          parrotOut?.id === settings.outputDeviceId
        status = await window.api.setSystemMic(want).catch((err) => {
          setToast(`Could not switch the system microphone: ${errorMessage(err)}`)
          return null
        })
      }
      if (cancelled) return
      setSystemMic(status)
      if (!settings.enabled) engine.stopAll()
      await engine.applySettings({
        ...settings,
        // Turned off: stop capturing the real mic too.
        micEnabled: settings.enabled && settings.micEnabled,
        micDeviceId: resolveMicDevice(settings.micDeviceId, devices.inputs, status)
      })
    }
    sync()
    return () => {
      cancelled = true
    }
  }, [currentSettings, devices, driver])

  // Mirror playback and mic state to the menu bar popover.
  useEffect(() => {
    const now = performance.now()
    window.api.publishPlayerState({
      voices: [...voices.values()].map((v) => ({
        id: v.id,
        duration: v.duration,
        elapsed: (now - v.startedAt) / 1000
      })),
      systemMic,
      sentAt: Date.now()
    })
  }, [voices, systemMic])

  // Decode sounds ahead of playing, and save the length of any not measured yet (the popover
  // and the list show it).
  useEffect(() => {
    if (!library) return
    engine.preload(library.sounds.map((s) => s.id))
    const missing = library.sounds.filter((s) => s.duration === null)
    if (!missing.length) return
    let cancelled = false
    Promise.all(
      missing.map((s) =>
        engine.getBuffer(s.id).then(
          (b): [string, number] => [s.id, b.duration],
          () => null
        )
      )
    ).then((measured) => {
      const durations = Object.fromEntries(measured.filter((m) => m !== null))
      if (cancelled || !Object.keys(durations).length) return
      window.api.setSoundDurations(durations).then(setLibrary, console.error)
    })
    return () => {
      cancelled = true
    }
  }, [library?.sounds]) // eslint-disable-line react-hooks/exhaustive-deps

  // After installing the driver, switch the output to Parrot Microphone as soon as it appears,
  // and mix in the real mic, since call apps will no longer hear it directly.
  const libraryLoaded = !!library
  useEffect(() => {
    if (!libraryLoaded || localStorage.getItem(AUTO_SELECT_KEY) !== '1') return
    let done = false
    const check = async (): Promise<void> => {
      const deviceId = await findParrotMicOutput()
      if (!deviceId || done) return
      done = true
      localStorage.removeItem(AUTO_SELECT_KEY)
      notify(
        await run(() => window.api.updateSettings({ outputDeviceId: deviceId, micEnabled: true }))
      )
    }
    check()
    navigator.mediaDevices.addEventListener('devicechange', check)
    const giveUp = setTimeout(() => localStorage.removeItem(AUTO_SELECT_KEY), 30_000)
    return () => {
      done = true
      clearTimeout(giveUp)
      navigator.mediaDevices.removeEventListener('devicechange', check)
    }
  }, [libraryLoaded, run, notify])

  const changeDriver = useCallback(async (action: 'install' | 'uninstall') => {
    setDriverBusy(true)
    if (action === 'install') localStorage.setItem(AUTO_SELECT_KEY, '1')
    try {
      const next = await (action === 'install'
        ? window.api.installDriver()
        : window.api.uninstallDriver())
      setDriver(next)
      if (!next.installedVersion) localStorage.removeItem(AUTO_SELECT_KEY)
    } catch (err) {
      localStorage.removeItem(AUTO_SELECT_KEY)
      setToast(errorMessage(err))
    } finally {
      setDriverBusy(false)
    }
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  // Accept audio files dropped anywhere on the window.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')
    const onEnter = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      depth++
      setDraggingFiles(true)
    }
    const onLeave = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDraggingFiles(false)
    }
    const onOver = (e: DragEvent): void => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDrop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDraggingFiles(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      const paths = files.map((f) => window.api.pathForFile(f)).filter(Boolean)
      const supported = paths.filter((p) =>
        SUPPORTED_EXTENSIONS.includes(p.split('.').pop()?.toLowerCase() ?? '')
      )
      if (supported.length < paths.length) {
        setToast(`Skipped unsupported files. Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`)
      }
      if (supported.length) addSounds(supported)
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [addSounds])

  const sounds = useMemo(() => {
    const all = library?.sounds ?? []
    const q = query.trim().toLowerCase()
    return q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all
  }, [library?.sounds, query])

  if (!library) return <div className="h-full" />

  const { settings, failedHotkeys } = library
  // The editor always shows a sound: the chosen one, or the first.
  const selected = library.sounds.find((s) => s.id === selectedId) ?? library.sounds[0] ?? null
  const parrotOut = devices.outputs.find((d) => isParrotMic(d.label))
  const usingParrot = !!parrotOut && parrotOut.id === settings.outputDeviceId
  // Others can't hear sounds yet: no virtual microphone chosen as the output.
  const needsSetup = settings.outputDeviceId === 'default'

  /** Puts the dragged sound before or after the target, showing the new order right away. */
  const move = (draggedId: string, targetId: string, place: DropPlace): void => {
    const ids = library.sounds.map((s) => s.id).filter((id) => id !== draggedId)
    const at = ids.indexOf(targetId)
    if (at < 0) return
    ids.splice(place === 'after' ? at + 1 : at, 0, draggedId)
    const byId = new Map(library.sounds.map((s) => [s.id, s]))
    setLibrary({ ...library, sounds: ids.map((id) => byId.get(id)!) })
    run(() => window.api.reorderSounds(ids)).then(notify)
  }
  /** ↑/↓ change the selection; ⌥⌘↑/↓ move the selected sound. */
  const onListKey = (e: React.KeyboardEvent): void => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !selected) return
    const i = sounds.findIndex((s) => s.id === selected.id)
    const next = sounds[e.key === 'ArrowUp' ? i - 1 : i + 1]
    if (i < 0 || !next) return
    e.preventDefault()
    if (e.altKey && (isMac ? e.metaKey : e.ctrlKey))
      move(selected.id, next.id, e.key === 'ArrowUp' ? 'before' : 'after')
    else selectSound(next.id)
  }
  /** `layer` (⇧-click): play on top even with "one at a time" on. */
  const play = (id: string, layer = false): void => {
    const sound = library.sounds.find((s) => s.id === id)
    if (!sound) return
    if (!settings.enabled && !voices.has(id)) {
      return setToast('Parrot is turned off. Turn it on to play sounds.')
    }
    engine.toggle(sound, layer).catch((err) => setToast(errorMessage(err)))
  }

  return (
    <div className="flex h-full">
      <aside
        className={`titlebar flex w-49 shrink-0 flex-col px-2.5 pb-3 ${
          isMac ? 'pt-13' : 'bg-neutral-950 pt-3'
        }`}
      >
        <nav className="space-y-0.5">
          {PAGES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => goTo(id)}
              aria-current={page === id ? 'page' : undefined}
              className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                page === id ? 'bg-fg/10 text-fg' : 'text-neutral-300 hover:bg-fg/5'
              }`}
            >
              <Icon className="size-4 text-neutral-400" />
              <span className="flex-1">{label}</span>
              {id === 'sounds' && library.sounds.length > 0 && (
                <span className="text-[11px] text-neutral-500 tabular-nums">
                  {library.sounds.length}
                </span>
              )}
              {id === 'audio' && needsSetup && (
                <span className="size-1.5 rounded-full bg-amber-400" title="Needs setup" />
              )}
            </button>
          ))}
        </nav>

        <div className="mt-auto space-y-2">
          {update.status === 'ready' && (
            <button
              type="button"
              onClick={() => window.api.installUpdate()}
              className="w-full rounded-md bg-accent/15 px-2.5 py-1.5 text-left text-[12px] text-accent hover:bg-accent/25"
            >
              Restart to update to {update.version}
            </button>
          )}
          <StatusCard
            enabled={settings.enabled}
            micActive={!!systemMic?.active}
            usingParrot={usingParrot}
            onToggle={() =>
              run(() => window.api.updateSettings({ enabled: !settings.enabled })).then(notify)
            }
          />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col border-l border-separator bg-neutral-900">
        {page === 'sounds' && (
          <>
            <header className="titlebar flex h-13 shrink-0 items-center gap-2 border-b border-fg/6 px-4">
              <h1 className="mr-auto text-[15px] font-semibold">Sounds</h1>
              <label
                hidden={library.sounds.length === 0}
                className="flex h-7 w-48 items-center gap-1.5 rounded-md bg-fg/6 px-2 text-[13px] text-neutral-400 focus-within:ring-1 focus-within:ring-accent [[hidden]]:hidden"
              >
                <SearchIcon className="size-3.5" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search"
                  className="w-full bg-transparent text-neutral-100 outline-none placeholder:text-neutral-500"
                />
              </label>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => engine.stopAll()}
                disabled={voices.size === 0}
                aria-label="Stop all"
                title={
                  settings.stopHotkey
                    ? `Stop all (${formatAccelerator(settings.stopHotkey)})`
                    : 'Stop all'
                }
              >
                <StopIcon className="size-4" />
              </Button>
              <Button size="sm" variant="primary" onClick={() => addSounds()}>
                <PlusIcon className="size-3.5" />
                Add
              </Button>
            </header>

            {library.sounds.length === 0 ? (
              <Welcome
                needsSetup={needsSetup}
                onSetup={() => setPage('audio')}
                onAdd={() => addSounds()}
              />
            ) : (
              <div className="flex min-h-0 flex-1">
                <div className="flex w-66 shrink-0 flex-col border-r border-fg/6">
                  {needsSetup && (
                    <Notice
                      text="Others can't hear your sounds yet."
                      action="Set up"
                      onAction={() => goTo('audio')}
                    />
                  )}
                  <div
                    role="listbox"
                    tabIndex={-1}
                    onKeyDown={onListKey}
                    className="flex-1 space-y-0.5 overflow-y-auto p-2 outline-none"
                  >
                    {sounds.length === 0 ? (
                      <p className="pt-8 text-center text-[13px] text-neutral-500">
                        No sounds match “{query}”.
                      </p>
                    ) : (
                      sounds.map((sound) => (
                        <SoundRow
                          key={sound.id}
                          sound={sound}
                          voice={voices.get(sound.id)}
                          selected={sound.id === selected?.id}
                          hotkeyFailed={!!sound.hotkey && failedHotkeys.includes(sound.hotkey)}
                          onSelect={() => selectSound(sound.id)}
                          onToggle={(layer) => play(sound.id, layer)}
                          onMove={(draggedId, place) => move(draggedId, sound.id, place)}
                        />
                      ))
                    )}
                  </div>
                  <p className="border-t border-fg/6 px-3 py-2 text-[11px] text-neutral-500">
                    Drag or {isMac ? '⌥⌘↑↓' : 'Alt+Ctrl+↑↓'} to reorder · drop files to add
                  </p>
                </div>

                <div className="min-w-0 flex-1 overflow-y-auto p-5">
                  {selected ? (
                    <SoundEditor
                      ref={editorRef}
                      key={selected.id}
                      sound={selected}
                      onSave={(patch: SoundPatch) =>
                        run(() => window.api.updateSound(selected.id, patch))
                      }
                      onDuplicate={async (patch: SoundPatch) => {
                        try {
                          const result = await window.api.duplicateSound(selected.id, patch)
                          setLibrary(result.library)
                          setSelectedId(result.id) // continue editing the copy
                          return null
                        } catch (err) {
                          return errorMessage(err)
                        }
                      }}
                      onDelete={() => {
                        engine.forget(selected.id)
                        setSelectedId(null)
                        run(() => window.api.removeSound(selected.id)).then(notify)
                      }}
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
                      <p className="text-[13px] text-neutral-300">Select a sound to edit it</p>
                      <p className="text-[12px] text-neutral-500">
                        Trim it, set a hotkey, color and volume.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {page !== 'sounds' && (
          <>
            <header className="titlebar flex h-13 shrink-0 items-center border-b border-fg/6 px-5">
              <h1 className="text-[15px] font-semibold">
                {page === 'audio' ? 'Audio' : 'General'}
              </h1>
            </header>
            <div className="flex-1 overflow-y-auto px-5 py-5">
              <div className="mx-auto max-w-xl">
                {page === 'audio' ? (
                  <AudioSettings
                    settings={settings}
                    status={status}
                    systemMic={systemMic}
                    driver={driver}
                    driverBusy={driverBusy}
                    onInstallDriver={() => changeDriver('install')}
                    onUninstallDriver={() => changeDriver('uninstall')}
                    onChange={(patch: Partial<Settings>) =>
                      run(() => window.api.updateSettings(patch))
                    }
                  />
                ) : (
                  <GeneralSettings
                    settings={settings}
                    onChange={(patch: Partial<Settings>) =>
                      run(() => window.api.updateSettings(patch))
                    }
                  />
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {draggingFiles && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent/10 text-lg font-medium text-accent backdrop-blur-sm">
          Drop to add sounds
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 max-w-lg -translate-x-1/2 rounded-lg bg-neutral-800 px-4 py-2.5 text-sm shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  )
}

/** On/off switch and a one-line summary of where sounds go, at the bottom of the sidebar. */
function StatusCard({
  enabled,
  micActive,
  usingParrot,
  onToggle
}: {
  enabled: boolean
  micActive: boolean
  usingParrot: boolean
  onToggle: () => void
}): React.JSX.Element {
  const [dot, text] = !enabled
    ? ['bg-neutral-500', 'Off']
    : !usingParrot
      ? ['bg-amber-400', 'Speakers only']
      : micActive
        ? ['bg-emerald-400', 'Mic: Parrot']
        : ['bg-emerald-400', 'Into Parrot Mic']
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-fg/4 px-2.5 py-2">
      <span className={`size-2 shrink-0 rounded-full ${dot}`} />
      <span className="min-w-0 flex-1 truncate text-[12px] text-neutral-300">{text}</span>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Parrot on/off"
        onClick={onToggle}
        className={`relative h-4.5 w-8 shrink-0 rounded-full transition-colors ${enabled ? 'bg-accent' : 'bg-neutral-600'}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-3.5' : ''}`}
        />
      </button>
    </div>
  )
}

function Notice({
  text,
  action,
  onAction
}: {
  text: string
  action: string
  onAction: () => void
}): React.JSX.Element {
  return (
    <div className="m-2 mb-0 flex items-center gap-2 rounded-lg bg-amber-500/10 py-1.5 pr-1.5 pl-2.5 text-[12px] text-amber-100">
      <span className="flex-1">{text}</span>
      <Button size="sm" variant="secondary" onClick={onAction}>
        {action}
      </Button>
    </div>
  )
}

/** First run: the three steps to hear Parrot in a call. */
function Welcome({
  needsSetup,
  onSetup,
  onAdd
}: {
  needsSetup: boolean
  onSetup: () => void
  onAdd: () => void
}): React.JSX.Element {
  const steps: { title: string; text: string; done?: boolean; action?: React.ReactNode }[] = [
    {
      title: isMac ? 'Set up Parrot Microphone' : 'Set up a virtual microphone',
      text: 'So call apps can hear your sounds.',
      done: !needsSetup,
      action: needsSetup && (
        <Button size="sm" onClick={onSetup}>
          Set up
        </Button>
      )
    },
    {
      title: 'Add your sounds',
      text: `Or drop audio files here. ${SUPPORTED_EXTENSIONS.map((e) => e.toUpperCase()).join(', ')}.`,
      action: (
        <Button size="sm" variant="primary" onClick={onAdd}>
          <PlusIcon className="size-3.5" />
          Add sounds
        </Button>
      )
    },
    {
      title: 'Play them from the menu bar',
      text: isMac
        ? 'Click the parrot in the menu bar, or give sounds hotkeys. Everyone in your call hears them.'
        : 'Click the tray icon, or give sounds hotkeys. Everyone in your call hears them.'
    }
  ]
  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto p-8">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <img src={iconUrl} alt="" className="size-12" />
          <div>
            <h2 className="text-lg font-semibold">Welcome to Parrot</h2>
            <p className="text-[13px] text-neutral-400">
              Three steps to play sounds in your calls.
            </p>
          </div>
        </div>
        <ol className="space-y-2">
          {steps.map((step, i) => (
            <li
              key={step.title}
              className="flex items-center gap-3 rounded-xl border border-fg/6 bg-fg/3 p-3"
            >
              <span
                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${
                  step.done ? 'bg-emerald-500/20 text-emerald-300' : 'bg-fg/10 text-neutral-300'
                }`}
              >
                {step.done ? <CheckIcon className="size-3.5" /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium">{step.title}</p>
                <p className="text-[12px] text-neutral-400">{step.text}</p>
              </div>
              {step.action}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

export default App
