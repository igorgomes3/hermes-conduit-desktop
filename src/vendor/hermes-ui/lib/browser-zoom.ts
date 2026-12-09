/**
 * Written for Conduit (not a copy): Hermes' Webapp zooms its page with CSS
 * and converts measurements back; Conduit's window is never zoomed that way,
 * so a box is the box the browser reports.
 */
export interface LayoutRect {
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}

export function layoutRect(element: Element): LayoutRect {
  const { bottom, height, left, right, top, width } = element.getBoundingClientRect()
  return { bottom, height, left, right, top, width }
}

export function layoutViewport(
  viewport: { height: number; width: number } = { height: window.innerHeight, width: window.innerWidth },
  _element?: Element | null
): { height: number; width: number } {
  return viewport
}

export function onBrowserZoomSettled(callback: () => void): () => void {
  callback()
  return () => {}
}
