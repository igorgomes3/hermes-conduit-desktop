// A small Hermes Desktop plugin, as one would sit in a Hermes home under
// desktop-plugins/tide-table/plugin.js. The demo serves it only when the
// address asks for it (?plugins), so scripts/demo-smoke.mjs can check that a
// plugin's page, settings page, Appearance card, theme, command and shortcut
// work in a built Conduit.
import {
  APPEARANCE_AREAS,
  COMPOSER_AREAS,
  SESSION_ROW_AREAS,
  KEYBINDS_AREA,
  PALETTE_AREA,
  PANES_AREA,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  STATUSBAR_AREAS,
  THEMES_AREA,
  TITLEBAR_AREAS,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ListRow,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tip,
  ToggleRow,
  host,
  useTheme,
  useValue
} from '@hermes/plugin-sdk'
import { useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const TIDES = [
  ['04:12', 'Low', '0.4 m'],
  ['10:31', 'High', '3.1 m'],
  ['16:40', 'Low', '0.6 m'],
  ['22:58', 'High', '2.9 m']
]

function TideLog() {
  // The pane's own id is `<plugin id>:<the id it registered>`.
  const shown = useValue(host.paneVisibility('tide-table:log'))
  const [notes, setNotes] = useState(0)
  return jsxs('div', {
    'data-tide-log': '',
    className: 'flex flex-col gap-3 p-4',
    children: [
      jsx('h2', { className: 'text-lg font-semibold', children: 'Tide log' }),
      jsx('p', { className: 'text-sm text-muted-foreground', children: shown ? 'On screen beside the chat.' : 'Not on screen.' }),
      jsx('ul', {
        className: 'flex flex-col gap-1 text-sm',
        children: TIDES.map(([time, kind, height]) => jsxs('li', { className: 'flex justify-between', children: [jsx('span', { children: `${time} ${kind}` }), jsx('span', { className: 'text-muted-foreground', children: height })] }, time))
      }),
      jsx(Button, { size: 'sm', variant: 'outline', onClick: () => setNotes(n => n + 1), children: 'Add a note' }),
      jsxs('p', { className: 'text-xs text-muted-foreground', children: ['Notes: ', notes] })
    ]
  })
}

function TidePage() {
  const profile = useValue(host.state.profile)
  const { themeName, availableThemes } = useTheme()
  const [marked, setMarked] = useState(0)
  return jsxs('div', {
    className: 'flex flex-col gap-4 p-6',
    children: [
      jsx('h1', { className: 'text-2xl font-semibold', children: 'Tide table' }),
      jsxs('p', { className: 'text-sm text-muted-foreground', children: ['For ', profile, ', in the ', themeName, ' look of ', availableThemes.length, '.'] }),
      jsx('ul', {
        className: 'grid grid-cols-2 gap-3',
        children: TIDES.map(([time, kind, height]) =>
          jsxs('li', { className: 'rounded-lg border p-3 flex items-center justify-between', children: [jsx('span', { className: 'font-mono', children: time }), jsxs('span', { children: [kind, ' ', height] })] }, time)
        )
      }),
      jsxs('div', { className: 'flex items-center gap-3', children: [jsx(Button, { onClick: () => setMarked(n => n + 1), children: 'Mark a tide' }), jsxs('span', { 'data-marked': marked, children: ['Marked ', marked] })] }),
      jsx('span', { className: 'animate-pulse text-xs', children: 'Listening for the harbor gauge' })
    ]
  })
}

// Its settings, built from Hermes Desktop's own controls, kept in the plugin's storage.
function TideSettings({ storage }) {
  const [alerts, setAlerts] = useState(() => storage.get('alerts', false))
  const [units, setUnits] = useState(() => storage.get('units', 'm'))
  const [port, setPort] = useState(() => storage.get('port', 'harbor'))
  const [spring, setSpring] = useState(false)
  const [open, setOpen] = useState(false)
  const [last, setLast] = useState('')
  const keep = (name, set) => value => {
    storage.set(name, value)
    set(value)
  }
  return jsxs('div', {
    className: 'flex flex-col',
    'data-tide-settings': '',
    children: [
      jsx(ToggleRow, { label: 'Tide alerts', description: 'Tell me before each high tide.', checked: alerts, onChange: keep('alerts', setAlerts) }),
      jsx(ListRow, {
        title: 'Units',
        description: 'How heights are shown.',
        action: jsx(SegmentedControl, { value: units, onChange: keep('units', setUnits), options: [{ id: 'm', label: 'Meters' }, { id: 'ft', label: 'Feet' }] })
      }),
      jsx(ListRow, {
        title: 'Port',
        action: jsxs(Select, {
          value: port,
          onValueChange: keep('port', setPort),
          children: [
            jsx(SelectTrigger, { 'aria-label': 'Port', className: 'w-40', children: jsx(SelectValue, {}) }),
            jsxs(SelectContent, { children: [jsx(SelectItem, { value: 'harbor', children: 'Harbor' }), jsx(SelectItem, { value: 'lighthouse', children: 'Lighthouse' })] })
          ]
        })
      }),
      jsx(ListRow, {
        title: 'Spring tides only',
        action: jsx(Checkbox, { 'aria-label': 'Spring tides only', checked: spring, onCheckedChange: on => setSpring(on === true) })
      }),
      jsx(ListRow, {
        title: 'Gauge',
        description: last ? `Last: ${last}` : 'Nothing done yet.',
        action: jsxs('div', {
          className: 'flex items-center gap-2',
          children: [
            jsx(Tip, { label: 'Read the gauge again', children: jsx(Button, { variant: 'outline', size: 'sm', onClick: () => setOpen(true), children: 'About the gauge' }) }),
            jsxs(DropdownMenu, {
              children: [
                jsx(DropdownMenuTrigger, { asChild: true, children: jsx(Button, { variant: 'outline', size: 'sm', children: 'More' }) }),
                jsxs(DropdownMenuContent, { children: [jsx(DropdownMenuItem, { onSelect: () => setLast('Recalibrated'), children: 'Recalibrate' }), jsx(DropdownMenuItem, { onSelect: () => setLast('Reset'), children: 'Reset' })] })
              ]
            })
          ]
        })
      }),
      jsx(Dialog, {
        open,
        onOpenChange: setOpen,
        children: jsxs(DialogContent, {
          children: [jsxs(DialogHeader, { children: [jsx(DialogTitle, { children: 'Harbor gauge' }), jsx(DialogDescription, { children: 'Reads the water level every ten minutes.' })] })]
        })
      })
    ]
  })
}

export default {
  id: 'tide-table',
  name: 'Tide Table',
  register(ctx) {
    ctx.registerSettingsPage?.({
      id: 'settings',
      title: 'Tide Table',
      icon: 'pulse',
      render: () => jsx(TideSettings, { storage: ctx.storage }),
      children: [{ id: 'about', title: 'About', render: () => jsx('p', { className: 'text-sm text-muted-foreground', children: 'Tide times for the harbor.' }) }]
    })
    ctx.registerMany([
      { id: 'page', area: ROUTES_AREA, data: { path: '/tide-table' }, render: () => jsx(TidePage, {}) },
      { id: 'nav', area: SIDEBAR_NAV_AREA, data: { id: 'tide-table', label: 'Tide Table', codicon: 'pulse', path: '/tide-table' } },
      {
        id: 'harbor',
        area: THEMES_AREA,
        data: {
          name: 'harbor',
          label: 'Harbor',
          description: 'Sea greens',
          colors: { background: '#eef5f3', foreground: '#10231f', primary: '#0f766e', card: '#ffffff', popover: '#ffffff', border: '#c9dcd7', mutedForeground: '#4f6b65', primaryForeground: '#ffffff', destructive: '#b42318' },
          darkColors: { background: '#071a1c', foreground: '#e6f4f1', primary: '#2dd4bf', card: '#0d2629', popover: '#0f2d31', border: '#1d4347', mutedForeground: '#8fb3ad', primaryForeground: '#042f2e', destructive: '#f97066' }
        }
      },
      {
        id: 'look',
        area: APPEARANCE_AREAS.extra,
        render: () => jsx('div', { 'data-tide-look': '', children: jsx(ListRow, { title: 'Tide Table', description: 'High tides are drawn in the accent color.' }) })
      },
      // Hermes' status bar and title bar: Conduit lists both behind one button at the rail's foot.
      { id: 'next', area: STATUSBAR_AREAS.right, data: { id: 'tide-table.next', label: 'Next high tide', detail: '10:31', title: 'Open Tide Table', to: '/tide-table' } },
      {
        id: 'gauge',
        area: TITLEBAR_AREAS.right,
        data: {
          id: 'tide-table.gauge',
          label: 'Harbor gauge',
          badge: 2,
          menuItems: [
            { id: 'read', label: 'Read it now', onSelect: () => host.notify({ kind: 'info', message: 'Gauge read' }) },
            { id: 'hidden', label: 'Never shown', hidden: true }
          ]
        }
      },
      // A pane: Hermes Desktop tiles it on the right; Conduit shows it as a tab of the side panel beside a chat.
      { id: 'log', area: PANES_AREA, title: 'Tide log', data: { placement: 'right', width: '260px' }, render: () => jsx(TideLog, {}) },
      // Around the message box and on the chat list's rows.
      { id: 'hint', area: COMPOSER_AREAS.underside, render: () => jsx('span', { 'data-tide-hint': '', className: 'text-xs text-muted-foreground', children: 'High tide at 10:31' }) },
      { id: 'insert', area: COMPOSER_AREAS.attachments, data: { label: 'Insert the next tide', icon: 'pulse', run: ctx => ctx.insertText('Next high tide: 10:31, 3.1 m.') } },
      // A draft that says only "tide?" is spelled out; one that says "!hold" is not sent.
      { id: 'expand', area: COMPOSER_AREAS.middleware, data: { handler: draft => (draft.text.trim() === '!hold' ? null : draft.text.trim() === 'tide?' ? { ...draft, text: 'When is the next high tide?' } : draft) } },
      { id: 'tag', area: SESSION_ROW_AREAS.trailing, data: { render: ({ sessionId }) => (sessionId ? jsx('span', { 'data-tide-tag': sessionId, className: 'text-xs text-muted-foreground', children: '~' }) : null) } },
      { id: 'open', area: PALETTE_AREA, data: { id: 'tide-table.open', label: 'Open Tide Table', action: 'tide-table.jump', keywords: ['tide'], run: () => host.navigate('/tide-table') } },
      { id: 'jump', area: KEYBINDS_AREA, data: { id: 'tide-table.jump', label: 'Open Tide Table', category: 'Tide Table', defaults: ['mod+alt+t'], run: () => host.navigate('/tide-table') } }
    ])
  }
}
