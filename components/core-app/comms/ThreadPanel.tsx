'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bell, BellOff, Lock, MoreHorizontal, Search, Users } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { chatThreadMessages } from '@/lib/core-app/messages/chatThreads'
import { chatErrorText } from '@/lib/chat-core/chatErrorText'
import { chatListMessages } from '@/lib/core-app/messages/chatList'
import { huddleSheetMessages } from '@/lib/core-app/messages/huddleSheets'
import { messagesFor } from '@/lib/i18n/messages'
import type { ReportReason } from '@/lib/moderation/shared'
import { TypingNote } from './TypingNote'
import { ThreadListRow, formatLastActive, isActiveNow, type ThreadRowContext } from './ThreadListRow'
import { splitThreadsByRecency } from './threadSections'
import { HuddleMembersSheet, HuddleOptionsSheet, type HuddleMember } from './HuddleSheets'
import RichMessage from './RichMessage'
import { notifyMentions } from '@/lib/chat-core/notifyMentions'
import { useChatPolling } from '@/lib/chat-core/useChatPolling'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { SeenBy } from './SeenBy'
import { PushOptInPrompt } from '@/components/notifications/PushOptInPrompt'
import { readReactions, toggleReactionLocally, type ViewerReaction } from '@/lib/chat-core/messageReactions'
import { useSession } from 'next-auth/react'
import { ChatComposer, type LeagueComposerPayload } from '@/app/dashboard/components/chat/ChatComposer'
import { ChatMessageList, type ChatListMessage } from './ChatMessageList'
import { ChatSearch } from './ChatSearch'
import { chatFailure } from './chatFailure'
import { readFailureText } from './readFailure'
import { useTypingSignal } from './useTypingSignal'
import { PeoplePicker } from './PeoplePicker'
import { useOptimisticPollVotes } from './useOptimisticPollVotes'
import { BlockedPeople } from './BlockedPeople'

/**
 * DMs and Huddle, on the platform chat threads that already exist.
 *
 * ⚠ THE PLACEHOLDER THIS REPLACES SAID THE STORE DID NOT EXIST. It does:
 * `platform_chat_threads` / `_thread_members` / `_messages`, reachable through
 * `/api/shared/chat/threads` and `.../[threadId]/messages`, carrying 398 real
 * messages in production (measured 2026-08-25). Both tabs were empty because
 * nobody wired them, not because there was nothing to wire.
 *
 * ⚠ NO NEW ROUTE. The repo sits at Vercel's hard 2048-route ceiling, so this
 * consumes the shared chat endpoints exactly as they are. The one server change
 * was teaching the EXISTING create endpoint to resolve usernames for `dm` as it
 * already did for `group` — without it, starting a DM needed a user uuid that no
 * surface in the drawer has. (2026-09-25: one exception, `league-mates`, for the
 * people picker — measured inside the budget; see that route's header.)
 *
 * ⚠ ONE COMPONENT, TWO TABS. A DM and a huddle differ only in `threadType` and
 * in how many people you may add. List, open, read, post and read-state are
 * identical, and two near-copies would drift apart.
 *
 * ⚠ MODERATION IS THE SERVER'S. The list endpoint runs conversation safety and
 * the message endpoint filters blocked senders, returning `hiddenBlockedCount`.
 * Nothing here re-implements that; a client-side copy would be the one that gets
 * out of date.
 */

type PlatformThread = {
  id: string
  threadType: string
  title: string
  lastMessageAt: string
  unreadCount: number
  memberCount: number
  /**
   * Already returned by the threads endpoint and never declared here, so the
   * drawer could not have rendered a control even though the column, the
   * endpoint and the semantics all existed.
   */
  isMuted?: boolean
  /**
   * The list row's preview, "You:" flag, time and the other people's avatars. Filtered on the
   * server so a preview never shows a message the thread would not (see chat-service).
   */
  context?: ThreadRowContext | null
}

/**
 * Chimmy's private updates while your draft is running (lib/draft-intelligence). They live in an
 * `ai` thread, one per league, that the server marks for the DM list. The old inbox showed them and
 * this list filtered them out, so they were being written every draft with nowhere to read them.
 */
function isDraftUpdates(t: PlatformThread): boolean {
  return t.threadType === 'ai' && t.context?.showInDmList === true
}

/** Which of the two tabs a conversation belongs to. */
function belongsTo(kind: 'dm' | 'group', t: PlatformThread): boolean {
  return t.threadType === kind || (kind === 'dm' && isDraftUpdates(t))
}

/** A thrown Error the sheets can show as it is — shared with league chat (./chatFailure). */
const failure = chatFailure

type PlatformMessage = {
  id: string
  /** Set when this message answers another one in the thread. */
  parentMessageId?: string | null
  senderUserId: string | null
  senderName: string
  senderUsername?: string | null
  /** Sent by the endpoint since it existed and never drawn until the bubble layout. */
  senderAvatarUrl?: string | null
  /** `gif` rows from /messages carry the GIF's URL as the body. */
  messageType?: string | null
  body: string
  createdAt: string
  /** GIFs, media and polls. The endpoint returns it; dropping it hid them. */
  metadata?: Record<string, unknown> | null
  /** The viewer's own send, shown before the server has it. */
  pending?: boolean
}

function toListMessage(m: PlatformMessage): ChatListMessage {
  return {
    id: m.id,
    authorId: m.senderUserId,
    authorName: m.senderName || m.senderUsername || 'Someone',
    avatarUrl: m.senderAvatarUrl ?? null,
    body: m.body ?? '',
    createdAt: m.createdAt,
    parentMessageId: m.parentMessageId ?? null,
    metadata: m.metadata ?? null,
    messageType: m.messageType ?? null,
    ...(m.pending ? { pending: true } : {}),
  }
}

export type ThreadPanelShowing = { threadId: string | null; listFailed: boolean }

/** What "Ask Chimmy about this chat" hands over: the thread, and its last few lines. */
export type ThreadAskChimmy = {
  threadId: string
  threadType: 'dm' | 'group'
  title: string
  recent: Array<{ name: string; body: string }>
}

export function ThreadPanel({
  kind,
  privacy,
  onAskChimmy,
  startDmWith = null,
  onStartDmHandled,
  openThreadId = null,
  onOpenThreadHandled,
  onOpenThreadIsOtherKind,
  onShowing,
}: {
  kind: 'dm' | 'group'
  privacy: string
  /**
   * DMs only: a username to open a conversation with as soon as the panel is up ("Message" on a
   * league screen). Runs the picker's own start, so an existing thread is reopened, not duplicated.
   */
  startDmWith?: string | null
  /** Called once `startDmWith` has been acted on, so the drawer can stop asking. */
  onStartDmHandled?: () => void
  /**
   * A conversation to open as soon as the list has loaded: a tapped "new message" alert. Opening
   * waits for the list on purpose: the row carries the title, the people and the mute state, and
   * a panel opened from a bare id would have to invent them.
   */
  openThreadId?: string | null
  /** Called once `openThreadId` has been opened, or is known not to be openable here. */
  onOpenThreadHandled?: () => void
  /** The id belongs to the other kind of conversation (a huddle asked for under DMs, or the reverse). */
  onOpenThreadIsOtherKind?: (kind: 'dm' | 'group') => void
  /**
   * What is on screen here, for the drawer's unread list: the open conversation, and whether the
   * list of conversations could be read. It never points at what the reader is already looking at.
   */
  onShowing?: (showing: ThreadPanelShowing) => void
  /**
   * The league page's Messages tab offers "Ask Chimmy about this chat", seeded with the
   * conversation. Absent in the drawer, whose Chimmy tab is one tap away already.
   */
  onAskChimmy?: (ask: ThreadAskChimmy) => void
}) {
  const { data: session } = useSession()
  const viewerId = session?.user?.id ?? null
  /** Null until the list has been read. A read that FAILED leaves it null: see `listFailed`. */
  const [threads, setThreads] = useState<PlatformThread[] | null>(null)
  const [listFailed, setListFailed] = useState(false)
  const [openThread, setOpenThread] = useState<PlatformThread | null>(null)
  const [messages, setMessages] = useState<PlatformMessage[]>([])
  /*
   * The viewer's own sends the server has not returned yet: shown at once, in their own list so a
   * poll that replaces `messages` mid-send cannot erase them. A send used to appear only after the
   * POST and a reload — two round trips with nothing on screen.
   */
  const [pendingSends, setPendingSends] = useState<PlatformMessage[]>([])
  const [hiddenBlocked, setHiddenBlocked] = useState(0)
  /** Why the last attempt to START a conversation failed — shown under the picker, not the list. */
  const [startError, setStartError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [replyTo, setReplyTo] = useState<PlatformMessage | null>(null)
  const [typing, setTyping] = useState<Array<{ userId: string; name: string }>>([])
  const [receipts, setReceipts] = useState<Array<{ userId: string; displayName: string | null; username: string | null; lastReadAt: string | null }>>([])
  const [error, setError] = useState<string | null>(null)
  /** E2: the last message read FAILED — shown in place of "No messages yet.", never under it. */
  const [readFailed, setReadFailed] = useState(false)
  /* In-flight reaction toggles win over the poll, as in league chat — see CommsDrawer. */
  const [reactionOverride, setReactionOverride] = useState<Record<string, ViewerReaction[]>>({})
  const [reactionBusy, setReactionBusy] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null)
  /* The huddle header's sheets: who is in it, and add / rename / leave. */
  const [huddleSheet, setHuddleSheet] = useState<null | 'members' | 'options'>(null)
  const [members, setMembers] = useState<HuddleMember[] | null>(null)
  const [membersLoading, setMembersLoading] = useState(false)
  const [membersError, setMembersError] = useState<string | null>(null)
  /* "5m" has to become "6m" without a reload; a minute is the list's finest unit. */
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  /** The whole open conversation — the drop target for photos. */
  const panelRef = useRef<HTMLDivElement | null>(null)
  const activeThreadId = useRef<string | null>(null)
  /**
   * DMs when this panel lists huddles, huddles when it lists DMs, from the last list read: so an
   * alert filed under the wrong tab can be handed to the right one. Exactly the one other kind,
   * never "anything that is not mine": an id of a third kind would bounce between the two tabs.
   */
  const otherKindIds = useRef<Set<string>>(new Set())
  /** The open thread, for callbacks that must not be rebuilt (and re-fired) each time it changes. */
  const openThreadRef = useRef<PlatformThread | null>(null)
  openThreadRef.current = openThread
  /* Everyone blocked from this panel since it mounted — see `blockAuthor`. */
  const blockedHere = useRef<Set<string>>(new Set())
  useEffect(() => () => { activeThreadId.current = null }, [])

  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const words = messagesFor(chatThreadMessages, language)
  const huddleWords = messagesFor(huddleSheetMessages, language)
  const listWords = messagesFor(chatListMessages, language)

  /*
   * 🛑 A LIST THAT DID NOT LOAD IS NOT AN EMPTY LIST (owner report 2026-12-24: "No DMs yet." over
   * "signal timed out", with conversations that were all still there). `threads` stays null until a read
   * succeeds, so the panel says it could not load them and a conversation somebody tapped is still
   * opened when they arrive. The 8-second poll keeps trying, and never while a read is running: a
   * second request behind a slow one only makes the server slower.
   *
   * A failed REFRESH says nothing. The list on screen is still true, and the next poll is seconds away.
   */
  const listInFlight = useRef(false)
  const loadThreads = useCallback(async (quiet = false) => {
    if (quiet && listInFlight.current) return
    if (!quiet) setListFailed(false)
    listInFlight.current = true
    try {
      const res = await fetch('/api/shared/chat/threads', { cache: 'no-store', signal: AbortSignal.timeout(15000) })
      const data = (await res.json().catch(() => ({}))) as { threads?: PlatformThread[] }
      // No `threads` in the body is a failure too, whatever the status said.
      if (!res.ok || !Array.isArray(data.threads)) throw new Error('list not read')
      const all = data.threads
      // Times are measured against the moment the list arrived, not when the panel mounted.
      setNow(new Date())
      setListFailed(false)
      const elsewhere = kind === 'dm' ? 'group' : 'dm'
      otherKindIds.current = new Set(all.filter((t) => belongsTo(elsewhere, t)).map((t) => t.id))
      setThreads(all.filter((t) => belongsTo(kind, t)))
    } catch {
      setListFailed(true)
    } finally {
      listInFlight.current = false
    }
  }, [kind])

  useEffect(() => {
    void loadThreads()
  }, [loadThreads])

  const loadMessages = useCallback(async (thread: PlatformThread) => {
    if (activeThreadId.current !== thread.id) return
    setError(null)
    try {
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(thread.id)}/messages`,
        { cache: 'no-store', signal: AbortSignal.timeout(15000) },
      )
      const data = (await res.json().catch(() => ({}))) as {
        messages?: PlatformMessage[]
        hiddenBlockedCount?: number
        error?: string
      }
      if (!res.ok) throw new Error(data.error ?? 'Could not load messages.')
      if (activeThreadId.current !== thread.id) return
      setReadFailed(false)
      /*
       * A poll already in flight when you blocked someone can land after the block with their
       * messages still in it; the people blocked from this panel stay out regardless.
       */
      setMessages(
        (data.messages ?? []).filter((m) => !m.senderUserId || !blockedHere.current.has(m.senderUserId)),
      )

      /*
       * Both ride the poll the panel already makes rather than adding timers of
       * their own, and both fail quietly: a missing receipt or a stale typing
       * row must never take the conversation down with it.
       */
      void fetch(`/api/shared/chat/threads/${encodeURIComponent(thread.id)}/typing`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (activeThreadId.current === thread.id) setTyping(Array.isArray(d?.typing) ? d.typing : []) })
        .catch(() => { if (activeThreadId.current === thread.id) setTyping([]) })

      void fetch(`/api/shared/chat/threads/${encodeURIComponent(thread.id)}/read-receipts`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (activeThreadId.current === thread.id) setReceipts(Array.isArray(d?.receipts) ? d.receipts : []) })
        .catch(() => { if (activeThreadId.current === thread.id) setReceipts([]) })
      setHiddenBlocked(data.hiddenBlockedCount ?? 0)
    } catch (e) {
      if (activeThreadId.current !== thread.id) return
      /*
       * ⚠ KEEP WHAT IS ALREADY ON SCREEN. A failed poll used to clear the conversation; the error
       * says the read failed, and the messages already shown are still true.
       */
      setReadFailed(true)
      setError(readFailureText(e, 'Could not load messages.'))
    }
  }, [])

  /*
   * Poll votes show on the tap (useOptimisticPollVotes). `{ optionId }` is the handle a poll the
   * composer posted is voted by; until 2026-12-23 the route refused it for a DM or huddle.
   */
  const pollVotes = useOptimisticPollVotes({
    viewerId,
    send: useCallback(async (messageId: string, optionId: string) => {
      const threadId = activeThreadId.current
      if (!threadId) return false
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/vote`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ optionId }) },
      )
      return res.ok
    }, []),
    reload: useCallback(async () => {
      const thread = openThreadRef.current
      if (thread) await loadMessages(thread)
    }, [loadMessages]),
    onError: setError,
  })

  /*
   * Following new messages only when the reader is already at the bottom — and
   * offering "N new ↓" when they are not — now lives in ChatMessageList, so the
   * league tab and this one cannot disagree about it.
   */

  const resetPollVotes = pollVotes.reset

  // Near-realtime: without this a message only appeared when the thread was reopened.
  useChatPolling({
    refresh: () => (openThread ? loadMessages(openThread) : loadThreads(true)),
    enabled: true,
    active: busy,
  })

  const open = useCallback(
    (thread: PlatformThread) => {
      activeThreadId.current = thread.id
      setTyping([])
      setReceipts([])
      setOpenThread(thread)
      /* A reply target belongs to one thread; it must not follow you into another. */
      setReplyTo(null)
      setMessages([])
      setPendingSends([])
      setReadFailed(false)
      setHiddenBlocked(0)
      setReactionOverride({})
      resetPollVotes()
      setSearching(false)
      setHuddleSheet(null)
      setMembers(null)
      setMembersError(null)
      void loadMessages(thread)
    },
    [loadMessages, resetPollVotes],
  )

  /*
   * Same payload-to-metadata mapping the league panel uses. Kept identical on
   * purpose: two shapes for one feature is how a GIF ends up rendering in one
   * surface and not another.
   */
  const sendPayload = useCallback(
    async (payload: LeagueComposerPayload) => {
      /*
       * 🛑 SILENT RETURNS DESTROY THE MESSAGE — same defect as CommsDrawer, same reason.
       * ChatComposer clears its input optimistically BEFORE awaiting this, and restores it
       * only if this rejects. A bare `return` therefore looks identical to a successful
       * send and takes the user's text with it. Every non-send path must throw.
       */
      if (!openThread) throw new Error('no conversation open')
      if (busy) throw new Error('still sending the previous message')
      const text = payload.text.trim()
      const metadata: Record<string, unknown> = {}

      if (payload.gifUrl || payload.giphyId) {
        if (payload.gifId) metadata.gifId = payload.gifId
        if (payload.giphyId) metadata.giphyId = payload.giphyId
        if (payload.gifUrl) metadata.gifUrl = payload.gifUrl
        if (payload.previewUrl) metadata.previewUrl = payload.previewUrl
        if (payload.gifTitle) metadata.gifTitle = payload.gifTitle
        metadata.gif = {
          previewUrl: payload.previewUrl ?? payload.gifUrl ?? '',
          url: payload.gifUrl ?? '',
          title: payload.gifTitle ?? 'GIF',
        }
      }

      if (payload.attachments?.length) {
        metadata.attachments = payload.attachments.map((a) => ({
          type: a.type,
          url: a.url,
          duration: a.duration,
          mimeType: a.mimeType,
        }))
      }

      if (payload.poll) {
        metadata.poll = {
          question: payload.poll.question,
          options: payload.poll.options.map((t, i) => ({
            id: `opt-${i}-${Date.now()}`,
            text: t,
            votes: [] as string[],
          })),
          ...(payload.poll.closeAt ? { closeAt: payload.poll.closeAt.toISOString() } : {}),
          ...(payload.poll.resultsVisibility === 'after_close' ? { resultsVisibility: 'after_close' } : {}),
          allowMultiple: payload.poll.allowMultiple,
          anonymous: Boolean(payload.poll.anonymous),
        }
      }

      const displayText =
        text ||
        (payload.gifUrl || payload.giphyId ? '🎬 GIF' : '') ||
        (payload.poll ? `📊 ${payload.poll.question}` : '') ||
        (payload.attachments?.length ? '📎 Media' : '')

      // Also a silent return once; `canSend` should make it unreachable, but the draft must
      // come back rather than vanish if it is ever hit.
      if (!displayText && Object.keys(metadata).length === 0) throw new Error('nothing to send')

      setBusy(true)
      setError(null)
      const pendingId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      setPendingSends((prev) => [
        ...prev,
        {
          id: pendingId,
          parentMessageId: replyTo?.id ?? null,
          senderUserId: viewerId,
          senderName: 'You',
          messageType: payload.poll ? 'poll' : 'text',
          body: displayText,
          createdAt: new Date().toISOString(),
          metadata: Object.keys(metadata).length > 0 ? metadata : null,
          pending: true,
        },
      ])
      const dropPending = () => setPendingSends((prev) => prev.filter((p) => p.id !== pendingId))
      try {
        const res = await fetch(
          `/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/messages`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              body: displayText,
              messageType: payload.poll ? 'poll' : 'text',
              ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
              ...(replyTo ? { parentMessageId: replyTo.id } : {}),
            }),
          },
        )
        const data = (await res.json().catch(() => ({}))) as {
          error?: string
          message?: { id?: string }
        }
        if (!res.ok) throw new Error(data.error ?? 'Message not sent.')
        /*
         * A huddle can carry @all; the endpoint resolves it to every thread
         * member. A DM cannot, and the mention hook already withholds it there.
         */
        if (data.message?.id) {
          void notifyMentions({
            threadId: openThread.id,
            messageId: data.message.id,
            text: displayText,
          })
        }
        /* Only once it actually sent — a failed reply keeps its target. */
        setReplyTo(null)
        await loadMessages(openThread)
        dropPending()
      } catch (e) {
        dropPending()
        setError(e instanceof Error ? e.message : 'Message not sent.')
        // ⚠ RETHROW so the composer restores the draft. The inline error alone is not
        // enough — the text is already gone from the box by the time we get here.
        throw e
      } finally {
        setBusy(false)
      }
    },
    [openThread, busy, loadMessages, replyTo, viewerId],
  )

  /*
   * Mute. This stops being a nicety the moment trade cards start landing
   * automatically: an unmutable stream of generated messages is how you teach
   * somebody to switch notifications off for the whole app instead.
   */
  const toggleMute = useCallback(async () => {
    if (!openThread || busy) return
    const next = !openThread.isMuted
    setBusy(true)
    try {
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/mute`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ muted: next }),
        },
      )
      if (!res.ok) throw new Error(`server said ${res.status}`)
      /* Optimism is safe here: the only state is a boolean we just set. */
      setOpenThread({ ...openThread, isMuted: next })
      setThreads((prev) =>
        prev ? prev.map((t) => (t.id === openThread.id ? { ...t, isMuted: next } : t)) : prev,
      )
    } catch (e) {
      setError(e instanceof Error ? `Could not change mute — ${e.message}.` : 'Could not change mute.')
    } finally {
      setBusy(false)
    }
  }, [openThread, busy])

  /*
   * Reactions, with the same optimistic override the league tab uses: the chip
   * moves on tap, and the 4–8s poll cannot snap it back mid-request.
   */
  const toggleReaction = useCallback(
    async (m: ChatListMessage, emoji: string) => {
      if (!openThread || reactionBusy) return
      const current = reactionOverride[m.id] ?? readReactions(m.metadata, viewerId)
      const next = toggleReactionLocally(current, emoji)
      const adding = next.some((r) => r.emoji === emoji && r.mine)
      setReactionOverride((prev) => ({ ...prev, [m.id]: next }))
      setReactionBusy(m.id)
      try {
        const res = await fetch(
          `/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/messages/${encodeURIComponent(m.id)}/reactions`,
          {
            method: adding ? 'POST' : 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emoji }),
          },
        )
        if (!res.ok) throw new Error('Could not update reaction.')
        await loadMessages(openThread)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not update reaction.')
      } finally {
        setReactionOverride((prev) => {
          const rest = { ...prev }
          delete rest[m.id]
          return rest
        })
        setReactionBusy(null)
      }
    },
    [openThread, reactionBusy, reactionOverride, viewerId, loadMessages],
  )

  /* Your own messages only — the route checks the sender, this only decides what is offered. */
  const editMessage = useCallback(
    async (m: ChatListMessage, nextBody: string) => {
      if (!openThread) throw new Error('no conversation open')
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/messages/${encodeURIComponent(m.id)}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: nextBody }) },
      )
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error ?? 'Could not save that edit.')
      await loadMessages(openThread)
    },
    [openThread, loadMessages],
  )

  const deleteMessage = useCallback(
    async (m: ChatListMessage) => {
      if (!openThread) throw new Error('no conversation open')
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/messages/${encodeURIComponent(m.id)}`,
        { method: 'DELETE' },
      )
      if (!res.ok) throw new Error('Could not delete that message.')
      await loadMessages(openThread)
    },
    [openThread, loadMessages],
  )

  /*
   * Everybody this panel can already name: the read-receipt rows (every member of
   * the thread, with names) and whoever has spoken. Used for "who reacted" and for
   * the `@` list — no extra request, and never an id on screen.
   */
  const people = useMemo(() => {
    const byId = new Map<string, { name: string; username: string | null; avatarUrl: string | null }>()
    for (const r of receipts) {
      byId.set(r.userId, { name: r.displayName || r.username || '', username: r.username, avatarUrl: null })
    }
    for (const m of messages) {
      if (!m.senderUserId) continue
      const had = byId.get(m.senderUserId)
      byId.set(m.senderUserId, {
        name: had?.name || m.senderName || m.senderUsername || '',
        username: had?.username ?? m.senderUsername ?? null,
        avatarUrl: m.senderAvatarUrl ?? had?.avatarUrl ?? null,
      })
    }
    return byId
  }, [receipts, messages])

  const nameForUserId = useCallback((id: string) => people.get(id)?.name || null, [people])

  const mentionMembers = useMemo(
    () =>
      Array.from(people.entries())
        .filter(([id, p]) => id !== viewerId && p.username)
        .map(([, p]) => ({ username: p.username as string, displayName: p.name, avatarUrl: p.avatarUrl })),
    [people, viewerId],
  )

  const listMessages = useMemo(() => [...messages, ...pendingSends].map(toListMessage), [messages, pendingSends])

  const signalTyping = useTypingSignal(openThread?.id ?? null)

  /*
   * Both ways in answer `{ thread }` or `{ error }`: a league-mate tapped for a DM goes through
   * `/dm/start`; typed usernames, and every huddle, through `/threads` as before. Both refuse a
   * conversation across a block with a neutral 403, whose words are shown as they are.
   */
  const startConversation = useCallback(
    async (url: string, body: Record<string, unknown>) => {
      if (busy) return
      setBusy(true)
      setStartError(null)
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = (await res.json().catch(() => ({}))) as {
          thread?: PlatformThread
          error?: string
        }
        /*
         * The endpoint says exactly what went wrong — an unknown username, or more
         * than one person on a DM. Surfaced verbatim, because a generic failure is
         * one the user cannot act on.
         */
        if (!res.ok || !data.thread) {
          throw new Error(data.error ?? 'Could not start that conversation.')
        }
        await loadThreads()
        open(data.thread)
      } catch (e) {
        setStartError(e instanceof Error ? e.message : 'Could not start that conversation.')
      } finally {
        setBusy(false)
      }
    },
    [busy, loadThreads, open],
  )
  /*
   * The request this panel already started, so it runs ONCE however the parent clears it: the effect
   * is re-checked when `busy` clears (a tap during another start is not lost), which would otherwise
   * start the same conversation a second time. Reset when the request goes away, so tapping the same
   * manager's Message again later does start again.
   */
  /*
   * A tapped alert's conversation. Runs when the list arrives (and again if the alert changes):
   * found here → open it; found under the other kind → hand it to that tab; not found at all
   * (the reader left it) → stop asking and leave the list showing. A list that could not be read
   * keeps the request, so the conversation opens once Try again or the next poll brings it.
   */
  useEffect(() => {
    if (!openThreadId || threads === null) return
    const match = threads.find((t) => t.id === openThreadId)
    if (match) {
      onOpenThreadHandled?.()
      if (activeThreadId.current !== match.id) open(match)
      return
    }
    if (otherKindIds.current.has(openThreadId)) {
      onOpenThreadIsOtherKind?.(kind === 'dm' ? 'group' : 'dm')
      return
    }
    onOpenThreadHandled?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openThreadId, threads])

  /* A list already on screen stays usable through a failed refresh, so only a first load counts. */
  const nothingToShow = listFailed && threads === null
  const openThreadIdNow = openThread?.id ?? null
  const onShowingRef = useRef(onShowing)
  onShowingRef.current = onShowing
  // Before paint, so the drawer's unread list never lags a frame behind what this panel shows.
  useLayoutEffect(() => {
    onShowingRef.current?.({ threadId: openThreadIdNow, listFailed: nothingToShow })
  }, [openThreadIdNow, nothingToShow])

  const startedDmFor = useRef<string | null>(null)
  useEffect(() => {
    if (kind !== 'dm') return
    if (!startDmWith) {
      startedDmFor.current = null
      return
    }
    if (busy || startedDmFor.current === startDmWith) return
    startedDmFor.current = startDmWith
    onStartDmHandled?.()
    void startConversation('/api/shared/chat/dm/start', { username: startDmWith })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, startDmWith, busy])


  /*
   * ── Report and Block, from the message actions sheet ──────────────────────────────
   * Both call routes that already existed (`/report/message`, `/block`). Each THROWS on a non-OK
   * answer so the sheet stays open and shows why; only a real OK reaches "Thanks" or "blocked".
   */
  const reportMessage = useCallback(
    async (m: ChatListMessage, reason: ReportReason) => {
      if (!openThread) throw new Error('No conversation is open.')
      const res = await fetch('/api/shared/chat/report/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: m.id, threadId: openThread.id, reason }),
      })
      if (!res.ok) throw await failure(res, 'Report not sent', 'Report not sent. Try again in a moment.')
    },
    [openThread],
  )

  const blockAuthor = useCallback(
    async (m: ChatListMessage) => {
      const blockedUserId = m.authorId
      if (!blockedUserId) throw new Error('There is nobody to block on that message.')
      const res = await fetch('/api/shared/chat/block', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockedUserId }),
      })
      if (!res.ok) throw await failure(res, 'Not blocked', 'Not blocked. Try again in a moment.')
      /*
       * Gone from the open thread NOW, not on the next poll. The server hides them from then on
       * (the messages route filters blocked senders), so the reload agrees with this.
       */
      blockedHere.current.add(blockedUserId)
      setMessages((prev) => prev.filter((x) => x.senderUserId !== blockedUserId))
      setReplyTo((r) => (r && r.senderUserId === blockedUserId ? null : r))
      if (openThread) void loadMessages(openThread)
      // A DM with them drops out of the list; the list endpoint runs conversation safety.
      void loadThreads()
    },
    [openThread, loadMessages, loadThreads],
  )

  /* ── Huddle: members, add people, rename, leave ─────────────────────────────────── */
  const loadMembers = useCallback(async (threadId: string) => {
    setMembersLoading(true)
    setMembersError(null)
    try {
      const res = await fetch(`/api/shared/chat/threads/${encodeURIComponent(threadId)}/members`)
      if (!res.ok) throw await failure(res, 'Could not load members', 'Could not load members.')
      const data = (await res.json().catch(() => ({}))) as { members?: HuddleMember[] }
      if (activeThreadId.current !== threadId) return
      setMembers(Array.isArray(data.members) ? data.members : [])
    } catch (e) {
      if (activeThreadId.current !== threadId) return
      setMembersError(e instanceof Error ? e.message : 'Could not load members.')
    } finally {
      setMembersLoading(false)
    }
  }, [])

  const showMembers = useCallback(() => {
    if (!openThread) return
    setHuddleSheet('members')
    void loadMembers(openThread.id)
  }, [openThread, loadMembers])

  const addPeople = useCallback(
    async (usernames: string[]) => {
      if (!openThread) throw new Error('No huddle is open.')
      const res = await fetch(`/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames }),
      })
      if (!res.ok) throw await failure(res, 'Nobody added', 'Nobody added. Check the usernames and try again.')
      const data = (await res.json().catch(() => ({}))) as { members?: HuddleMember[] }
      const next = Array.isArray(data.members) ? data.members : null
      if (next) {
        setMembers(next)
        const count = next.length
        setOpenThread((t) => (t && t.id === openThread.id ? { ...t, memberCount: count } : t))
      }
      setHuddleSheet('members')
      if (!next) void loadMembers(openThread.id)
    },
    [openThread, loadMembers],
  )

  const renameHuddle = useCallback(
    async (title: string) => {
      if (!openThread) throw new Error('No huddle is open.')
      const res = await fetch(`/api/shared/chat/threads/${encodeURIComponent(openThread.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      })
      if (!res.ok) throw await failure(res, 'Not renamed', 'Not renamed. Try again in a moment.')
      const id = openThread.id
      setOpenThread((t) => (t && t.id === id ? { ...t, title } : t))
      setThreads((prev) => (prev ? prev.map((t) => (t.id === id ? { ...t, title } : t)) : prev))
      setHuddleSheet(null)
    },
    [openThread],
  )

  const leaveHuddle = useCallback(async () => {
    if (!openThread) throw new Error('No huddle is open.')
    const id = openThread.id
    const res = await fetch(`/api/shared/chat/threads/${encodeURIComponent(id)}/leave`, { method: 'POST' })
    if (!res.ok) throw await failure(res, 'Still in the huddle', 'Still in the huddle. Try again in a moment.')
    /* Back to the list, and the huddle is already off it — the reload only confirms that. */
    activeThreadId.current = null
    setHuddleSheet(null)
    setOpenThread(null)
    setReplyTo(null)
    setThreads((prev) => (prev ? prev.filter((t) => t.id !== id) : prev))
    void loadThreads()
  }, [openThread, loadThreads])

  if (openThread) {
    const lastActive = kind === 'dm' ? formatLastActive(openThread.context?.otherLastActiveAt, now, language) : null
    return (
      <div className="af-cm-panel af-cm-convo" ref={panelRef}>
        {/*
          Folded to one line inside a conversation: the full note sat above every message and cost
          the thread two lines of height on a phone. The list view still shows it in full, and the
          words are one tap away here.
        */}
        <details className="af-cm-privacy-mini">
          <summary>
            <Lock size={11} aria-hidden />
            {t(kind === 'dm' ? 'Private conversation' : 'Private group conversation')}
          </summary>
          <p>{isDraftUpdates(openThread) ? t('Only you can see these. Chimmy sends them while your draft is running.') : privacy}</p>
        </details>

        <div className="af-cm-threadhead">
          <button type="button" className="af-cm-back" onClick={() => {
              activeThreadId.current = null
              setOpenThread(null)
              setReplyTo(null)
              // Reading messages advances the server-side read marker. Refresh the list here so
              // its unread count reflects that marker without closing and reopening the drawer.
              void loadThreads()
            }}>
            ‹ {t(kind === 'dm' ? 'All DMs' : 'All Huddles')}
          </button>
          <div className="af-cm-threadtitle">
            <span className="af-cm-threadwho">
              <span className="af-cm-threadname">{openThread.title || words.people(openThread.memberCount)}</span>
              {lastActive ? (
                <span
                  className="af-cm-threadactive"
                  data-now={isActiveNow(openThread.context?.otherLastActiveAt, now) || undefined}
                  title={words.activeHelp}
                >
                  {lastActive}
                </span>
              ) : null}
            </span>
            <button
              type="button"
              className="af-cm-mute"
              data-on={searching}
              aria-pressed={searching}
              onClick={() => setSearching((v) => !v)}
              aria-label={t('Search this conversation')}
            >
              <Search size={16} aria-hidden />
            </button>
            <details className="af-cm-thread-tools" data-no-swipe>
              <summary className="af-cm-mute" aria-label={t('Conversation options')}>
                <MoreHorizontal size={18} aria-hidden />
              </summary>
              <div className="af-cm-tool-sheet">
                <button type="button" disabled={busy} onClick={() => void toggleMute()}>
                  {openThread.isMuted ? <BellOff size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
                  {t(openThread.isMuted ? 'Unmute this conversation' : 'Mute this conversation')}
                </button>
                {kind === 'group' ? (
                  <>
                    <button type="button" onClick={(event) => {
                      event.currentTarget.closest('details')?.removeAttribute('open')
                      showMembers()
                    }}>
                      <Users size={16} aria-hidden /> {t('Huddle members')}
                    </button>
                    <button type="button" onClick={(event) => {
                      event.currentTarget.closest('details')?.removeAttribute('open')
                      setHuddleSheet('options')
                    }}>
                      <MoreHorizontal size={16} aria-hidden /> {t('Huddle options')}
                    </button>
                  </>
                ) : null}
              </div>
            </details>
          </div>
          {onAskChimmy ? (
            <button
              type="button"
              className="af-cm-draft-toggle af-cm-askchimmy"
              data-testid="league-chat-dm-ai-chat-button"
              onClick={() =>
                onAskChimmy({
                  threadId: openThread.id,
                  threadType: kind,
                  title: openThread.title || '',
                  recent: messages
                    .slice(-10)
                    .map((m) => ({ name: m.senderName || m.senderUsername || 'Someone', body: m.body ?? '' }))
                    .filter((m) => m.body.trim().length > 0),
                })
              }
            >
              {listWords.askAboutChat}
            </button>
          ) : null}
        </div>

        {searching ? (
          <ChatSearch
            threadId={openThread.id}
            onClose={() => setSearching(false)}
            onJump={(id) => {
              if (!document.getElementById(`af-cm-msg-${id}`)) return false
              setFocusRequest({ id, nonce: Date.now() })
              return true
            }}
          />
        ) : null}

        <ChatMessageList
          messages={listMessages}
          viewerId={viewerId}
          label={listWords.conversationLabel(openThread.title || null)}
          reactionsFor={(m) => reactionOverride[m.id] ?? readReactions(m.metadata, viewerId)}
          reactionBusyId={reactionBusy}
          onToggleReaction={(m, emoji) => void toggleReaction(m, emoji)}
          onReply={(m) => setReplyTo(messages.find((x) => x.id === m.id) ?? null)}
          onEdit={editMessage}
          onDelete={deleteMessage}
          onReport={reportMessage}
          onBlock={blockAuthor}
          nameForUserId={nameForUserId}
          focusRequest={focusRequest}
          renderRich={(m) => (
            <RichMessage
              metadata={pollVotes.metadataFor(m.id, m.metadata)}
              messageType={m.messageType}
              body={m.body}
              viewerUserId={viewerId}
              /* A message still on its way has no id the server knows; its poll opens for votes once it lands. */
              onVote={m.pending ? undefined : (optionId) => pollVotes.vote(m.id, m.metadata, optionId)}
              onClosePoll={
                m.authorId === viewerId
                  ? () => {
                      void fetch(
                        `/api/shared/chat/threads/${encodeURIComponent(openThread.id)}/messages/${encodeURIComponent(m.id)}/close-poll`,
                        { method: 'POST' },
                      )
                        .then(async (r) => {
                          if (!r.ok) throw new Error('Could not close poll.')
                          await loadMessages(openThread)
                        })
                        .catch((e) => setError(e.message))
                    }
                  : undefined
              }
            />
          )}
          empty={
            readFailed ? (
              <div className="af-cm-empty" role="alert">
                <p className="af-cm-empty-t">{listWords.couldNotLoad}</p>
                <p className="af-cm-empty-b">{chatErrorText(error ?? 'Could not load messages.', language)}</p>
                <div className="af-cm-retryrow">
                  <button type="button" className="af-cm-retry" onClick={() => void loadMessages(openThread)}>
                    {listWords.tryAgain}
                  </button>
                </div>
              </div>
            ) : (
              <div className="af-cm-empty">
                <p className="af-cm-empty-t">{words.noMessagesTitle}</p>
                <p className="af-cm-empty-b">{words.noMessagesBody}</p>
              </div>
            )
          }
          footer={
            <>
              {hiddenBlocked > 0 ? (
                /* Say it rather than leaving a silent gap in the transcript. */
                <p className="af-cm-empty-b">
                  {listWords.hiddenBlocked(hiddenBlocked)}
                </p>
              ) : null}
              {error && !(readFailed && messages.length === 0) ? <p className="af-cm-error">{chatErrorText(error, language)}</p> : null}
            </>
          }
        />

        {/*
          The same composer the league chat uses. `leagueId` is empty because a
          DM has none, so the league member search has nothing to ask — the
          thread's own members come in through `mentionMembers` instead, and
          uploads authorise against `threadId`.
        */}
        {/*
          Seen-by, on the LAST message you sent and nowhere else. Marking every
          message would be a column of noise, and the only one anybody actually
          wonders about is the most recent thing they said.
        */}
        <SeenBy messages={messages} receipts={receipts} viewerUserId={viewerId} />

        {/*
          "Get a ping when someone messages you" — the phone-alerts ask, in the one place its
          reason is on screen: a conversation you are in. Shown only to someone who has never
          answered (and not in the two weeks after "Not now"); all of that lives in the prompt.
        */}
        {messages.length > 0 ? <PushOptInPrompt variant="messages" className="af-cm-pushask" /> : null}

        {/*
          ⚠ HONEST ABOUT BEING LATE. Chat refreshes every 4-8s, so this can
          appear after the message it was announcing. Durable now, so it works
          across servers at all — but genuinely live typing needs a transport
          this app does not have.
        */}
        <TypingNote typing={typing} />

        {replyTo ? (
          <div className="af-cm-replybar">
            <span className="af-cm-replybar-label">{words.replyingTo(replyTo.senderName)}</span>
            <span className="af-cm-replybar-text">{censorProfanity(replyTo.body)}</span>
            <button
              type="button"
              className="af-cm-replybar-x"
              onClick={() => setReplyTo(null)}
              aria-label={words.cancelReply}
            >
              ×
            </button>
          </div>
        ) : null}

        {openThread.context?.archived ? (
          <p className="af-cm-closed-note">{t('This draft is over, so this conversation is closed. You can still read it.')}</p>
        ) : (
        <ChatComposer
          key={openThread.id}
          leagueId=""
          threadId={openThread.id}
          currentUserId={viewerId ?? undefined}
          chatType={kind === 'dm' ? 'dm' : 'huddle'}
          placeholder={words.messageTo(openThread.title || (kind === 'dm' ? words.thisPerson : words.thisGroup))}
          onSend={sendPayload}
          dropZoneRef={panelRef}
          onTypingChange={signalTyping}
          mentionMembers={mentionMembers}
          toolsLayout="menu"
        />
        )}

        {kind === 'group' && huddleSheet === 'members' ? (
          <HuddleMembersSheet
            title={openThread.title || huddleWords.thisHuddle}
            members={members}
            viewerId={viewerId}
            loading={membersLoading}
            error={membersError}
            onClose={() => setHuddleSheet(null)}
          />
        ) : null}
        {kind === 'group' && huddleSheet === 'options' ? (
          <HuddleOptionsSheet
            title={openThread.title || huddleWords.thisHuddleTitle}
            onClose={() => setHuddleSheet(null)}
            onShowMembers={showMembers}
            onAdd={addPeople}
            onRename={renameHuddle}
            onLeave={leaveHuddle}
          />
        ) : null}
      </div>
    )
  }

  return (
    <div className="af-cm-panel">
      <details className="af-cm-disclosure af-cm-start-thread" onToggle={(event) => {
        if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus()
      }}>
        <summary>{t(kind === 'dm' ? 'New message' : 'Start a Huddle')}</summary>
        <PeoplePicker
          kind={kind}
          busy={busy}
          error={startError}
          onEdit={() => setStartError(null)}
          onPickDm={(person) => void startConversation('/api/shared/chat/dm/start', { username: person.username })}
          onSubmit={(usernames) => void startConversation('/api/shared/chat/threads', { threadType: kind, usernames })}
        />
      </details>

      <div className="af-cm-thread">
        {nothingToShow ? (
          <div className="af-cm-empty af-cm-empty--grow" role="alert">
            <p className="af-cm-empty-t">
              {t(kind === 'dm' ? "Couldn't load your messages." : "Couldn't load your huddles.")}
            </p>
            <p className="af-cm-empty-b">{t("Nothing is lost. We'll keep trying.")}</p>
            <div className="af-cm-retryrow">
              <button type="button" className="af-cm-retry" onClick={() => void loadThreads()}>
                {t('Try again')}
              </button>
            </div>
          </div>
        ) : threads == null ? (
          <div className="af-cm-empty">
            <p className="af-cm-empty-b" role="status">{t('Loading…')}</p>
          </div>
        ) : threads.length === 0 ? (
          <div className="af-cm-empty af-cm-empty--grow">
            <p className="af-cm-empty-t">{t(kind === 'dm' ? 'No DMs yet.' : 'No huddles yet.')}</p>
            <p className="af-cm-empty-b">
              {t(kind === 'dm' ? 'Choose someone to message.' : 'Choose who can join this Huddle.')}
            </p>
          </div>
        ) : kind === 'group' ? (
          /*
           * "This week" and "Earlier" (2026-11-05): a weekly matchup huddle is added every week, and a
           * season of finished ones buried the room that matters now. Headings only when both exist.
           */
          (() => {
            const { recent, earlier } = splitThreadsByRecency(threads, now)
            const rows = (list: typeof threads) =>
              list.map((t) => <ThreadListRow key={t.id} thread={t} now={now} onOpen={() => open(t)} />)
            if (recent.length === 0 || earlier.length === 0) return rows(threads)
            return (
              <>
                <h3 className="af-cm-section-label">{t('This week')}</h3>
                {rows(recent)}
                <h3 className="af-cm-section-label">{t('Earlier')}</h3>
                {rows(earlier)}
              </>
            )
          })()
        ) : (
          threads.map((t) => <ThreadListRow key={t.id} thread={t} now={now} onOpen={() => open(t)} />)
        )}
      </div>

      {kind === 'dm' ? (
        <BlockedPeople
          onUnblocked={(userId) => {
            // Blocked from this panel a moment ago: their messages are allowed back in.
            blockedHere.current.delete(userId)
            void loadThreads(true)
          }}
        />
      ) : null}

      {/*
        Contracts 2 and 3, in full, every time the list opens — as quiet fine print under the
        conversations rather than a box above them (2026-11-01: "it looks crowded"). Same words.
      */}
      <div className="af-cm-privacy af-cm-privacy-foot">
        <Lock size={12} aria-hidden />
        {privacy}
      </div>
    </div>
  )
}

export default ThreadPanel

