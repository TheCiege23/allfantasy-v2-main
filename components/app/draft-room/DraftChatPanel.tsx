'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageCircle, Megaphone } from 'lucide-react'
import type { DraftChatWireMessage } from '@/lib/draft-room/draft-chat-contract'
import { PlayerAvatar } from './PlayerAvatar'
import { ChatMessageList, type ChatListMessage } from '@/components/core-app/comms/ChatMessageList'
import RichMessage, { hasRichContent } from '@/components/core-app/comms/RichMessage'
import { LeagueConversation } from '@/components/core-app/comms/LeagueConversation'
import { DraftPollView, draftPollVoteUrl, readDraftPoll } from '@/components/core-app/comms/draftPoll'
import { ChatComposer, type LeagueComposerPayload } from '@/app/dashboard/components/chat/ChatComposer'
import { readReactions, toggleReactionLocally, type ViewerReaction } from '@/lib/chat-core/messageReactions'
import { notifyMentions, leagueMentionRoomId } from '@/lib/chat-core/notifyMentions'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { readerLocale } from '@/lib/chat-core/chat-timestamps'
import { chatFailure } from '@/components/core-app/comms/chatFailure'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chatErrorText } from '@/lib/core-app/messages/chatErrors'
import { chatThreadMessages } from '@/lib/core-app/messages/chatThreads'
import { designationText } from '@/lib/core-app/playerFinderCopy'
import { draftChatMessages } from '@/lib/draft-room/draftChatMessages'
import { autoPickReasonText, draftEventText } from '@/lib/draft-room/draftChatText'
import { messagesFor } from '@/lib/i18n/messages'
import type { ReportReason } from '@/lib/moderation/shared'
import { TypingNote } from '@/components/core-app/comms/TypingNote'
import { useTypingSignal } from '@/components/core-app/comms/useTypingSignal'
import '@/components/core-app/af-comms.css'

/**
 * Draft room chat.
 *
 * 🛑 WHAT WAS BROKEN, PRECISELY:
 *   - GIF was a `window.prompt("Paste gif URL")` that typed `[GIF] <url>` into the box. No
 *     search. Where a webview blocks prompts it sent the literal text "[GIF]". Any https URL
 *     was then drawn as an <img> — no host check, no credit line.
 *   - A GIF or photo sent from LEAGUE chat reached the draft room as the words "🎬 GIF" /
 *     "📎 Media": the wire (`draft-chat-contract.ts`) dropped `metadata`, so the composer's
 *     `metadata.gif` / `metadata.attachments` never arrived. It carries them now.
 *   - Emoji was a hard-coded row of eight; reactions a row of six, with no way to see who.
 *   - Un-reacting could POST instead of DELETE: the add/remove decision was read out of a
 *     React state UPDATER, which React may run later — after the request had been chosen.
 *   - No photos, no replies, no copy, no edit/delete, and @mentions offered only people who
 *     had already spoken, then notified nobody.
 *
 * Now: the same conversation list, rich renderer and composer as league chat (GIF search
 * through our server, Klipy/GIPHY/Tenor only and credited; the full emoji picker; polls;
 * photos by button, drop or paste; @ the league's members), and a switch to the LEAGUE's chat
 * itself when the commissioner's live-sync is off. With sync on, this room already IS league
 * chat plus the pick feed, and the header says so.
 */

export type DraftChatReaction = {
  emoji: string
  count: number
  userIds: string[]
}

/** Draft room chat wire shape from `/api/leagues/[leagueId]/draft/chat`. */
export type DraftChatMessage = DraftChatWireMessage

/** What the room posts: words, GIF/photos/poll in league chat's metadata shape, and a reply target. */
export type DraftChatSendPayload = {
  text: string
  metadata?: Record<string, unknown>
  parentMessageId?: string | null
}

export type DraftChatPanelProps = {
  messages: DraftChatMessage[]
  sport?: string | null
  /**
   * Post a message. MUST reject on failure: the composer clears the box before it awaits
   * this and only puts the message back when it rejects. Resolve with the new id so
   * @mentions can be announced.
   */
  onSend: (payload: DraftChatSendPayload) => Promise<{ id?: string } | void> | void
  sending?: boolean
  /** League-specific: draft chat syncs with league chat when true */
  leagueChatSync?: boolean
  /** Commissioner: show broadcast entry point */
  isCommissioner?: boolean
  onBroadcast?: () => void
  onAiSuggestionClick?: () => void
  /** Refetch/reconnect entry; call when reconnecting */
  onReconnect?: () => void
  /** Refetch only the chat — after a reaction, vote, edit or delete. */
  onRefreshChat?: () => void
  disabled?: boolean
  /** Current viewer's appUserId — puts your messages on your side and marks your reactions. */
  currentUserId?: string | null
  presentationVariant?: 'default' | 'redraft_snake'
  /** Last chat POST failure — cleared on successful send */
  sendError?: string | null
  onDismissSendError?: () => void
  /** Required for reactions, polls, uploads, @mentions and the league chat view. */
  leagueId?: string | null
  leagueName?: string | null
}

type View = 'draft' | 'league'
/** What the stream shows (2026-11-19): everything, only the pick cards, or only people talking. */
type StreamFilter = 'all' | 'picks' | 'messages'

/** How often the room asks who is typing — the same cadence league chat uses. */
const TYPING_POLL_MS = 4000

function isCopilotLocal(m: DraftChatMessage): boolean {
  return m.id.startsWith('ai-copilot-')
}

/**
 * The wire row as the shared list reads it. Pick announcements and copilot notes have no
 * author (they are drawn as cards, never as somebody's bubble). Rows from the old
 * `[IMAGE] <url>` / `[GIF] <url>` text path carry their URL as `mediaUrl`; it is mapped onto
 * the attachment / GIF keys `RichMessage` reads, which then applies its own https and GIF-host
 * checks — an arbitrary pasted host still renders as text, never as an <img>.
 */
function toListMessage(m: DraftChatMessage, someone: string): ChatListMessage {
  const system = Boolean(m.isDraftPickEvent || m.isAiSuggestion || m.draftRoomEvent)
  const meta: Record<string, unknown> = { ...(m.metadata ?? {}) }
  const type = String(m.messageType ?? '').toLowerCase()
  if (m.mediaUrl && !Array.isArray(meta.attachments) && (type === 'image' || type === 'meme')) {
    meta.attachments = [{ type: 'image', url: m.mediaUrl }]
  }
  if (m.mediaUrl && type === 'video' && !Array.isArray(meta.attachments)) {
    meta.attachments = [{ type: 'video', url: m.mediaUrl }]
  }
  if (m.mediaUrl && type === 'gif' && !meta.gif && !meta.gifUrl) meta.gifUrl = m.mediaUrl
  if (!Array.isArray(meta.reactions) && Array.isArray(m.reactions)) meta.reactions = m.reactions
  return {
    id: m.id,
    authorId: system ? null : m.senderUserId ?? null,
    authorName: m.from || m.senderDisplayName || someone,
    avatarUrl: m.senderAvatarUrl ?? null,
    body: m.isDraftPickEvent || m.draftRoomEvent ? '' : m.text,
    createdAt: m.at,
    parentMessageId: m.parentMessageId ?? null,
    metadata: meta,
    messageType: m.messageType ?? null,
  }
}

export function DraftChatPanel({
  messages,
  sport,
  onSend,
  sending = false,
  leagueChatSync = false,
  isCommissioner = false,
  onBroadcast,
  onAiSuggestionClick,
  onReconnect,
  onRefreshChat,
  disabled = false,
  currentUserId = null,
  presentationVariant = 'default',
  sendError = null,
  onDismissSendError,
  leagueId = null,
  leagueName = null,
}: DraftChatPanelProps) {
  const { language } = useOptionalLanguage()
  const words = messagesFor(draftChatMessages, language)
  const threadWords = messagesFor(chatThreadMessages, language)
  const rs = presentationVariant === 'redraft_snake'
  const [view, setView] = useState<View>('draft')
  /* The pop-out and refresh buttons are gone (2026-11-19): the chat refreshes itself, and the dock
     is resized from the board's View menu. */
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all')
  const [replyTo, setReplyTo] = useState<DraftChatMessage | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [reactionOverride, setReactionOverride] = useState<Record<string, ViewerReaction[]>>({})
  const [reactionBusy, setReactionBusy] = useState<string | null>(null)
  const [voteBusy, setVoteBusy] = useState<string | null>(null)
  /** The draft conversation — photos dropped anywhere on it land in the message. */
  const convoRef = useRef<HTMLDivElement | null>(null)
  const room = leagueId ? `league:${leagueId}` : null
  const refresh = onRefreshChat ?? onReconnect
  /* With sync on this room already IS league chat (plus picks); one view, no switch. */
  const canSwitch = Boolean(leagueId) && !leagueChatSync
  const activeView: View = canSwitch ? view : 'draft'

  const byId = useMemo(() => {
    const map = new Map<string, DraftChatMessage>()
    for (const m of messages) map.set(m.id, m)
    return map
  }, [messages])
  /*
   * People blocked from THIS panel, hidden at once. The server drops blocked senders from the
   * next read (draftRoomChatWireLoad), but the room MERGES each read into what it already holds
   * (mergeDraftChatWire), so without this their earlier messages would stay until a reload.
   */
  const [blockedAuthors, setBlockedAuthors] = useState<ReadonlySet<string>>(() => new Set())
  const listMessages = useMemo(
    () =>
      messages
        .filter((m) => !m.senderUserId || !blockedAuthors.has(m.senderUserId))
        .filter((m) => {
          if (streamFilter === 'all') return true
          const isPick = Boolean(m.isDraftPickEvent)
          return streamFilter === 'picks' ? isPick : !isPick && !m.isAiSuggestion && !m.draftRoomEvent
        })
        .map((m) => toListMessage(m, words.someone)),
    [messages, blockedAuthors, streamFilter, words],
  )

  /**
   * The first pick card of each round, in stream order: it carries a "Round N" divider, so a long
   * draft reads as rounds rather than one undifferentiated wall of picks.
   */
  const roundStartIds = useMemo(() => {
    const seen = new Set<number>()
    const out = new Set<string>()
    for (const m of messages) {
      const round = m.isDraftPickEvent ? m.draftPickMeta?.round : null
      if (typeof round !== 'number' || seen.has(round)) continue
      seen.add(round)
      out.add(m.id)
    }
    return out
  }, [messages])

  /*
   * "Sam is typing…" (2026-11-19). Linked to league chat, the room IS league chat, so it shares
   * that typing channel; otherwise the draft has its own (`league:<id>:draft`, allowed by the
   * typing route for league members) so league-chat typing does not show up here.
   */
  const typingRoom = leagueId ? (leagueChatSync ? `league:${leagueId}` : `league:${leagueId}:draft`) : null
  const signalTyping = useTypingSignal(disabled ? null : typingRoom)
  const [typing, setTyping] = useState<Array<{ userId: string; name: string }>>([])
  /* Same people typing → keep the same array: a new [] every poll re-rendered the whole chat every
     4 seconds for nothing, and raced the composer's @-suggestions. */
  const setTypingIfChanged = useCallback((next: Array<{ userId: string; name: string }>) => {
    setTyping((prev) =>
      prev.length === next.length && prev.every((p, i) => p.userId === next[i]!.userId && p.name === next[i]!.name) ? prev : next,
    )
  }, [])
  useEffect(() => {
    if (!typingRoom || disabled) {
      setTypingIfChanged([])
      return
    }
    let alive = true
    const read = () => {
      void fetch(`/api/shared/chat/threads/${encodeURIComponent(typingRoom)}/typing`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { typing?: Array<{ userId: string; name: string }> } | null) => {
          if (alive) setTypingIfChanged(Array.isArray(d?.typing) ? d!.typing! : [])
        })
        .catch(() => {
          if (alive) setTypingIfChanged([])
        })
    }
    read()
    const t = window.setInterval(read, TYPING_POLL_MS)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [typingRoom, disabled, setTypingIfChanged])

  const nameForUserId = useCallback(
    (id: string): string | null => messages.find((m) => m.senderUserId === id)?.from ?? null,
    [messages],
  )

  /*
   * Reactions, through the same league-room route league chat uses (every draft message is a
   * LeagueChatMessage). The add/remove choice is made from state read HERE, before the
   * request — see the header note on the updater that used to decide it.
   */
  const toggleReaction = useCallback(
    async (m: ChatListMessage, emoji: string) => {
      if (!room || reactionBusy || disabled) return
      const current = reactionOverride[m.id] ?? readReactions(m.metadata, currentUserId)
      const next = toggleReactionLocally(current, emoji)
      const adding = next.some((r) => r.emoji === emoji && r.mine)
      setReactionOverride((prev) => ({ ...prev, [m.id]: next }))
      setReactionBusy(m.id)
      try {
        const res = await fetch(
          `/api/shared/chat/threads/${encodeURIComponent(room)}/messages/${encodeURIComponent(m.id)}/reactions`,
          {
            method: adding ? 'POST' : 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emoji }),
          },
        )
        if (!res.ok) throw new Error(`server said ${res.status}`)
        setActionError(null)
      } catch (e) {
        setActionError(e instanceof Error ? `Reaction didn't save — ${e.message}.` : "Reaction didn't save.")
      } finally {
        setReactionOverride((prev) => {
          const rest = { ...prev }
          delete rest[m.id]
          return rest
        })
        setReactionBusy(null)
        refresh?.()
      }
    },
    [room, reactionBusy, disabled, reactionOverride, currentUserId, refresh],
  )

  const post = useCallback(
    async (url: string, init: RequestInit, failure: string, busyId: string) => {
      setVoteBusy(busyId)
      try {
        const res = await fetch(url, init)
        if (!res.ok) throw new Error(`server said ${res.status}`)
        setActionError(null)
      } catch (e) {
        setActionError(e instanceof Error ? `${failure} — ${e.message}.` : `${failure}.`)
      } finally {
        setVoteBusy(null)
        refresh?.()
      }
    },
    [refresh],
  )

  const editMessage = useCallback(
    async (m: ChatListMessage, nextBody: string) => {
      if (!room) throw new Error('no league')
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(room)}/messages/${encodeURIComponent(m.id)}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: nextBody }) },
      )
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error ?? "Couldn't save that edit.")
      refresh?.()
    },
    [room, refresh],
  )

  const deleteMessage = useCallback(
    async (m: ChatListMessage) => {
      if (!room) throw new Error('no league')
      const res = await fetch(
        `/api/shared/chat/threads/${encodeURIComponent(room)}/messages/${encodeURIComponent(m.id)}`,
        { method: 'DELETE' },
      )
      if (!res.ok) throw new Error("Couldn't delete that message.")
      refresh?.()
    },
    [room, refresh],
  )

  /*
   * ── Report and Block (App Store guideline 1.2) ────────────────────────────────────
   * The draft view had neither, while league chat and DMs had both. Every draft message is a
   * LeagueChatMessage in `league:<id>`, so these are league chat's own calls on the same room:
   * ReportSubmissionService checks the reporter can read the league and the message is really in
   * it. Pick announcements and copilot notes carry no author (toListMessage), so ChatMessageList
   * offers neither action on them. Both THROW on a non-OK answer so the sheet stays open and says why.
   */
  const reportMessage = useCallback(
    async (m: ChatListMessage, reason: ReportReason) => {
      if (!room) throw new Error('Report not sent: this chat has no league.')
      const res = await fetch('/api/shared/chat/report/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: m.id, threadId: room, reason }),
      })
      if (!res.ok) throw await chatFailure(res, 'Report not sent', 'Report not sent. Try again in a moment.')
    },
    [room],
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
      if (!res.ok) throw await chatFailure(res, 'Not blocked', 'Not blocked. Try again in a moment.')
      setBlockedAuthors((prev) => new Set(prev).add(blockedUserId))
      setReplyTo((r) => (r && r.senderUserId === blockedUserId ? null : r))
      refresh?.()
    },
    [refresh],
  )

  /*
   * The composer's payload, in league chat's metadata shape — the same mapping
   * `LeagueConversation` makes, so one row renders the same in both rooms.
   */
  const sendPayload = useCallback(
    async (payload: LeagueComposerPayload) => {
      /* Never a silent return: the composer has already cleared the box. */
      if (disabled) throw new Error('chat is paused')
      if (sending) throw new Error('still sending the previous message')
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
          options: payload.poll.options.map((t, i) => ({ id: `opt-${i}-${Date.now()}`, text: t, votes: [] as string[] })),
          ...(payload.poll.closeAt ? { closeAt: payload.poll.closeAt.toISOString() } : {}),
          ...(payload.poll.resultsVisibility === 'after_close' ? { resultsVisibility: 'after_close' } : {}),
          allowMultiple: payload.poll.allowMultiple,
          anonymous: Boolean(payload.poll.anonymous),
        }
      }
      if (!text && Object.keys(metadata).length === 0) throw new Error('nothing to send')

      const created = await onSend({
        text,
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        ...(replyTo ? { parentMessageId: replyTo.id } : {}),
      })
      /* Only once it actually sent — a failed reply keeps its target. */
      setReplyTo(null)
      /* @name and @all reach people only through this; the message is already posted either way. */
      if (leagueId && created && typeof created === 'object' && created.id && text) {
        void notifyMentions({ threadId: leagueMentionRoomId(leagueId), messageId: created.id, text })
      }
    },
    [disabled, sending, onSend, replyTo, leagueId],
  )

  /** Pick announcements and copilot notes: drawn as cards across the chat, not as somebody's bubble. */
  const renderSystem = useCallback(
    (lm: ChatListMessage) => {
      const m = byId.get(lm.id)
      if (!m) return null
      if (m.isDraftPickEvent) {
        const meta = m.draftPickMeta
        const when = meta?.pickedAt ? new Date(meta.pickedAt) : new Date(m.at)
        const headshot = meta?.headshotUrl ?? null
        const isAi = meta?.aiManager === true
        const label = meta?.pickLabel ?? (meta?.round != null && meta?.roundSlot != null ? `${meta.round}.${String(meta.roundSlot).padStart(2, '0')}` : null)
        /*
         * One line per pick, like Sleeper (2026-11-19): pick, headshot, player, who took him, time.
         * The old card was ~110px tall, so a 240px dock showed two picks and no conversation.
         */
        return (
          <div className="w-full min-w-0">
            {roundStartIds.has(m.id) && meta?.round != null ? (
              <div className="flex items-center gap-2 px-1 pb-1 pt-2" data-testid="draft-chat-round-divider" role="separator">
                <span className="h-px flex-1 bg-white/10" aria-hidden />
                <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/45">{words.round(meta.round)}</span>
                <span className="h-px flex-1 bg-white/10" aria-hidden />
              </div>
            ) : null}
            <div
              className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px] ${
                rs ? 'border-emerald-400/25 bg-emerald-500/[0.08]' : 'border-emerald-400/20 bg-emerald-500/[0.07]'
              }`}
              data-testid="draft-chat-pick-event"
              data-ai-manager={isAi ? 'true' : 'false'}
              title={meta?.overall != null ? words.overall(meta.overall) : undefined}
            >
              {label ? (
                <span className="w-9 shrink-0 text-[11px] font-bold tabular-nums text-emerald-200">{label}</span>
              ) : null}
              <PlayerAvatar
                headshotUrl={headshot}
                teamLogoUrl={meta?.teamLogoUrl ?? null}
                teamAbbr={meta?.nflTeam ?? null}
                position={meta?.position ?? null}
                sport={sport}
                displayName={meta?.playerName ?? words.player}
                size={28}
                testIdBase="draft-chat-pick-headshot"
              />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[12px] font-semibold text-white">
                  {meta?.playerName ?? m.text}
                  {meta?.position ? <span className="ml-1 font-medium text-white/60">{meta.position}</span> : null}
                  {meta?.nflTeam ? <span className="ml-1 font-medium text-white/40">{meta.nflTeam}</span> : null}
                </span>
                <span className="block truncate text-[11px] text-emerald-100/80" data-testid="draft-chat-pick-drafter">
                  {meta?.rosterDisplayName ?? words.team}
                  {isAi ? (
                    <span
                      className="ml-1.5 rounded-full border border-violet-400/35 bg-violet-500/15 px-1.5 text-[11px] font-semibold text-violet-100"
                      data-testid="draft-chat-pick-ai-badge"
                    >
                      Chimmy
                    </span>
                  ) : null}
                </span>
                {/* Why Chimmy took him: the queue, Draft like me, or best available (pickMetadata.autopick). */}
                {isAi && meta?.autoPickReason ? (
                  <span
                    className="mt-0.5 block whitespace-normal break-words text-[11px] leading-snug text-violet-100/85"
                    data-testid="draft-chat-pick-auto-reason"
                  >
                    {autoPickReasonText(meta.autoPickReason, language)}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-white/40">
                {when.toLocaleTimeString(readerLocale(), { hour: 'numeric', minute: '2-digit' })}
              </span>
            </div>
          </div>
        )
      }
      if (m.draftRoomEvent) {
        const ev = m.draftRoomEvent
        const said = draftEventText(ev, language)
        const trade = ev.kind === 'pick_trade'
        return (
          <div
            className={`rounded-xl border px-3 py-2.5 text-[11px] shadow-lg ${
              trade ? 'border-sky-400/30 bg-sky-500/10' : 'border-amber-400/30 bg-amber-500/10'
            }`}
            data-testid={trade ? 'draft-chat-trade-event' : 'draft-chat-commish-event'}
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1.5">
              <span className={`text-[11px] font-semibold uppercase tracking-[0.16em] ${trade ? 'text-sky-200/95' : 'text-amber-200/95'}`}>
                {said.title}
              </span>
              <span className="text-[11px] text-white/55 tabular-nums">
                {new Date(m.at).toLocaleTimeString(readerLocale(), { hour: 'numeric', minute: '2-digit' })}
              </span>
            </div>
            <div className="mt-2 flex items-start gap-2.5">
              {ev.playerName ? (
                <PlayerAvatar
                  headshotUrl={ev.headshotUrl}
                  teamAbbr={ev.team}
                  position={ev.position}
                  sport={sport}
                  displayName={ev.playerName}
                  size={40}
                  testIdBase="draft-chat-event-headshot"
                />
              ) : null}
              <p className="min-w-0 flex-1 text-[12px] leading-snug text-white/90">{said.detail}</p>
            </div>
          </div>
        )
      }
      if (m.isAiSuggestion) {
        return (
          <div
            className={`rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed ${
              rs
                ? 'border-cyan-400/35 bg-[linear-gradient(145deg,rgba(34,211,238,0.12),rgba(15,23,42,0.96))] ring-1 ring-cyan-400/12'
                : 'border-cyan-400/30 bg-cyan-500/10'
            }`}
            data-ai-suggestion="true"
            data-testid="draft-chat-copilot"
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-semibold text-cyan-100">{m.from}</span>
              <span className="rounded-full border border-cyan-400/25 bg-black/25 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-100/90">
                {m.messageType === 'copilot_prepare'
                  ? words.prep
                  : m.messageType === 'queue_conflict'
                    ? words.queue
                    : m.messageType === 'copilot_on_clock'
                      ? words.live
                      : 'Chimmy'}
              </span>
              {isCopilotLocal(m) ? <span className="text-[11px] text-white/50">{words.onlyYou}</span> : null}
            </div>
            {m.playerContext ? (
              <div className="mt-2 flex gap-2 rounded-lg border border-white/12 bg-black/30 p-2">
                <PlayerAvatar
                  headshotUrl={m.playerContext.headshotUrl ?? null}
                  teamLogoUrl={m.playerContext.teamLogoUrl ?? null}
                  teamAbbr={m.playerContext.team ?? null}
                  position={m.playerContext.position ?? null}
                  sport={sport}
                  displayName={m.playerContext.playerName ?? words.player}
                  size={44}
                  testIdBase="draft-chat-player-context-avatar"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate text-[11px] font-semibold text-white/92">
                    {m.playerContext.playerName ?? words.player}
                    {m.playerContext.position ? (
                      <span className="ml-1 font-normal text-white/55">{m.playerContext.position}</span>
                    ) : null}
                    {m.playerContext.team ? (
                      <span className="ml-1 font-normal text-cyan-200/70">{m.playerContext.team}</span>
                    ) : null}
                  </p>
                  {m.playerContext.statSummary ? (
                    <p className="truncate text-[11px] text-emerald-200/85">{m.playerContext.statSummary}</p>
                  ) : null}
                  {(m.playerContext.injuryStatus || m.playerContext.headlineSnippet) && (
                    <p className="truncate text-[11px] leading-snug text-amber-100/80">
                      {[m.playerContext.injuryStatus ? designationText(m.playerContext.injuryStatus, language) : null, m.playerContext.headlineSnippet].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              </div>
            ) : null}
            <p className="mt-1.5 text-white/92">{censorProfanity(m.text)}</p>
            {m.aiMetadata?.rationale ? (
              <p className="mt-2 border-l-2 border-cyan-400/35 pl-2 text-[11px] leading-snug text-white/72">
                {m.aiMetadata.rationale}
              </p>
            ) : null}
            {m.aiMetadata?.confidence != null && Number.isFinite(m.aiMetadata.confidence) ? (
              <p className="mt-1 text-[11px] text-cyan-100/75">
                {words.confidence(
                  m.aiMetadata.confidence <= 1
                    ? `${Math.round(m.aiMetadata.confidence * 100)}%`
                    : `${Math.round(m.aiMetadata.confidence)}%`,
                )}
              </p>
            ) : null}
            {m.aiMetadata?.actions?.length ? (
              <ul className="mt-2 space-y-1 text-[11px] text-cyan-100/85">
                {m.aiMetadata.actions.map((a, i) => (
                  <li key={`${m.id}-ai-act-${i}`}>• {a.label}</li>
                ))}
              </ul>
            ) : null}
            {onAiSuggestionClick ? (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={onAiSuggestionClick}
                  data-testid="draft-chat-open-ai-helper"
                  className="min-h-[36px] rounded-lg border border-cyan-300/35 bg-cyan-500/12 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/20"
                >
                  {words.openHelper}
                </button>
              </div>
            ) : null}
          </div>
        )
      }
      return null
    },
    [byId, rs, onAiSuggestionClick, roundStartIds, sport, words, language],
  )

  const tagFor = useCallback(
    (lm: ChatListMessage): string | null => {
      const m = byId.get(lm.id)
      if (!m) return null
      if (m.isBroadcast) return words.tagCommissioner
      if (m.messageCategory === 'COMMISSIONER_SYSTEM_MESSAGE') return words.tagLeague
      return null
    },
    [byId, words],
  )

  const error = actionError ?? sendError

  const subtitle = leagueChatSync
    ? words.subtitleLinked
    : activeView === 'league'
      ? words.subtitleLeague(leagueName?.trim() || null)
      : words.subtitleDraft

  const iconBtn =
    'min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border px-2 py-1.5 text-[11px] touch-manipulation'

  return (
    <section
      className={`flex flex-col overflow-hidden rounded-xl border bg-[#060d1e] ${
        // Phones: fill the tray (it sizes the chat); a fixed 70dvh overflowed a half tray and hid the composer.
        'h-full min-h-0 md:min-h-[200px]'
      } ${
        rs ? 'border-cyan-500/20 shadow-[0_12px_44px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(34,211,238,0.06)]' : 'border-white/10'
      }`}
      data-testid="draft-chat-panel"
      data-view={activeView}
    >
      {/*
        One compact row. The draft room's dock is ~240px tall on a laptop, so every pixel of
        header is a line of chat the room cannot see — the explainer line below it shows only
        when the chat is popped out, and is the title's tooltip otherwise (phones included, since
        2026-10-29: in the phone tray it cost two lines of a 325px half-height sheet).
      */}
      <div
        className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-2.5 py-1.5 ${
          rs ? 'border-cyan-500/12 bg-[linear-gradient(90deg,rgba(34,211,238,0.06),transparent)]' : 'border-white/8'
        }`}
      >
        <div className="flex min-w-0 flex-1 basis-[7rem] items-center gap-1.5">
          <MessageCircle className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />
          <span className="truncate text-sm font-semibold text-white" title={subtitle}>
            {activeView === 'league' ? words.leagueChat : words.draftChat}
          </span>
          {leagueChatSync ? (
            <span
              className="shrink-0 rounded border border-cyan-300/30 bg-cyan-500/10 px-1.5 py-0.5 text-[11px] text-cyan-100"
              data-testid="draft-chat-sync-badge"
              title={subtitle}
            >
              {words.linked}
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">
          {canSwitch ? (
            <div
              className="inline-flex rounded-lg border border-white/12 bg-black/30 p-0.5"
              role="group"
              aria-label={words.whichChat}
            >
              {(['draft', 'league'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  aria-pressed={activeView === v}
                  aria-label={v === 'draft' ? words.draftRoomChat : words.leagueChat}
                  title={v === 'draft' ? words.draftRoomChat : words.chatOf(leagueName?.trim() || null)}
                  data-testid={`draft-chat-view-${v}`}
                  className={`min-h-[32px] rounded-md px-2 text-[11px] font-semibold transition ${
                    activeView === v ? 'bg-cyan-500/20 text-cyan-50' : 'text-white/60 hover:text-white'
                  }`}
                >
                  {v === 'draft' ? words.viewDraft : words.viewLeague}
                </button>
              ))}
            </div>
          ) : null}
          {onAiSuggestionClick && (
            <button
              type="button"
              onClick={onAiSuggestionClick}
              data-testid="draft-chat-ai-handoff"
              className={`${iconBtn} gap-1 border-cyan-300/35 bg-cyan-500/10 text-cyan-100 hover:bg-cyan-500/20`}
              aria-label={words.openChimmy}
            >
              Chimmy
            </button>
          )}
          {isCommissioner && onBroadcast && (
            <button
              type="button"
              onClick={onBroadcast}
              data-testid="draft-open-broadcast-button"
              className={`${iconBtn} border-amber-400/35 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20`}
              aria-label={words.broadcast}
              title={words.broadcast}
            >
              <Megaphone className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>
      {activeView === 'draft' ? (
        <div
          className={`flex items-center gap-1 border-b px-2.5 py-1 ${rs ? 'border-cyan-500/10' : 'border-white/8'}`}
          role="group"
          aria-label={words.show}
          data-testid="draft-chat-filter"
        >
          {(['all', 'picks', 'messages'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setStreamFilter(f)}
              aria-pressed={streamFilter === f}
              data-testid={`draft-chat-filter-${f}`}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                streamFilter === f ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'
              }`}
            >
              {words[f]}
            </button>
          ))}
        </div>
      ) : null}
      {/* The explainer is the title's tooltip and stays readable to screen readers. */}
      <p
        className={`sr-only border-b px-3 py-1 text-[11px] leading-snug ${
          rs ? 'border-cyan-500/10 text-cyan-200/55' : 'border-white/8 text-white/50'
        }`}
        data-testid="draft-chat-subtitle"
      >
        {subtitle}
      </p>

      {error && activeView === 'draft' ? (
        <div
          className="flex items-center justify-between gap-2 border-b border-rose-400/30 bg-rose-500/12 px-3 py-2 text-[11px] text-rose-100"
          role="alert"
        >
          <span>{chatErrorText(error, language)}</span>
          <button
            type="button"
            onClick={() => {
              setActionError(null)
              onDismissSendError?.()
            }}
            className="rounded px-2 py-1 text-rose-200 hover:bg-rose-500/20"
            aria-label={words.dismissError}
          >
            ×
          </button>
        </div>
      ) : null}

      {activeView === 'league' && leagueId ? (
        <div className="af-cm af-cm-embed" data-fill="true" data-testid="draft-chat-league-view">
          <LeagueConversation
            leagueId={leagueId}
            leagueName={leagueName}
            isCommissioner={isCommissioner}
            viewerId={currentUserId}
            surface="draft_room"
          />
        </div>
      ) : (
        <div className="af-cm af-cm-embed" data-fill="true">
          <div className="af-cm-panel af-cm-convo" ref={convoRef}>
            <ChatMessageList
              messages={listMessages}
              viewerId={currentUserId}
              label={words.listLabel}
              scrollTestId="draft-chat-scroll-root"
              reactionsFor={(m) => reactionOverride[m.id] ?? readReactions(m.metadata, currentUserId)}
              reactionBusyId={reactionBusy}
              onToggleReaction={(m, emoji) => void toggleReaction(m, emoji)}
              onReply={(m) => setReplyTo(byId.get(m.id) ?? null)}
              onEdit={room ? editMessage : undefined}
              onDelete={room ? deleteMessage : undefined}
              onReport={room ? reportMessage : undefined}
              onBlock={room ? blockAuthor : undefined}
              nameForUserId={nameForUserId}
              renderSystem={renderSystem}
              tagFor={tagFor}
              hasRichFor={(m) =>
                hasRichContent(m.metadata, m.messageType, m.body) ||
                readDraftPoll(m.metadata, m.messageType, currentUserId) != null
              }
              renderRich={(m) => {
                const older = readDraftPoll(m.metadata, m.messageType, currentUserId)
                if (older) {
                  return (
                    <DraftPollView
                      poll={older}
                      disabled={disabled || voteBusy === m.id || !leagueId}
                      onVote={(optionIndex) => {
                        if (!leagueId) return
                        void post(
                          draftPollVoteUrl(leagueId),
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ messageId: m.id, optionIndex }),
                          },
                          "Vote didn't save",
                          m.id,
                        )
                      }}
                    />
                  )
                }
                return (
                  <RichMessage
                    metadata={m.metadata}
                    messageType={m.messageType}
                    body={m.body}
                    viewerUserId={currentUserId}
                    onVote={
                      room
                        ? (optionId) =>
                            void post(
                              `/api/shared/chat/threads/${encodeURIComponent(room)}/messages/${encodeURIComponent(m.id)}/vote`,
                              {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ optionId }),
                              },
                              "Vote didn't save",
                              m.id,
                            )
                        : undefined
                    }
                    onClosePoll={
                      room && ((currentUserId && m.authorId === currentUserId) || isCommissioner)
                        ? () =>
                            void post(
                              `/api/shared/chat/threads/${encodeURIComponent(room)}/messages/${encodeURIComponent(m.id)}/close-poll`,
                              { method: 'POST' },
                              "Couldn't close the poll",
                              m.id,
                            )
                        : undefined
                    }
                  />
                )
              }}
              empty={
                streamFilter === 'picks' ? (
                  <div className="af-cm-empty"><p className="af-cm-empty-t">{words.noPicks}</p></div>
                ) : (
                <div className="af-cm-empty">
                  <p className="af-cm-empty-t">{words.quietTitle}</p>
                  <p className="af-cm-empty-b">
                    {words.quietBody}
                  </p>
                </div>
                )
              }
            />

            <TypingNote typing={typing} />

            {replyTo ? (
              <div className="af-cm-replybar">
                <span className="af-cm-replybar-label">{threadWords.replyingTo(replyTo.from)}</span>
                <span className="af-cm-replybar-text">{censorProfanity(replyTo.text)}</span>
                <button
                  type="button"
                  className="af-cm-replybar-x"
                  onClick={() => setReplyTo(null)}
                  aria-label={threadWords.cancelReply}
                >
                  ×
                </button>
              </div>
            ) : null}

            {/*
              The box stays inside the panel (border-t, in flow — never pinned to the viewport)
              so it rides above the phone keyboard with the conversation, not over the page.
              Docked, the chat is the room's bottom-right corner — exactly where the War Room's
              round button floats — so the box keeps clear of it (`data-fab-corner`, af-comms.css)
              instead of sliding its right end and the send button underneath.
            */}
            <div
              className={`af-dc-composer border-t p-1.5 sm:p-3 ${rs ? 'border-cyan-500/15 bg-[#050a14]' : 'border-white/8'}`}
              data-fab-corner="true"
            >
              <div className="flex min-w-0 items-end gap-1.5 sm:gap-2">
                <div className="relative min-w-0 flex-1">
                  {disabled ? (
                    <p className="px-2 py-2 text-[12px] text-white/55">{words.paused}</p>
                  ) : (
                    <ChatComposer
                      compactTools
                      onTypingChange={signalTyping}
                      leagueId={leagueId ?? ''}
                      currentUserId={currentUserId ?? undefined}
                      chatType="draft"
                      placeholder={words.placeholder}
                      onSend={sendPayload}
                      isCommissioner={isCommissioner}
                      dropZoneRef={convoRef}
                      pickerPlacement="auto"
                      testIds={{
                        input: 'draft-chat-input',
                        send: 'draft-chat-send',
                        gif: 'draft-chat-media-gif',
                        emoji: 'draft-chat-composer-emoji-toggle',
                        poll: 'draft-chat-poll-toggle',
                        photo: 'draft-chat-media-image',
                        video: 'draft-chat-media-video',
                        more: 'draft-chat-more-tools',
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
