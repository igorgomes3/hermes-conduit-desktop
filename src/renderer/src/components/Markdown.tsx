import { createContext, isValidElement, memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { looksLikePath } from '../state/workspace'
import type { FileLinkActions } from '../state/linkOpener'
import { faviconFailed, faviconUrl, fileType } from '../state/linkMarks'
import { remarkDesktopCards } from '../state/desktopCards'
import { remarkHtmlTags, withFoldsApart } from '../state/htmlInReplies'
import { replySyntaxPlugins } from '../state/replyMarkdown'
import { markdownBlocks } from '../state/markdownBlocks'
import { withMathMarked } from '../state/replyMath'
import { rememberSvgBlockView, svgBlockView, svgPicture } from '../state/svgReply'
import { rehypeTextDirection } from '../state/textDirection'
import { DesktopCard } from './DesktopCard'
import { pulseAddedText } from '../state/pulseAdded'
import { isMermaidClass, MermaidDiagram } from './MermaidDiagram'
import { PictureImage, PictureMosaic, pictureFrom } from './Picture'
import { Icon } from './icons'
import { SESSION_LINK, sessionInLink } from '../state/workLinks'
import { pagedPictureAddress } from '../state/chatPictures'
import { WorkLinks } from './WorkLinkCard'
import { locale, t } from '@shared/i18n'

// A single newline is a line break, as replies are written for chat, not for a page.
// The few tags that read as text draw (htmlInReplies); any other HTML stays text.
// Only ~~two tildes~~ strike text: a lone ~ is a range or "about" (10~20분, ~¥500), as in
// Hermes Desktop and on the phone (issue 825).
// Math reads as on the phone (issue 3572): withMathMarked writes each formula as `$$…$$`, so
// single dollars are off and a price never opens one. KaTeX draws it; a formula it can't
// read shows its source.
const plugins: Options['remarkPlugins'] = [...replySyntaxPlugins, remarkDesktopCards, remarkHtmlTags]
// Each block reads right to left or left to right from its first letter (textDirection, desktop #943).
const rehypePlugins: Options['rehypePlugins'] = [
  [rehypeKatex, { throwOnError: false, errorColor: 'inherit', strict: 'ignore' }],
  rehypeTextDirection
]

/** Opens a file path a reply names in inline code, in the Folder, and its right-click menu; null where there's no folder. */
export const FileLinks = createContext<FileLinkActions | null>(null)

/** A file's type beside its name (issue 455): its extension in capitals, the type's name on hover. */
function FileType({ path }: { path: string }) {
  const type = fileType(path)
  return type ? (
    <span className="file-type" title={type.name} aria-hidden="true">
      {type.label}
    </span>
  ) : null
}

/** Inline code: a link when it names a file and there's a Folder to open it in; a file's name carries its type. */
function Code({ className, children }: { className?: string; children?: ReactNode }) {
  const links = useContext(FileLinks)
  const text = typeof children === 'string' ? children : Array.isArray(children) && children.every(c => typeof c === 'string') ? children.join('') : null
  // A block's code ends with its newline, and carries its language.
  const path = text && !className && !text.includes('\n') && looksLikePath(text) ? text : null
  if (links && path) {
    return (
      <code
        className="file-link"
        role="link"
        tabIndex={0}
        title={path}
        onClick={() => links.open(path)}
        onContextMenu={e => {
          // Show in Folder, Show in Finder or Explorer when Hermes is this computer, Copy Path (desktop issue 686).
          e.preventDefault()
          e.stopPropagation()
          links.menu(path)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') links.open(path)
          else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault()
            const box = e.currentTarget.getBoundingClientRect()
            links.menu(path, { x: box.left, y: box.bottom })
          }
        }}
      >
        <FileType path={path} />
        {path}
      </code>
    )
  }
  if (path) {
    return (
      <code className={className}>
        <FileType path={path} />
        {children}
      </code>
    )
  }
  return <code className={className}>{children}</code>
}

/** A site's own icon before a link to it (issue 455); nothing where it has none, or can't be asked. */
function Favicon({ href }: { href?: string }) {
  const [failed, setFailed] = useState(false)
  const src = failed ? null : faviconUrl(href)
  return src ? (
    <img
      className="link-favicon"
      src={src}
      alt=""
      width={14}
      height={14}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        faviconFailed(href)
        setFailed(true)
      }}
    />
  ) : null
}

/** The text inside a node, as a code block's children hold it. */
export function plainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(plainText).join('')
  if (isValidElement(node)) return plainText((node.props as { children?: ReactNode }).children)
  return ''
}

/** What a code block's Copy takes: its code as written, without the newline a fence's code ends with. */
export function codeToCopy(children: ReactNode): string {
  return plainText(children).replace(/\n$/, '')
}

/** A code block with a Copy button that is always shown, so a draft or a command can be taken in one tap. */
function Pre({ children }: { children?: ReactNode }) {
  // Read on each draw: `children` is a new node every time, so a memo on it never held.
  const code = codeToCopy(children)
  // The code copied (or the code whose copy failed), and a count, so a second
  // click restarts the 1.5 s note rather than ending the first one's. The note
  // shows only while the block still holds that code: a surface that swaps one
  // text for another in place reuses this block, and its new code hasn't been
  // copied.
  const [copied, setCopied] = useState<{ code: string; n: number; failed?: true } | null>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  // A write that lands after the block has gone changes nothing.
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const noted = copied?.code === code ? copied : null
  const shown = !!noted && !noted.failed
  const failed = !!noted?.failed
  // An icon on screen, so the button doesn't compete with the code; its words are
  // for screen readers: the label, and "Copied" (or that it couldn't) announced
  // while the mark shows.
  return (
    <div className="code-block">
      <button
        type="button"
        className={shown ? 'code-copy copied' : failed ? 'code-copy failed' : 'code-copy'}
        aria-label={t('Copy')}
        title={failed ? t("Couldn't copy") : t('Copy')}
        onClick={() =>
          void navigator.clipboard.writeText(code).then(
            () => here.current && setCopied(c => ({ code, n: (c?.n ?? 0) + 1 })),
            () => here.current && setCopied(c => ({ code, n: (c?.n ?? 0) + 1, failed: true }))
          )
        }
      >
        <Icon name={shown ? 'check' : failed ? 'close' : 'copy'} />
      </button>
      <span className="sr-only" aria-live="polite">
        {shown ? t('Copied') : failed ? t("Couldn't copy") : ''}
      </span>
      <pre>{children}</pre>
    </div>
  )
}

/** The source of a fenced `svg` block, or null where a block holds any other code. */
function svgSource(children: ReactNode): string | null {
  const code = Array.isArray(children) && children.length === 1 ? children[0] : children
  if (!isValidElement(code)) return null
  const className = (code.props as { className?: string }).className
  return className?.split(' ').includes('language-svg') ? codeToCopy(code) : null
}

/** A fenced `svg` block drawn as a picture (issue 1169); its source one click away, and the block as code where the SVG isn't safe or won't draw. */
function SvgBlock({ url, title, code, children }: { url: string; title: string; code: string; children?: ReactNode }) {
  // Kept by the block's source: a streamed reply remounts its blocks when it settles.
  const [view, setView] = useState(() => svgBlockView(code))
  const show = (next: 'source' | 'broken' | undefined) => {
    rememberSvgBlockView(code, next)
    setView(next)
  }
  if (view) {
    return (
      <>
        <Pre>{children}</Pre>
        {view !== 'broken' && (
          <button type="button" className="svg-toggle" onClick={() => show(undefined)}>
            {t('Image')}
          </button>
        )}
      </>
    )
  }
  return (
    <div className="svg-block">
      <img src={url} alt={title || t('Image')} draggable={false} onError={() => show('broken')} />
      <button type="button" className="svg-toggle" onClick={() => show('source')}>
        {t('Show Source')}
      </button>
    </div>
  )
}

/** A reply's code block: an `svg` one as a picture where it is safe to draw, else code with Copy. */
function CodeOrSvg({ children }: { children?: ReactNode }) {
  const source = svgSource(children)
  const picture = source === null ? null : svgPicture(source)
  return picture ? (
    <SvgBlock key={source} url={picture.url} title={picture.title} code={source!}>
      {children}
    </SvgBlock>
  ) : (
    <Pre>{children}</Pre>
  )
}

/** A link to a chat (`conduit://session/…`): opens it in the chat's column, where there is one; plain words elsewhere. */
function ChatLink({ href, icons, children }: { href: string; icons: boolean; children?: ReactNode }) {
  const actions = useContext(WorkLinks)
  const session = sessionInLink(href)
  if (!actions || !session) return <span>{children}</span>
  return (
    <a
      href={href}
      className="chat-link"
      onClick={e => {
        e.preventDefault()
        actions.open(session.sessionId, session.profile)
      }}
    >
      <InLink.Provider value={icons ? 'icon' : 'picture'}>{children}</InLink.Provider>
    </a>
  )
}

/**
 * Set inside a link: a picture there is part of the link, so a click follows it. Beside the
 * link's words it's the link's icon, the text's height (issue 3485); a link that is only a
 * picture draws it as a reply's picture.
 */
const InLink = createContext<false | 'picture' | 'icon'>(false)

/** A hast node, as react-markdown hands it to a component. */
type HastNode = { type: string; tagName?: string; value?: string; properties?: { src?: unknown; alt?: unknown }; children?: HastNode[] }

/**
 * The pictures of a paragraph that holds only pictures, two or more (line breaks
 * and spaces between them allowed), to draw as one mosaic as a reply's `MEDIA:`
 * pictures are (desktop#1161); null for any other paragraph.
 */
export function paragraphPictures(node?: HastNode): { src: string; name: string }[] | null {
  const pictures: { src: string; name: string }[] = []
  for (const child of node?.children ?? []) {
    if (child.type === 'element' && child.tagName === 'img') {
      const src = child.properties?.src
      if (typeof src !== 'string' || !src || !urlTransform(src) || !pagedPictureAddress(src)) return null
      const alt = child.properties?.alt
      pictures.push({ src, name: typeof alt === 'string' && alt ? alt : t('Image') })
    } else if (child.type === 'element' && child.tagName === 'br') continue
    else if (child.type === 'text' && !(child.value ?? '').trim()) continue
    else return null
  }
  return pictures.length > 1 ? pictures : null
}

/**
 * Whether a link holds a picture that draws and words beside it, `[![T3](…/favicon.png) Open in T3](…)`.
 * A picture whose address is refused draws nothing, so the link keeps its site's icon.
 */
export function pictureBesideWords(node?: HastNode): boolean {
  let pictures = 0
  let words = ''
  const walk = (n: HastNode) => {
    const src = n.properties?.src
    if (n.type === 'element' && n.tagName === 'img') {
      if (typeof src === 'string' && src && urlTransform(src)) pictures++
    }
    else if (n.type === 'text') words += n.value ?? ''
    n.children?.forEach(walk)
  }
  node?.children?.forEach(walk)
  return pictures > 0 && words.trim() !== ''
}

/** A picture beside a link's words: in the line at the text's height, its alt text if it won't load. */
function LinkIcon({ src, name, title }: { src: string; name: string; title?: string }) {
  // The address that failed, so a new address at the same place gets its own try.
  const [failed, setFailed] = useState<string | null>(null)
  if (failed === src) return <>{name}</>
  return (
    <img
      className="link-icon"
      src={src}
      alt={name}
      title={title || name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  )
}

/** A Markdown picture: a reply's picture that opens larger, or inside a link the same picture as the link's (Eric 2026-11-27), or the link's icon beside its words (issue 3485). */
function MarkdownPicture({ src, name, title }: { src: string; name: string; title?: string }) {
  const inLink = useContext(InLink)
  if (inLink === 'icon') return <LinkIcon src={src} name={name} title={title} />
  return inLink ? (
    <span className="reply-picture linked-picture">
      <img src={src} alt={name} title={title || name} />
    </span>
  ) : (
    <PictureImage src={src} name={name} title={title} className="reply-picture" />
  )
}

// Links to chats stay links; anything else as react-markdown allows it.
const urlTransform = (url: string) => (url.startsWith(SESSION_LINK) ? url : defaultUrlTransform(url))

// Made once, so each element keeps its component across renders: a streaming
// reply redraws its last block, and a fresh renderer would remount its Copy button.
const components: Components = {
  // A link with its own icon beside its words (issue 3485) shows that, not its site's.
  a: ({ href, children, node }) => {
    const icons = pictureBesideWords(node as HastNode | undefined)
    return href?.startsWith(SESSION_LINK) ? (
      <ChatLink href={href} icons={icons}>
        {children}
      </ChatLink>
    ) : (
      <a href={href} target="_blank" rel="noreferrer">
        {icons ? null : <Favicon href={href} />}
        <InLink.Provider value={icons ? 'icon' : 'picture'}>{children}</InLink.Provider>
      </a>
    )
  },
  // A paragraph of pictures alone, two or more, is one mosaic (desktop#1161).
  p: ({ node, children, ...props }) => {
    const pictures = paragraphPictures(node as HastNode | undefined)
    return pictures ? (
      <PictureMosaic className="reply-mosaic" pictures={pictures.map(picture => pictureFrom(picture.src, picture.name))} />
    ) : (
      <p {...props}>{children}</p>
    )
  },
  // A ```mermaid block draws as its diagram, its source shown until then or where it can't (desktop issue 1043);
  // a ```svg block draws as a picture where it can (CodeOrSvg, issue 1169).
  pre: ({ children }) =>
    isValidElement(children) && isMermaidClass((children.props as { className?: unknown }).className) ? (
      <MermaidDiagram source={codeToCopy(children)} fallback={<Pre>{children}</Pre>} />
    ) : (
      <CodeOrSvg>{children}</CodeOrSvg>
    ),
  code: ({ className, children }) => <Code className={className}>{children}</Code>,
  // A Markdown picture draws as a reply's picture: never wider than its column, a click opens it larger.
  img: ({ src, alt, title }) =>
    typeof src === 'string' && src ? <MarkdownPicture src={src} name={alt || t('Image')} title={title} /> : alt ? <>{alt}</> : null,
  // A directive only Hermes Desktop draws: its card (remarkDesktopCards).
  ...({
    'desktop-card': ({ node }: { node?: { properties?: Record<string, unknown> } }) => {
      const p = node?.properties ?? {}
      return <DesktopCard name={String(p.dataName ?? '')} source={String(p.dataSource ?? '')} id={String(p.dataId ?? '')} />
    },
    // The plugin's line for something added to Pulse (pulseAdded.ts).
    'pulse-added': ({ node }: { node?: { properties?: Record<string, unknown> } }) => {
      const p = node?.properties ?? {}
      const error = String(p.dataError ?? '')
      const at = Number(p.dataAt) || undefined
      return (
        <span className={`pulse-added-line${error ? ' refused' : ''}`}>
          <Icon name="pulse" />
          {pulseAddedText(error ? { error } : { at }, Date.now(), locale())}
        </span>
      )
    }
  } as object)
}

/** A reply's markdown. Its text tags draw (htmlInReplies), other raw HTML stays text; links open in the browser, links to chats in the app. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={plugins}
      rehypePlugins={rehypePlugins}
      urlTransform={urlTransform}
      components={components}
    >
      {withMathMarked(withFoldsApart(text))}
    </ReactMarkdown>
  )
})

/** A streaming reply's markdown: each settled block drawn once and kept, the open last one parsed per change (markdownBlocks). */
export function StreamingMarkdown({ text }: { text: string }) {
  const blocks = markdownBlocks(text)
  return (
    <>
      {blocks.map((block, i) => (
        <Markdown key={i} text={block} />
      ))}
    </>
  )
}
