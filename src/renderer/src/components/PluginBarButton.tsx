/**
 * The rail's button for what Hermes Desktop plugins put in Hermes' status
 * bar and title bar (plugins/barItems.ts). It shows only while a plugin has
 * such an item, and opens a small list of them beside the rail.
 *
 * The list stays mounted while it is closed: Hermes keeps a title bar piece
 * mounted for as long as it is registered, and a piece counts on that (its
 * effects run once, not at every opening).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { $contributions, routeFor } from '../plugins/contributions'
import { barBadge, barItems, barStep, type BarItem, type BarMenuLine } from '../plugins/barItems'
import { host, useValue } from '../plugins/sdk'
import { entryFor, pluginSettingsPages, pluginSettingsTarget } from '../plugins/settingsPages'
import { PluginBoundary, PluginPiece } from './PluginPiece'

/** Whether `host.navigate` has somewhere to take this path: a plugin's page, or a plugin's settings page. */
const goes = (to: string): boolean => {
  if (routeFor($contributions.get(), to)) return true
  const settings = pluginSettingsTarget(to)
  // A link to the settings page of a plugin that has none goes nowhere either.
  return !!settings && (!settings.plugin || !!entryFor(pluginSettingsPages($contributions.get()), settings))
}
const stepOf = (target: BarItem | BarMenuLine) => barStep(target, goes)

function take(target: BarItem | BarMenuLine, shiftKey: boolean): void {
  const step = stepOf(target)
  if (step === 'run') (target.run as (modifiers: { shiftKey: boolean }) => void)({ shiftKey })
  else if (step === 'to') host.navigate(target.to)
  else if (step === 'href') window.open(target.href, '_blank', 'noopener,noreferrer')
}

/** Something a plugin handed over to be drawn (a label, an icon), with a throw caught in place. */
function Given({ item, what, children }: { item: BarItem; what: string; children: unknown }) {
  if (children == null || children === false) return null
  return (
    <PluginBoundary name={item.pluginId} what={what}>
      {children as ReactNode}
    </PluginBoundary>
  )
}

function Row({ item, shown, close }: { item: BarItem; shown: boolean; close: () => void }) {
  const [open, setOpen] = useState(false)
  // The list opens with every row folded, whatever was open when it closed.
  useEffect(() => {
    if (!shown) setOpen(false)
  }, [shown])
  const more = item.menu.length > 0 || !!item.menuContent
  if (item.render) return <PluginPiece pluginId={item.pluginId} pieceKey={item.key} render={item.render} what="its bar item" />
  const pick = (shiftKey: boolean) => {
    if (more) return setOpen(now => !now)
    if (!stepOf(item)) return
    close()
    take(item, shiftKey)
  }
  return (
    <div className="hp-surface plugin-bar-item" data-plugin-bar-item={item.key}>
      <button className="plugin-bar-row" title={item.title || undefined} disabled={item.disabled || (!more && !stepOf(item))} aria-expanded={more ? open : undefined} onClick={event => pick(event.shiftKey)}>
        <span className="plugin-bar-icon" aria-hidden="true">
          <Given item={item} what="its bar item's icon">
            {item.icon}
          </Given>
        </span>
        <span className="plugin-bar-label">
          <Given item={item} what="its bar item's label">
            {item.label ?? item.title}
          </Given>
        </span>
        <span className="plugin-bar-detail">
          <Given item={item} what="its bar item's detail">
            {item.detail}
          </Given>
        </span>
        {item.badge ? <span className="plugin-bar-count">{item.badge > 99 ? '99+' : item.badge}</span> : null}
      </button>
      {open && item.menu.length ? (
        <div className="plugin-bar-lines" role="group">
          {item.menu.map(line => (
            <button
              key={line.id}
              className="plugin-bar-line"
              title={line.title || undefined}
              disabled={!stepOf(line)}
              aria-pressed={line.checked || undefined}
              onClick={() => {
                close()
                take(line, false)
              }}
            >
              {line.label}
            </button>
          ))}
        </div>
      ) : null}
      {open && item.menuContent ? <PluginPiece pluginId={item.pluginId} pieceKey={`${item.key}:menu`} render={() => item.menuContent?.(() => setOpen(false))} what="its bar item's panel" /> : null}
    </div>
  )
}

export function PluginBarButton() {
  const items = barItems(useValue($contributions))
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null)
  const none = items.length === 0
  useEffect(() => {
    if (none) setOpen(false)
  }, [none])
  // Beside the button, its foot level with the button's.
  useLayoutEffect(() => {
    if (!open || !button.current) return
    const place = () => {
      const rect = button.current?.getBoundingClientRect()
      if (!rect) return
      // Kept inside a narrow window, as the rail's own menu is.
      const width = list.current?.offsetWidth || 240
      setAt({ left: Math.max(8, Math.min(rect.right + 10, window.innerWidth - width - 8)), bottom: Math.max(8, window.innerHeight - rect.bottom) })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])
  useEffect(() => {
    if (!open) return
    // A plugin's own menu or dialog opens outside the list; a press or a key there is its own, not the list's.
    const inOverlay = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"]')
    const away = (event: PointerEvent) => {
      const target = event.target as Node
      if (list.current?.contains(target) || button.current?.contains(target) || inOverlay(target)) return
      setOpen(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || inOverlay(event.target)) return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  if (none) return null
  const badge = barBadge(items)
  return (
    <>
      <button ref={button} className="railbtn rail-plugin-bar" data-plugin-bar="" aria-label={t('Plugin items')} title={t('Plugin items')} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(now => !now)}>
        <span className="codicon codicon-extensions rail-plugin-icon" aria-hidden="true" />
        {badge ? <span className="badge">{badge > 99 ? '99+' : badge}</span> : null}
      </button>
      <div ref={list} className="plugin-bar-list" role="group" aria-label={t('Plugin items')} hidden={!open} style={at ? { left: at.left, bottom: at.bottom } : undefined}>
        {items.map(item => (
          <Row key={item.key} item={item} shown={open} close={() => setOpen(false)} />
        ))}
      </div>
    </>
  )
}
