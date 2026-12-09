/** Written for Conduit (not a copy): a computer has nothing to tap back with. */
export type HapticIntent = string
export function triggerHaptic(_intent: HapticIntent = 'selection'): void {}
