import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { keptPicture, pictureHost, readGatewayPicture } from '../state/gatewayPictures'
import { t } from '@shared/i18n'
import { copyPicture, pictureFileName, saveFromUrl } from '../state/saveMedia'
import { inSelectMenu } from './Select'

/** The profile whose files a transcript's pictures are read from. */
export const PictureProfile = createContext<string | undefined>(undefined)

/** Opens a picture over the window; Esc or a click closes it. */
const ViewerContext = createContext<(src: string, name: string) => void>(() => undefined)

/** Closes the open viewer; null while none shows. */
let closeViewer: (() => void) | null = null

// Listened for as this module loads, before any sheet or file viewer listens: an
// Escape with the viewer open closes the viewer alone, never the sheet under it.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    event => {
      if (event.key === 'Escape' && closeViewer && !inSelectMenu(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        closeViewer()
      }
    },
    true
  )
}

export function PictureViewerHost({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<{ src: string; name: string } | null>(null)
  useEffect(() => {
    if (!shown) return
    const close = () => setShown(null)
    closeViewer = close
    return () => {
      if (closeViewer === close) closeViewer = null
    }
  }, [shown])
  return (
    <ViewerContext.Provider value={(src, name) => setShown({ src, name })}>
      {children}
      {shown ? (
        <div className="picture-viewer" role="dialog" aria-label={shown.name} onClick={() => setShown(null)}>
          <img src={shown.src} alt={shown.name} />
          <div className="picture-viewer-actions">
            {/* Keyed by the picture: one opened from the keyboard while the viewer shows another starts at Copy. */}
            <ViewerCopy key={shown.src} src={shown.src} />
            <button
              className="picture-viewer-save"
              onClick={event => {
                event.stopPropagation()
                void saveFromUrl(shown.src, pictureFileName(shown.name, shown.src))
              }}
            >
              {t('Download')}
            </button>
          </div>
          <button className="picture-viewer-close" aria-label={t('Close')} onClick={() => setShown(null)}>
            ×
          </button>
        </div>
      ) : null}
    </ViewerContext.Provider>
  )
}

/**
 * The viewer's Copy, beside Download: the picture itself goes on the
 * clipboard, and the button says Copied (or Couldn't copy) for a moment. A
 * right-click on any picture has Copy Image too (src/main/editMenu.ts).
 */
function ViewerCopy({ src }: { src: string }) {
  const [note, setNote] = useState<{ copied: boolean } | null>(null)
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), 1500)
    return () => clearTimeout(timer)
  }, [note])
  return (
    <button
      className="picture-viewer-save"
      aria-live="polite"
      onClick={event => {
        event.stopPropagation()
        void copyPicture(src).then(copied => setNote({ copied }))
      }}
    >
      {note ? (note.copied ? t('Copied') : t("Couldn't copy")) : t('Copy')}
    </button>
  )
}

/** A picture drawn in place that opens larger when clicked. */
export function PictureImage({ src, name, title, className = 'sent-picture' }: { src: string; name: string; title?: string; className?: string }) {
  const open = useContext(ViewerContext)
  return (
    <button className={`picture-button ${className}`} title={title || name} onClick={() => open(src, name)}>
      <img src={src} alt={name} />
    </button>
  )
}

/**
 * A picture on the Hermes host, read through the dashboard; `fallback` while it loads or if it won't. `profile`
 * overrides the surrounding PictureProfile (a row from another profile's store), and `dashboard` reads it from
 * another combined dashboard through its kept connection.
 */
export function GatewayPicture({
  path,
  name,
  fallback,
  className,
  profile: ownProfile,
  dashboard
}: {
  path: string
  name: string
  fallback: ReactNode
  className?: string
  profile?: string
  dashboard?: string
}) {
  const shownProfile = useContext(PictureProfile)
  const profile = ownProfile ?? shownProfile
  const host = pictureHost()
  const [src, setSrc] = useState<string | null | undefined>(() => keptPicture(path, profile, dashboard))
  useEffect(() => {
    let live = true
    const known = keptPicture(path, profile, dashboard)
    if (known !== undefined) {
      setSrc(known)
      return
    }
    setSrc(undefined)
    void readGatewayPicture(path, profile, dashboard).then(url => {
      if (live) setSrc(url)
    })
    return () => {
      live = false
    }
  }, [path, profile, dashboard, host])
  return src ? <PictureImage src={src} name={name} className={className} /> : <>{fallback}</>
}
