import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { MAX_SOUND_SECONDS, playRange, type Sound, type SoundPatch } from '../../../shared/types'
import { engine, type Preview } from '../lib/audioEngine'
import { COLORS, COLOR_NAMES, colorOf } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import { HotkeyInput } from './HotkeyInput'
import { PlayIcon, StopIcon } from './icons'
import { Button, Slider } from './ui'
import { formatSeconds } from '../lib/format'
import { WaveformTrimmer, type Range } from './WaveformTrimmer'

/** Waveform, trim handles and a preview that plays only to the user (not into the call). */
function TrimSection({
  sound,
  volume,
  range,
  onRangeChange
}: {
  sound: Sound
  volume: number
  range: Range | null
  onRangeChange: (range: Range) => void
}): React.JSX.Element {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [playhead, setPlayhead] = useState<number | null>(null)
  const preview = useRef<Preview | null>(null)
  const frame = useRef(0)

  useEffect(() => {
    let cancelled = false
    engine
      .getBuffer(sound.id)
      .then((b) => {
        if (cancelled) return
        setBuffer(b)
        if (!range) onRangeChange(playRange(sound.trim, b.duration))
      })
      .catch((err) => !cancelled && setLoadError(errorMessage(err)))
    return () => {
      cancelled = true
    }
    // Load once per sound; `range` is only read to decide whether to initialize it.
  }, [sound.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const stop = (): void => {
    cancelAnimationFrame(frame.current)
    preview.current?.stop()
    preview.current = null
    setPlayhead(null)
  }
  useEffect(() => stop, [])

  const play = async (): Promise<void> => {
    if (!range) return
    stop()
    const handle = await engine.preview(sound.id, range, volume, stop)
    preview.current = handle
    const tick = (): void => {
      setPlayhead(handle.position())
      frame.current = requestAnimationFrame(tick)
    }
    tick()
  }

  if (loadError) {
    return <p className="text-sm text-rose-300">Could not read this sound: {loadError}</p>
  }

  const length = range ? range.end - range.start : 0
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-neutral-400">Preview</span>
        {buffer && buffer.duration > MAX_SOUND_SECONDS && (
          <span className="text-xs text-neutral-500">
            Up to {MAX_SOUND_SECONDS}s of {formatSeconds(buffer.duration)} plays
          </span>
        )}
      </div>
      <div
        className="flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5"
        title="Drag the handles to choose the part to play. Only you hear the preview."
      >
        <div className="flex w-10 shrink-0 flex-col items-center gap-0.5">
          <button
            type="button"
            onClick={() => (playhead !== null ? stop() : play())}
            disabled={!range}
            aria-label={playhead !== null ? 'Stop preview' : 'Play preview'}
            className="flex size-7 items-center justify-center rounded-full bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40"
          >
            {playhead !== null ? (
              <StopIcon className="size-3.5" />
            ) : (
              <PlayIcon className="size-3.5" />
            )}
          </button>
          <span className="text-[11px] text-emerald-300 tabular-nums">{formatSeconds(length)}</span>
        </div>
        <div className="min-w-0 flex-1">
          {buffer && range ? (
            <WaveformTrimmer
              buffer={buffer}
              range={range}
              playhead={playhead}
              onChange={(next) => {
                stop()
                onRangeChange(next)
              }}
            />
          ) : (
            <div className="h-11 animate-pulse rounded-md bg-neutral-900" />
          )}
        </div>
      </div>
    </div>
  )
}

export interface SoundEditorHandle {
  /** Saves unsaved edits. Resolves to false if they couldn't be saved (the error is shown). */
  saveIfDirty(): Promise<boolean>
}

/** Edits one sound in the Sounds page of Parrot Settings. Remount (`key`) for another sound. */
export function SoundEditor({
  ref,
  sound,
  onSave,
  onDuplicate,
  onDelete
}: {
  /** Lets Parrot Settings save the edits before moving to another sound or page. */
  ref?: React.Ref<SoundEditorHandle>
  sound: Sound
  /** Resolves to an error message, or null on success. */
  onSave: (patch: SoundPatch) => Promise<string | null>
  /** Creates a copy from the current edits (original unchanged). Resolves to an error or null. */
  onDuplicate: (patch: SoundPatch) => Promise<string | null>
  onDelete: () => void
}): React.JSX.Element {
  const [name, setName] = useState(sound.name)
  const [volume, setVolume] = useState(sound.volume)
  const [hotkey, setHotkey] = useState(sound.hotkey)
  const [color, setColor] = useState(colorOf(sound))
  // Set once the audio is decoded (the default depends on the file's duration).
  const [range, setRangeState] = useState<Range | null>(null)
  // The saved range, to tell whether the trim was changed.
  const [savedRange, setSavedRange] = useState<Range | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)

  const setRange = (next: Range): void => {
    if (!range) setSavedRange(next) // the initial range, from the saved trim
    setRangeState(next)
  }
  const trimPatch = range ? { trim: range } : {}
  // What was last saved from here. Only fields changed since then are saved, so saving (or
  // leaving) never undoes a change made somewhere else.
  const [base, setBase] = useState(() => ({
    name: sound.name,
    volume: sound.volume,
    hotkey: sound.hotkey,
    color: colorOf(sound)
  }))
  const trimChanged =
    !!range && !!savedRange && (range.start !== savedRange.start || range.end !== savedRange.end)
  const changes: SoundPatch = {
    ...(name.trim() !== base.name && { name: name.trim() || base.name }),
    ...(volume !== base.volume && { volume }),
    ...(hotkey !== base.hotkey && { hotkey }),
    ...(color !== base.color && { color }),
    ...(trimChanged && trimPatch)
  }
  const dirty = Object.keys(changes).length > 0

  const duplicate = async (): Promise<void> => {
    engine.stopPreview()
    setSaving(true)
    // Keep the original's name unless it was edited here; the main process adds " copy".
    const err = await onDuplicate({
      ...(name.trim() !== sound.name ? { name } : {}),
      volume,
      color,
      ...trimPatch
    })
    setSaving(false)
    if (err) setError(err)
  }

  /** Saves the edits; an emptied name keeps the old one. Resolves to whether it worked. */
  const commit = async (): Promise<boolean> => {
    setSaving(true)
    engine.stopPreview()
    const err = await onSave(changes)
    setSaving(false)
    if (err) {
      setError(err)
      return false
    }
    // Everything in the form is now saved (or was never changed).
    const savedName = name.trim() || base.name
    setBase({ name: savedName, volume, hotkey, color })
    setName(savedName)
    if (range) setSavedRange(range)
    return true
  }

  const save = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    await commit()
  }

  // Leaving this sound (another sound, another page) saves what was changed here.
  useImperativeHandle(ref, () => ({
    saveIfDirty: () => (dirty ? commit() : Promise.resolve(true))
  }))

  return (
    <form onSubmit={save} className="space-y-4">
      <TrimSection sound={sound} volume={volume} range={range} onRangeChange={setRange} />

      <label className="block space-y-1.5">
        <span className="text-xs text-neutral-400">Name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
        />
      </label>

      <Slider label="Volume" value={volume} onChange={setVolume} />

      <div className="space-y-1.5">
        <span className="text-xs text-neutral-400">
          Hotkey <span className="text-neutral-500">· works in any app</span>
        </span>
        <HotkeyInput
          value={hotkey}
          onChange={(value) => {
            setHotkey(value)
            setError(null)
          }}
        />
      </div>

      <div className="space-y-1.5">
        <span className="text-xs text-neutral-400">Color</span>
        <div className="flex items-center gap-2">
          {COLOR_NAMES.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              onClick={() => setColor(c)}
              className={`size-5 rounded-full ${COLORS[c].dot} ${
                c === color ? 'ring-2 ring-fg ring-offset-2 ring-offset-neutral-900' : ''
              }`}
            />
          ))}
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-rose-500/10 px-2.5 py-1.5 text-[13px] text-rose-300">{error}</p>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-fg/6 pt-4">
        <Button
          size="sm"
          variant="danger"
          onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
        >
          {confirmDelete ? 'Click again to delete' : 'Delete'}
        </Button>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={duplicate}
            disabled={saving}
            title="Make a copy from these settings, e.g. to cut another part of the same file"
          >
            Duplicate
          </Button>
          <Button
            size="sm"
            variant="primary"
            type="submit"
            disabled={saving || !dirty || !name.trim()}
          >
            Save
          </Button>
        </div>
      </div>
    </form>
  )
}
