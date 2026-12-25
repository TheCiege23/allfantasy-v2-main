'use client'

import Link from 'next/link'
import ShareChimmyAnswerButton, { isShareableChimmyAnswer } from '@/components/chat/ShareChimmyAnswerButton'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ArrowDown, Ban, Copy, CornerUpLeft, Flag, MoreHorizontal, Pencil, Pin, SmilePlus, Sparkles, Trash2 } from 'lucide-react'
import { REPORT_REASONS, type ReportReason } from '@/lib/moderation/shared'
import { moderationMessages } from '@/lib/moderation/moderationMessages'
import { chatErrorText } from '@/lib/chat-core/chatErrorText'
import { chatListMessages } from '@/lib/core-app/messages/chatList'
import { QUICK_REACTIONS, type ViewerReaction } from '@/lib/chat-core/messageReactions'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { isNearBottom } from '@/lib/chat-core/useChatPolling'
import { CHIMMY_DISPLAY_NAME, chimmyMomentLabelOf, isChimmyAuthored } from '@/lib/league-chat/chimmyIdentity'
import {
  formatChatMessageTimestamp,
  formatChatMessageTimestampFull,
  toDateTimeAttr,
} from '@/lib/chat-core/chat-timestamps'
import { EmojiPicker } from '@/app/dashboard/components/chat/EmojiPicker'
import { useOverlayContainment } from '../useOverlayContainment'
import { QuotedMessage } from './QuotedMessage'
import { renderMessageText, renderSystemMessageText } from './messageText'
import { ChimmyRichText } from './ChimmyRichText'
import { MessageReactions } from './MessageReactions'
import { hasRichContent } from './RichMessage'
import { ChimmyVerdictChip } from './ChimmyAnswerPolish'
import { readAnswerPolish } from '@/lib/chimmy/answerPolish'
import { readSurvivorHostCard, type SurvivorHostCard } from '@/lib/core-app/survivorChatCard'
import { survivorChatMessages } from '@/lib/core-app/messages/survivorChat'
import { useMessages } from '@/components/i18n/useMessages'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'
import { seasonRecapChatHref } from '@/lib/season-recap/seasonRecapPresentation'
import {
  describeReactors,
  avatarToneFor,
  initialsFor,
  isDeletedMessage,
  isEditedMessage,
  layoutMessages,
  reactorIds,
  safeAvatarUrl,
  visibleBody,
} from './chatLayout'

/**
 * League, DM and Huddle messages, laid out as a conversation.
 *
 * ⚠ ONE LIST FOR ALL THREE TABS. They were three near-copies of a flat row —
 * bold name, grey time, text — and the league one had drifted (pin) from the
 * other two (receipts). What differs between them is passed in: which actions
 * exist (pin is league-only), where reactions go, and how rich content renders.
 *
 * What a reader gets, and why each is here:
 *   - YOUR SIDE / THEIR SIDE. Yours on the right in the accent colour; theirs on
 *     the left with the sender's avatar (initials when there is none).
 *   - RUNS. Name and avatar once per run of messages from one sender inside five
 *     minutes, the time once under the run — see `chatLayout.ts`. Tap a bubble
 *     for its own time; hover shows the full stamp.
 *   - DAY SEPARATORS, so three days of trade talk is not one undated wall.
 *   - ACTIONS on every message: long-press on touch, a hover bar on desktop,
 *     Enter / Shift+F10 / the context-menu key from the keyboard. React (quick
 *     six or the full picker), reply (with a jump back to the original), copy the
 *     text (anybody's, including your own), pin (league), edit / delete your own.
 *   - WHO REACTED, by name, from people already on screen.
 *   - JUMP TO LATEST when you have scrolled up and something new arrives, with a
 *     count — the place you were reading is never yanked away from you.
 */

export type ChatListMessage = {
  id: string
  authorId: string | null
  authorName: string
  avatarUrl?: string | null
  body: string
  createdAt: string
  parentMessageId?: string | null
  metadata?: Record<string, unknown> | null
  messageType?: string | null
  /**
   * Shown the moment the viewer sends, before the server has it: the row says "Sending…" where its
   * time goes and offers no actions (there is no server id to react to, reply to or edit yet).
   */
  pending?: boolean
}

export type ChatMessageListProps = {
  messages: ChatListMessage[]
  viewerId: string | null
  /** Accessible name of the conversation, e.g. "Messages in Dynasty Degenerates". */
  label: string
  /** The viewer's reactions for a message, including any in-flight override. */
  reactionsFor: (m: ChatListMessage) => ViewerReaction[]
  reactionBusyId?: string | null
  onToggleReaction: (m: ChatListMessage, emoji: string) => void
  onReply: (m: ChatListMessage) => void
  /** League only. Absent means the action is not offered. */
  onPin?: (m: ChatListMessage) => void
  pinBusy?: boolean
  /** Your own messages. Reject to keep the editor open with the text intact. */
  onEdit?: (m: ChatListMessage, nextBody: string) => Promise<void>
  onDelete?: (m: ChatListMessage) => Promise<void>
  /** GIF, images, poll, trade card. Rendered inside the bubble. */
  renderRich: (m: ChatListMessage) => ReactNode
  /** A display name for a user id, from people the panel already knows. */
  nameForUserId: (userId: string) => string | null
  /** Shown instead of the list when there are no messages. */
  empty?: ReactNode
  /** Rendered after the last message, inside the scroller (notes, errors). */
  footer?: ReactNode
  /** A message to scroll to and flash — a search hit, a pinned item. Bump `nonce` to repeat. */
  focusRequest?: { id: string; nonce: number } | null
  /**
   * A row that is not somebody talking — a draft pick, a note from the draft copilot that only
   * you can see. Return the card to draw it across the conversation, with no bubble and no
   * actions (there is nothing to reply to or react to); return null for an ordinary message.
   */
  renderSystem?: (m: ChatListMessage) => ReactNode | null
  /** A short label over the bubble, e.g. "Draft room" on a message posted from the draft. */
  tagFor?: (m: ChatListMessage) => string | null
  /**
   * Whether `renderRich` draws anything for this message. Defaults to `hasRichContent`; a
   * surface that renders shapes RichMessage does not know (the draft room's older polls)
   * says so here, or its renderer is never asked.
   */
  hasRichFor?: (m: ChatListMessage) => boolean
  /**
   * The text the bubble SHOWS for this message, when a surface draws part of the body another way
   * (the weekly recap's awards become cards, so the bubble leaves those lines out). Display only:
   * Copy, edit and the thread preview keep the message's real body.
   */
  displayBodyFor?: (m: ChatListMessage) => string
  /** A test id on the scrolling element itself (the draft room's specs find it by one). */
  scrollTestId?: string
  /**
   * Somebody else's message only. Absent means the action is not offered. Reject with the server's
   * words to keep the sheet open and say what went wrong — the list never claims a report landed.
   */
  onReport?: (m: ChatListMessage, reason: ReportReason) => Promise<void>
  /** Somebody else's message only. Reject to keep the sheet open with the reason on it. */
  onBlock?: (m: ChatListMessage) => Promise<void>
  /**
   * A message that is still a message (it keeps its bubble, reactions and replies) but carries a
   * league event — the redraft chat's Chimmy trade take and weekly recap. Stamped on the row as
   * `data-event-kind` for styling; absent (the default everywhere else) stamps nothing.
   */
  eventKindFor?: (m: ChatListMessage) => string | null
  /**
   * League chat only. Posts one of the viewer's own private @chimmy answers to the league, on their
   * tap. Absent (DMs, huddles) means the button is not offered. Resolve true when it was shared.
   */
  onShareChimmyAnswer?: (m: ChatListMessage) => Promise<boolean>
}

/** What a reporter can pick. The route takes one of these; "Something else" is the default. */
const LONG_PRESS_MS = 450
const MOVE_CANCEL_PX = 10

function MessageAvatar({ name, url }: { name: string; url: string | null | undefined }) {
  const safe = safeAvatarUrl(url)
  const [failed, setFailed] = useState(false)
  return (
    <span className="af-cm-avatar" aria-hidden="true" data-tone={avatarToneFor(name)}>
      {safe && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="af-cm-avatar-initials">{initialsFor(name)}</span>
      )}
    </span>
  )
}

/**
 * Chimmy's face in a conversation: the sparkle the Chimmy tab wears, never a user's photo.
 *
 * ⚠ DRAWN ONLY FROM THE SERVER-OWNED MARKER (`isChimmyAuthored(metadata)`), NEVER FROM A NAME. A member
 * who calls themselves "Chimmy" gets their own avatar and no badge; the client allowlist
 * (lib/chat-core/clientMessageInput.ts) is what keeps the marker off anything a member posts.
 */
function ChimmyAvatar() {
  return (
    <span className="af-cm-avatar af-cm-avatar-chimmy" aria-hidden="true" data-testid="chimmy-avatar">
      <Sparkles size={16} aria-hidden />
    </span>
  )
}

/** A small lit torch: the Survivor host's mark in league chat. */
export function SurvivorTorchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 2.5c-2.4 2.3-3.3 4.4-2.4 6.3.6 1.2 1.6 1.7 2.4 1.7s1.8-.5 2.4-1.7c.9-1.9 0-4-2.4-6.3Z" fill="currentColor" />
      <path d="M12 5.8c-.9 1-1.2 1.9-.8 2.7.2.4.5.6.8.6s.6-.2.8-.6c.4-.8.1-1.7-.8-2.7Z" fill="#ffd47a" />
      <path d="M8.6 11.2h6.8l-1.2 2.4H9.8Z" fill="#8a5a2b" />
      <rect x="10.9" y="13.6" width="2.2" height="8" rx="1" fill="#6b4422" />
    </svg>
  )
}

/** The Survivor host's face in league chat: the torch, never a user's photo. */
function SurvivorHostAvatar() {
  return (
    <span className="af-cm-avatar af-cm-avatar-chimmy af-cm-avatar-sv-host" aria-hidden="true" data-testid="survivor-host-avatar">
      <SurvivorTorchIcon size={16} />
    </span>
  )
}

/** "🔥 HOST · Chimmy", or "🔥 CASTAWAY · <seat>" when Chimmy speaks for a castaway it runs. */
function SurvivorHostByline({ card }: { card: SurvivorHostCard }) {
  const m = useMessages(survivorChatMessages)
  return (
    <span className="af-cm-msg-author af-cm-sv-host-byline" data-testid="survivor-host-byline">
      <span className="af-cm-sv-host-role">
        <SurvivorTorchIcon size={11} />
        {card.castawayName ? m.castaway : m.host}
      </span>
      <span className="af-cm-sv-host-name">{card.castawayName ?? CHIMMY_DISPLAY_NAME}</span>
    </span>
  )
}

/** "✦ Chimmy" as a badge, and what the moment was ("Weekly awards", "Trade take") when it was one. */
function ChimmyByline({ label }: { label: string | null }) {
  return (
    <span className="af-cm-msg-author af-cm-chimmy-byline">
      <span className="af-cm-chimmy-badge" data-testid="chimmy-badge">
        <Sparkles size={11} aria-hidden />
        {CHIMMY_DISPLAY_NAME}
      </span>
      {label ? <span className="af-cm-chimmy-kind">{label}</span> : null}
    </span>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* Fall through to the legacy path — some webviews refuse the async API. */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

/** What "Copy" puts on the clipboard: the words, or the link when there are none. */
export function copyableText(m: ChatListMessage, mine: boolean, rich: boolean): string | null {
  const shown = visibleBody({ body: m.body, metadata: m.metadata, messageType: m.messageType, hasRich: rich })
  if (shown) return mine ? shown : censorProfanity(shown)
  if (m.messageType === 'gif' && /^https:\/\//.test(m.body.trim())) return m.body.trim()
  const meta = m.metadata
  const gif = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).gif : null
  if (gif && typeof gif === 'object' && typeof (gif as Record<string, unknown>).url === 'string') {
    return String((gif as Record<string, unknown>).url)
  }
  return null
}

export function ChatMessageList({
  messages,
  viewerId,
  label,
  reactionsFor,
  reactionBusyId = null,
  onToggleReaction,
  onReply,
  onPin,
  pinBusy = false,
  onEdit,
  onDelete,
  renderRich,
  nameForUserId,
  empty,
  footer,
  focusRequest = null,
  renderSystem,
  tagFor,
  hasRichFor,
  displayBodyFor,
  scrollTestId,
  onReport,
  onBlock,
  eventKindFor,
  onShareChimmyAnswer,
}: ChatMessageListProps) {
  const { language, tInterpolate } = useOptionalLanguage()
  const words = useMessages(chatListMessages)
  /** The message as this reader sees it: the app's own posts follow their language. Edit keeps the stored words. */
  const asRead = (m: ChatListMessage): ChatListMessage => {
    const body = leaguePostText(m.body, m.metadata, language)
    return body === m.body ? m : { ...m, body }
  }
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [timeFor, setTimeFor] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string; text: string; busy: boolean; error: string | null } | null>(
    null,
  )
  const [toast, setToast] = useState<string | null>(null)
  const [unseen, setUnseen] = useState(0)
  const [awayFromBottom, setAwayFromBottom] = useState(false)

  const byId = useMemo(() => {
    const map = new Map<string, ChatListMessage>()
    for (const m of messages) map.set(m.id, m)
    return map
  }, [messages])

  const items = useMemo(() => layoutMessages(messages, viewerId, new Date(), words), [messages, viewerId, words])

  const richOf = useCallback(
    (m: ChatListMessage) => (hasRichFor ? hasRichFor(m) : hasRichContent(m.metadata, m.messageType, m.body)),
    [hasRichFor],
  )

  /*
   * ── Which rows just arrived ──
   * A message that lands while the conversation is open comes in with a spring (`data-fresh`,
   * af-comms.css): yours rises from the message box, theirs from the left. The rows already there
   * when the conversation opened do not, and neither does the saved copy of a message you sent:
   * its "sending" row already came in, and the swap to the saved one must not pop a second time.
   * Decided before paint, so a fresh row is never drawn once at rest and then animated.
   */
  const knownIds = useRef<Set<string>>(new Set())
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set())
  useLayoutEffect(() => {
    const known = knownIds.current
    if (messages.length === 0 || known.size === 0) {
      /* Opening (or reopening) a conversation: everything on screen is "already there". */
      knownIds.current = new Set(messages.map((m) => m.id))
      setFreshIds((prev) => (prev.size === 0 ? prev : new Set()))
      return
    }
    const arrived: string[] = []
    for (const m of messages) {
      if (known.has(m.id)) continue
      known.add(m.id)
      const savedCopyOfMine = Boolean(viewerId) && m.authorId === viewerId && !m.pending
      if (!savedCopyOfMine) arrived.push(m.id)
    }
    if (arrived.length > 0) setFreshIds((prev) => new Set([...prev, ...arrived]))
  }, [messages, viewerId])

  /* ── Scrolling: follow the conversation only when the reader is already at the end ── */
  const wasNearBottom = useRef(true)
  const lastSeenId = useRef<string | null>(null)

  const scrollToEnd = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (!el) return
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    else el.scrollTop = el.scrollHeight
    wasNearBottom.current = true
    setUnseen(0)
    setAwayFromBottom(false)
  }, [])

  useLayoutEffect(() => {
    const last = messages[messages.length - 1]
    const lastId = last?.id ?? null
    const previous = lastSeenId.current
    lastSeenId.current = lastId
    if (!lastId || lastId === previous) return
    const mineJustNow = Boolean(viewerId) && last?.authorId === viewerId
    if (previous === null || wasNearBottom.current || mineJustNow) {
      scrollToEnd(false)
      return
    }
    /* Somebody spoke while you were reading back: count it, do not move you. */
    const prevIndex = messages.findIndex((m) => m.id === previous)
    const added = prevIndex >= 0 ? messages.length - 1 - prevIndex : 1
    setUnseen((n) => n + Math.max(1, added))
  }, [messages, viewerId, scrollToEnd])

  /*
   * A list mounted inside a hidden tab (the draft room's Chat tab, 2026-11-19) has no height, so
   * the first scroll-to-end above does nothing and the tab later opens on the OLDEST messages.
   * When the list goes from no height to some, land on the newest — if the reader was there.
   */
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let lastHeight = el.clientHeight
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight
      if (lastHeight === 0 && h > 0 && wasNearBottom.current) scrollToEnd(false)
      lastHeight = h
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [scrollToEnd])

  /*
   * A GIF or photo has no height until it loads, so the scroll-to-end above lands on the newest
   * message and the picture then grows ABOVE it and pushes it under the composer (2026-12-23: a DM
   * opened on a GIF with the last two messages out of sight). `load` does not bubble, so it is
   * caught on the way down; the reader is followed only if they were at the end already.
   */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onMediaLoad = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLImageElement) && !(target instanceof HTMLVideoElement)) return
      if (wasNearBottom.current) scrollToEnd(false)
    }
    el.addEventListener('load', onMediaLoad, true)
    el.addEventListener('loadedmetadata', onMediaLoad, true)
    return () => {
      el.removeEventListener('load', onMediaLoad, true)
      el.removeEventListener('loadedmetadata', onMediaLoad, true)
    }
  }, [scrollToEnd])

  const onScroll = useCallback(() => {
    const near = isNearBottom(scrollRef.current)
    wasNearBottom.current = near
    setAwayFromBottom(!near)
    if (near) setUnseen(0)
  }, [])

  /* ── Jumping to a message (reply quote, search hit, pin) ── */
  const jumpTo = useCallback((id: string): boolean => {
    const el = document.getElementById(`af-cm-msg-${id}`)
    if (!el || !scrollRef.current?.contains(el)) return false
    el.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    setFlashId(id)
    window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1600)
    return true
  }, [])

  const focusNonce = focusRequest?.nonce ?? 0
  useEffect(() => {
    if (focusRequest) jumpTo(focusRequest.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce])

  /* ── Feedback ── */
  const toastTimer = useRef<number | null>(null)
  const say = useCallback((text: string, ms = 1600) => {
    setToast(text)
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), ms)
  }, [])
  useEffect(() => () => {
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current)
  }, [])

  /* ── Long-press ── */
  const press = useRef<{ id: string; x: number; y: number; timer: number } | null>(null)
  const swallowClickFor = useRef<string | null>(null)
  const cancelPress = useCallback(() => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }, [])

  const openMenu = useCallback(
    (id: string) => {
      cancelPress()
      setMenuFor(id)
    },
    [cancelPress],
  )

  const menuMessage = menuFor ? byId.get(menuFor) ?? null : null

  if (messages.length === 0) {
    return (
      <div className="af-cm-chatwrap">
        <div className="af-cm-thread af-cm-chat" ref={scrollRef} role="log" aria-label={label} data-testid={scrollTestId}>
          {empty}
          {footer}
        </div>
      </div>
    )
  }

  return (
    <div className="af-cm-chatwrap">
      <div
        className="af-cm-thread af-cm-chat"
        ref={scrollRef}
        data-testid={scrollTestId}
        role="log"
        aria-label={label}
        aria-live="polite"
        aria-relevant="additions"
        onScroll={onScroll}
      >
        {items.map((item) => {
          if (item.kind === 'day') {
            return (
              <div key={item.key} className="af-cm-day" role="separator" aria-label={item.label}>
                <span>{item.label}</span>
              </div>
            )
          }
          const m = item.message
          const system = renderSystem ? renderSystem(m) : null
          if (system != null) {
            return (
              <div
                key={m.id}
                id={`af-cm-msg-${m.id}`}
                data-message-id={m.id}
                className="af-cm-row af-cm-row-system"
                data-system="true"
                data-flash={flashId === m.id || undefined}
              >
                {system}
              </div>
            )
          }
          /*
           * Chimmy's rows are authored by the league owner underneath (a required FK), so they are
           * never "mine" — not even for the commissioner — whatever id the wire carries.
           */
          const chimmy = isChimmyAuthored(m.metadata)
          const recapHref = seasonRecapChatHref(m.metadata)
          /* A Survivor host line (bridge-mirrored, Chimmy-marked) is drawn as an island card. Style only. */
          const svHost = chimmy ? readSurvivorHostCard(m.metadata) : null
          const speaker = svHost?.castawayName ?? CHIMMY_DISPLAY_NAME
          const chimmyVerdict = chimmy && !isDeletedMessage(m.metadata) ? readAnswerPolish(m.metadata).verdict : null
          const mine = item.mine && !chimmy
          const deleted = isDeletedMessage(m.metadata)
          const rich = !deleted && richOf(m)
          const tag = tagFor ? tagFor(m) : null
          const shown = deleted
            ? null
            : visibleBody({ body: asRead(displayBodyFor ? { ...m, body: displayBodyFor(m) } : m).body, metadata: m.metadata, messageType: m.messageType, hasRich: rich })
          const parent = m.parentMessageId ? byId.get(m.parentMessageId) : undefined
          const reactions = deleted ? [] : reactionsFor(m)
          const ids = deleted ? {} : reactorIds(m.metadata)
          const isEditing = editing?.id === m.id
          const showTime = item.endsRun || timeFor === m.id
          const time = formatChatMessageTimestamp(m.createdAt)

          return (
            <div
              key={m.id}
              id={`af-cm-msg-${m.id}`}
              data-message-id={m.id}
              className="af-cm-row"
              data-mine={mine}
              data-run-start={item.startsRun}
              data-run-end={item.endsRun}
              data-flash={flashId === m.id || undefined}
              data-menu={menuFor === m.id || undefined}
              data-chimmy={chimmy || undefined}
              data-survivor-host={svHost ? 'true' : undefined}
              data-survivor-content={svHost?.contentType}
              data-pending={m.pending || undefined}
              data-fresh={freshIds.has(m.id) || undefined}
              data-event-kind={(!deleted && eventKindFor?.(m)) || undefined}
            >
              {!mine ? (
                item.startsRun ? (
                  svHost ? (
                    <SurvivorHostAvatar />
                  ) : chimmy ? (
                    <ChimmyAvatar />
                  ) : (
                    <MessageAvatar name={m.authorName} url={m.avatarUrl} />
                  )
                ) : (
                  <span className="af-cm-avatar-gap" aria-hidden="true" />
                )
              ) : null}

              <div className="af-cm-col">
                {!mine && item.startsRun ? (
                  svHost ? (
                    <SurvivorHostByline card={svHost} />
                  ) : chimmy ? (
                    <ChimmyByline label={chimmyMomentLabelOf(m.metadata, language)} />
                  ) : (
                    <span className="af-cm-msg-author">{m.authorName}</span>
                  )
                ) : null}
                {tag ? <span className="af-cm-msg-tag">{tag}</span> : null}

                <div
                  className="af-cm-bubble"
                  data-deleted={deleted || undefined}
                  tabIndex={0}
                  role="article"
                  aria-label={words.row(mine ? words.you : chimmy ? speaker : m.authorName, time, deleted)}
                  title={formatChatMessageTimestampFull(m.createdAt) || undefined}
                  onClick={(e) => {
                    if (swallowClickFor.current === m.id) {
                      swallowClickFor.current = null
                      return
                    }
                    if (isEditing) return
                    /* A tap on the poll, the photo or a link is that control's, not "show the time". */
                    if ((e.target as HTMLElement).closest?.('button, a, input, textarea, video, audio, label')) return
                    setTimeFor((cur) => (cur === m.id ? null : m.id))
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
                      e.preventDefault()
                      if (!deleted) openMenu(m.id)
                    }
                  }}
                  onContextMenu={(e) => {
                    if (deleted || isEditing) return
                    /* A right-click on desktop, and Android's own long-press, open the same menu. */
                    e.preventDefault()
                    openMenu(m.id)
                  }}
                  onPointerDown={(e) => {
                    if (deleted || isEditing || e.pointerType === 'mouse') return
                    cancelPress()
                    const id = m.id
                    press.current = {
                      id,
                      x: e.clientX,
                      y: e.clientY,
                      timer: window.setTimeout(() => {
                        swallowClickFor.current = id
                        press.current = null
                        try {
                          navigator.vibrate?.(8)
                        } catch {
                          /* optional */
                        }
                        setMenuFor(id)
                      }, LONG_PRESS_MS),
                    }
                  }}
                  onPointerMove={(e) => {
                    const p = press.current
                    if (!p) return
                    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_CANCEL_PX) cancelPress()
                  }}
                  onPointerUp={cancelPress}
                  onPointerCancel={cancelPress}
                >
                  {deleted ? (
                    <p className="af-cm-bubble-text af-cm-bubble-deleted">{words.messageDeleted}</p>
                  ) : isEditing && editing ? (
                    <form
                      className="af-cm-edit"
                      onClick={(e) => e.stopPropagation()}
                      onSubmit={(e) => {
                        e.preventDefault()
                        const next = editing.text.trim()
                        if (!next || !onEdit) return
                        if (next === m.body.trim()) {
                          setEditing(null)
                          return
                        }
                        setEditing({ ...editing, busy: true, error: null })
                        onEdit(m, next)
                          .then(() => setEditing(null))
                          .catch((err: unknown) =>
                            setEditing((cur) =>
                              cur && cur.id === m.id
                                ? {
                                    ...cur,
                                    busy: false,
                                    error: err instanceof Error ? err.message : 'Could not save that edit.',
                                  }
                                : cur,
                            ),
                          )
                      }}
                    >
                      <textarea
                        className="af-cm-edit-input"
                        value={editing.text}
                        autoFocus
                        maxLength={2000}
                        aria-label={words.editYours}
                        onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            e.stopPropagation()
                            setEditing(null)
                          }
                        }}
                      />
                      {editing.error ? <p className="af-cm-edit-error">{chatErrorText(editing.error, language)}</p> : null}
                      <span className="af-cm-edit-actions">
                        <button type="button" className="af-cm-edit-btn" onClick={() => setEditing(null)}>
                          {words.cancel}
                        </button>
                        <button
                          type="submit"
                          className="af-cm-edit-btn"
                          data-primary="true"
                          disabled={editing.busy || !editing.text.trim()}
                        >
                          {editing.busy ? words.saving : words.save}
                        </button>
                      </span>
                    </form>
                  ) : (
                    <>
                      {/*
                        Links and "@sam" highlights as React nodes (messageText.tsx) — the one place
                        a bubble's words are drawn, for league chat, DMs and huddles alike.
                      */}
                      {/*
                        A private @chimmy reply from the decision engine stores its verdict on the
                        message (`metadata.decision.verdict`); the chip reads that, never the text,
                        and only on a Chimmy-marked row.
                      */}
                      {/*
                        The message this one answers sits INSIDE the bubble, as in every messenger
                        people already know — above it, it read as a separate line belonging to
                        nobody. A tap on it is the quote's (jump to the original), not "show the time".
                      */}
                      {m.parentMessageId ? (
                        <QuotedMessage
                          author={parent?.authorName ?? null}
                          text={parent ? censorProfanity(asRead(parent).body) : null}
                          onJump={parent ? () => void jumpTo(parent.id) : undefined}
                        />
                      ) : null}
                      {chimmyVerdict ? <ChimmyVerdictChip verdict={chimmyVerdict} /> : null}
                      {/*
                        Chimmy writes Markdown, and a plain bubble printed it raw — "**Fill the seats:**"
                        in a private answer, and in the copy "Share with league" posts to everyone (found
                        live 2026-11-17). Its rows use the drawer's renderer: React elements only, no HTML,
                        no links. Keyed on the server-owned marker (`chimmy`), never on a name, so a member
                        cannot get formatting by calling themselves Chimmy.
                      */}
                      {shown && chimmy ? (
                        <ChimmyRichText text={censorProfanity(shown)} className="af-cm-bubble-text af-cm-rich af-cm-chimmy-text" />
                      ) : shown ? (
                        // `isSystemMessage` is server-owned: sanitizeClientMessageMetadata drops it from anything a member sends.
                        <p className="af-cm-bubble-text">{(m.metadata?.isSystemMessage === true ? renderSystemMessageText : renderMessageText)(censorProfanity(shown))}</p>
                      ) : null}
                      {recapHref ? <Link href={recapHref} className="af-cm-link">{tInterpolate('seasonRecap.open')}</Link> : null}
                      {rich ? renderRich(m) : null}
                      {onShareChimmyAnswer && !m.pending && isShareableChimmyAnswer(m.metadata) ? (
                        <ShareChimmyAnswerButton shared={typeof m.metadata?.sharedMessageId === 'string'} onShare={() => onShareChimmyAnswer(m)} />
                      ) : null}
                    </>
                  )}
                </div>

                {!deleted ? (
                  <MessageReactions
                    reactions={reactions}
                    showAdd={false}
                    disabled={reactionBusyId === m.id}
                    onToggle={(emoji) => onToggleReaction(m, emoji)}
                    describe={(emoji) => describeReactors(ids[emoji] ?? [], viewerId, nameForUserId, words).text}
                    onShowWho={() => openMenu(m.id)}
                  />
                ) : null}

                {m.pending ? (
                  <span className="af-cm-meta af-cm-sending">{words.sending}</span>
                ) : showTime && time ? (
                  <span className="af-cm-meta">
                    <time dateTime={toDateTimeAttr(m.createdAt)} title={formatChatMessageTimestampFull(m.createdAt)}>
                      {time}
                    </time>
                    {isEditedMessage(m.metadata) && !deleted ? <span className="af-cm-edited"> · {words.edited}</span> : null}
                  </span>
                ) : isEditedMessage(m.metadata) && !deleted ? (
                  /* Mid-run there is no time line, and "edited" used to vanish with it. */
                  <span className="af-cm-meta af-cm-edited">{words.edited}</span>
                ) : null}
              </div>

              {/*
                Desktop's quick path: three reactions, reply, and everything else.
                Mouse-only duplicates of the menu (tabIndex -1) — keyboard users get
                one stop per message and the full menu from Enter.
              */}
              {!deleted && !isEditing ? (
                <div className="af-cm-hoverbar" aria-hidden="true">
                  {QUICK_REACTIONS.slice(0, 3).map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      tabIndex={-1}
                      className="af-cm-hoverbtn"
                      disabled={reactionBusyId === m.id}
                      onClick={() => onToggleReaction(m, emoji)}
                      title={words.react(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                  <button
                    type="button"
                    tabIndex={-1}
                    className="af-cm-hoverbtn"
                    onClick={() => onReply(m)}
                    title={words.reply}
                  >
                    <CornerUpLeft size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    className="af-cm-hoverbtn"
                    onClick={() => openMenu(m.id)}
                    title={words.more}
                  >
                    <MoreHorizontal size={14} aria-hidden />
                  </button>
                </div>
              ) : null}
            </div>
          )
        })}
        {footer}
      </div>

      {awayFromBottom || unseen > 0 ? (
        <button
          type="button"
          className="af-cm-jump"
          data-new={unseen > 0 || undefined}
          onClick={() => scrollToEnd(true)}
          aria-label={words.jump(unseen)}
        >
          <ArrowDown size={14} aria-hidden />
          <span>{unseen > 0 ? words.newCount(unseen) : words.latest}</span>
        </button>
      ) : null}

      {toast ? (
        <p className="af-cm-toast" role="status">
          {toast}
        </p>
      ) : null}

      {menuMessage ? (
        <MessageActionSheet
          key={menuMessage.id}
          message={asRead(menuMessage)}
          mine={Boolean(viewerId) && menuMessage.authorId === viewerId}
          viewerId={viewerId}
          reactions={reactionsFor(menuMessage)}
          reactorIdsByEmoji={reactorIds(menuMessage.metadata)}
          nameForUserId={nameForUserId}
          busy={reactionBusyId === menuMessage.id}
          onClose={() => setMenuFor(null)}
          onReact={(emoji) => {
            onToggleReaction(menuMessage, emoji)
            setMenuFor(null)
          }}
          onReply={() => {
            onReply(menuMessage)
            setMenuFor(null)
          }}
          onCopy={async () => {
            const mine = Boolean(viewerId) && menuMessage.authorId === viewerId
            const rich = richOf(menuMessage)
            const text = copyableText(asRead(menuMessage), mine, rich)
            setMenuFor(null)
            if (!text) {
              say(words.nothingToCopy)
              return
            }
            say((await copyText(text)) ? words.copied : words.couldNotCopy)
          }}
          onPin={
            onPin
              ? () => {
                  onPin(menuMessage)
                  setMenuFor(null)
                }
              : undefined
          }
          pinBusy={pinBusy}
          onEdit={
            onEdit &&
            viewerId &&
            menuMessage.authorId === viewerId &&
            menuMessage.messageType !== 'gif' &&
            !isChimmyAuthored(menuMessage.metadata)
              ? () => {
                  setEditing({ id: menuMessage.id, text: menuMessage.body, busy: false, error: null })
                  setMenuFor(null)
                }
              : undefined
          }
          onDelete={
            onDelete && viewerId && menuMessage.authorId === viewerId && !isChimmyAuthored(menuMessage.metadata)
              ? async () => {
                  const target = menuMessage
                  setMenuFor(null)
                  try {
                    await onDelete(target)
                    say(words.deleted)
                  } catch (err) {
                    say(chatErrorText(err instanceof Error ? err.message : 'Could not delete that', language))
                  }
                }
              : undefined
          }
          /*
           * Report and Block are for somebody ELSE's message, and only one with a person behind it:
           * a system row has no author to report or block. The sheet stays open on a failure (the
           * promise rejects) and only closes once the server said yes.
           *
           * 🛑 NEVER ON A CHIMMY POST, EVEN IF AN AUTHOR ID LEAKED ONTO IT. Chimmy's rows are stored
           * under the league owner (a required FK), so "Block" there would block the commissioner.
           * League chat strips the id (asChimmyWhenMarked); this is the second lock on that door.
           */
          onReport={
            onReport && menuMessage.authorId && menuMessage.authorId !== viewerId && !isChimmyAuthored(menuMessage.metadata)
              ? async (reason) => {
                  await onReport(menuMessage, reason)
                  setMenuFor(null)
                  say(words.reported, 2600)
                }
              : undefined
          }
          onBlock={
            onBlock && menuMessage.authorId && menuMessage.authorId !== viewerId && !isChimmyAuthored(menuMessage.metadata)
              ? async () => {
                  const name = menuMessage.authorName
                  await onBlock(menuMessage)
                  setMenuFor(null)
                  say(words.blocked(name), 2600)
                }
              : undefined
          }
        />
      ) : null}
    </div>
  )
}

function MessageActionSheet({
  message,
  mine,
  viewerId,
  reactions,
  reactorIdsByEmoji,
  nameForUserId,
  busy,
  onClose,
  onReact,
  onReply,
  onCopy,
  onPin,
  pinBusy,
  onEdit,
  onDelete,
  onReport,
  onBlock,
}: {
  message: ChatListMessage
  mine: boolean
  viewerId: string | null
  reactions: ViewerReaction[]
  reactorIdsByEmoji: Record<string, string[]>
  nameForUserId: (id: string) => string | null
  busy: boolean
  onClose: () => void
  onReact: (emoji: string) => void
  onReply: () => void
  onCopy: () => void
  onPin?: () => void
  pinBusy: boolean
  onEdit?: () => void
  onDelete?: () => void
  onReport?: (reason: ReportReason) => Promise<void>
  onBlock?: () => Promise<void>
}) {
  const { language } = useOptionalLanguage()
  const words = useMessages(chatListMessages)
  const reasonWords = useMessages(moderationMessages)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const firstRef = useRef<HTMLButtonElement | null>(null)
  const [fullPicker, setFullPicker] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  /* One confirm step at a time: Report (with an optional reason) or Block. */
  const [safety, setSafety] = useState<null | 'report' | 'block'>(null)
  const [reason, setReason] = useState<ReportReason>('other')
  const [safetyBusy, setSafetyBusy] = useState(false)
  const [safetyError, setSafetyError] = useState<string | null>(null)

  const runSafety = async (action: () => Promise<void>, fallback: string) => {
    if (safetyBusy) return
    setSafetyBusy(true)
    setSafetyError(null)
    try {
      await action()
    } catch (err) {
      // Said plainly, and the sheet stays open: a failed report must never read as a sent one.
      setSafetyError(err instanceof Error && err.message ? err.message : fallback)
      setSafetyBusy(false)
    }
  }

  useOverlayContainment({ active: true, containerRef: sheetRef, initialFocusRef: firstRef, onClose })

  const preview = censorProfanity(message.body || '').slice(0, 120)
  const who = reactions
    .map((r) => ({ emoji: r.emoji, text: describeReactors(reactorIdsByEmoji[r.emoji] ?? [], viewerId, nameForUserId, words).text }))
    .filter((r) => r.text)

  return (
    <div className="af-cm-sheet-scrim" onClick={onClose}>
      <div
        ref={sheetRef}
        className="af-cm-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={mine ? words.actionsForYours : words.actionsFor(message.authorName)}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="af-cm-sheet-preview">
          <b>{mine ? words.you : message.authorName}</b>
          <span>{preview || words.noWords}</span>
        </p>

        <div className="af-cm-sheet-react" role="group" aria-label={words.reactGroup}>
          {QUICK_REACTIONS.map((emoji, i) => {
            const on = reactions.some((r) => r.emoji === emoji && r.mine)
            return (
              <button
                key={emoji}
                ref={i === 0 ? firstRef : undefined}
                type="button"
                className="af-cm-sheet-emoji"
                data-on={on || undefined}
                aria-pressed={on}
                aria-label={on ? words.unreact(emoji) : words.react(emoji)}
                disabled={busy}
                onClick={() => onReact(emoji)}
              >
                {emoji}
              </button>
            )
          })}
          <button
            type="button"
            className="af-cm-sheet-emoji"
            aria-label={words.moreEmoji}
            aria-expanded={fullPicker}
            onClick={() => setFullPicker((v) => !v)}
          >
            <SmilePlus size={18} aria-hidden />
          </button>
        </div>

        {fullPicker ? (
          <div className="af-chat-picker af-cm-sheet-picker">
            <EmojiPicker onSelect={(c) => onReact(c)} onClose={() => setFullPicker(false)} />
          </div>
        ) : null}

        {who.length > 0 ? (
          <div className="af-cm-sheet-who">
            <p className="af-cm-sheet-label">{words.reactions}</p>
            <ul>
              {who.map((r) => (
                <li key={r.emoji}>
                  <span aria-hidden="true">{r.emoji}</span> {r.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="af-cm-sheet-actions">
          <button type="button" className="af-cm-sheet-btn" onClick={onReply}>
            <CornerUpLeft size={16} aria-hidden /> {words.reply}
          </button>
          <button type="button" className="af-cm-sheet-btn" onClick={onCopy}>
            <Copy size={16} aria-hidden /> {mine ? words.copyYours : words.copyText}
          </button>
          {onPin ? (
            <button type="button" className="af-cm-sheet-btn" onClick={onPin} disabled={pinBusy}>
              <Pin size={16} aria-hidden /> {words.pin}
            </button>
          ) : null}
          {onEdit ? (
            <button type="button" className="af-cm-sheet-btn" onClick={onEdit}>
              <Pencil size={16} aria-hidden /> {words.edit}
            </button>
          ) : null}
          {onDelete ? (
            confirmDelete ? (
              <span className="af-cm-sheet-confirm">
                <span>{words.deleteAsk}</span>
                <button type="button" className="af-cm-sheet-btn" data-danger="true" onClick={onDelete}>
                  {words.delete}
                </button>
                <button type="button" className="af-cm-sheet-btn" onClick={() => setConfirmDelete(false)}>
                  {words.keep}
                </button>
              </span>
            ) : (
              <button type="button" className="af-cm-sheet-btn" data-danger="true" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={16} aria-hidden /> {words.delete}
              </button>
            )
          ) : null}
          {onReport && safety !== 'report' ? (
            <button
              type="button"
              className="af-cm-sheet-btn"
              onClick={() => {
                setSafety('report')
                setSafetyError(null)
              }}
            >
              <Flag size={16} aria-hidden /> {words.report}
            </button>
          ) : null}
          {onReport && safety === 'report' ? (
            <form
              className="af-cm-sheet-safety"
              aria-label={words.reportThis}
              onSubmit={(e) => {
                e.preventDefault()
                void runSafety(() => onReport(reason), 'Could not send that report. Try again.')
              }}
            >
              <p className="af-cm-sheet-safety-t">{words.reportAsk(message.authorName)}</p>
              <label className="af-cm-sheet-safety-l">
                <span>{words.reason}</span>
                <select
                  className="af-cm-sheet-select"
                  value={reason}
                  onChange={(e) => setReason(e.target.value as ReportReason)}
                  disabled={safetyBusy}
                >
                  {REPORT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {reasonWords.reasonLabel(r)}
                    </option>
                  ))}
                </select>
              </label>
              {safetyError ? (
                <p className="af-cm-sheet-safety-err" role="alert">
                  {chatErrorText(safetyError, language)}
                </p>
              ) : null}
              <span className="af-cm-sheet-confirm">
                <button type="submit" className="af-cm-sheet-btn" data-danger="true" disabled={safetyBusy}>
                  {safetyBusy ? words.sending : words.sendReport}
                </button>
                <button type="button" className="af-cm-sheet-btn" onClick={() => setSafety(null)} disabled={safetyBusy}>
                  {words.cancel}
                </button>
              </span>
            </form>
          ) : null}
          {onBlock && safety !== 'block' ? (
            <button
              type="button"
              className="af-cm-sheet-btn"
              data-danger="true"
              onClick={() => {
                setSafety('block')
                setSafetyError(null)
              }}
            >
              <Ban size={16} aria-hidden /> {words.block(message.authorName)}
            </button>
          ) : null}
          {onBlock && safety === 'block' ? (
            <div className="af-cm-sheet-safety" role="group" aria-label={words.block(message.authorName)}>
              <p className="af-cm-sheet-safety-t">{words.blockAsk(message.authorName)}</p>
              <p className="af-cm-sheet-safety-b">{words.blockBody}</p>
              {safetyError ? (
                <p className="af-cm-sheet-safety-err" role="alert">
                  {chatErrorText(safetyError, language)}
                </p>
              ) : null}
              <span className="af-cm-sheet-confirm">
                <button
                  type="button"
                  className="af-cm-sheet-btn"
                  data-danger="true"
                  disabled={safetyBusy}
                  onClick={() => void runSafety(onBlock, 'Could not block them. Try again.')}
                >
                  {safetyBusy ? words.blocking : words.blockConfirm}
                </button>
                <button type="button" className="af-cm-sheet-btn" onClick={() => setSafety(null)} disabled={safetyBusy}>
                  {words.cancel}
                </button>
              </span>
            </div>
          ) : null}
        </div>

        <button type="button" className="af-cm-sheet-close" onClick={onClose}>
          {words.close}
        </button>
      </div>
    </div>
  )
}

export default ChatMessageList
