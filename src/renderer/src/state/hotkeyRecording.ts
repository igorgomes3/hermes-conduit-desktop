/** Whether Settings is listening for a global shortcut's keys: the window's own shortcuts step aside. */
let recording = false

export function setHotkeyRecording(on: boolean): void {
  recording = on
}

export function hotkeyRecording(): boolean {
  return recording
}
