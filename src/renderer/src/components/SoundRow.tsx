import { useState } from 'react'
import { playLength, type Sound } from '../../../shared/types'
import type { Voice } from '../lib/audioEngine'
import { formatAccelerator } from '../lib/accelerator'
import { formatLength } from '../lib/format'
import { COLORS, colorOf } from '../lib/colors'
import { PlayIcon, StopIcon } from './icons'
import { Kbd } from './ui'

const SOUND_DRAG_TYPE = 'application/x-parrot-sound'

/** Where a dragged sound lands relative to the row under the cursor. */
export type DropPlace = 'before' | 'after'

const placeFor = (e: React.DragEvent): DropPlace => {
  const rect = e.currentTarget.getBoundingClientRect()
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}
const isSoundDrag = (e: React.DragEvent): boolean => e.dataTransfer.types.includes(SOUND_DRAG_TYPE)

/** One sound in the library list: play button, name and hotkey. Drag to reorder. */
export function SoundRow({
  sound,
  voice,
  selected,
  hotkeyFailed,
  onSelect,
  onToggle,
  onMove
}: {
  sound: Sound
  voice: Voice | undefined
  selected: boolean
  hotkeyFailed: boolean
  onSelect: () => void
  /** `layer`: ⇧ was held, play on top of other sounds. */
  onToggle: (layer: boolean) => void
  /** Move the dragged sound before or after this one. */
  onMove: (draggedId: string, place: DropPlace) => void
}): React.JSX.Element {
  const color = COLORS[colorOf(sound)]
  const length = playLength(sound)
  const [dragging, setDragging] = useState(false)
  const [dropAt, setDropAt] = useState<DropPlace | null>(null)

  return (
    <div
      role="option"
      aria-selected={selected}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(SOUND_DRAG_TYPE, sound.id)
        e.dataTransfer.effectAllowed = 'move'
        setDragging(true)
      }}
      onDragEnd={() => setDragging(false)}
      onDragOver={(e) => {
        if (!isSoundDrag(e) || dragging) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const place = placeFor(e)
        if (place !== dropAt) setDropAt(place)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null)
      }}
      onDrop={(e) => {
        setDropAt(null)
        const id = e.dataTransfer.getData(SOUND_DRAG_TYPE)
        if (id && id !== sound.id) {
          e.preventDefault()
          e.stopPropagation()
          onMove(id, placeFor(e))
        }
      }}
      className={`relative flex h-9 items-center gap-2 rounded-md pr-2 pl-1 transition-[background-color,opacity] ${
        selected ? 'bg-fg/10' : 'hover:bg-fg/5'
      } ${dragging ? 'opacity-40' : ''}`}
    >
      {dropAt && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent ${
            dropAt === 'before' ? '-top-0.5' : '-bottom-0.5'
          }`}
        >
          <span className="absolute -top-0.75 -left-1 size-2 rounded-full border-2 border-accent bg-neutral-900" />
        </span>
      )}
      {voice && (
        <div
          key={voice.startedAt}
          className={`absolute inset-0 origin-left rounded-md ${color.bar}`}
          style={{ animation: `progress ${voice.duration}s linear forwards` }}
        />
      )}
      <button
        type="button"
        onClick={(e) => onToggle(e.shiftKey)}
        aria-label={voice ? `Stop ${sound.name}` : `Play ${sound.name}`}
        title={voice ? 'Stop' : 'Play'}
        className={`relative flex size-7 shrink-0 items-center justify-center rounded-full ${color.soft} ${color.text} transition-transform hover:brightness-125 active:scale-90`}
      >
        {voice ? <StopIcon className="size-3" /> : <PlayIcon className="ml-px size-3" />}
      </button>
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={(e) => onToggle(e.shiftKey)}
        className="relative flex min-w-0 flex-1 items-center gap-2 self-stretch text-left outline-none"
      >
        <span className="min-w-0 flex-1 truncate text-[13px]">{sound.name}</span>
        {sound.hotkey && (
          <span
            className="flex"
            title={hotkeyFailed ? 'This hotkey is taken by another app' : undefined}
          >
            <Kbd danger={hotkeyFailed}>{formatAccelerator(sound.hotkey)}</Kbd>
          </span>
        )}
        {/* As wide as the longest length ("9.9s"), so lengths line up without a gap. */}
        <span className="w-4.5 shrink-0 text-right text-[11px] leading-4 text-neutral-500 tabular-nums">
          {length !== null && formatLength(length)}
        </span>
      </button>
    </div>
  )
}
