import { useMemo, useRef } from 'react'
import { MAX_SOUND_SECONDS } from '../../../shared/types'
import { formatSeconds } from '../lib/format'

const BARS = 110
const MIN_SECONDS = 0.1

export interface Range {
  start: number
  end: number
}

type Drag = { kind: 'start' | 'end' } | { kind: 'move'; offset: number }

/** Loudest sample per bar across all channels, normalized to 0..1. */
function computePeaks(buffer: AudioBuffer, bars: number): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
    buffer.getChannelData(c)
  )
  const size = Math.max(1, Math.floor(buffer.length / bars))
  // Sampling ~500 points per bar is plenty for a picture and keeps long files fast.
  const step = Math.max(1, Math.floor(size / 500))
  const peaks: number[] = []
  for (let bar = 0; bar < bars; bar++) {
    let peak = 0
    const from = bar * size
    const to = Math.min(buffer.length, from + size)
    for (const data of channels) {
      for (let i = from; i < to; i += step) peak = Math.max(peak, Math.abs(data[i]))
    }
    peaks.push(peak)
  }
  const max = Math.max(...peaks, 1e-6)
  return peaks.map((p) => p / max)
}

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max)

/**
 * Waveform with two handles to choose the part of a sound that plays (at most
 * MAX_SOUND_SECONDS). Drag a handle to resize, drag the selection (or click
 * outside it) to move it; handles also respond to arrow keys.
 */
export function WaveformTrimmer({
  buffer,
  range,
  playhead,
  onChange
}: {
  buffer: AudioBuffer
  range: Range
  /** Playback position in seconds while previewing. */
  playhead: number | null
  onChange: (range: Range) => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const duration = buffer.duration
  const peaks = useMemo(() => computePeaks(buffer, BARS), [buffer])
  const { start, end } = range
  const pct = (t: number): string => `${(t / duration) * 100}%`

  const timeAt = (clientX: number): number => {
    const rect = ref.current!.getBoundingClientRect()
    return clamp((clientX - rect.left) / rect.width, 0, 1) * duration
  }

  /** Applies a move while keeping the selection between MIN_SECONDS and MAX_SOUND_SECONDS. */
  const update = (action: Drag, t: number): void => {
    let s = start
    let e = end
    if (action.kind === 'move') {
      const length = e - s
      s = clamp(t - action.offset, 0, duration - length)
      e = s + length
    } else if (action.kind === 'start') {
      s = clamp(t, 0, e - MIN_SECONDS)
      if (e - s > MAX_SOUND_SECONDS) e = s + MAX_SOUND_SECONDS // the other handle follows
    } else {
      e = clamp(t, s + MIN_SECONDS, duration)
      if (e - s > MAX_SOUND_SECONDS) s = e - MAX_SOUND_SECONDS
    }
    onChange({ start: s, end: e })
  }

  const beginDrag = (e: React.PointerEvent, action: Drag): void => {
    e.preventDefault()
    e.stopPropagation()
    drag.current = action
    ref.current!.setPointerCapture(e.pointerId)
  }

  const onBackgroundDown = (e: React.PointerEvent): void => {
    const t = timeAt(e.clientX)
    // Inside the selection: grab it where clicked. Outside: center it on the click.
    const offset = t >= start && t <= end ? t - start : (end - start) / 2
    beginDrag(e, { kind: 'move', offset })
    if (t < start || t > end) update({ kind: 'move', offset }, t)
  }

  const onKeyDown = (e: React.KeyboardEvent, kind: 'start' | 'end'): void => {
    const delta = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!delta) return
    e.preventDefault()
    update({ kind }, (kind === 'start' ? start : end) + delta * (e.shiftKey ? 1 : 0.1))
  }

  const handle = (kind: 'start' | 'end'): React.JSX.Element => (
    <div
      role="slider"
      tabIndex={0}
      aria-label={kind === 'start' ? 'Start' : 'End'}
      aria-valuemin={0}
      aria-valuemax={Number(duration.toFixed(2))}
      aria-valuenow={Number((kind === 'start' ? start : end).toFixed(2))}
      onPointerDown={(e) => beginDrag(e, { kind })}
      onKeyDown={(e) => onKeyDown(e, kind)}
      className="group absolute inset-y-0 z-10 -ml-2 flex w-4 cursor-ew-resize justify-center outline-none"
      style={{ left: pct(kind === 'start' ? start : end) }}
    >
      <span className="h-full w-0.5 rounded-full bg-fg" />
      <span className="absolute top-1/2 h-4 w-1.5 -translate-y-1/2 rounded-full bg-white shadow group-focus-visible:ring-2 group-focus-visible:ring-accent" />
    </div>
  )

  return (
    <div className="space-y-0.5">
      <div
        ref={ref}
        onPointerDown={onBackgroundDown}
        onPointerMove={(e) => drag.current && update(drag.current, timeAt(e.clientX))}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        className="relative h-11 cursor-grab touch-none select-none active:cursor-grabbing"
      >
        <div className="absolute inset-0 flex items-center gap-px">
          {peaks.map((peak, i) => {
            const t = ((i + 0.5) / BARS) * duration
            const selected = t >= start && t <= end
            return (
              <span
                key={i}
                className={`flex-1 rounded-full ${selected ? 'bg-fg' : 'bg-neutral-600'}`}
                style={{ height: `${Math.max(4, peak * 100)}%` }}
              />
            )
          })}
        </div>
        <div
          className="absolute inset-y-0 bg-fg/5"
          style={{ left: pct(start), width: pct(end - start) }}
        />
        {playhead !== null && (
          <div
            className="pointer-events-none absolute inset-y-1 z-20 w-0.5 rounded-full bg-accent"
            style={{ left: pct(playhead) }}
          />
        )}
        {handle('start')}
        {handle('end')}
      </div>
      <div className="flex justify-between text-[10px] leading-3 text-neutral-500 tabular-nums">
        <span>{formatSeconds(start)}</span>
        <span>{formatSeconds(end)}</span>
      </div>
    </div>
  )
}
