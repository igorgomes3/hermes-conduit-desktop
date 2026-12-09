/**
 * Written for Conduit (not a copy): the strings Hermes Desktop's controls
 * read from its catalog, in Conduit's own words and languages.
 */
import { t as say } from '@shared/i18n'

const copy = {
  common: {
    get close() {
      return say('Close')
    },
    get cancel() {
      return say('Cancel')
    },
    get done() {
      return say('Done')
    },
    get loading() {
      return say('Loading…')
    },
    get confirm() {
      return say('Confirm')
    },
    get copy() {
      return say('Copy')
    },
    get copied() {
      return say('Copied')
    },
    get failed() {
      return say('Failed')
    },
    get copyFailed() {
      return say("Couldn't copy")
    }
  },
  errors: {
    get genericFailure() {
      return say('Failed')
    }
  },
  ui: {
    search: {
      get clear() {
        return say('Clear')
      }
    }
  },
  // Hermes Desktop's own actions have no names here: a tooltip falls back to the text it was given.
  keybinds: { actions: {} as Record<string, string | undefined> }
}

export function useI18n(): { t: typeof copy } {
  return { t: copy }
}
