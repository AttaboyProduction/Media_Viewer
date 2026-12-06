export interface KeybindSpec {
  key: string
  ctrl: boolean
  shift: boolean
  alt: boolean
}

/** Named (non-character) keys a keybind may use. */
const NAMED_KEYS = new Set([
  'Enter',
  'Space',
  'Tab',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/**
 * The key identity a KeyboardEvent captures as: Numpad digits via e.code
 * (works with NumLock off, where e.key would be Home/ArrowLeft/...),
 * space as 'Space'; everything else as e.key (character or name).
 */
export function keybindKeyFromEvent(e: {
  code: string
  key: string
}): string | null {
  const numpad = /^Numpad([0-9])$/.exec(e.code)
  if (numpad) return `Num${numpad[1]}`
  if (e.key === ' ') return 'Space'
  return e.key || null
}

/** Keys the viewer already owns; the capture UI refuses these outright. Bare only. */
const RESERVED_BARE_KEYS = new Set([
  'F',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Delete',
  'Escape',
  'Backspace',
])

/**
 * True when a captured key must be refused. 1–5 / Num1–5 bare are the viewer's
 * rating keys; F, arrows, Delete are viewer shortcuts; Escape cancels capture
 * and Backspace clears. Modifier chords unlock everything (Ctrl+1 etc.).
 */
export function isReservedKeybindKey(key: string, hasModifier = false): boolean {
  if (hasModifier) return false
  if (/^[1-5]$/.test(key)) return true
  if (/^Num[1-5]$/.test(key)) return true
  return RESERVED_BARE_KEYS.has(key)
}

/** Canonical stored form: modifiers first in Ctrl+Shift+Alt order, then the key. */
export function formatKeybindSpec(spec: KeybindSpec): string {
  const parts: string[] = []
  if (spec.ctrl) parts.push('Ctrl')
  if (spec.shift) parts.push('Shift')
  if (spec.alt) parts.push('Alt')
  parts.push(/^[a-z]$/i.test(spec.key) ? spec.key.toUpperCase() : spec.key)
  return parts.join('+')
}

/**
 * Parse a stored keybind. Modifier prefixes are stripped in canonical order so
 * the '+' key itself survives ('Ctrl++' parses fine). Accepts letters A–Z,
 * digits 0–9, Numpad digits (Num0–Num9), named keys, and any printable symbol.
 */
export function parseKeybindSpec(value: string): KeybindSpec | null {
  let rest = value.trim()
  let ctrl = false
  let shift = false
  let alt = false
  for (;;) {
    if (rest.startsWith('Ctrl+')) {
      ctrl = true
      rest = rest.slice(5)
    } else if (rest.startsWith('Shift+')) {
      shift = true
      rest = rest.slice(6)
    } else if (rest.startsWith('Alt+')) {
      alt = true
      rest = rest.slice(4)
    } else {
      break
    }
  }
  if (!rest) return null
  let key = rest === ' ' ? 'Space' : rest
  if (/^[a-z]$/i.test(key)) key = key.toUpperCase()
  const valid =
    NAMED_KEYS.has(key) ||
    /^Num[0-9]$/.test(key) ||
    (key.length === 1 && key.charCodeAt(0) >= 32)
  if (!valid) return null
  return { key, ctrl, shift, alt }
}

export function formatKeybindDisplay(value: string): string {
  const spec = parseKeybindSpec(value)
  return spec ? formatKeybindSpec(spec) : value
}

/** True when a KeyboardEvent matches a stored keybind spec. */
export function eventMatchesKeybind(event: KeyboardEvent, value: string): boolean {
  const spec = parseKeybindSpec(value)
  if (!spec) return false
  if (event.ctrlKey !== spec.ctrl) return false
  if (event.shiftKey !== spec.shift) return false
  if (event.altKey !== spec.alt) return false
  if (/^Num[0-9]$/.test(spec.key)) {
    return event.code === `Numpad${spec.key.slice(3)}`
  }
  if (spec.key === 'Space') {
    return event.key === ' ' || event.code === 'Space'
  }
  if (NAMED_KEYS.has(spec.key)) {
    return event.key === spec.key
  }
  return event.key.toUpperCase() === spec.key
}
