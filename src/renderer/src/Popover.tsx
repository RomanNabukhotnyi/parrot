import { useEffect, useMemo, useRef, useState } from 'react'
import {
  playLength,
  type Library,
  type PlayerState,
  type Settings,
  type Sound
} from '../../shared/types'
import { formatAccelerator } from './lib/accelerator'
import { formatLength } from './lib/format'
import { useUpdateState } from './lib/useUpdateState'
import { COLORS, colorOf } from './lib/colors'
import { LevelMeter } from './components/LevelMeter'
import { MicIcon, MoreIcon, PlusIcon, SearchIcon, SpeakerIcon, StopIcon } from './components/icons'
import { Slider } from './components/ui'

const isMac = window.api.platform === 'darwin'

/**
 * States can be old (the cached one when the popover opens), so bring `elapsed` up to date
 * and restamp `sentAt`: then `sentAt - elapsed` is when each sound started.
 */
function onArrival(state: PlayerState): PlayerState {
  const now = Date.now()
  const late = Math.max(0, (now - state.sentAt) / 1000)
  return {
    ...state,
    sentAt: now,
    voices: state.voices.map((v) => ({ ...v, elapsed: v.elapsed + late }))
  }
}

type PlayingVoice = PlayerState['voices'][number] & { startedAt: number }

/** Seconds left of a playing sound, counting down. */
function TimeLeft({ voice }: { voice: PlayingVoice }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(timer)
  }, [])
  return <>{formatLength(voice.duration - (now - voice.startedAt) / 1000)}</>
}

/** A sound in the popover grid: tinted with its color, same height for every sound. */
function Tile({
  sound,
  voice,
  onPlay
}: {
  sound: Sound
  voice: PlayingVoice | undefined
  onPlay: (layer: boolean) => void
}): React.JSX.Element {
  const color = COLORS[colorOf(sound)]
  const length = playLength(sound)
  return (
    <button
      type="button"
      onClick={(e) => onPlay(e.shiftKey)}
      onContextMenu={(e) => {
        e.preventDefault()
        window.api.showSoundMenu(sound.id)
      }}
      title={sound.name}
      className={`relative h-12 overflow-hidden rounded-lg px-2.5 py-1.5 text-left transition-[transform,box-shadow] duration-100 active:scale-[0.97] ${color.soft} ${
        voice ? `ring-1 ${color.ring}` : 'hover:ring-1 hover:ring-fg/15'
      }`}
    >
      {voice && (
        <span
          key={Math.round(voice.startedAt / 50)}
          className={`absolute inset-0 origin-left ${color.fill}`}
          style={{
            animation: `progress ${voice.duration}s linear forwards`,
            animationDelay: `-${voice.elapsed}s`
          }}
        />
      )}
      <span className="relative block truncate text-[13px] leading-5 font-medium text-neutral-50">
        {sound.name}
      </span>
      <span className="relative flex items-center gap-1.5 text-[11px] leading-4 text-neutral-400 tabular-nums">
        {voice ? (
          <span className={`flex items-center gap-1.5 ${color.text}`}>
            <LevelMeter />
            <TimeLeft voice={voice} />
          </span>
        ) : (
          length !== null && <span>{formatLength(length)}</span>
        )}
        {sound.hotkey && (
          <span className="ml-auto truncate text-neutral-400">
            {formatAccelerator(sound.hotkey)}
          </span>
        )}
      </span>
    </button>
  )
}

function IconButton({
  label,
  onClick,
  children
}: {
  label: string
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-md text-neutral-300 hover:bg-fg/10 hover:text-neutral-100"
    >
      {children}
    </button>
  )
}

/** Compact soundboard shown from the menu bar / tray icon. */
export default function Popover(): React.JSX.Element {
  const [library, setLibrary] = useState<Library | null>(null)
  const [player, setPlayer] = useState<PlayerState | null>(null)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const searchBoxRef = useRef<HTMLLabelElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  /** True when the sounds don't fit even at the popover's tallest: then search is shown. */
  const [overflowing, setOverflowing] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const appUpdate = useUpdateState()

  useEffect(() => {
    // Let the macOS vibrancy show through.
    document.documentElement.classList.add(isMac ? 'popover-mac' : 'popover')
    window.api.getLibrary().then(setLibrary)
    window.api.getPlayerState().then((s) => setPlayer(onArrival(s)))
    const offLibrary = window.api.onLibrary(setLibrary)
    const offPlayer = window.api.onPlayerState((s) => setPlayer(onArrival(s)))
    const onFocus = (): void => {
      // Without the search field, focus the popover itself so Enter and typing still work.
      if (!searchRef.current) return rootRef.current?.focus()
      searchRef.current.focus()
      searchRef.current.select()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      offLibrary()
      offPlayer()
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Fit the window to the sounds: ask for the height the list needs instead of a fixed one.
  // While searching, keep the size so the window doesn't jump with every key.
  // Search is only shown when the sounds don't all fit (typing still searches without it).
  const loaded = library !== null
  const searching = query.trim() !== ''
  useEffect(() => {
    const list = listRef.current
    const content = contentRef.current
    if (!loaded || searching || !list || !content) return
    const fit = (): void => {
      const padding = list.offsetHeight - list.clientHeight + 16 // the list's py-2
      const chrome = document.documentElement.clientHeight - list.offsetHeight
      const wanted = chrome + padding + content.offsetHeight
      // What the popover would need without the search field, to decide whether to show it.
      const withoutSearch = wanted - (searchBoxRef.current?.offsetHeight ?? 0)
      window.api.resizePopover(wanted).then((tallest) => setOverflowing(withoutSearch > tallest))
    }
    const observer = new ResizeObserver(fit)
    observer.observe(content)
    observer.observe(list) // the footer growing (e.g. "Restart to update") shrinks the list
    observer.observe(document.body)
    fit()
    return () => observer.disconnect()
  }, [loaded, searching])

  const sounds = useMemo(() => {
    const all = library?.sounds ?? []
    const q = query.trim().toLowerCase()
    return q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all
  }, [library?.sounds, query])

  if (!library) return <div className="h-full" />

  const showSearch = overflowing || query !== ''

  const { settings } = library
  const playing = new Map<string, PlayingVoice>(
    player?.voices.map((v) => [v.id, { ...v, startedAt: player.sentAt - v.elapsed * 1000 }])
  )
  const systemMic = player?.systemMic ?? null
  /** `layer` (⇧-click): play on top even with "one at a time" on. */
  const toggle = (sound: Sound, layer = false): void => {
    if (settings.enabled) window.api.sendCommand({ type: 'toggle', id: sound.id, layer })
  }
  const update = (patch: Partial<Settings>): void => {
    window.api.updateSettings(patch).catch(console.error)
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="flex h-full flex-col text-neutral-100 outline-none"
      onKeyDown={(e) => {
        // Type to search: the field appears with the first letter.
        if (!showSearch && e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey) {
          e.preventDefault()
          setQuery(e.key)
          return
        }
        if (e.key === 'Escape') window.api.hidePopover()
        if (e.key === ',' && e.metaKey) {
          e.preventDefault()
          window.api.openSettings()
        }
        if (e.key === 'q' && e.metaKey) window.api.quit()
        if (e.key === 'Enter' && sounds[0]) toggle(sounds[0])
      }}
    >
      <header className="flex items-center gap-2 px-3 pt-2.5 pb-2">
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label="Parrot on/off"
          title={settings.enabled ? 'Turn Parrot off' : 'Turn Parrot on'}
          onClick={() => update({ enabled: !settings.enabled })}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${settings.enabled ? 'bg-accent' : 'bg-neutral-600'}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-sm transition-transform ${settings.enabled ? 'translate-x-4' : ''}`}
          />
        </button>
        <span className={`font-semibold ${settings.enabled ? '' : 'text-neutral-400'}`}>
          Parrot{settings.enabled ? '' : ' is off'}
        </span>
        {settings.enabled && systemMic?.available && (
          <span
            className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${
              systemMic.active ? 'bg-emerald-500/15 text-emerald-300' : 'bg-fg/5 text-neutral-400'
            }`}
            title="Current default microphone"
          >
            <span
              className={`size-1.5 rounded-full ${systemMic.active ? 'bg-emerald-400' : 'bg-neutral-500'}`}
            />
            {systemMic.active ? 'Mic: Parrot' : `Mic: ${systemMic.realInput?.name ?? 'other'}`}
          </span>
        )}
        <div className="ml-auto flex items-center">
          {playing.size > 0 && (
            <IconButton
              label={`Stop all sounds${settings.stopHotkey ? ` (${formatAccelerator(settings.stopHotkey)})` : ''}`}
              onClick={() => window.api.sendCommand({ type: 'stop-all' })}
            >
              <StopIcon className="size-3.5" />
            </IconButton>
          )}
          <IconButton
            label="Add sounds…"
            onClick={() => window.api.importSounds().catch(console.error)}
          >
            <PlusIcon />
          </IconButton>
          <IconButton
            label="More"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              window.api.showPopoverMenu(r.left, r.bottom + 4)
            }}
          >
            <MoreIcon />
          </IconButton>
        </div>
      </header>

      {showSearch && (
        <label
          ref={searchBoxRef}
          className="mx-3 flex items-center gap-2 rounded-lg bg-fg/5 px-2.5 py-1.5 text-sm text-neutral-400 focus-within:ring-1 focus-within:ring-accent"
        >
          <SearchIcon className="size-3.5" />
          <input
            ref={searchRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sounds  ·  Enter plays the first"
            className="w-full bg-transparent text-neutral-100 outline-none placeholder:text-neutral-500"
          />
        </label>
      )}

      <div
        ref={listRef}
        className={`min-h-0 flex-1 overflow-y-auto px-3 py-2 ${settings.enabled ? '' : 'pointer-events-none opacity-40'}`}
      >
        <div ref={contentRef}>
          {library.sounds.length === 0 ? (
            <p className="pt-8 text-center text-sm text-neutral-400">
              No sounds yet.{' '}
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => window.api.importSounds().catch(console.error)}
              >
                Add some
              </button>
              {window.api.platform === 'darwin' && (
                <span className="mt-1 block text-xs text-neutral-500">
                  or drop audio files on the menu bar icon
                </span>
              )}
            </p>
          ) : sounds.length === 0 ? (
            <p className="pt-8 text-center text-sm text-neutral-500">No matches.</p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {sounds.map((sound) => (
                <Tile
                  key={sound.id}
                  sound={sound}
                  voice={playing.get(sound.id)}
                  onPlay={(layer) => toggle(sound, layer)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <footer className="space-y-2 border-t border-fg/10 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Slider
              label="Volume"
              icon={<SpeakerIcon className="size-4 shrink-0 text-neutral-400" />}
              value={settings.masterVolume}
              onChange={(masterVolume) => update({ masterVolume })}
            />
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.micEnabled}
            title={
              settings.micEnabled
                ? 'Your microphone is mixed in. Click to send only sounds.'
                : 'Only sounds are sent. Click to mix in your microphone.'
            }
            onClick={() => update({ micEnabled: !settings.micEnabled })}
            className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs transition-colors ${
              settings.micEnabled
                ? 'bg-accent text-on-accent'
                : 'bg-fg/5 text-neutral-400 hover:bg-fg/10 hover:text-neutral-100'
            }`}
          >
            <MicIcon className="size-3.5" />
            Mix mic
          </button>
        </div>
        {appUpdate.status === 'ready' && (
          <button
            type="button"
            onClick={() => window.api.installUpdate()}
            className="w-full rounded-md bg-accent/15 px-2 py-1.5 text-left text-sm text-accent hover:bg-accent/25"
          >
            Restart to update to {appUpdate.version}
          </button>
        )}
      </footer>
    </div>
  )
}
