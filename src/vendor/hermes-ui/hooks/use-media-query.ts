/** Written for Conduit (not a copy): whether a media query matches now, kept current. */
import { useEffect, useState } from 'react'

const matchesQuery = (query: string) => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches

/** Read when an animation starts: the system setting can change while Conduit runs. */
export const prefersReducedMotion = () => matchesQuery('(prefers-reduced-motion: reduce)')

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchesQuery(query))
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const media = window.matchMedia(query)
    const onChange = () => setMatches(media.matches)
    setMatches(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [query])
  return matches
}
