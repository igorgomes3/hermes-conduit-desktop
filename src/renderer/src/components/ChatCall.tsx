import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import type { PendingRequest } from '@shared/ipc'
import { VOICE_MODE_EVENT, VOICE_MODE_STORAGE_KEY, setVoiceMode, voiceMode, type VoiceMode } from '../state/gptLive'
import { AFTER_CALL_STALL_MS, afterCallStep, afterFailedSend, callChatId, leftByCall, type AfterCall } from '../state/afterCall'
import { consented, isLive } from '../state/consent'
import type { CallResume } from '../state/voiceSave'
import type { CallTranscript } from '../state/voiceCalls'
import { dataUrlBlob, type CallPicture, type PictureKind, type PictureNote } from '../state/callPicture'
import { modelFrame, stageFile } from '../state/picture'
import { archiveClassicChat, tagVoiceSession } from '../state/voiceList'
import { useCallPresence } from '../state/rings'
import { lastReplyOf } from '../state/transcriptReads'
import { SEND_REFUSED } from '../state/slash'
import { TranscriptStore, useTranscriptValue } from '../state/transcriptStore'
import { emptyTranscript, type TranscriptItem } from '../state/transcript'
import type { ContextWindow } from '../state/context'
import { callWantsSideChat, homeLines, sideChatContextBlock, sideChatWords } from '../state/callSideChat'
import { CallChatBridge, type CallChatData } from './CallChatBridge'
import type { StagedAttachment } from '../state/attachments'
import type { HeaderCall } from './ChatHeader'
import { VoiceModeCapsule } from './VoiceModeCapsule'
import { useVoiceModeChoices } from '../state/voiceModeAvailability'
import { CallPictureControls } from './CallPictureControls'
import { ProviderConsentSheet } from './ProviderConsent'
import { GptLiveCall } from './GptLiveCall'
import { GeminiLiveCall } from './GeminiLiveCall'
import { GrokLiveCall } from './GrokLiveCall'
import { LocalLiveCall } from './LocalLiveCall'
import { VoiceCall } from './VoiceCall'

const NO_ITEMS: TranscriptItem[] = []
/** A side chat's transcript before its bridge draws. */
const EMPTY_SIDE_STORE = new TranscriptStore(emptyTranscript)
/** How long a side chat call's request waits for the side chat's bridge to draw. */
const SIDE_BRIDGE_WAIT_MS = 3000

const turnsOf = (items: TranscriptItem[]) =>
  items.flatMap((item): { role: 'user' | 'assistant'; text: string }[] =>
    item.kind === 'user' || item.kind === 'assistant' ? [{ role: item.kind, text: item.text }] : []
  )

export interface ChatCallOptions {
  /** The chat's profile and stored id (null for a new chat, which a call's first message makes). */
  profile: string | undefined
  chatId: string | null
  liveId: string | null | undefined
  connected: boolean
  /** Chat windows that leave calls to the main window do not need to check voice modes. */
  showVoiceModePicker?: boolean
  store: TranscriptStore
  running: boolean
  /** Counts the chat's finished turns, so the call hears each reply end. */
  turnsDone: number
  onStop: () => void
  /** Local Live's correction of what it heard, put in the chat's transcript. */
  onCorrected: (text: string, redirected?: boolean) => void
  /** A notice for the person: the main window's dialog, or a chat page's notice line. */
  tell: (message: string) => void
  /** How full the chat's context is, when it's the chat on screen: a long chat's call runs in a side chat. */
  context?: ContextWindow | null
  /** The dashboard the chat is on and its session rules, for a long chat's side chat. */
  host: string
  sessionAuthority: boolean
  /** The chat's title, which the side chat's first request names. */
  title?: string
}

/** What the call's screen reads that the chat makes later in its render: its open requests and its send. */
export interface ChatCallView {
  requests: PendingRequest[]
  /** Every chat's open requests: a side chat call's come from its side chat. */
  everyRequest?: PendingRequest[]
  /** The chat's send: a call's words go as the user's, spoken, taking the chat over. */
  onSend: (text: string, attachments: StagedAttachment[], options: { takeOver?: boolean; spoken?: boolean }) => Promise<boolean | string | void>
}

export interface ChatCallState {
  calling: boolean
  /** The running call's mode (Classic after a live mode failed). */
  mode: VoiceMode
  /** The mode the next call takes, picked beside the call button or in Settings > Voice. */
  nextMode: VoiceMode
  /** Starts a call in the mode Settings > Voice has, or ends the one running. */
  toggle: () => void
  /** Starts a call in the mode Settings > Voice has (a wake phrase, a ring answered: its id goes with the call's save). */
  start: (ringId?: string) => void
  end: () => void
  /** A saved call's Resume: a live call in its chat that continues it, on the mode picked now. */
  resume: (callId: string, call: CallTranscript) => void
  /** What the ended call left unsent is still waiting on its chat. */
  afterCall: boolean
  /** The Call pill's controls, for the chat's header. */
  header: HeaderCall
  /** The call's screen, drawn over the chat while it runs; null otherwise. */
  view: (late: ChatCallView) => ReactNode
}

/**
 * A chat's voice call, wherever the chat is drawn: the main window's chat
 * pane, or another combined dashboard's chat docked there, whose call runs in
 * its own page and so reads and sends through that dashboard (Eric,
 * 2026-11-22). Its mode, consent, a picture shown on it, Resume, Classic's
 * own chat filed under Voice, and the call presence its dashboard holds.
 * A call is the chat's: it keeps running while another chat opens, and its
 * words and replies stay in that chat.
 */
export function useChatCall(options: ChatCallOptions): ChatCallState {
  const { profile, chatId, liveId, connected, store, running, turnsDone, onStop, onCorrected, tell, context, host, sessionAuthority, title } = options
  // The chat's send and requests as its last render drew the call (view below).
  const late = useRef<ChatCallView | null>(null)
  const [calling, setCalling] = useState(false)
  // The call's mode, read as it starts: Settings > Voice, or Classic after a GPT-Live call failed.
  const [callMode, setCallMode] = useState<VoiceMode>('classic')
  // A live mode asks once before sending the call to its company; Allow redraws with the call.
  const [, setConsentGiven] = useState(0)
  const asksConsent = calling && isLive(callMode) && !consented(callMode)
  // Resume call, from a saved call's card: a live call in its chat that continues it, on the mode picked now.
  const [resume, setResume] = useState<CallResume | null>(null)
  // The ring of a call from Hermes this call answers: its save hands the chat what was said (notifier#1205).
  const [ringId, setRingId] = useState<string | null>(null)
  useEffect(() => {
    if (calling) return
    setResume(null)
    setRingId(null)
  }, [calling])
  // The mode is set with the call, never a render later: a Classic call drawn first would open the microphone.
  // A long chat's call runs its requests in a side chat, the chat staying its home (notifier issue 1247): asked
  // as the call starts, and its requests wait for the answer. A resumed call asks too (hermes-conduit issue 3916),
  // the chat it continues still its home; a call from Hermes, Classic and a new chat stay in the chat.
  const [side, setSide] = useState<object | null>(null)
  // What a live call left unsent at hang-up goes once the chat is free (hermes-conduit issue 3185):
  // its side chat's, for a long chat's call.
  const [left, setLeft] = useState<AfterCall | null>(null)
  // Whether a side chat is still being decided: the call's requests have no chat to watch until it is.
  const [deciding, setDeciding] = useState(false)
  const [sideId, setSideId] = useState<string | null>(null)
  const [sideData, setSideData] = useState<CallChatData | null>(null)
  const sideDataRef = useRef<CallChatData | null>(null)
  sideDataRef.current = sideData
  const [sideTurnsDone, setSideTurnsDone] = useState(0)
  // The same count as of this commit: a flush that runs in the commit a turn ends already counts that
  // turn, though the state above only holds it from the next render on.
  const sideTurnsNow = useRef(0)
  const sideWasRunning = useRef(false)
  const sideDecision = useRef<{ token: object; decided: Promise<boolean> } | null>(null)
  // The home's latest turns, for the side chat's first request; emptied once sent.
  const sideContext = useRef('')
  const sideTitle = useRef('')
  // The side chat's id and whether it is on, for a callback a call was first drawn with (onLeft).
  const sideNow = useRef<{ side: object | null; id: string | null }>({ side: null, id: null })
  sideNow.current = { side, id: sideId }
  // Asked as the call starts, and answered once the call's own chat is drawn: a call started in another
  // chat sets its target in the same click, so this render's options may still be the last call's.
  const [sideAsk, setSideAsk] = useState<{ token: object; mode: VoiceMode; ring?: string | null; resume: boolean; answer: (on: boolean) => void } | null>(null)
  const decideSideChat = (mode: VoiceMode, ring?: string | null, resume = false) => {
    setSide(null)
    setSideId(null)
    setSideData(null)
    setSideTurnsDone(0)
    sideTurnsNow.current = 0
    sideWasRunning.current = false
    sideContext.current = ''
    sideTitle.current = ''
    // What an earlier side chat call left for its side chat can't follow this call: say so, as a send it didn't take.
    if (leftNow.current && sideNow.current.side && leftNow.current.chatId === sideNow.current.id) {
      leftNow.current = null
      setLeft(null)
      tell(t('That didn’t reach the chat. Try again.'))
    }
    const token = {}
    let answer: (on: boolean) => void = () => undefined
    const decided = new Promise<boolean>(resolve => (answer = resolve)).then(on => {
      if (sideDecision.current?.token !== token) return false
      setDeciding(false)
      // A call that ended before the answer came keeps what it left with the chat.
      if (!on || !callChat.current.calling) return false
      setSide(token)
      return true
    })
    // A request waits for the answer, so none goes to the chat before it.
    sideDecision.current = { token, decided }
    setDeciding(true)
    setSideAsk({ token, mode, ring, resume, answer })
  }
  useEffect(() => {
    if (!sideAsk) return
    const { token, mode, ring, resume, answer } = sideAsk
    if (sideDecision.current?.token !== token) return answer(false)
    if (!isLive(mode) || ring || !chatId) return answer(false)
    sideContext.current = homeLines(turnsOf(store.get().items))
    sideTitle.current = title ?? ''
    // A resumed call asks for the capability that recaps its new turns to its
    // home; a host without it keeps the call in the chat.
    void callWantsSideChat(profile, chatId, context, undefined, resume).then(answer, () => answer(false))
  }, [sideAsk])
  const start = (ring?: string) => {
    const mode = voiceMode()
    setCallMode(mode)
    setRingId(ring || null)
    decideSideChat(mode, ring)
    setCalling(true)
  }
  const toggle = () => {
    if (!calling) {
      const mode = voiceMode()
      setCallMode(mode)
      decideSideChat(mode)
    }
    setResume(null)
    setRingId(null)
    setCalling(!calling)
  }
  const resumeCall = (callId: string, call: CallTranscript) => {
    const mode = voiceMode()
    setResume({ callId, turns: call.turns, from: call.count })
    setCallMode(mode)
    // The call continues in its chat, which is long maybe: its new requests
    // then run in a side chat, as a new call from that chat's would
    // (hermes-conduit issue 3916), which the host recaps to the chat.
    decideSideChat(mode, null, true)
    setCalling(true)
  }
  // What the ended call left, as soon as it hands it over (before the next draw shows it).
  const leftNow = useRef<AfterCall | null>(null)
  // Sends of what the ended call left still on their way (its side chat is kept for them).
  const [sideFlushing, setSideFlushing] = useState(0)
  // The side chat stays while what its call left is still being sent there.
  useEffect(() => {
    if (calling || leftNow.current || sideFlushing) return
    sideDecision.current = null
    setSide(null)
    setDeciding(false)
    setSideId(null)
    setSideData(null)
  }, [calling, left, sideFlushing])
  // The side chat's finished turns: the next one after a send is its reply.
  const sideRunning = sideData?.running ?? false
  useEffect(() => {
    if (sideWasRunning.current && !sideRunning) {
      // Counted here, before the flush effect in this same commit reads it: that flush may send the
      // next leftover, and the state alone would still hold the count from before this turn ended.
      sideTurnsNow.current += 1
      setSideTurnsDone(sideTurnsNow.current)
    }
    sideWasRunning.current = sideRunning
  }, [sideRunning])
  /** Sends a call's request into its side chat, the home's latest turns with the first; null when the call has none. */
  const sayToSideChat = async (words: string, attachments: StagedAttachment[]): Promise<Awaited<ReturnType<CallChatData['send']>> | null> => {
    const decision = sideDecision.current
    if (!decision) return null
    const on = await decision.decided
    if (!on) return null
    // A side chat call's request that a newer call overtook didn't go, rather than going to the chat.
    if (sideDecision.current !== decision) return false
    let data = sideDataRef.current
    for (let waited = 0; !data && waited < SIDE_BRIDGE_WAIT_MS && sideDecision.current === decision; waited += 50) {
      await new Promise(resolve => setTimeout(resolve, 50))
      data = sideDataRef.current
    }
    if (!data) return false
    const first = sideContext.current
    sideContext.current = ''
    const sent = await data.send(sideChatWords(words) + sideChatContextBlock(first, sideTitle.current), attachments, { takeOver: true, spoken: true }).catch(() => false as const)
    if (sent === false && first) sideContext.current = first
    if (typeof sent === 'string' && sideDecision.current === decision) {
      setSideId(sent)
      // One of the call's jobs, filed under the chat it started from, as the phone files it.
      void tagVoiceSession(profile, sent, 'job', chatId).catch(() => undefined)
    }
    return sent
  }
  // A call's mode menu, or the picker beside the call button during a call: Voice settings keep the
  // mode picked, and the call ends and starts again in it, in the same chat. Its own mode leaves it be.
  const switchMode = (mode: VoiceMode) => {
    setVoiceMode(mode)
    if (!calling || mode === callMode) return
    setResume(null)
    setCallMode(mode)
    // Classic stays in the chat; another live mode asks afresh, with a side chat of its own (a ring's stays in
    // the chat).
    decideSideChat(mode, ringId)
  }
  const choices = useVoiceModeChoices(connected && options.showVoiceModePicker !== false ? host : undefined, profile)
  const modeMenu = <VoiceModeCapsule mode={callMode} choices={choices} onPick={switchMode} />
  // The mode the next call takes, picked beside the call button or in Settings > Voice.
  const [nextMode, setNextMode] = useState<VoiceMode>(voiceMode)
  useEffect(() => {
    const changed = () => setNextMode(voiceMode())
    // A mode picked in another window (the Live call window's capsule, a chat window) reaches this one as a storage change.
    const stored = (event: StorageEvent) => {
      if (event.key === null || event.key === VOICE_MODE_STORAGE_KEY) changed()
    }
    window.addEventListener(VOICE_MODE_EVENT, changed)
    window.addEventListener('storage', stored)
    return () => {
      window.removeEventListener(VOICE_MODE_EVENT, changed)
      window.removeEventListener('storage', stored)
    }
  }, [])

  // Show a picture on a call: it waits on the call's chat for the next request, and the call hears of it.
  const [callPicture, setCallPicture] = useState<CallPicture | null>(null)
  const [pictureNote, setPictureNote] = useState<PictureNote | null>(null)
  const [pictureBusy, setPictureBusy] = useState(false)
  const pictureIds = useRef(0)
  const waitingPicture = useRef<CallPicture | null>(null)
  waitingPicture.current = callPicture
  useEffect(() => {
    if (calling) return
    setCallPicture(null)
    setPictureNote(null)
  }, [calling])
  const showPicture = async (file: Blob & { name?: string }, kind: PictureKind) => {
    setPictureBusy(true)
    try {
      const id = ++pictureIds.current
      const named = file instanceof File ? file : new File([file], kind === 'screenshot' ? 'Screenshot.png' : 'Picture.png', { type: file.type || 'image/png' })
      const [attachment, frame] = await Promise.all([stageFile(named, `call-picture-${id}`), modelFrame(named)])
      if (attachment.kind !== 'image') {
        tell(t('That file isn’t a picture Conduit can show.'))
        return
      }
      setCallPicture({ id, kind, attachment, frame })
      setPictureNote({ id, kind, change: 'shown', frame })
    } catch {
      tell(t('Conduit couldn’t load that picture. Try again.'))
    } finally {
      setPictureBusy(false)
    }
  }
  const screenshotForCall = async () => {
    setPictureBusy(true)
    const shot = await window.conduit.screenshot().catch(() => null)
    setPictureBusy(false)
    if (!shot) {
      tell(t('Conduit couldn’t capture the screen. On a Mac, allow Screen Recording for Conduit in System Settings, then try again.'))
      return
    }
    await showPicture(dataUrlBlob(shot), 'screenshot')
  }
  const removeCallPicture = () => {
    const picture = waitingPicture.current
    if (!picture) return
    setCallPicture(null)
    setPictureNote({ id: ++pictureIds.current, kind: picture.kind, change: 'removed', frame: null })
  }
  /**
   * A call's request to Hermes: the waiting picture goes with it, once. `intoChat` sends it into the
   * chat even while a side chat is on: what an earlier call left for the chat is the chat's, and a
   * newer call's side chat must not take it.
   */
  const sayToChat = async (words: string, fromCall: object, intoChat = false): Promise<boolean> => {
    const picture = waitingPicture.current
    if (picture) {
      waitingPicture.current = null
      setCallPicture(null)
    }
    // Only into the call that sent it, still running, with nothing newer staged meanwhile: a late
    // failure never puts an old picture on the next call or over one picked since.
    const restorePicture = () => {
      if (!picture || callSent.current !== fromCall || !callChat.current.calling || waitingPicture.current) return
      waitingPicture.current = picture
      setCallPicture(picture)
    }
    const attachments = picture ? [picture.attachment] : []
    // A long chat's call sends into its side chat; any other into the chat, and what an earlier call
    // left for the chat goes into the chat whatever this call decided.
    const toSide = intoChat ? null : await sayToSideChat(words, attachments)
    const send = toSide === null ? late.current?.onSend : undefined
    if (toSide === null && !send) {
      restorePicture()
      return false
    }
    const sent = toSide ?? (await send?.(words, attachments, { takeOver: true, spoken: true }).catch(() => false as const)) ?? false
    // A refusal already told the person what happened: no second dialog, and the picture is put back.
    if (sent === SEND_REFUSED) {
      restorePicture()
      return false
    }
    // A new chat the call made names itself in the answer: remember that id, not whatever
    // chat the user opened next (issue 550).
    // The send can resolve after this call ended: only its own generation may write the id.
    if (toSide === null && typeof sent === 'string' && callSent.current === fromCall) {
      sentCreated.current = sent
      setCreatedByCall(sent)
    }
    // The chat didn't open, or was left while it opened: the call says the words didn't go.
    if (sent === false) {
      restorePicture()
      tell(t('That didn’t reach the chat. Try again.'))
    }
    return sent !== false
  }
  // This call's own token: a send that resolves after the call ended can't write the next call's id.
  const callSent = useRef({})
  /** The id this call's own send created, when it created one. */
  const sentCreated = useRef<string | null>(null)
  // The same id as state: a Classic call files its chat once the send that made it has resolved, and
  // the chat can open before it does (desktop#529: a send still in flight never claims another chat).
  const [createdByCall, setCreatedByCall] = useState<string | null>(null)
  const callSay = (words: string) => void sayToChat(words, callSent.current)
  const pictureControls = (
    <CallPictureControls
      waiting={callPicture}
      busy={pictureBusy}
      onPick={file => void showPicture(file, 'picture')}
      onScreenshot={() => void screenshotForCall()}
      onRemove={removeCallPicture}
    />
  )

  // A chat a Classic call made (started with no chat open) is filed under Voice, and archived when the
  // call ends so Hermes Desktop's list keeps the chats people work in; the chat list shows it still.
  // Only a chat the call's own request made: never one opened while the call waited (desktop#538).
  // The id comes from the send itself (createdByCall), not the chat on screen: the call's chat may open after
  // another one did, or after the call ended, and is filed (and archived) then (desktop#613 review).
  type ClassicFresh = { fresh: boolean; profile?: string; chat: { id: string; profile?: string } | null; ended: boolean }
  const classicFresh = useRef<ClassicFresh>({ fresh: false, chat: null, ended: false })
  useEffect(() => {
    if (calling && classicFresh.current.ended) classicFresh.current = { fresh: false, chat: null, ended: false }
    const kept = classicFresh.current
    if (calling && callMode === 'classic') {
      if (!kept.fresh && !kept.chat && !chatId) {
        kept.fresh = true
        kept.profile = profile
      }
      if (kept.fresh && !kept.chat && createdByCall) {
        kept.chat = { id: createdByCall, profile: kept.profile }
        void tagVoiceSession(kept.profile, createdByCall, 'classic').catch(() => undefined)
      }
      return
    }
    // Still running in another mode: the call's real end files and archives its chat (#617 review).
    if (calling) return
    if (kept.fresh && !kept.chat && createdByCall) {
      void tagVoiceSession(kept.profile, createdByCall, 'classic').catch(() => undefined)
      kept.chat = { id: createdByCall, profile: kept.profile }
    } else if (kept.fresh && !kept.chat) {
      // Ended with its first send still in flight: the chat that send makes is still this call's.
      kept.ended = true
      return
    }
    if (kept.chat) void archiveClassicChat(kept.chat.profile, kept.chat.id).catch(() => undefined)
    classicFresh.current = { fresh: false, chat: null, ended: false }
  }, [calling, callMode, chatId, profile, createdByCall])

  // While a call runs here, its dashboard holds the user's call presence, so a call from Hermes doesn't ring over it.
  useCallPresence(connected && calling, profile)

  // A call's transcript and last reply: a call draws them as they stream, so only a call reads them every frame.
  const items = useTranscriptValue(store, state => (calling ? state.items : null)) ?? NO_ITEMS
  const homeReply = useTranscriptValue(store, state => (calling ? lastReplyOf(state.items) : null))
  // A side chat call hears its replies from the side chat, and starts knowing its home.
  const sideStore = sideData?.store ?? EMPTY_SIDE_STORE
  const sideItems = useTranscriptValue(sideStore, state => (calling && side ? state.items : null)) ?? NO_ITEMS
  const sideReply = useTranscriptValue(sideStore, state => (calling && side ? lastReplyOf(state.items) : null))
  const lastReply = side ? sideReply : homeReply

  leftNow.current = left
  // A call hands them over as it unmounts, with the callback it was first drawn with, so its chat is
  // kept here: the one it started in (with the id a new chat got from it), not the chat whose opening
  // ended the call.
  const callChat = useRef({ chatId, calling: false })
  if (calling && !callChat.current.calling) {
    callSent.current = {}
    sentCreated.current = null
    if (createdByCall !== null) setCreatedByCall(null)
  }
  callChat.current = { chatId: callChatId(callChat.current.chatId, callChat.current.calling, calling, chatId, sentCreated.current), calling }
  const callLeft = (requests: string[]) => {
    const chat = sideNow.current.side ? sideNow.current.id : callChat.current.chatId
    leftNow.current = leftByCall(leftNow.current, chat, requests)
    setLeft(kept => leftByCall(kept, chat, requests))
  }
  // Drawn again once a send no reply followed has been waited on long enough.
  const [stallTick, setStallTick] = useState(0)
  useEffect(() => {
    // What the call left goes to the chat it names: its side chat while that is still this call's,
    // otherwise the chat itself. Leftovers a call left for the chat before its side chat was decided
    // (or in a short chat) are the chat's, and a newer call's side chat must not make them go in silence.
    // The side chat has no id yet while its first send is on its way; a leftover stamped then names it
    // as `null`, which must still be its side chat's rather than a chat to drop it for. Once the id
    // arrives it is put on the leftover, so the rest cannot drift to the chat mid-flush.
    const leftSide = side !== null && left !== null && (left.chatId === sideId || left.chatId === null)
    const named = leftSide && left !== null && left.chatId !== sideId ? { ...left, chatId: sideId } : left
    const step = leftSide
      ? afterCallStep(named, { chatId: sideId, calling, running: sideRunning, turnsDone: sideTurnsNow.current, at: Date.now() })
      : afterCallStep(left, { chatId, calling, running, turnsDone, at: Date.now() })
    if (step.left !== left) setLeft(step.left)
    if (step.send === undefined) {
      if (!step.left || step.left.sentWhen === null || calling || (leftSide ? sideRunning : running)) return
      const timer = window.setTimeout(() => setStallTick(tick => tick + 1), Math.max(0, step.left.sentWhen + AFTER_CALL_STALL_MS - Date.now()) + 50)
      return () => window.clearTimeout(timer)
    }
    // One the chat didn't take: the rest would wait on a reply that never comes, so they go with it.
    const sentFrom = step.left
    setSideFlushing(n => n + 1)
    void sayToChat(step.send, callSent.current, !leftSide)
      .then(sent => {
        if (!sent) setLeft(now => afterFailedSend(now, sentFrom))
      })
      .finally(() => setSideFlushing(n => n - 1))
  }, [left, chatId, calling, running, turnsDone, stallTick, side, sideId, sideRunning, sideTurnsDone])

  const end = () => setCalling(false)
  const view = (drawn: ChatCallView): ReactNode => {
    late.current = drawn
    // A side chat call's approvals and questions come from its side chat too.
    const sideLive = side ? sideData?.liveId : null
    const requests = sideLive ? [...drawn.requests, ...(drawn.everyRequest ?? []).filter(r => r.sessionId === sideLive)] : drawn.requests
    const live = {
      modeMenu,
      pictureControls,
      pictureNote,
      profile,
      chatId,
      items: side ? sideItems : items,
      seed: side ? items : undefined,
      sideChatId: side ? sideId : null,
      requestChatId: side ? sideId : deciding ? null : chatId,
      onSay: callSay,
      running: side ? sideRunning : running,
      turnsDone: side ? sideTurnsDone : turnsDone,
      lastReply,
      onEnd: end,
      onLeft: callLeft,
      onClassic: () => {
        setCallMode('classic')
        decideSideChat('classic')
      },
      requests,
      resume: resume ?? undefined,
      ringId
    }
    // The side chat, kept live while the call runs: its session, transcript and send (CallChatBridge).
    const sideBridge =
      side ? (
        <CallChatBridge
          target={{ id: sideId, profile }}
          host={host}
          sessionAuthority={sessionAuthority}
          connected={connected}
          onData={setSideData}
          onCreated={setSideId}
        />
      ) : null
    const screen = asksConsent && isLive(callMode) ? (
      <ProviderConsentSheet mode={callMode} onAllow={() => setConsentGiven(n => n + 1)} onCancel={end} />
    ) : calling && callMode === 'gpt' ? (
      <GptLiveCall key={callMode} {...live} onSay={words => sayToChat(words, callSent.current)} />
    ) : calling && (callMode === 'gemini' || callMode === 'qwen') ? (
      <GeminiLiveCall key={callMode} {...live} provider={callMode} />
    ) : calling && callMode === 'grok' ? (
      <GrokLiveCall key={callMode} {...live} />
    ) : calling && callMode === 'local' ? (
      <LocalLiveCall
        key={callMode}
        {...live}
        liveId={side ? sideData?.liveId ?? null : liveId}
        onCorrected={side ? sideData?.noteCorrection ?? (() => undefined) : onCorrected}
      />
    ) : calling ? (
      <VoiceCall
        key={callMode}
        modeMenu={modeMenu}
        pictureControls={pictureControls}
        profile={profile}
        onSay={callSay}
        running={running}
        turnsDone={turnsDone}
        lastReply={lastReply}
        onStop={onStop}
        onEnd={end}
      />
    ) : null
    return sideBridge ? (
      <>
        {sideBridge}
        {screen}
      </>
    ) : (
      screen
    )
  }

  return {
    calling,
    mode: callMode,
    nextMode,
    toggle,
    start,
    end,
    resume: resumeCall,
    afterCall: left !== null,
    header: { calling, mode: calling ? callMode : nextMode, choices, disabled: !connected, onToggle: toggle, onMode: switchMode },
    view
  }
}
