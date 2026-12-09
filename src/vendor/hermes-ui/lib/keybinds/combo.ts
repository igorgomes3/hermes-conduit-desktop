/** Written for Conduit (not a copy): a key combination ("mod+shift+k") as the caps to show for it. */
const mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)

const MODIFIERS: Record<string, [string, string]> = { mod: ['⌘', 'Ctrl'], ctrl: ['⌃', 'Ctrl'], alt: ['⌥', 'Alt'], shift: ['⇧', 'Shift'], meta: ['⌘', 'Win'] }
const KEYS: Record<string, string> = { enter: '↵', escape: 'Esc', esc: 'Esc', backspace: '⌫', delete: 'Del', tab: 'Tab', space: 'Space', up: '↑', down: '↓', left: '←', right: '→', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→' }

export function formatModifierToken(token: string): string {
  const known = MODIFIERS[token.toLowerCase()]
  return known ? known[mac ? 0 : 1] : token
}

export function comboTokens(combo: string): string[] {
  const parts = combo.split('+')
  const base = parts.pop() ?? ''
  return [...parts.map(formatModifierToken), KEYS[base.toLowerCase()] ?? (base.length === 1 ? base.toUpperCase() : base)]
}

export function formatCombo(combo: string): string {
  return comboTokens(combo).join(mac ? '' : '+')
}
