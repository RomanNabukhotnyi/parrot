// Full class names so Tailwind can find them.
export const COLORS = {
  sky: {
    dot: 'bg-sky-400',
    ring: 'ring-sky-400',
    bar: 'bg-sky-400/20',
    text: 'text-sky-300',
    soft: 'bg-sky-400/15',
    fill: 'bg-sky-400/25'
  },
  violet: {
    dot: 'bg-violet-400',
    ring: 'ring-violet-400',
    bar: 'bg-violet-400/20',
    text: 'text-violet-300',
    soft: 'bg-violet-400/15',
    fill: 'bg-violet-400/25'
  },
  rose: {
    dot: 'bg-rose-400',
    ring: 'ring-rose-400',
    bar: 'bg-rose-400/20',
    text: 'text-rose-300',
    soft: 'bg-rose-400/15',
    fill: 'bg-rose-400/25'
  },
  amber: {
    dot: 'bg-amber-400',
    ring: 'ring-amber-400',
    bar: 'bg-amber-400/20',
    text: 'text-amber-300',
    soft: 'bg-amber-400/15',
    fill: 'bg-amber-400/25'
  },
  emerald: {
    dot: 'bg-emerald-400',
    ring: 'ring-emerald-400',
    bar: 'bg-emerald-400/20',
    text: 'text-emerald-300',
    soft: 'bg-emerald-400/15',
    fill: 'bg-emerald-400/25'
  },
  orange: {
    dot: 'bg-orange-400',
    ring: 'ring-orange-400',
    bar: 'bg-orange-400/20',
    text: 'text-orange-300',
    soft: 'bg-orange-400/15',
    fill: 'bg-orange-400/25'
  },
  fuchsia: {
    dot: 'bg-fuchsia-400',
    ring: 'ring-fuchsia-400',
    bar: 'bg-fuchsia-400/20',
    text: 'text-fuchsia-300',
    soft: 'bg-fuchsia-400/15',
    fill: 'bg-fuchsia-400/25'
  },
  lime: {
    dot: 'bg-lime-400',
    ring: 'ring-lime-400',
    bar: 'bg-lime-400/20',
    text: 'text-lime-300',
    soft: 'bg-lime-400/15',
    fill: 'bg-lime-400/25'
  }
} as const

export type ColorName = keyof typeof COLORS
export const COLOR_NAMES = Object.keys(COLORS) as ColorName[]

export function colorOf(sound: { id: string; color: string | null }): ColorName {
  if (sound.color && sound.color in COLORS) return sound.color as ColorName
  let hash = 0
  for (const ch of sound.id) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return COLOR_NAMES[Math.abs(hash) % COLOR_NAMES.length]
}
