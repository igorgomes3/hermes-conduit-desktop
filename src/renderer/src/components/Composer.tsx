import type { PlanAlert } from '../state/planLimits'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type DragEvent, type KeyboardEvent, type RefObject } from 'react'
import type { ContextWindow } from '../state/context'
import { Icon } from './icons'
import { $contributions } from '../plugins/contributions'
import { hasComposerMiddleware, runComposerMiddleware, stillTheDraftAsked } from '../plugins/composerPieces'
import { PluginAttachButtons, PluginComposerSlot } from './PluginSlots'
import { reasoningLabel } from '../state/models'
import { APPROVAL_ICONS, approvalModeTitle, type ApprovalMode } from '../state/approvalMode'
import { Orb } from './Orb'
import { t } from '@shared/i18n'
import { LONG_PASTE_CHARACTERS, attachmentLimitBytes, displayName, joinedWithPaste, pastePreview, restagePaste, stagePaste, tooLargeMessage, voiceTooLargeMessage, type StagedAttachment } from '../state/attachments'
import { stageFile } from '../state/picture'
import { useRecorder } from '../state/useRecorder'
import { blobToBase64, durationLabel, transcribe, voiceFileName, voicePromptText } from '../state/voice'
import { looksLikeSlashCommand, sendDidNotGo, suggestCommands, type SlashCommand } from '../state/slash'
import { INSTRUCTIONS_EVENT, TAP_GUARD_MS, askable, instructionsKey, pauseDelay, type DraftGuesses } from '../state/predictive'
import { composerDrafts, draftStoreKey, joinDrafts, sameDraftTab, isEmptyDraft, type ComposerDraft } from '../state/composerDrafts'
import { PROMPT_REFINE_INSTRUCTIONS, isPromptRefineShortcut, type PromptRefineState } from '../state/promptRefine'
import { SummaryHost } from '../state/useStepSummaries'
import { ClipInbox, indexedClipStore, keepsAfter, memoryClipStore, withRetries, type DictationClip } from '../state/dictationClips'
import { botMentionChoices, filterMentionChoices, insertingMention, mentionQueryAt, mentionTag, type MentionChoice } from '../state/botMentions'
import type { Bot } from '../state/bots'
import { carriesReply, excerpt, insertQuote, replyEnvelope, type QuoteRequest, type ReplyReference } from '../state/quote'
import { ask } from '../state/dialogs'
import { FileViewer } from './FileViewer'
import { PastedTextEditor } from './PastedTextEditor'
import { gatewaySource, usePicture } from './Picture'
import { appendWorkspacePaths, droppedWorkspaceReference, isWorkspaceDrag, type WorkspaceReference } from '../state/workspaceReferences'
import { PromptRefineCard } from './PromptRefineCard'
import { replySpeedLabel, replySpeedSpoken } from '../state/replySpeeds'
import type { ComposerReplySpeed } from '../state/useReplySpeeds'
import { Spinner } from './Spinner'
import { glyphs, sendKeys, stopKeys, voiceSendKey } from '../state/shortcuts'
import { RECORD_EVENT, sendsVoice } from '../state/recordKey'
import { enterSendsNow, useEnterSends } from '../state/returnKey'
import { carryHistory, forgetSent, noteSent, recallStep } from '../state/composerHistory'
import { COMPOSER_FOLDS, foldComposerRow } from '../state/composerFold'

const onMac = () => window.conduit.platform === 'darwin'
import { promptCacheChipLabel, promptCacheChipTitle } from '../state/promptCache'
import { usePromptCacheInComposer, usePromptCacheState } from '../state/usePromptCache'

/** The last folder of a path, the way the phone's chip shows it. */
function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** Whether a drag carries files (not words or a link). */
function carriesFiles(event: DragEvent | globalThis.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

function ReferenceThumbnail({ reference }: { reference: WorkspaceReference }) {
  const src = usePicture(gatewaySource(reference.path, reference.name, reference.profile))
  const [failed, setFailed] = useState<string | null>(null)
  return src && src !== failed ? <img src={src} alt="" onError={() => setFailed(src)} /> : <Icon name="image" />
}

interface Props {
  placeholder: string
  running: boolean
  disabled: boolean
  model?: string
  cwd?: string
  /**
   * A new chat's Project chip (desktop#605), in the folder chip's place until
   * the chat is made: `label` names its project, `onPick` opens the menu at the chip.
   */
  project?: { label: string; open: boolean; onPick: (chip: DOMRect) => void }
  /** Sends the message. A promise of false means it didn't go: its words, files and reply come back to the draft. */
  onSend: (text: string, attachments: StagedAttachment[]) => void | Promise<boolean | string | void>
  /** Refines the draft with the chat's model; the draft only changes on Adopt. */
  refine?: (draft: string, instructions: string) => Promise<string>
  onStop: () => void
  focusKey: string
  /** Which chat's draft this is: words, files and a reply wait here for that chat until sent. Defaults to `focusKey`. */
  draftKey?: string
  /**
   * The chat draft key a send from a New Chat just made. Once Hermes gives a new chat its id, its words, files, reply and
   * sends still out belong to the chat, not the tab's New Chat draft (desktop#1130). A new object each time: it is taken once.
   */
  draftClaim?: { key: string } | null
  /** Pictures and files can go with the message: the Attach button, a pasted picture, a long paste, a drop. */
  canAttach?: boolean
  /** Whether this chat's workspace explorer can stage host paths here. */
  canReferenceWorkspace?: boolean
  /** Where else a dropped file attaches (the chat around the composer). */
  dropZone?: RefObject<HTMLElement | null>
  /** Told whether anything shows above the field (files, a reply, suggestions), so a small window can make room. */
  onStagedChange?: (staged: boolean) => void
  /** Why the staged files can't go with this message, checked on Send, or null. */
  checkAttachments?: (attachments: StagedAttachment[]) => string | null
  /** The page on screen in the shared browser beside the chat, which goes with the message until it's left out. */
  browserPage?: { site: string; title: string; working?: boolean; onLeaveOut: () => void; marks?: { n: number; label: string }[]; onUnmark?: (n: number) => void }
  /** A quote from the transcript: words go in the draft, a whole message becomes the "Replying to" chip. */
  quote?: QuoteRequest | null
  /** Files to stage now (Quick ask's screenshot), once per id. */
  stageFiles?: { id: number; files: File[] } | null
  /** Ask Hermes About Screen beside Attach: takes the screen and stages it (Quick ask); `capturing` while it runs. */
  screenshot?: { take: () => void; capturing: boolean }
  /** Bumped to send what's in the draft now (a tapped takeover made the chat Conduit's). */
  sendNow?: number
  /** The chat compresses now: "Compressing…" above the field, as on the phone, until Hermes is done. */
  compressing?: boolean
  /** Suggested replies, best first: shown while the draft is empty and nothing is staged. */
  replies?: string[]
  /** A suggested reply clicked: sent as the next message. */
  onSuggestion?: (text: string) => void
  /** Asks about the draft once typing pauses (Predictive's While I pause). */
  onDraftPause?: (draft: string) => Promise<DraftGuesses | null>
  /** Told whether the draft has words, so Hermes doesn't follow up while you write. */
  onDrafting?: (drafting: boolean) => void
  /** The model chip's click: the Model panel. Without it the chip only shows the model. */
  onModel?: () => void
  /** The chat's reasoning effort, shown on the model chip after the model (Hermes' word; empty is the model's own default). */
  reasoning?: string
  /**
   * The approval mode the chat runs under (approvalMark): its mark before the model name, Off with a warm
   * outline (issue 1061, Eric's pick F; a mark per mode, hermes-conduit#3831). `held` while the profile's Off holds it.
   */
  approval?: { mode: ApprovalMode; held: boolean }
  /** How full the chat's context window is; the ring (shown from the start, at 0% until Hermes says, as the phone's) opens the Context panel. */
  context?: ContextWindow
  /** The chat's provider under a fifth left or limited: a dot on the ring, its line in the tooltip (planLimits.ts, hermes-conduit issue 3847). */
  planAlert?: PlanAlert | null
  onContext?: () => void
  /** The newest reply's speed while Show reply speed in the composer is on (desktop#718); informational only. */
  speed?: ComposerReplySpeed
  /** The prompt cache's deadline (epoch seconds) while Hermes knows it; shown while Show prompt cache in the composer is on. */
  promptCache?: number
  /** The slash commands this chat takes, suggested as a `/` is typed. None in a room. */
  commands?: SlashCommand[]
  /** The draft's words as they go, before any reply wraps them (a room's To row puts its picks' tags in front). */
  address?: (draft: string) => string
  /** The text sent for a draft replying to a message. Defaults to a chat's reply envelope. */
  wrapReply?: (reply: ReplyReference, draft: string) => string
  /** The microphone: a recording typed out (Dictate) or sent as a voice message, transcribed in this profile. */
  voice?: { profile?: string }
  /** The bots a chat can tag: the @ list as `@` is typed, and Mention a Bot beside Attach. The chat's own bot is left out. */
  mentionBots?: Bot[]
  /** A room's @ list (its members, then everyone), in place of a chat's bots; a room has no Mention a Bot. */
  mentions?: MentionChoice[]
  /** Shown while the draft starts with `/` where nothing runs slash commands (a room): it goes as written. */
  slashNote?: string
  /** The field's id, its label's target: another composer on screen beside the chat's (the Beside pane) takes its own. */
  fieldId?: string
}

const chatReply = (reply: ReplyReference, draft: string) => replyEnvelope(reply.text, draft)

/** Hermes dictations whose words haven't reached a draft, kept on this computer (the phone's DictationClipStore). */
export const dictationClips = new ClipInbox(typeof indexedDB === 'undefined' ? memoryClipStore() : indexedClipStore())
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Enter sends, Shift Enter adds a line (or Enter adds one and ⌘/Ctrl Enter sends, Settings › Enter sends); while a turn runs the send button stops it. */
export function Composer({
  placeholder,
  running,
  disabled,
  model,
  cwd,
  project,
  onSend,
  refine,
  onStop,
  focusKey,
  draftKey,
  draftClaim,
  canAttach,
  canReferenceWorkspace,
  dropZone,
  onStagedChange,
  checkAttachments,
  browserPage,
  compressing,
  quote,
  stageFiles,
  screenshot,
  sendNow = 0,
  replies: guessed,
  onSuggestion,
  onDraftPause,
  onDrafting,
  wrapReply = chatReply,
  address,
  commands,
  onModel,
  approval,
  reasoning,
  context,
  planAlert,
  onContext,
  promptCache,
  speed,
  voice,
  mentionBots,
  mentions,
  slashNote,
  fieldId = 'composer-input'
}: Props) {
  const [text, setText] = useState('')
  // The model chip: the approval mode's mark, the model and its effort; Off gets a warm outline (issue 1061).
  const effort = reasoningLabel(reasoning)
  const off = approval?.mode === 'off'
  const modelChipBody = (
    <>
      {approval ? <Icon name={APPROVAL_ICONS[approval.mode]} /> : null}
      <span className="model-chip-name">{model || t('Model')}</span>
      {model && effort ? (
        <>
          <span className="model-chip-dot" aria-hidden="true">
            ·
          </span>
          <span className="model-chip-effort">{effort}</span>
        </>
      ) : null}
    </>
  )
  // The full name and effort lead, since the chip's name can end in "…" in a narrow box (desktop#1156).
  const modelTitle = [
    model ? [model, effort].filter(Boolean).join(' · ') : t('Model'),
    approval ? t('Approval mode: {mode}', { mode: approvalModeTitle(approval.mode) }) : null,
    off
      ? approval?.held
        ? t('The profile’s approval mode is off, so every chat runs without asking. Change it in Approvals & safety.')
        : t('Tool actions in this chat run without asking.')
      : null
  ]
    .filter(Boolean)
    .join('\n')
  const enterSends = useEnterSends()
  const [attachments, setAttachments] = useState<StagedAttachment[]>([])
  const [references, setReferences] = useState<WorkspaceReference[]>([])
  /** The staged file its chip opened in the viewer, to check before it's sent (desktop#611); it closes once the file leaves the composer. */
  const [viewingId, setViewingId] = useState<string | null>(null)
  const viewing = viewingId ? (attachments.find(a => a.id === viewingId) ?? null) : null
  // Once its file is gone (removed, sent, or another chat's draft swapped in), the viewer stays closed, so the draft coming back doesn't reopen it.
  useEffect(() => {
    if (viewingId && !viewing) setViewingId(null)
  }, [viewingId, viewing])
  const closeViewer = useCallback(() => {
    setViewingId(null)
    area.current?.focus()
  }, [])
  const [notice, setNotice] = useState<string | null>(null)
  const [staging, setStaging] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [draggingReference, setDraggingReference] = useState(false)
  const [replyTo, setReplyTo] = useState<ReplyReference | null>(null)
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [refineState, setRefineState] = useState<PromptRefineState | null>(null)
  const refineRequest = useRef(0)
  const refineWorking = useRef(false)
  /** The draft this card belongs to; a switch invalidates the answer before it can land in another chat. */
  const refineStoreKey = useRef<string | null>(null)
  const refineOrigin = useRef<string | null>(null)
  const runRefine = useCallback(
    async (previousRefined = '', draftOverride?: string) => {
      if (!refine || refineWorking.current || disabled) return
      const startedKey = refineStoreKey.current
      if (!startedKey) return
      const draft = draftOverride ?? text
      if (!draft.trim()) return
      const requestId = ++refineRequest.current
      refineWorking.current = true
      refineOrigin.current = startedKey
      setRefineState({ status: 'working', original: draft, refined: previousRefined, error: '' })
      const instructions = previousRefined
        ? `${PROMPT_REFINE_INSTRUCTIONS}\n\nYou previously suggested the rewrite below, and the user asked to try again. Produce a genuinely different improved phrasing while still obeying every rule above:\n${previousRefined}`
        : PROMPT_REFINE_INSTRUCTIONS
      try {
        const refined = (await refine(draft, instructions)).trim()
        if (refineRequest.current !== requestId || refineStoreKey.current !== startedKey) return
        if (!refined) throw new Error(t('Model returned an empty refinement.'))
        setRefineState({ status: 'ready', original: draft, refined, error: '' })
      } catch (error) {
        if (refineRequest.current !== requestId || refineStoreKey.current !== startedKey) return
        setRefineState({
          status: 'failed',
          original: draft,
          refined: '',
          error: error instanceof Error ? error.message : typeof error === 'string' ? error : t('Refinement request failed.')
        })
      } finally {
        if (refineRequest.current === requestId) refineWorking.current = false
      }
    },
    [disabled, refine, text]
  )
  const discardRefine = () => {
    refineRequest.current += 1
    refineWorking.current = false
    refineOrigin.current = null
    setRefineState(null)
    area.current?.focus()
  }
  const adoptRefine = () => {
    const refined = refineState?.refined
    if (!refined) return
    // A card from the chat left behind never replaces this draft, even with the same words.
    if (refineOrigin.current !== refineStoreKey.current) {
      setRefineState(null)
      return
    }
    // The draft changed while the model worked: adopting now would throw those words away.
    if (text !== refineState.original) {
      setNotice(t('The draft changed while it was being refined. Refine it again to use the new text.'))
      return
    }
    setText(refined)
    setRefineState(null)
    refineWorking.current = false
    requestAnimationFrame(() => area.current?.focus())
  }
  const retryRefine = () => {
    if (!refineState) return
    void runRefine(refineState.refined, text.trim() ? text : refineState.original)
  }
  const picker = useRef<HTMLInputElement>(null)
  const focusTimer = useRef<number | null>(null)
  const recorder = useRecorder()
  const [transcribing, setTranscribing] = useState(false)
  // The recording's meter moves on the page each frame, not through a draw of the composer (desktop#545).
  const meterOff = useRef<(() => void) | null>(null)
  const meter = useCallback(
    (bar: HTMLSpanElement | null) => {
      meterOff.current?.()
      meterOff.current = null
      if (!bar) return
      bar.style.transform = 'scaleX(0)'
      meterOff.current = recorder.onLevel(level => {
        bar.style.transform = `scaleX(${Math.min(1, level * 2.5)})`
      })
    },
    [recorder.onLevel]
  )

  useEffect(() => {
    area.current?.focus()
  }, [focusKey])

  // A draft belongs to the chat it was typed in (the phone's ComposerDraftStore): leaving keeps it, coming back brings it.
  const host = useContext(SummaryHost)
  const promptCacheShown = usePromptCacheInComposer()
  const storeKey = draftStoreKey(host, draftKey ?? focusKey)
  refineStoreKey.current = storeKey
  // A draft switch discards the card and invalidates a refinement still on its way to the old one.
  useEffect(() => {
    refineRequest.current += 1
    refineWorking.current = false
    refineOrigin.current = null
    setRefineState(null)
  }, [storeKey])
  // The composer going away (a chat window closing) ignores a refinement that answers later.
  useEffect(
    () => () => {
      refineRequest.current += 1
      refineWorking.current = false
      refineOrigin.current = null
    },
    []
  )
  const shownDraft = useRef<ComposerDraft>({ text: '', attachments: [], replyTo: null })
  shownDraft.current = { text, attachments, references, replyTo }
  const shownKey = useRef(storeKey)
  shownKey.current = storeKey
  // The draft's key before this one, so a chat Hermes names takes the New Chat's words over (desktop#1130).
  const previousKey = useRef<string | null>(null)
  /** Sends still out, by the draft each went to: the chat's own key takes them along when it gets its id. */
  const outSends = useRef(new Set<{ key: string }>())
  // The claim already taken, by its key: a later return to this chat never carries another chat's draft into it.
  const takenClaim = useRef<string | null>(null)
  // Where a draft went when its key changed (a New Chat's send made the chat, or a roster read named its bot), so what
  // answers later for the old key finds it.
  const movedKeys = useRef(new Map<string, string>())
  const followKey = (key: string) => {
    let at = key
    for (let hops = 0; movedKeys.current.has(at) && hops < 8; hops++) at = movedKeys.current.get(at)!
    return at
  }
  // The chats whose send is waiting on the plugins: one such send per chat, and another chat shown in this composer
  // can still send.
  const pluginsReading = useRef(new Set<string>())
  useEffect(() => {
    recorder.cancel()
    // A key shown again is a draft of its own again (a tab's next New Chat), not the chat it once became.
    movedKeys.current.delete(storeKey)
    // A send from a New Chat made the chat: what waits here, and the sends still out, belong to the chat now, and the
    // tab's New Chat draft stays empty for the next one (desktop#1130).
    const from = previousKey.current
    previousKey.current = storeKey
    const to = draftClaim ? draftStoreKey(host, draftClaim.key) : null
    const taking = !!draftClaim && draftClaim.key !== takenClaim.current && to === storeKey && from !== null && from !== storeKey
    // The same draft under another profile: a roster read names the bot for a New Chat sent from while still bot-less, so
    // the words typed before it landed and the sends still out belong to that draft, not to a key no composer shows
    // (desktop#1130's review).
    const renamed = !taking && from !== null && sameDraftTab(from, storeKey)
    let carried: ComposerDraft | null = null
    if (from !== null && (taking || renamed)) {
      carried = composerDrafts.carry(from, storeKey)
      carryHistory(from, storeKey)
      for (const out of outSends.current) if (out.key === from) out.key = storeKey
      // A send waiting on the plugins, or an attach entry still answering, follows the draft too.
      movedKeys.current.set(from, storeKey)
      if (pluginsReading.current.delete(from)) pluginsReading.current.add(storeKey)
    }
    if (taking) takenClaim.current = draftClaim.key
    const kept = carried ?? composerDrafts.peek(storeKey)
    setText(kept?.text ?? '')
    setAttachments(kept?.attachments ?? [])
    setReferences(kept?.references ?? [])
    setNotice(null)
    setReplyTo(kept?.replyTo ?? null)
    // Words coming back to this chat land here while it's on screen, from whichever composer they left (desktop#1112).
    const unshow = composerDrafts.show(storeKey, {
      putBack: returning => {
        const draft = joinDrafts(shownDraft.current, returning)
        shownDraft.current = draft
        setText(draft.text)
        setAttachments(draft.attachments)
        setReferences(draft.references ?? [])
        setReplyTo(draft.replyTo)
      },
      typeIn: words => {
        // Kept now too, so a chat change before the next render saves the words rather than the field before them.
        const kept = shownDraft.current
        shownDraft.current = { ...kept, text: kept.text ? `${kept.text} ${words}` : words }
        typeInRef.current(words)
      }
    })
    return () => {
      unshow()
      // A staged file that finishes after the chat changed must not take the new chat's focus.
      if (focusTimer.current) clearTimeout(focusTimer.current)
      composerDrafts.save(storeKey, shownDraft.current)
    }
  }, [storeKey])

  // A quote lands once per request.
  const quoted = useRef<number | null>(null)
  useEffect(() => {
    if (!quote || quote.id === quoted.current) return
    quoted.current = quote.id
    if ('draft' in quote) {
      setText(quote.draft)
      setReplyTo(quote.reply ?? null)
    } else if ('reply' in quote) setReplyTo(quote.reply)
    else if ('insert' in quote) {
      const el = area.current
      const at = el ? el.selectionStart : text.length
      const end = el ? el.selectionEnd : text.length
      setText(current => {
        const before = current.slice(0, at)
        const pad = before && !/\s$/.test(before) ? ' ' : ''
        const words = `${pad}${quote.insert} `
        requestAnimationFrame(() => el?.setSelectionRange(at + words.length, at + words.length))
        return `${before}${words}${current.slice(end)}`
      })
      el?.focus()
      return
    } else setText(current => insertQuote(quote.text, current))
    const el = area.current
    if (!el) return
    el.focus()
    requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length))
  }, [quote])

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [text])

  async function stage(files: File[]) {
    if (!files.length) return
    const limit = attachmentLimitBytes()
    const tooLarge = files.filter(f => f.size > limit)
    const fitting = files.filter(f => f.size <= limit)
    const unread: string[] = []
    // A drop takes focus from the field; keep the place or selection it had, or the end of an unfocused draft.
    const focused = document.activeElement === area.current
    const from = focused ? (area.current?.selectionStart ?? caret) : text.length
    const to = focused ? (area.current?.selectionEnd ?? from) : from
    setNotice(tooLarge.length ? tooLargeMessage(tooLarge.map(f => f.name)) : null)
    setStaging(n => n + 1)
    try {
      const staged = await Promise.all(
        fitting.map(file =>
          stageFile(file, crypto.randomUUID()).catch(() => {
            unread.push(file.name)
            return null
          })
        )
      )
      setAttachments(current => [...current, ...staged.filter((s): s is StagedAttachment => !!s)])
      if (unread.length) setNotice(t("Couldn't read {names}.", { names: unread.join(', ') }))
    } finally {
      setStaging(n => n - 1)
      focusAfterDrop(from, to)
    }
  }

  function focusAfterDrop(from?: number, to = from) {
    // After the drop has finished: the browser's own focus change would otherwise take it back.
    if (focusTimer.current) clearTimeout(focusTimer.current)
    focusTimer.current = window.setTimeout(() => {
      focusTimer.current = null
      const field = area.current
      if (!field || shownKey.current !== storeKey) return
      field.focus()
      if (from !== undefined && to !== undefined) {
        field.setSelectionRange(Math.min(from, field.value.length), Math.min(to, field.value.length))
      }
    }, 0)
  }

  function onReferenceDragOver(event: DragEvent<HTMLDivElement>) {
    if (!isWorkspaceDrag(event.dataTransfer, host)) return
    event.preventDefault()
    const allowed = !!canReferenceWorkspace && !disabled
    event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
    setDraggingReference(allowed)
  }

  function onReferenceDragLeave(event: DragEvent<HTMLDivElement>) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    setDraggingReference(false)
  }

  function onReferenceDrop(event: DragEvent<HTMLDivElement>) {
    if (!isWorkspaceDrag(event.dataTransfer, host)) return
    event.preventDefault()
    setDraggingReference(false)
    if (disabled || !canReferenceWorkspace) return
    const reference = droppedWorkspaceReference(event.dataTransfer, host)
    if (!reference) return
    setReferences(current => current.some(item => item.id === reference.id) ? current : [...current, reference])
    focusAfterDrop()
  }

  useEffect(() => {
    if (!draggingReference) return
    const clear = () => setDraggingReference(false)
    window.addEventListener('dragend', clear)
    return () => window.removeEventListener('dragend', clear)
  }, [draggingReference])

  // Files dropped on the chat around the composer attach too.
  const stageRef = useRef(stage)
  stageRef.current = stage
  // A drop puts the cursor in the message box, so typing goes with the files: stage focuses it once the drop is done (desktop#932).
  useEffect(() => {
    if (stageFiles?.files.length) void stageRef.current(stageFiles.files)
  }, [stageFiles])
  useEffect(() => {
    const zone = dropZone?.current
    if (!zone || !canAttach) return
    let depth = 0
    const over = (event: globalThis.DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
    }
    const enter = (event: globalThis.DragEvent) => {
      if (!carriesFiles(event) || disabled) return
      depth++
      setDragging(true)
    }
    const leave = (event: globalThis.DragEvent) => {
      if (!carriesFiles(event)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setDragging(false)
    }
    const drop = (event: globalThis.DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      depth = 0
      setDragging(false)
      if (!disabled) void stageRef.current(Array.from(event.dataTransfer?.files ?? []))
    }
    zone.addEventListener('dragover', over)
    zone.addEventListener('dragenter', enter)
    zone.addEventListener('dragleave', leave)
    zone.addEventListener('drop', drop)
    return () => {
      zone.removeEventListener('dragover', over)
      zone.removeEventListener('dragenter', enter)
      zone.removeEventListener('dragleave', leave)
      zone.removeEventListener('drop', drop)
      setDragging(false)
    }
  }, [dropZone, canAttach, disabled])

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!canAttach || disabled) return
    const files = Array.from(event.clipboardData.files)
    if (files.length) {
      event.preventDefault()
      void stage(files)
      return
    }
    const pasted = event.clipboardData.getData('text/plain')
    if (pasted.length > LONG_PASTE_CHARACTERS) {
      event.preventDefault()
      const paste = stagePaste(pasted, crypto.randomUUID())
      if (paste.size > attachmentLimitBytes()) {
        // Too big to go as a file: it goes in the field after all.
        const el = event.currentTarget
        const start = el.selectionStart
        setText(current => current.slice(0, start) + pasted + current.slice(el.selectionEnd))
        return
      }
      setAttachments(current => [...current, paste])
    }
  }

  function remove(id: string) {
    setAttachments(current => current.filter(a => a.id !== id))
    setNotice(null)
    area.current?.focus()
  }

  /** Paste as text: the paste's words, as its editor has them, go back in the field after what was typed. */
  function unpaste(item: StagedAttachment, words: string) {
    setViewingId(null)
    setNotice(null)
    setAttachments(current => current.filter(a => a.id !== item.id))
    setText(current => joinedWithPaste(current, words))
    area.current?.focus()
  }

  /** A paste's editor closed: its edits are kept as the attachment, and a paste left without words is removed, as × does. */
  function keepPaste(item: StagedAttachment, words: string) {
    setViewingId(null)
    area.current?.focus()
    if (words === item.pastedText) return
    if (!words.trim()) {
      setNotice(null)
      setAttachments(current => current.filter(a => a.id !== item.id))
      return
    }
    const edited = restagePaste(item, words)
    if (edited.size > attachmentLimitBytes()) {
      // Grown past what a file may be: the paste stays as it was.
      setNotice(tooLargeMessage([displayName(item.name)]))
      return
    }
    setNotice(null)
    setAttachments(current => current.map(a => (a.id === item.id ? edited : a)))
  }

  // `/` and the start of a name: Hermes' commands that fit, until a space or Esc.
  const suggestions = commands?.length && /^\/[^\s/]*$/.test(text) && text !== dismissed ? suggestCommands(commands, text) : []
  const picked = suggestions[Math.min(highlight, suggestions.length - 1)]
  // `@` and the start of a name, where the caret is: the bots (or a room's members) that fit, until a space or Esc.
  const [caret, setCaret] = useState(0)
  const choices = useMemo(() => mentions ?? (mentionBots ? botMentionChoices(mentionBots) : []), [mentions, mentionBots])
  const tagging = choices.length && !picked && text !== dismissed ? mentionQueryAt(text, Math.min(caret, text.length)) : null
  const tagged = tagging ? filterMentionChoices(choices, tagging.query).slice(0, 8) : []
  const pickedTag = tagged[Math.min(highlight, tagged.length - 1)]
  const [mentionMenu, setMentionMenu] = useState(false)
  useEffect(() => {
    if (!mentionMenu) return
    const close = () => setMentionMenu(false)
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [mentionMenu])
  useEffect(() => setHighlight(0), [text])

  // The row of chips gives up room in a fixed order as the box narrows (state/composerFold.ts, desktop#1156):
  // measured on each width and each change to what the row holds, the last fold drawing the "…" chip.
  const row = useRef<HTMLDivElement>(null)
  const [allFolded, setAllFolded] = useState(false)
  const [moreMenu, setMoreMenu] = useState(false)
  const contextPercent = Math.round(context?.percent ?? 0)
  // The cache chip's countdown changes its width without the composer drawing again, so the row is measured on it too.
  const cacheShown = usePromptCacheState(promptCacheShown ? promptCache : undefined)
  const fold = useCallback(() => {
    if (row.current) setAllFolded(foldComposerRow(row.current) === COMPOSER_FOLDS)
  }, [])
  useEffect(() => {
    const watched = row.current
    if (!watched || typeof ResizeObserver === 'undefined') return
    let frame = 0
    // Next frame, so the folds' own redraw isn't reported back inside the observer's turn.
    const watch = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fold)
    })
    watch.observe(watched)
    // The chips' font may land after the first measure.
    void document.fonts?.ready.then(fold)
    return () => {
      watch.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [fold])
  useLayoutEffect(fold, [
    fold,
    model,
    effort,
    approval?.mode,
    contextPercent,
    !!onContext,
    promptCache,
    promptCacheShown,
    cacheShown.live,
    cacheShown.timeLeft,
    speed?.rate,
    project?.label,
    cwd,
    running,
    enterSends,
    canAttach,
    !!voice,
    !!screenshot,
    !!mentionBots?.length
  ])
  // Another chat's draft in the box: menus opened for the last one close.
  useEffect(() => {
    setMoreMenu(false)
    setMentionMenu(false)
  }, [storeKey])
  // Unfolded again (a wider box), the menu has nothing left to list.
  useEffect(() => {
    if (!allFolded) setMoreMenu(false)
  }, [allFolded])
  useEffect(() => {
    if (!moreMenu) return
    const close = () => setMoreMenu(false)
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [moreMenu])
  // Leading spaces aside, as a chat reads a command; only while the message can go (issue 3657).
  const showsSlashNote = !!slashNote && !disabled && text.trimStart().startsWith('/')

  // Staged files, a note, a reply chip or the suggestions: a small window makes room for them. The Viewing chip sits in
  // the files' row and isn't counted: the page goes along without being something the user staged.
  const staged = attachments.length > 0 || references.length > 0 || staging > 0 || !!notice || !!compressing || !!replyTo || !!picked || !!pickedTag || !!showsSlashNote

  // While I pause: the draft, asked about once after the chosen pause; its guesses count only while it stays the same.
  const [draftGuess, setDraftGuess] = useState<(DraftGuesses & { draft: string }) | null>(null)
  const askedDraft = useRef<string | null>(null)
  const latestText = useRef(text)
  const drafting = !!text.trim()
  useEffect(() => onDrafting?.(drafting), [drafting, onDrafting])
  latestText.current = text
  useEffect(() => {
    if (draftGuess && draftGuess.draft !== text) setDraftGuess(null)
    if (!onDraftPause || staged || running || disabled || !askable(text) || askedDraft.current === text) return
    const timer = window.setTimeout(() => {
      askedDraft.current = text
      void onDraftPause(text).then(guess => {
        if (guess && latestText.current === text && (guess.next.length || guess.replies.length)) setDraftGuess({ ...guess, draft: text })
      })
    }, pauseDelay() * 1000)
    return () => window.clearTimeout(timer)
  }, [text, onDraftPause, staged, running, disabled])
  // A draft's guesses made under While I pause instructions since edited go, in this window or another.
  useEffect(() => {
    const drop = () => {
      setDraftGuess(null)
      askedDraft.current = null
    }
    const edited = (e: Event) => {
      if ((e as CustomEvent).detail === 'draft') drop()
    }
    const stored = (e: StorageEvent) => {
      if (e.key === instructionsKey('draft')) drop()
    }
    window.addEventListener(INSTRUCTIONS_EVENT, edited)
    window.addEventListener('storage', stored)
    return () => {
      window.removeEventListener(INSTRUCTIONS_EVENT, edited)
      window.removeEventListener('storage', stored)
    }
  }, [])
  useEffect(() => {
    onStagedChange?.(staged)
  }, [staged, onStagedChange])

  /** A row picked from the @ list: its tag in place of the `@` being typed, the caret after it. */
  function pickMention(choice: MentionChoice) {
    if (!tagging) return
    const end = Math.min(caret, text.length)
    const tag = `@${choice.tag} `
    const next = text.slice(0, tagging.start) + tag + text.slice(end).replace(/^\s/, '')
    const at = tagging.start + tag.length
    setText(next)
    setCaret(at)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(at, at)
    })
  }

  /** Mention a Bot: the same tag the @ list puts in, at the end of the draft. */
  function mentionBot(bot: Bot) {
    const next = insertingMention(text, bot)
    setText(next)
    setCaret(next.length)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(next.length, next.length)
    })
  }

  /** A pick only puts the command in the field, with a space for its words. */
  function pick(command: SlashCommand) {
    setText(`/${command.name} `)
    area.current?.focus()
  }

  const hasContent = text.trim().length > 0 || attachments.length > 0 || references.length > 0
  // Send waits while a dictation runs, until its words are in the draft to read over (Eric, 2026-10-26).
  const dictating = recorder.recording || transcribing
  const canSend = !disabled && hasContent && staging === 0 && !dictating

  // What the composer holds now, for a send that waited on a plugin (below).
  const held = useRef({ text, storeKey, attachments, references, replyTo, mounted: true })
  held.current = { text, storeKey, attachments, references, replyTo, mounted: held.current.mounted }
  useEffect(() => {
    held.current.mounted = true
    return () => {
      held.current.mounted = false
    }
  }, [])
  function send() {
    if (!canSend) return
    const problem = attachments.length ? (checkAttachments?.(attachments) ?? null) : null
    if (problem) {
      setNotice(problem)
      return
    }
    // A Hermes Desktop plugin's `composer.middleware` reads the words first: it may rewrite them, or stop the send, and
    // then the draft stays. Nothing goes if the draft (its words, files, references or reply) or the chat changed while
    // it was reading, or the composer closed. A handler that never answers is passed over after a few seconds
    // (plugins/composerPieces.ts), so the wait always ends.
    const contributions = $contributions.get()
    if (!hasComposerMiddleware(contributions)) return sendWords(text)
    if (pluginsReading.current.has(storeKey)) return
    pluginsReading.current.add(storeKey)
    // What this call saw, not what the composer holds by now: the two must still agree when the plugins have answered.
    const asked = { text, storeKey, attachments, references, replyTo }
    void runComposerMiddleware(contributions, { text })
      .catch(() => ({ text }))
      .then(next => {
        const key = followKey(asked.storeKey)
        pluginsReading.current.delete(key)
        if (next && stillTheDraftAsked({ ...asked, storeKey: key }, held.current)) sendWords(next.text, key)
      })
      .catch(error => console.error('[composer] a send after the plugins read it failed', error))
  }

  /**
   * Sends the draft as `outgoing`: the draft's own words, or a plugin's rewrite of them. `sentKey` is the draft's key now,
   * which a send that waited on the plugins passes, since this render's may have moved.
   */
  function sendWords(outgoing: string, sentKey = storeKey) {
    const replying = replyTo && carriesReply(text, attachments.length > 0)
    // With an attachment, a slash-prefixed draft goes as a message. Only a dispatched command leaves references staged.
    const sendingReferences = attachments.length || !looksLikeSlashCommand(text) ? references : []
    const sent: ComposerDraft = { text, attachments, references: sendingReferences, replyTo }
    const message = appendWorkspacePaths(outgoing, sendingReferences)
    const words = address ? address(message) : message
    const noted = noteSent(sentKey, text)
    const outcome = onSend(replying ? wrapReply(replyTo, words.trim()) : words, attachments)
    // A refused send (a bot chat's reset with attachments) gives the draft back too, attachments included.
    // It goes back by its chat, not to this composer, which may have closed or been replaced by then (desktop#1112),
    // and to the chat's own key once Hermes named the chat the send made (desktop#1130).
    if (outcome) {
      const out = { key: sentKey }
      outSends.current.add(out)
      void outcome.then(went => {
        outSends.current.delete(out)
        // The words are back in the box, so their note goes (the next line is pinned by offScreenCallRefusal.test.ts).
        if (noted && sendDidNotGo(went)) forgetSent(out.key, text)
        if (sendDidNotGo(went)) composerDrafts.giveBack(out.key, sent)
      }, () => {
        // A send that threw on its way gave nothing back: its words go back to its chat, as a refused one's do.
        outSends.current.delete(out)
        if (noted) forgetSent(out.key, text)
        composerDrafts.giveBack(out.key, sent)
      })
    }
    setText('')
    setAttachments([])
    if (sendingReferences.length) setReferences([])
    setNotice(null)
    // A slash command leaves the reply attached for the next message.
    if (replying) setReplyTo(null)
  }

  const sentNow = useRef(sendNow)
  useEffect(() => {
    if (sendNow === sentNow.current) return
    sentNow.current = sendNow
    send()
  }, [sendNow])

  useEffect(() => {
    if (recorder.error === 'denied') setNotice(t("Conduit can't use the microphone. Allow it for Conduit in your computer's privacy settings, then try again."))
    else if (recorder.error === 'missing') setNotice(t('No microphone found.'))
    else if (recorder.error) setNotice(recorder.error)
  }, [recorder.error])

  /** Words typed in where the caret is. */
  const typeInRef = useRef(typeIn)
  typeInRef.current = typeIn
  function typeIn(words: string) {
    const el = area.current
    setText(current => {
      const at = el && document.activeElement === el ? el.selectionStart : current.length
      const before = current.slice(0, at)
      const pad = before && !/\s$/.test(before) ? ' ' : ''
      const next = `${before}${pad}${words}${current.slice(at)}`
      const caret = at + pad.length + words.length
      requestAnimationFrame(() => {
        el?.focus()
        el?.setSelectionRange(caret, caret)
      })
      return next
    })
  }

  // Kept recordings for this host and profile, offered above the composer with Retry and Delete.
  const clipProfile = voice?.profile ?? ''
  useEffect(() => void dictationClips.load(), [])
  useSyncExternalStore(
    listener => dictationClips.subscribe(listener),
    () => dictationClips.version
  )
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set())
  const offeredClips = voice ? dictationClips.offered(host, clipProfile, uploading) : []
  const busyWith = (id: string, on: boolean) =>
    setUploading(current => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  /** The dictation Transcribing waits on; Cancel lets it go (its recording stays for Retry). */
  const waitingOn = useRef<string | null>(null)

  /**
   * One upload of a kept recording. Its words go to the draft that was on
   * screen when it started, even if another chat opened meanwhile; a
   * recording Hermes heard nothing in goes when short and stays when long.
   */
  async function deliver(clip: DictationClip, retries: boolean) {
    const forKey = storeKey
    busyWith(clip.id, true)
    try {
      const upload = () => transcribe(clip.base64, clip.mime, clip.profile || undefined)
      const words = retries ? await withRetries(upload, sleep) : await upload()
      const cancelled = retries && waitingOn.current !== clip.id
      if (!words) {
        if (!keepsAfter(words, clip.duration)) await dictationClips.release(clip.id)
        if (!cancelled) setNotice(t("Hermes didn't hear any words."))
        return
      }
      await dictationClips.release(clip.id)
      // By its chat, like a failed send: this composer may have closed or been replaced since (desktop#1112).
      composerDrafts.addWords(forKey, words)
      setNotice(null)
    } catch (e) {
      setNotice(t("Hermes couldn't transcribe that: {error}", { error: e instanceof Error ? e.message : String(e) }))
    } finally {
      busyWith(clip.id, false)
    }
  }

  /** The recording's words, typed in where the caret is. It's written to this computer before it goes to Hermes. */
  async function dictate() {
    const recording = await recorder.stop()
    if (!recording) return
    const clip: DictationClip = {
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      host,
      profile: clipProfile,
      mime: recording.mime,
      base64: await blobToBase64(recording.blob),
      duration: recording.duration,
      created: Date.now()
    }
    setTranscribing(true)
    waitingOn.current = clip.id
    try {
      await dictationClips.keep(clip)
      await deliver(clip, true)
    } finally {
      if (waitingOn.current === clip.id) {
        waitingOn.current = null
        setTranscribing(false)
      }
    }
  }

  /** The recording as a voice message: the audio as a file, and what Hermes heard as the prompt. */
  async function sendVoice() {
    if (running) {
      setNotice(t('Voice messages send once the reply has finished.'))
      return
    }
    const recording = await recorder.stop()
    if (!recording) return
    setTranscribing(true)
    // The note goes to the chat the message goes to, not to the one this composer shows once Hermes has heard it
    // (desktop issue 1523), and to the chat's own key once Hermes named the chat a New Chat's send made.
    const out = { key: storeKey }
    outSends.current.add(out)
    try {
      const base64 = await blobToBase64(recording.blob)
      const extension = recording.mime.includes('ogg') ? 'ogg' : recording.mime.includes('mp4') ? 'm4a' : 'webm'
      const file: StagedAttachment = {
        id: `voice-${Date.now()}`,
        name: voiceFileName(extension),
        kind: 'file',
        mime: recording.mime,
        size: recording.blob.size,
        base64
      }
      if (file.size > attachmentLimitBytes()) {
        setNotice(voiceTooLargeMessage())
        return
      }
      // Words help every model; without them the file still goes, as the phone sends it.
      const words = await transcribe(base64, recording.mime, voice?.profile).catch(() => '')
      noteSent(out.key, words.trim())
      onSend(voicePromptText(recording.duration, words), [file])
      setNotice(null)
    } finally {
      outSends.current.delete(out)
      setTranscribing(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // ⌘Enter while it records is the voice message's, answered by the recording's own listener (state/recordKey.ts),
    // before an open suggestion list could take it too.
    if (recorder.recording && canAttach && sendsVoice(event.nativeEvent, onMac())) return
    if (refine && !disabled && !event.nativeEvent.isComposing && isPromptRefineShortcut(event)) {
      event.preventDefault()
      void runRefine()
      return
    }
    if (pickedTag && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setHighlight(h => (Math.min(h, tagged.length - 1) + step + tagged.length) % tagged.length)
        return
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault()
        pickMention(pickedTag)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissed(text)
        return
      }
    }
    if (picked && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setHighlight(h => (Math.min(h, suggestions.length - 1) + step + suggestions.length) % suggestions.length)
        return
      }
      // Tab takes the highlighted command; Enter does too, unless it's already what's typed.
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && text.slice(1).toLowerCase() !== picked.name)) {
        event.preventDefault()
        pick(picked)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissed(text)
        return
      }
    }
    // Up at the very start of the box, and Down from the end of a recalled message, walk what was sent (desktop#1403).
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.nativeEvent.isComposing && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      const field = event.currentTarget
      const recalled = recallStep(storeKey, text, event.key === 'ArrowUp' ? -1 : 1, { start: field.selectionStart, end: field.selectionEnd })
      if (recalled !== null) {
        event.preventDefault()
        setText(recalled)
        // Up lands at the start so the next Up goes on; Down lands at the end so the next Down does.
        const at = event.key === 'ArrowUp' ? 0 : recalled.length
        requestAnimationFrame(() => field.setSelectionRange(at, at))
        return
      }
    }
    if (enterSendsNow(event.nativeEvent, enterSends, onMac())) {
      event.preventDefault()
      // Return ends a dictation running, and its words land in the draft rather than going.
      if (recorder.recording) void dictate()
      else send()
    } else if (event.key === 'Escape' && running) {
      event.preventDefault()
      onStop()
    }
  }

  // ⌘⇧R (state/recordKey.ts): a recording here as the microphone button starts one, or the running one ended as Enter
  // ends it, Dictate. The focus goes to the field, so Enter and ⌘Enter reach it.
  const wrap = useRef<HTMLDivElement>(null)
  const recordKey = useRef(() => {})
  recordKey.current = () => {
    if (transcribing) return
    if (recorder.recording) {
      void dictate()
      return
    }
    if (!voice || disabled) return
    setNotice(null)
    recorder.clearError()
    void recorder.start()
    area.current?.focus()
  }
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const press = () => recordKey.current()
    el.addEventListener(RECORD_EVENT, press)
    return () => el.removeEventListener(RECORD_EVENT, press)
  }, [])
  // ⌘Enter while it records sends it as a voice message, wherever the focus is in the page (the strip's buttons, too).
  const voiceKey = useRef(() => {})
  voiceKey.current = () => void sendVoice()
  useEffect(() => {
    if (!recorder.recording || !canAttach) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!sendsVoice(event, onMac())) return
      // Not from another section while this one is kept away (KeptPane): ⌘⇧R ends it there, as Dictate.
      if (wrap.current?.closest('[inert]')) return
      event.preventDefault()
      voiceKey.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [recorder.recording, canAttach])

  // A suggested reply is words the user sent, so Up recalls it like a typed one.
  const sendSuggestion = onSuggestion
    ? (reply: string) => {
        noteSent(storeKey, reply)
        onSuggestion(reply)
      }
    : undefined
  const chips = guessed?.length && onSuggestion && !text.trim() && !staged && !running && !disabled ? guessed : null
  const fill = (value: string) => {
    setText(value)
    requestAnimationFrame(() => {
      const field = area.current
      if (field) {
        field.focus()
        field.setSelectionRange(value.length, value.length)
      }
    })
  }
  const paused = draftGuess && draftGuess.draft === text && onSuggestion && !chips && !staged && !running && !disabled ? draftGuess : null
  return (
    <div className="composer-wrap" ref={wrap} data-recording={recorder.recording ? '' : undefined}>
      {chips ? <SuggestedReplies replies={chips} onSend={sendSuggestion!} onEdit={fill} /> : null}
      {paused ? (
        <div className="suggested-replies" role="group" aria-label={t('Suggestions')}>
          {paused.next.map(words => (
            <button key={`n${words}`} className="suggested-reply continuation" title={t('Add to your message')} onClick={() => fill(text + words)}>
              …{words.trim()}
            </button>
          ))}
          {paused.replies.map(reply => (
            <button
              key={`r${reply}`}
              className="suggested-reply"
              title={t('Click to send. Right-click to edit it first.')}
              onClick={() => {
                setText('')
                sendSuggestion!(reply)
              }}
              onContextMenu={e => {
                e.preventDefault()
                fill(reply)
              }}
            >
              {reply}
            </button>
          ))}
        </div>
      ) : null}
      {refineState ? (
        <PromptRefineCard state={refineState} onDiscard={discardRefine} onTryAgain={retryRefine} onAdopt={adoptRefine} />
      ) : null}
      <div
        className={`composer${dragging || draggingReference ? ' dropping' : ''}`}
        onDragOver={onReferenceDragOver}
        onDragLeave={onReferenceDragLeave}
        onDrop={onReferenceDrop}
        onKeyDown={event => {
          if (!refineState || event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          discardRefine()
        }}
      >
        {dragging || draggingReference ? (
          <div className="drop-hint">
            <Icon name="paperclip" />
            {draggingReference ? t('Drop to reference') : t('Drop to attach')}
          </div>
        ) : null}
        {attachments.length || references.length || staging || browserPage ? (
          <div className="staged">
            {browserPage ? (
              // The page beside the chat goes with the message like a file does, so it's a chip among them.
              <span className="staged-chip viewing-chip" title={t('This page goes with your message, with what you selected on it ({site}).', { site: browserPage.site })}>
                {browserPage.working ? <Orb state="searching" /> : <Icon name="globe" />}
                <span className="viewing-chip-label">{t('Viewing')}</span>
                <span className="staged-name">{browserPage.title}</span>
                <button className="staged-remove" aria-label={t('Leave the page out')} title={t('Leave the page out')} onClick={browserPage.onLeaveOut}>
                  <Icon name="close" />
                </button>
              </span>
            ) : null}
            {/* What the user marked on that page, by the number each has there: "is 1 cheaper than 2?" */}
            {browserPage?.marks?.map(mark => (
              <span key={mark.n} className="staged-chip mark-chip">
                <span className="mark-chip-n">{mark.n}</span>
                <span className="staged-name">{mark.label}</span>
                <button className="staged-remove" aria-label={t('Remove Mark {n}', { n: String(mark.n) })} title={t('Remove Mark {n}', { n: String(mark.n) })} onClick={() => browserPage.onUnmark?.(mark.n)}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
            {attachments.map(a => (
              <span key={a.id} className="staged-chip" title={a.pastedText !== undefined ? (disabled ? t('Click to read the pasted text') : t('Click to read or edit the pasted text')) : t('Preview {name}', { name: a.name })}>
                {a.pastedText !== undefined ? (
                  // A long paste's chip shows its first words and opens it to read or edit, as on the phone.
                  <button className="staged-open" aria-label={t('Pasted text: {preview}', { preview: pastePreview(a.pastedText) })} onClick={() => setViewingId(a.id)}>
                    <Icon name="file" />
                    <span className="staged-name">{pastePreview(a.pastedText) || displayName(a.name)}</span>
                  </button>
                ) : (
                  <button className="staged-open" aria-label={t('Preview {name}', { name: displayName(a.name) })} onClick={() => setViewingId(a.id)}>
                    {a.kind === 'image' ? <img src={`data:${a.mime};base64,${a.base64}`} alt="" /> : <Icon name="file" />}
                    <span className="staged-name">{displayName(a.name)}</span>
                  </button>
                )}
                <button className="staged-remove" aria-label={t('Remove {name}', { name: displayName(a.name) })} onClick={() => remove(a.id)}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
            {references.map(reference => (
              <span key={reference.id} className="staged-chip workspace-reference-chip" title={reference.path}>
                {reference.kind === 'image'
                  ? <ReferenceThumbnail reference={reference} />
                  : <Icon name={reference.kind === 'folder' ? 'folder' : 'file'} />}
                <span className="staged-name">{reference.name}</span>
                <span className="viewing-chip-label">{t('Reference')}</span>
                <button
                  className="staged-remove"
                  aria-label={t('Remove {name}', { name: reference.name })}
                  onClick={() => {
                    setReferences(current => current.filter(item => item.id !== reference.id))
                    area.current?.focus()
                  }}
                >
                  <Icon name="close" />
                </button>
              </span>
            ))}
            {staging ? <span className="staged-chip busy">{t('Attaching…')}</span> : null}
          </div>
        ) : null}
        {/* FileViewer portals itself (OverWindow). */}
        {viewing?.pastedText !== undefined ? (
          <PastedTextEditor key={viewing.id} text={viewing.pastedText} readOnly={disabled} onDone={words => keepPaste(viewing, words)} onInsert={words => unpaste(viewing, words)} />
        ) : viewing ? (
          <FileViewer file={{ staged: viewing }} name={displayName(viewing.name)} onClose={closeViewer} />
        ) : null}
        {picked ? (
          <div className="slash-suggestions" role="listbox" aria-label={t('Slash commands')}>
            {suggestions.map((command, i) => (
              <button
                key={command.name}
                role="option"
                aria-selected={command === picked}
                className={command === picked ? 'active' : undefined}
                onMouseDown={e => e.preventDefault()}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => pick(command)}
              >
                <span className="slash-name">/{command.name}</span>
                <span className="slash-description">{command.description}</span>
              </button>
            ))}
          </div>
        ) : null}
        {pickedTag ? (
          <div className="slash-suggestions mention-suggestions" role="listbox" aria-label={mentions ? t('Members') : t('Mention a Bot')}>
            {tagged.map((choice, i) => (
              <button
                key={`${choice.tag}-${i}`}
                role="option"
                aria-selected={choice === pickedTag}
                className={choice === pickedTag ? 'active' : undefined}
                onMouseDown={e => e.preventDefault()}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => pickMention(choice)}
              >
                <span className="slash-name">@{choice.tag}</span>
                <span className="slash-description">{choice.title}</span>
              </button>
            ))}
          </div>
        ) : null}
        {showsSlashNote ? <div className="composer-notice" role="note">{slashNote}</div> : null}
        {replyTo ? (
          <div className="reply-chip" title={replyTo.text}>
            <span className="reply-chip-body">
              <span className="reply-chip-name">{t('Replying to {name}', { name: replyTo.author })}</span>
              <span className="reply-chip-text">{excerpt(replyTo.text)}</span>
            </span>
            <button className="staged-remove" aria-label={t('Remove the reply')} onClick={() => setReplyTo(null)}>
              <Icon name="close" />
            </button>
          </div>
        ) : null}
        {offeredClips.map(clip => (
          <div key={clip.id} className="composer-notice dictation-clip" role="status">
            <span>{t("Your {duration} dictation wasn't transcribed. Its recording is saved.", { duration: durationLabel(clip.duration) })}</span>
            <button className="secondary" disabled={uploading.size > 0 || transcribing} onClick={() => void deliver(clip, false)}>
              {t('Retry')}
            </button>
            <button
              className="staged-remove"
              aria-label={t('Delete')}
              title={t('Delete')}
              onClick={async () => {
                if (await ask(t("Delete this recording? Its words haven't been transcribed."))) void dictationClips.release(clip.id)
              }}
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
        {compressing ? (
          <div className="composer-notice composer-compressing" role="status">
            <Spinner />
            <span>{t('Compressing…')}</span>
          </div>
        ) : null}
        {notice ? <div className="composer-notice">{notice}</div> : null}
        <PluginComposerSlot slot="top" />
        <label className="sr-only" htmlFor={fieldId}>
          {t('Message')}
        </label>
        {recorder.recording || transcribing ? (
          <div className="voice-strip" role="status">
            {transcribing ? (
              <>
                <span className="voice-busy">
                  <Spinner />
                  {t('Transcribing')}
                </span>
                {waitingOn.current ? (
                  <button
                    className="secondary"
                    onClick={() => {
                      // Its recording stays for Retry; words that come later still reach this draft.
                      waitingOn.current = null
                      setTranscribing(false)
                    }}
                  >
                    {t('Cancel')}
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <span className="voice-dot" />
                <span className="voice-time">{durationLabel(recorder.elapsed)}</span>
                <span className="voice-meter" role="img" aria-label={t('Microphone input level')}>
                  <span ref={meter} />
                </span>
                <button className="secondary" onClick={recorder.cancel}>
                  {t('Cancel')}
                </button>
                <button className="secondary" onClick={() => void dictate()} title={t('Type out what you said')}>
                  {t('Dictate')}
                </button>
                {canAttach ? (
                  <button className="primary" onClick={() => void sendVoice()} title={voiceSendKey(onMac())}>
                    {t('Send voice message')}
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
        <textarea
          id={fieldId}
          ref={area}
          dir="auto"
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={e => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
          }}
          onSelect={e => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="composer-row" ref={row}>
          {canAttach ? (
            <>
              <button className="attach" aria-label={t('Attach')} title={t('Attach')} disabled={disabled} onClick={() => picker.current?.click()}>
                <Icon name="paperclip" />
              </button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                aria-label={t('Attach')}
                onChange={e => {
                  void stage(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
              {screenshot ? (
                <button
                  className="attach"
                  aria-label={t('Ask Hermes About Screen')}
                  title={t('Ask Hermes About Screen')}
                  disabled={disabled || screenshot.capturing}
                  onClick={screenshot.take}
                >
                  {screenshot.capturing ? <Spinner /> : <Icon name="image" />}
                </button>
              ) : null}
            </>
          ) : null}
          <PluginAttachButtons
            disabled={disabled}
            onInsert={words => {
              // An entry may answer after a wait: its words join the draft as it is by then, and only in the chat it was
              // clicked from.
              const now = held.current
              if (!now.mounted || now.storeKey !== followKey(storeKey)) return
              fill(now.text && !/\s$/.test(now.text) ? `${now.text} ${words}` : now.text + words)
            }}
          />
          <PluginComposerSlot slot="leading" />
          {mentionBots?.length ? (
            <span className="message-more composer-mention">
              <button
                className="attach mention-button"
                aria-label={t('Mention a Bot')}
                title={t('Mention a Bot')}
                aria-haspopup="menu"
                aria-expanded={mentionMenu}
                disabled={disabled}
                onClick={e => {
                  e.stopPropagation()
                  setMentionMenu(open => !open)
                }}
              >
                @
              </button>
              {mentionMenu ? (
                <div className="host-menu message-menu mention-menu" role="menu" aria-label={t('Mention a Bot')}>
                  {/* One line per bot, its name ending in "…" when long; the @handle in its tooltip, both read aloud (desktop#1156). */}
                  {mentionBots.map(bot => (
                    <button key={bot.name} role="menuitem" title={`@${mentionTag(bot)}`} aria-label={`${bot.title}, @${mentionTag(bot)}`} onClick={() => mentionBot(bot)}>
                      <span className="mention-menu-name">{bot.title}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </span>
          ) : null}
          {voice ? (
            <button
              className="attach"
              aria-label={t('Record')}
              title={t('Record: dictate, or send a voice message')}
              data-tip-keys={glyphs('record', onMac())}
              disabled={disabled || recorder.recording || transcribing}
              onClick={() => {
                setNotice(null)
                recorder.clearError()
                void recorder.start()
              }}
            >
              <Icon name="mic" />
            </button>
          ) : null}
          {onModel ? (
            <button className={`chip chip-button model-chip${off ? ' yolo' : ''}`} title={modelTitle} aria-haspopup="dialog" disabled={disabled} onClick={onModel}>
              {modelChipBody}
            </button>
          ) : model ? (
            <span className={`chip model-chip${off ? ' yolo' : ''}`} title={modelTitle}>
              {modelChipBody}
            </span>
          ) : null}
          {onContext ? (
            <button
              className="chip chip-button context-chip"
              title={[t('Context: {percent}% full', { percent: contextPercent }), planAlert?.text].filter(Boolean).join('\n')}
              aria-label={[t('Context: {percent}% full', { percent: contextPercent }), planAlert?.text].filter(Boolean).join('. ')}
              aria-haspopup="dialog"
              disabled={disabled}
              onClick={onContext}
            >
              <span className="context-ring-wrap">
                <ContextRing percent={context?.percent ?? 0} />
                {planAlert ? <span className={`plan-dot ${planAlert.tone}`} /> : null}
              </span>
              {contextPercent}%
            </button>
          ) : null}
          {promptCacheShown ? <PromptCacheChip warmUntil={promptCache} /> : null}
          {speed ? (
            <span
              className={`chip reply-speed-chip${speed.stale ? ' stale' : ''}`}
              title={replySpeedSpoken(speed.rate)}
              aria-label={replySpeedSpoken(speed.rate)}
            >
              <Icon name="bolt" />
              <span className="chip-words">{replySpeedLabel(speed.rate)}</span>
            </span>
          ) : null}
          {project ? (
            <button
              className="chip chip-button project-chip"
              title={[`${t('Project')}: ${project.label}`, cwd ? t('Working folder: {folder}', { folder: cwd }) : null].filter(Boolean).join('\n')}
              aria-label={`${t('Project')}: ${project.label}`}
              aria-haspopup="menu"
              aria-expanded={project.open}
              disabled={disabled}
              onClick={e => {
                // The window's click closes the menu; this one opens it.
                e.stopPropagation()
                project.onPick(e.currentTarget.getBoundingClientRect())
              }}
            >
              <Icon name="folder" />
              <span className="chip-words">{project.label} ▾</span>
            </button>
          ) : cwd ? (
            <span className="chip folder-chip" title={t('Working folder: {folder}', { folder: cwd })} aria-label={t('Working folder: {folder}', { folder: cwd })}>
              <Icon name="folder" />
              <span className="chip-words">{folderName(cwd)}</span>
            </span>
          ) : null}
          {(model || onModel) || onContext || (promptCacheShown && promptCache !== undefined) || speed || project || cwd ? (
            <span className="composer-more">
              <button
                className="chip chip-button composer-more-chip"
                aria-label={planAlert ? `${t('More')}. ${planAlert.text}` : t('More')}
                title={planAlert ? `${t('More')}\n${planAlert.text}` : t('More')}
                aria-haspopup="menu"
                aria-expanded={moreMenu}
                onClick={e => {
                  e.stopPropagation()
                  setMoreMenu(open => !open)
                }}
              >
                …
                {/* The ring folds into this chip at the last fold, so its dot does too (hermes-conduit issue 3847). */}
                {planAlert && onContext ? <span className={`plan-dot ${planAlert.tone}`} /> : null}
              </button>
              {moreMenu && allFolded ? (
                <div className="host-menu message-menu composer-more-menu" role="menu" aria-label={t('More')}>
                  {model || onModel ? (
                    <button
                      role="menuitem"
                      disabled={disabled || !onModel}
                      onClick={() => {
                        setMoreMenu(false)
                        onModel?.()
                      }}
                    >
                      <span className="composer-more-label">{t('Model')}</span>
                      <span className="composer-more-value">{[model || t('Model'), model ? effort : ''].filter(Boolean).join(' · ')}</span>
                    </button>
                  ) : null}
                  {onContext ? (
                    <button
                      role="menuitem"
                      disabled={disabled}
                      onClick={() => {
                        setMoreMenu(false)
                        onContext()
                      }}
                    >
                      <span className="composer-more-label">{t('Context')}</span>
                      <span className="composer-more-value">{contextPercent}%</span>
                      {planAlert ? <span className={`composer-more-value provider-header-quota ${planAlert.tone}`}>{planAlert.text}</span> : null}
                    </button>
                  ) : null}
                  {promptCacheShown ? <PromptCacheMenuRow warmUntil={promptCache} /> : null}
                  {speed ? (
                    <button role="menuitem" disabled title={replySpeedSpoken(speed.rate)}>
                      <span className="composer-more-label">{t('Reply speed')}</span>
                      <span className="composer-more-value">{replySpeedLabel(speed.rate)}</span>
                    </button>
                  ) : null}
                  {project ? (
                    <button
                      role="menuitem"
                      aria-haspopup="menu"
                      disabled={disabled}
                      onClick={e => {
                        // The window's click would close the project's menu as it opens, as on its chip.
                        e.stopPropagation()
                        setMoreMenu(false)
                        const chip = row.current?.querySelector('.composer-more-chip')
                        project.onPick((chip ?? e.currentTarget).getBoundingClientRect())
                      }}
                    >
                      <span className="composer-more-label">{t('Project')}</span>
                      <span className="composer-more-value">{project.label}</span>
                    </button>
                  ) : cwd ? (
                    <button role="menuitem" disabled title={t('Working folder: {folder}', { folder: cwd })}>
                      <span className="composer-more-label">{t('Project')}</span>
                      <span className="composer-more-value">{folderName(cwd)}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </span>
          ) : null}
          <PluginComposerSlot slot="actions" />
          <span className="hint">{running ? t('Esc stops') : enterSends ? t('Enter sends · Shift Enter new line') : onMac() ? t('⌘ Enter sends · Enter new line') : t('Ctrl Enter sends · Enter new line')}</span>
          {running && !hasContent && !dictating ? (
            <button className="send stop" aria-label={t('Stop')} title={t('Stop')} data-tip-keys={stopKeys(onMac()).join(' ')} onClick={onStop}>
              <Icon name="stop" />
            </button>
          ) : (
            <button className="send" aria-label={t('Send')} title={t('Send')} data-tip-keys={sendKeys(onMac(), enterSends).join(' ')} disabled={!canSend} onClick={send}>
              <Icon name="send" style={{ strokeWidth: 2.2 }} />
            </button>
          )}
        </div>
        <PluginComposerSlot slot="bottom" />
      </div>
      <PluginComposerSlot slot="underside" />
    </div>
  )
}

/**
 * Hermes' live/cold pill (hermes-agent#161103): live, with the time left, while the next message would reuse the
 * cached prompt; cold once it wouldn't. Absent while the window is unknown.
 */
export function PromptCacheChip({ warmUntil }: { warmUntil?: number }) {
  const { live, timeLeft } = usePromptCacheState(warmUntil)
  if (live === undefined || warmUntil === undefined) return null
  const title = promptCacheChipTitle(live, warmUntil)
  return (
    <span className={`chip prompt-cache-chip ${live ? 'live' : 'cold'}`} title={title} aria-label={title}>
      <Icon name={live ? 'flame' : 'snowflake'} />
      <span className="chip-words">{promptCacheChipLabel(live, timeLeft ?? '')}</span>
    </span>
  )
}

/** Cache's row in the message box's "…" menu: what its chip says, nothing to open (desktop#1156). */
function PromptCacheMenuRow({ warmUntil }: { warmUntil?: number }) {
  const { live, timeLeft } = usePromptCacheState(warmUntil)
  if (live === undefined || warmUntil === undefined) return null
  return (
    <button role="menuitem" disabled title={promptCacheChipTitle(live, warmUntil)}>
      <span className="composer-more-label">{t('Prompt cache')}</span>
      <span className="composer-more-value">{promptCacheChipLabel(live, timeLeft ?? '')}</span>
    </button>
  )
}

/** The window's fullness as a small ring, amber, then orange past 80%. */
export function ContextRing({ percent, size = 14 }: { percent: number; size?: number }) {
  const radius = (size - 3) / 2
  const length = 2 * Math.PI * radius
  const shown = Math.min(100, Math.max(0, percent))
  return (
    <svg className={`context-ring${shown >= 80 ? ' full' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={radius} className="track" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        className="fill"
        strokeDasharray={`${(shown / 100) * length} ${length}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  )
}

/** One row of suggested replies, after the phone's PredictiveRow: click sends, right-click (or Alt-click) puts it in the draft to edit first. */
function SuggestedReplies({ replies, onSend, onEdit }: { replies: string[]; onSend: (text: string) => void; onEdit: (text: string) => void }) {
  const shownAt = useRef(performance.now())
  const joined = replies.join('\n')
  useEffect(() => {
    shownAt.current = performance.now()
  }, [joined])
  return (
    <div className="suggested-replies" role="group" aria-label={t('Suggested replies')}>
      {replies.map(reply => (
        <button
          key={reply}
          className="suggested-reply"
          title={t('Click to send. Right-click to edit it first.')}
          onClick={e => {
            if (performance.now() - shownAt.current < TAP_GUARD_MS) return
            if (e.altKey) onEdit(reply)
            else onSend(reply)
          }}
          onContextMenu={e => {
            e.preventDefault()
            onEdit(reply)
          }}
        >
          {reply}
        </button>
      ))}
    </div>
  )
}
