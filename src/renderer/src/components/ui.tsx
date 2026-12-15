import { useEffect, useRef, useState } from 'react'

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  /** "sm" for toolbars; "icon" for square, icon-only toolbar buttons. */
  size?: 'sm' | 'md' | 'icon'
}): React.JSX.Element {
  const styles = {
    primary: 'bg-accent text-on-accent hover:brightness-110',
    secondary: 'bg-neutral-800 text-neutral-100 hover:bg-neutral-700',
    ghost: 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100',
    danger: 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
  }[variant]
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 ${
        {
          sm: 'h-7 gap-1.5 rounded-md px-2.5 text-[13px]',
          icon: 'size-7 rounded-md',
          md: 'gap-2 rounded-lg px-3 py-2 text-sm'
        }[size]
      } ${styles} ${className}`}
      {...props}
    />
  )
}

/** Range input that reports changes at most every 120 ms while dragging. */
export function Slider({
  value,
  onChange,
  label,
  icon
}: {
  value: number
  onChange: (value: number) => void
  label: string
  /** Shown instead of the label text (which then only names the slider for screen readers). */
  icon?: React.ReactNode
}): React.JSX.Element {
  const [local, setLocal] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Follow outside changes to `value` (adjusting state during render, as React recommends).
  const [synced, setSynced] = useState(value)
  if (value !== synced) {
    setSynced(value)
    setLocal(value)
  }
  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <label className="flex items-center gap-3 text-sm" title={icon ? label : undefined}>
      {icon ?? <span className="w-20 shrink-0 text-neutral-400">{label}</span>}
      <input
        type="range"
        aria-label={label}
        min={0}
        max={100}
        value={Math.round(local * 100)}
        onChange={(e) => {
          const next = Number(e.target.value) / 100
          setLocal(next)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => onChange(next), 120)
        }}
        className="h-1.5 flex-1 cursor-pointer accent-accent"
      />
      <span className="w-10 text-right text-neutral-400 tabular-nums">
        {Math.round(local * 100)}%
      </span>
    </label>
  )
}

export function Toggle({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
}): React.JSX.Element {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-neutral-700'}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`}
        />
      </button>
    </label>
  )
}

export function Select({
  value,
  onChange,
  options
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}): React.JSX.Element {
  // Keep a saved device selectable even while it is unplugged.
  const known = options.some((o) => o.value === value)
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-accent"
    >
      {!known && <option value={value}>Disconnected device</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Kbd({
  children,
  danger
}: {
  children: React.ReactNode
  danger?: boolean
}): React.JSX.Element {
  return (
    <kbd
      className={`rounded px-1 font-sans text-[11px] leading-4 ${danger ? 'bg-rose-500/20 text-rose-300' : 'bg-neutral-800 text-neutral-300'}`}
    >
      {children}
    </kbd>
  )
}
