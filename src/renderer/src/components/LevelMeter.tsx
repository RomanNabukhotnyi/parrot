/** Three small bars that bounce while a sound plays. */
export function LevelMeter({ className = '' }: { className?: string }): React.JSX.Element {
  return (
    <span aria-hidden className={`level-meter inline-flex h-2.5 items-end gap-0.5 ${className}`}>
      <i className="block h-full w-0.5 rounded-full bg-current" />
      <i className="block h-full w-0.5 rounded-full bg-current" />
      <i className="block h-full w-0.5 rounded-full bg-current" />
    </span>
  )
}
