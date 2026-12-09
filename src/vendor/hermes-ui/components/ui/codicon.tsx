/**
 * Written for Conduit (not a copy): a VS Code codicon by name, from the font
 * Hermes Desktop uses (@vscode/codicons). Hermes' own also has a pixel-art
 * twin for its other shell, which Conduit has no use for.
 */
import type * as React from 'react'
import { cn } from '@/lib/utils'

export interface CodiconProps extends React.HTMLAttributes<HTMLElement> {
  name: string
  size?: number | string
  spinning?: boolean
}

export function Codicon({ className, name, size, spinning, style, ...props }: CodiconProps) {
  const safe = typeof name === 'string' && /^[a-z0-9-]+$/.test(name) ? name : 'circle-outline'
  const sized = { ...(size != null && size !== '' ? { fontSize: size } : {}), ...style }
  return <i aria-hidden="true" className={cn('codicon', `codicon-${safe}`, spinning && 'codicon-modifier-spin', className)} style={sized} {...props} />
}

/** A codicon as an icon component, for rows that take one. */
export function codiconIcon(name: string) {
  function CodiconIcon({ className }: { className?: string }) {
    return <Codicon aria-hidden className={cn('leading-none', className)} name={name} size="1em" />
  }
  CodiconIcon.displayName = `Codicon(${name})`
  return CodiconIcon
}
