import { useState } from 'react'
import { acceleratorFromEvent, formatAccelerator } from '../lib/accelerator'

export function HotkeyInput({
  value,
  onChange
}: {
  value: string | null
  onChange: (accelerator: string | null) => void
}): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const [hint, setHint] = useState<string | null>(null)

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (!recording) return
    e.preventDefault()
    e.stopPropagation()
    const native = e.nativeEvent
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
    if (native.code === 'Escape') {
      setRecording(false)
      setHint(null)
      return
    }
    if (plain && (native.code === 'Backspace' || native.code === 'Delete')) {
      onChange(null)
      setRecording(false)
      setHint(null)
      return
    }
    const result = acceleratorFromEvent(native)
    if (result.kind === 'invalid') setHint(result.reason)
    if (result.kind === 'done') {
      onChange(result.accelerator)
      setRecording(false)
      setHint(null)
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={onKeyDown}
          className={`flex-1 rounded-md border px-2.5 py-1.5 text-left text-[13px] outline-none ${
            recording
              ? 'border-accent bg-accent/10 text-accent'
              : 'border-neutral-700 bg-neutral-900 hover:border-neutral-600'
          }`}
        >
          {recording
            ? 'Press a key combination… (Esc to cancel)'
            : value
              ? formatAccelerator(value)
              : 'Click to set a hotkey'}
        </button>
        {value && !recording && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="rounded-md px-2.5 text-[13px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            Clear
          </button>
        )}
      </div>
      {hint && recording && <p className="text-xs text-amber-300">{hint}</p>}
    </div>
  )
}
