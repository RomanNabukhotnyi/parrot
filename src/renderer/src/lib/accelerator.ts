const isMac = window.api.platform === 'darwin'

const CODE_TO_KEY: Record<string, string> = {
  Space: 'Space',
  Enter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub',
  NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv',
  NumpadDecimal: 'numdec'
}

function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  if (/^Numpad[0-9]$/.test(code)) return 'num' + code.slice(6)
  return CODE_TO_KEY[code] ?? null
}

export type RecordResult =
  { kind: 'pending' } | { kind: 'done'; accelerator: string } | { kind: 'invalid'; reason: string }

/** Turns a keydown into an Electron accelerator, or explains why it can't be used. */
export function acceleratorFromEvent(e: KeyboardEvent): RecordResult {
  const key = keyFromCode(e.code)
  if (!key) return { kind: 'pending' } // modifier only, or unsupported key

  const mods: string[] = []
  if (e.ctrlKey) mods.push(isMac ? 'Control' : 'CommandOrControl')
  if (e.metaKey) mods.push(isMac ? 'CommandOrControl' : 'Super')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')

  const standalone = /^F\d+$/.test(key) || key.startsWith('num')
  const onlyShift = mods.length === 1 && mods[0] === 'Shift'
  if (!standalone && (mods.length === 0 || onlyShift)) {
    return {
      kind: 'invalid',
      reason: `Add ${isMac ? '⌘, ⌃ or ⌥' : 'Ctrl or Alt'}. Global hotkeys without one would block normal typing.`
    }
  }
  return { kind: 'done', accelerator: [...mods, key].join('+') }
}

const LABELS: Record<string, string> = isMac
  ? { CommandOrControl: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧', Super: '⌘' }
  : { CommandOrControl: 'Ctrl', Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Super: 'Win' }

const KEY_LABELS: Record<string, string> = {
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  Return: '↵',
  numadd: 'Num +',
  numsub: 'Num −',
  nummult: 'Num ×',
  numdiv: 'Num ÷',
  numdec: 'Num .'
}

export function formatAccelerator(accelerator: string): string {
  const parts = accelerator.split('+').map((part, i, all) => {
    if (i < all.length - 1) return LABELS[part] ?? part
    return KEY_LABELS[part] ?? part.replace(/^num(\d)$/, 'Num $1')
  })
  return parts.join(isMac ? '' : '+')
}
