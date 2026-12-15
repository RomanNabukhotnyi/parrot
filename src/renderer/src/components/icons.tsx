type Props = { className?: string }

const base = (path: React.ReactNode) =>
  function Icon({ className = 'size-4' }: Props): React.JSX.Element {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden
      >
        {path}
      </svg>
    )
  }

export const PlusIcon = base(<path d="M12 5v14M5 12h14" />)
export const StopIcon = base(<rect x="6" y="6" width="12" height="12" rx="1.5" />)
export const CloseIcon = base(<path d="M18 6 6 18M6 6l12 12" />)
export const PencilIcon = base(<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />)
export const SearchIcon = base(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </>
)
export const SettingsIcon = base(
  <>
    <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
    <circle cx="16" cy="6" r="2" />
    <circle cx="10" cy="12" r="2" />
    <circle cx="18" cy="18" r="2" />
  </>
)
export const PlayIcon = base(<path d="M7 5v14l11-7Z" />)
export const MicIcon = base(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </>
)
export const MusicIcon = base(
  <>
    <path d="M9 18V5l11-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="17" cy="16" r="3" />
  </>
)
export const CheckIcon = base(<path d="M5 12.5 10 17 19 7" />)
export const SpeakerIcon = base(
  <>
    <path d="M11 5 6 9H3v6h3l5 4Z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
  </>
)
export const MoreIcon = base(
  <>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </>
)
