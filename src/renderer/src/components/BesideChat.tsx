import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { useChat } from '../state/useChat'
import { useTranscript } from '../state/transcriptStore'
import type { ChatDisplay } from '../state/display'
import { prefillRequest, Transcript } from './Transcript'
import { useReplySpeeds } from '../state/useReplySpeeds'
import { RING_FRESH_MS, usePlanLimits } from '../state/planLimits'
import { Icon } from './icons'
import { useMouseBack } from '../state/mouseBack'
import { Composer } from './Composer'
import { ChatQueueDock } from './ChatQueueDock'
import { LiveWorkDock } from './LiveWorkDock'
import { useLiveWork } from '../state/useLiveWork'
import { useCommands } from '../state/useCommands'
import { approvalMark } from '../state/approvalMode'
import { chatDraft } from '../state/composerDrafts'
import { looksLikeSlashCommand } from '../state/slash'
import { useBots } from '../state/useBots'
import { usePredictions } from '../state/usePredictions'
import { mentionCandidates, withMentionNote, withoutMentionNote } from '../state/botMentions'
import { orderedBots, useSavedBotOrder } from '../state/botOrder'
import type { QuoteRequest } from '../state/quote'
import type { StagedAttachment } from '../state/attachments'
import { ModelPicker } from './ModelPicker'
import { ContextPanel } from './ContextPanel'
import { useChatFolder } from './ChatFolder'

/** The chat kept beside the open one. */
export interface BesideChat {
  id: string
  profile?: string
  title?: string
}

/** The pane draws its chat's newest rows; Swap shows the whole chat. */
export const BESIDE_ROWS = 60

/**
 * A chat beside the open one, after the phone's pane (all-live stage 2): in a
 * wide window, Open Beside on a chat's row opens that chat and keeps the one
 * on screen here, so a reply can be watched in one while writing in the
 * other. Live from Hermes: its newest rows, the reply as it streams, Swap and
 * Close, and the chat's own composer and queue line, as in its own column:
 * files, slash commands, Stop, the @ list of its dashboard's bots (its own bot
 * left out, the tag's note sent as its column sends it), and a send into a running turn that follows the
 * profile's busy mode, queued with Send now or steered (Eric 2026-12-05; it was
 * a plain box that sent words between turns only). Its model, context and
 * folder chips open the chat's own Model and Context panels and folder menu,
 * as its column's do. Its rows take no actions, and a question or an approval
 * it waits on is answered after Swap.
 */
export function BesideChatPane({
  chat,
  host,
  sessionAuthority,
  connected,
  author,
  face,
  display,
  onSwap,
  onClose,
  onOpenInWindow,
  onBack,
  onOpenChat,
  onMoved
}: {
  chat: BesideChat
  /** The dashboard it's on, so it shares the main pane's kept transcripts. */
  host: string
  sessionAuthority: boolean
  connected: boolean
  author: string
  /** The answering bot's picture over each reply. */
  face?: (moving: boolean) => React.ReactNode
  display?: ChatDisplay
  onSwap?: () => void
  onClose?: () => void
  /** The pane's Open in New Window, where there's room for another window. */
  onOpenInWindow?: () => void
  /**
   * A workstream in its Bot Chat's Work panel (issue 3771, the phone's mockup A): Back to the work list
   * and Open Chat (the workstream in the chat pane, in its Bot Chat's place) stand for Swap and Close.
   */
  onBack?: () => void
  onOpenChat?: () => void
  /** A move from this pane landed: the main window's project tree reads again. A chat window leaves it out. */
  onMoved?: () => void
}) {
  const {
    transcriptStore,
    chat: open,
    loading,
    error,
    send,
    stop,
    command,
    notice,
    queue,
    cancelQueued,
    editQueued,
    sendQueuedNow,
    discardLost,
    resendLost,
    applyLiveWork,
    compressing,
    setModel,
    setReasoning,
    setSpeed,
    setYolo,
    setApprovalMode,
    setFolder
  } = useChat(chat.id, chat.profile, sessionAuthority, connected, false, undefined, host)
  const transcript = useTranscript(transcriptStore)
  const replySpeeds = useReplySpeeds(open.storedId ?? open.liveId, chat.profile, connected, transcript.running)
  const commands = useCommands(chat.profile, connected)
  // The ring's provider dot and line, as the chat's own column has (hermes-conduit issue 3847).
  const planLimits = usePlanLimits(chat.profile, open.provider, transcript.running, RING_FRESH_MS, connected)
  // The chat's own Model and Context panels, opened from its composer's chips.
  const [modelOpen, setModelOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  // A model pick needs the live session, as the chat's column checks before it offers the Model panel.
  const canPickModel = connected && (!!open.liveId || !open.storedId)
  useEffect(() => {
    setModelOpen(false)
    setContextOpen(false)
  }, [chat.id, chat.profile])
  // The chat's folder menu, as the main column's chip opens it. Offline it stays, disabled by the composer, as the
  // main column's does: the hook itself waits for a connection before it reads or moves anything.
  const folderChip = useChatFolder({
    on: !!open.storedId,
    connected,
    host,
    profile: open.profile ?? chat.profile,
    cwd: open.cwd,
    title: open.title ?? chat.title,
    setFolder,
    onMoved
  })
  // The folder menu closes the Model and Context panels it would open over, as the chips do to each other.
  const chip = folderChip.chip
  const projectChip = chip
    ? {
        ...chip,
        onPick: (rect: DOMRect) => {
          setModelOpen(false)
          setContextOpen(false)
          chip.onPick(rect)
        }
      }
    : undefined
  // A turn running in the gateway, on hermes dashboard, and the gateway's queue, which the dock's forwarded rows follow (liveWork.ts).
  const liveWork = useLiveWork(open.storedId ?? null, chat.profile, connected && !sessionAuthority, transcript.running, queue.some(row => row.readOnly), applyLiveWork)
  const [quote, setQuote] = useState<QuoteRequest | null>(null)
  const pane = useRef<HTMLElement>(null)
  // Its dashboard's bots for the @ list and Mention a Bot, in the saved bot order as its own column has; the bot it talks to is left out.
  const roster = useBots(connected, host, { withSessions: false })
  const savedOrder = useSavedBotOrder(host)
  const profile = chat.profile ?? 'default'
  // Its own suggested replies and a paused draft's guesses, as a chat window has (hermes-conduit stage 4c).
  const predictions = usePredictions(transcriptStore, connected ? (open.liveId ?? undefined) : undefined)
  const mentionBots = useMemo(() => mentionCandidates(orderedBots(roster.bots ?? [], savedOrder), '', profile), [roster.bots, savedOrder, profile])

  // The chat's own send: into a running turn it follows the busy mode (useChat's send); a queued one shows in the dock.
  const onSend = useCallback(
    async (text: string, attachments: StagedAttachment[] = []) => {
      if (looksLikeSlashCommand(text) && !attachments.length) {
        const outcome = await command(text, commands)
        if (outcome.kind === 'unsent') return false
        // A new chat is the chat column's: this pane keeps its chat.
        if (outcome.kind === 'new') notice(t('Start a new chat from the chat list. This chat stays open.'), 'info')
        // The Model panel opens over this pane, as the model chip's does.
        if (outcome.kind === 'model') {
          setContextOpen(false)
          setModelOpen(true)
        }
        if (outcome.kind === 'prefill') setQuote(prefillRequest(withoutMentionNote(outcome.text), author))
        return true
      }
      const sent = await send(withMentionNote(text, roster.bots, profile), attachments)
      return sent !== false
    },
    [command, commands, notice, send, author, roster.bots, profile]
  )

  // The mouse's back button goes back to the work list, as Back elsewhere.
  useMouseBack(onBack)
  const shown = transcript.items.length > BESIDE_ROWS ? { ...transcript, items: transcript.items.slice(-BESIDE_ROWS) } : transcript
  return (
    <aside ref={pane} className="ws-panel beside-chat" aria-label={onBack ? open.title || chat.title || t('Chat') : t('Beside chat')}>
      <div className="ws-head">
        {onBack ? (
          <button className="staged-remove" data-back aria-label={t('Back')} title={`${t('Back')}: ${t('Goes back to the work list.')}`} onClick={onBack}>
            <Icon name="back" />
          </button>
        ) : null}
        <span className="ws-title">{open.title || chat.title || t('Chat')}</span>
        {transcript.running ? <span className="beside-working">{t('Working…')}</span> : null}
        <span className="spacer" />
        {onBack && onOpenChat ? (
          <button className="link" onClick={onOpenChat} aria-label={t('Open Chat')} title={t('Open Chat')}>
            {t('Open Chat')}
          </button>
        ) : null}
        {!onBack && onOpenInWindow ? (
          <button
            className="staged-remove"
            onClick={onOpenInWindow}
            aria-label={t('Open in New Window')}
            title={`${t('Open in New Window')}: ${t('Moves this chat to a window of its own, and closes the pane.')}`}
          >
            <Icon name="window" />
          </button>
        ) : null}
        {onBack ? null : (
          <>
            <button className="link" onClick={onSwap} aria-label={t('Swap Chats')} title={t('Swap Chats')}>
              {t('Swap')}
            </button>
            <button className="staged-remove" aria-label={t('Close Chat Beside')} title={t('Close Chat Beside')} onClick={onClose}>
              <Icon name="close" />
            </button>
          </>
        )}
      </div>
      <div className="beside-rows">
        <Transcript
          state={shown}
          loading={loading}
          error={error}
          profile={chat.profile}
          author={author}
          face={face}
          display={display}
          sessionId={open.liveId ?? undefined}
          replySpeeds={replySpeeds.rows}
        />
      </div>
      <LiveWorkDock work={liveWork} running={transcript.running} />
      <ChatQueueDock
        rows={queue}
        chatKey={chat.id}
        onSendNow={sendQueuedNow}
        onEdit={(row, text) => editQueued(row, withMentionNote(text, roster.bots, profile))}
        onCancel={cancelQueued}
        onDiscard={discardLost}
        onResend={async row => {
          const words = await resendLost(row)
          if (words) setQuote(prefillRequest(words, author))
        }}
      />
      <Composer
        compressing={compressing}
        placeholder={t('Message {name}…', { name: author })}
        quote={quote}
        commands={commands}
        approval={approvalMark(open)}
        context={open.context}
        planAlert={planLimits.alert}
        speed={replySpeeds.composer}
        promptCache={open.cacheWarmUntil}
        running={transcript.running}
        disabled={!connected}
        model={open.model}
        reasoning={open.reasoning}
        cwd={open.cwd}
        project={projectChip}
        onModel={
          canPickModel
            ? () => {
                setContextOpen(false)
                setModelOpen(open => !open)
              }
            : undefined
        }
        onContext={() => {
          setModelOpen(false)
          setContextOpen(open => !open)
        }}
        onSend={onSend}
        replies={predictions.replies}
        onDraftPause={predictions.askDraft}
        onSuggestion={text => void onSend(text, [])}
        onStop={() => void stop()}
        fieldId="beside-composer-input"
        focusKey={`beside-${chat.id}`}
        draftKey={chatDraft(chat.profile, chat.id)}
        canAttach
        dropZone={pane}
        voice={{ profile: chat.profile }}
        mentionBots={mentionBots}
      />
      {contextOpen ? (
        <ContextPanel
          chat={open}
          profile={chat.profile}
          running={transcript.running}
          onClose={() => setContextOpen(false)}
          onCompress={() => void onSend('/compress')}
          compressing={compressing}
        />
      ) : null}
      {modelOpen && canPickModel ? (
        <ModelPicker
          chat={open}
          profile={chat.profile}
          onClose={() => setModelOpen(false)}
          setModel={setModel}
          setReasoning={setReasoning}
          setSpeed={setSpeed}
          setYolo={setYolo}
          setApprovalMode={setApprovalMode}
        />
      ) : null}
      {folderChip.menus}
    </aside>
  )
}
