import { describe, expect, it } from 'vitest'
import hermesNames from '../src/vendor/hermes-ui/sdk-exports.json'
import { valueExports } from '../scripts/hermes-sdk-exports.mjs'

/**
 * What Hermes Desktop's plugin SDK exports and Conduit's kit doesn't have yet.
 * A plugin that imports one of these still loads: it gets a stand-in that
 * draws nothing and returns nothing (`stubFor`). The list is here so the gap
 * is known. A name leaves it when Conduit's kit gets it, and a name Hermes
 * adds (the next `scripts/sync-hermes-ui.sh`) fails the test until it is
 * either in the kit or here.
 */
const NOT_YET: Record<string, string[]> = {
  'places Conduit has no slot for yet (bars, panes, the composer, the chat list and header)': [
    'CHAT_EMPTY_AREA',
    'CHAT_HEADER_IDENTITY_AREA',
    'COMPOSER_AREAS',
    'SIDEBAR_PROFILE_GROUP_HEADER_AREA',
    'KANBAN_CARD_BADGE_HUES',
    'KANBAN_CARD_BADGE_LIMITS',
    'KanbanCardBadges',
    'SIDEBAR_ROW_LEAD',
    'SIDEBAR_TRUNCATED_LEADING',
    'SidebarRowLead',
    'composerInputBacking',
    'composerSurfaceRing',
    'useComposerSession',
    'publishOverviewContribution',
    'unpublishOverviewContribution',
    'OVERVIEW_STATUS_LABELS'
  ],
  "Hermes Desktop's own screens and larger pieces": [
    'CapabilitiesView',
    'ConnectorsTab',
    'ToolsetConfigPanel',
    'ModelCatalogMenu',
    'ModelMenuCloseContext',
    'MessageTextContent',
    'ToolRecordRows',
    'Streamdown',
    'SandboxedFrame',
    'PanelAction',
    'PanelAddButton',
    'PanelBlock',
    'PanelBody',
    'PanelDetail',
    'PanelEmpty',
    'PanelHeader',
    'PanelList',
    'PanelListRow',
    'PanelMeta',
    'PanelPill',
    'PanelRowMenu',
    'PanelSectionLabel'
  ],
  "Hermes Desktop's marks, avatars and icon sets": [
    'AgentMark',
    'AgentOrb',
    'AgentOrbPicker',
    'Blobatar',
    'blobatarSvg',
    'PixelIcon',
    'Wordmark',
    'ConnectionGlyph',
    'SessionStatusDot',
    'icons',
    'PORTAL_AGENT_MASKS',
    'portalAgentSwatch',
    'defaultAvatarIndexFor',
    'formatOrbShape',
    'parseOrbShape',
    'setPortalAgentAvatar',
    'setProfileColor'
  ],
  'color math and theme helpers': ['contrastRatio', 'hexToOklch', 'hueDelta', 'maxChroma', 'mixOklab', 'normalizeHex', 'oklchToHex', 'oklchToSrgb255', 'readableOn', 'retintTheme', 'themeHue'],
  "the app's state and wiring": [
    '$artifactRegistry',
    '$botChatScopes',
    '$botChatSessionIds',
    'artifactPreviewTarget',
    'openPreview',
    'ackStoredSessionId',
    'forgetSessionUnread',
    'markSessionUnreadFinished',
    'gatewayActivationEpoch',
    'useGatewayActivationEpoch',
    'evaluateRuntimeReadiness',
    'resolveSiblingWsUrl',
    'captureGatewayFileDownload',
    'catalogProviderMatches',
    'surfaceModelSwitchConfirm',
    'nextRunOverdueMs',
    'openExternalLink',
    'createBudgetedLoop',
    'errorPageText',
    'useChatItemsCopy',
    'LocalizedTabTitle',
    'translateNow',
    'useI18n'
  ],
  'constants and small helpers': [
    'APPROVAL_RESPOND_TIMEOUT_MS',
    'BOT_CHAT_SESSION_HYDRATION_TIMEOUT_MS',
    'DEFAULT_SESSION_HYDRATION_TIMEOUT_MS',
    'HYDRATION_SYNC_BADGE_TIMEOUT_MS',
    'DEFAULT_REASONING_EFFORT',
    'REASONING_EFFORTS',
    'REASONING_EFFORT_VALUES',
    'reasoningEffortLabel',
    'PROFILE_ID_ARG_RE',
    'compactNumber',
    'randomUuid'
  ]
}

// These chains reach TSX, which the node tsconfig the tests are typed under cannot type (TS6142): imported by a
// path it doesn't follow, as test/pluginManager.test.ts does.
type Names = Record<string, unknown>
const load = async (name: string) => (await import(/* @vite-ignore */ `../src/renderer/src/plugins/${name}`)) as Names

describe("Conduit's kit beside Hermes Desktop's plugin SDK", () => {
  it('has every name the SDK exports, or lists it as not there yet', async () => {
    const [sdk, controls] = [await load('sdk'), await load('controls')]
    const have = new Set([...Object.keys(sdk), ...Object.keys(controls)])
    const notYet = Object.values(NOT_YET).flat()
    expect(new Set(notYet).size).toBe(notYet.length)
    // Hermes has it, Conduit doesn't, and it isn't listed: give the kit the name or list it.
    expect((hermesNames as string[]).filter(name => !have.has(name) && !notYet.includes(name))).toEqual([])
    // Listed, but the kit has it now, or Hermes dropped it: take it off the list.
    expect(notYet.filter(name => have.has(name) || !(hermesNames as string[]).includes(name))).toEqual([])
  })

  it("gives a plugin Hermes' own controls with Conduit's kit, and stands in for a name neither has", async () => {
    const [sdk, controls] = [await load('sdk'), await load('controls')]
    const { kitFor } = (await load('manager')) as { kitFor: (source: string, more?: Names) => { kit: Names; missing: string[] } }
    const { kit, missing } = kitFor('import { Button, ROUTES_AREA, Wordmark } from "@hermes/plugin-sdk"', controls)
    expect(kit.Button).toBe(controls.Button)
    expect(kit.ROUTES_AREA).toBe(sdk.ROUTES_AREA)
    // A name neither has is stood in for, and reported.
    expect(missing).toEqual(['Wordmark'])
    expect(kit.Wordmark).toBeTypeOf('function')
  })

  it("reads a module's value exports, and leaves its types out", () => {
    const files: Record<string, string> = {
      '/sdk/index.ts':
        "export * from './areas'\nexport type * from './contract'\nexport type { T } from './t'\nexport { a, type B, c as d } from './x'\nexport * as icons from './icons'\nexport const e = 1, f = 2\nexport function g() {}\nexport interface H {}\nexport type I = string\nconst hidden = 1",
      '/sdk/areas.ts': "export const PANES = 'panes'\nexport type Area = string"
    }
    expect(valueExports('/sdk/index.ts', (path: string) => files[path]!)).toEqual(['PANES', 'a', 'd', 'e', 'f', 'g', 'icons'])
  })
})
