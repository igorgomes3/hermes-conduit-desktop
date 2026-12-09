/**
 * Written for Conduit (not a copy): the few icons Hermes Desktop's controls
 * take from its icon set, drawn here so its whole set needn't come along.
 */
import type { ComponentType, SVGAttributes } from 'react'

export type IconComponent = ComponentType<{ className?: string; size?: number | string } & SVGAttributes<SVGSVGElement>>

const icon = (name: string, body: React.ReactNode): IconComponent => {
  function Icon({ size = 16, ...rest }: { className?: string; size?: number | string } & SVGAttributes<SVGSVGElement>) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
        {body}
      </svg>
    )
  }
  Icon.displayName = name
  return Icon
}

export const X = icon('X', <path d="M6 6l12 12M18 6L6 18" />)
export const Check = icon('Check', <path d="M5 12.5l4.5 4.5L19 7.5" />)
export const Copy = icon(
  'Copy',
  <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </>
)
export const Loader2 = icon('Loader2', <path d="M21 12a9 9 0 1 1-6.2-8.56" />)
export const AlertTriangle = icon(
  'AlertTriangle',
  <>
    <path d="M12 4L2.5 20h19L12 4z" />
    <path d="M12 10v4M12 17.5v.01" />
  </>
)
export const Search = icon(
  'Search',
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </>
)
