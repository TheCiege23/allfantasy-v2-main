"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { castawayNameWithTribeEmoji } from "@/lib/survivor/survivorTribeEmoji"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { Hash, Megaphone, MessageCircle, Sparkles, User2, X } from "lucide-react"
import type { ChatTabId } from "@/types/chat"
import BroadcastModal from "@/components/commish/BroadcastModal"
import { ChimmyChatShell } from "@/components/chimmy"
import { LeagueConversation } from "@/components/core-app/comms/LeagueConversation"
import ThreadPanel, { type ThreadAskChimmy } from "@/components/core-app/comms/ThreadPanel"
import { chatPrivacyMessages } from "@/components/core-app/comms/privacyCopy"
import { messagesFor } from "@/lib/i18n/messages"
import { readAIContextFromSearchParams } from "@/lib/chimmy-chat"
import type { AIChatContext } from "@/lib/chimmy-chat"
import { buildChimmyToolDisplayContext } from "@/lib/chimmy-interface"
import { useAIAssistantAvailability } from "@/hooks/useAIAssistantAvailability"
import "@/components/core-app/af-comms.css"
import "./league-chat-channels.css"
import { leagueChatChannelsFor, type LeagueChatChannelId } from "@/lib/league-chat/leagueChatChannels"
import { seasonWeeklyStandingsPath } from '@/lib/tournament/seasonReportFormat'
import type { ChatListMessage } from "@/components/core-app/comms/ChatMessageList"
import type { RedraftSportTheme } from "@/lib/league-media/redraftIdentity"
import { readRedraftChatEvent, type PinnedMatchupInput } from "@/lib/league-chat/redraftChatEvents"
import { RedraftChatEventCard, RedraftChatPinnedScore } from "./RedraftChatEventCard"
import type { DynastySeasonClock } from "@/lib/league-chat/dynastyChatSkin"
import { useOptionalLanguage } from "@/components/i18n/LanguageProviderClient"
import { DynastySeasonClockLine } from "./DynastyChatParts"
import { useMessages } from "@/components/i18n/useMessages"
import { leagueChatPageMessages } from "@/lib/core-app/messages/leagueChatPage"

/**
 * The league page's chat: League chat · Messages · Chimmy.
 *
 * 🛑 THIS RENDERED AVATARS AND NO TEXT, IN PRODUCTION. Every row went through
 * `components/chat/LeagueMessageRow.tsx`, a test stub — `RichMessageRenderer = () => null`,
 * `QUICK_EMOJIS = []`, `parseLeaguePollPayload = () => null` — whose body was the comment
 * "rest of message rendering omitted for brevity in test context". It was cut out of this
 * file on 2026-04-08 ("update", a3b27fb6b, on the pre-squash history) to make a test render,
 * and reached main inside the 2026-09-18 history squash (5e8a2a45e). The league page's chat
 * tab (`LeagueShell` → `LeagueChatSurface` → here) showed initials and blank space ever since.
 *
 * Now each tab is the component the comms drawer already uses, so the two cannot drift again:
 *   - League chat → `LeagueConversation` (bubbles, your side / their side, GIFs, photos by
 *     button / drop / paste, polls, reactions, reply, copy, edit/delete, pins, search, the
 *     draft room link).
 *   - Messages    → `ThreadPanel`, DMs and Huddles.
 *   - Chimmy      → the existing Chimmy shell.
 */

type Props = {
  leagueId: string
  leagueName?: string
  dynastyBackground?: boolean
  /**
   * "Year N · YYYY" under the league name, dynasty leagues only (`dynastySeasonClock`). Omitted —
   * not guessed — when the league's first season cannot be read.
   */
  dynastyClock?: DynastySeasonClock | null
  isCommissioner?: boolean
  /** Kept for callers; the panel is always open where it is mounted. */
  defaultOpen?: boolean
  onClose?: () => void
  className?: string
  /**
   * Native league handoff §6: the channel strip (#general, #trash-talk, #trades, #waivers, and the
   * gold #chimmy that opens the Chimmy thread). Opt-in so the dock and harnesses are unchanged.
   */
  channels?: boolean
  /** A native Guilly league: the strip adds #graveyard, the chopped managers' room (lib/guillotine/graveyardChat.ts). */
  guillotine?: boolean
  /**
   * A native redraft league's sport theme (lib/league-media/redraftIdentity.ts). Set, the league's
   * events — trades, claims, scores, recaps — draw as event cards and the tab row follows the sport;
   * absent (every other league, the dock, the harnesses) nothing changes. Styling is
   * components/chat/redraft-chat.css, scoped under the workspace's redraft attributes.
   */
  redraftSport?: RedraftSportTheme | null
  /** Redraft only: the viewer's matchup from the rail snapshot the page already loaded, pinned under the header. */
  pinnedMatchup?: PinnedMatchupInput | null
}

type PageMessages = (typeof leagueChatPageMessages)["en"]

/** The hover text for a room in the channel strip. */
const ABOUT = {
  general: "aboutGeneral",
  "trash-talk": "aboutTrash-talk",
  trades: "aboutTrades",
  waivers: "aboutWaivers",
  graveyard: "aboutGraveyard",
} as const satisfies Record<LeagueChatChannelId, keyof PageMessages>

/** Redraft league events (lib/league-chat/redraftChatEvents.ts): authorless notices → cards, Chimmy's → framed bubbles. */
function renderRedraftEvent(m: ChatListMessage) {
  const event = readRedraftChatEvent(m)
  return event && event.presentation === "card" ? <RedraftChatEventCard event={event} createdAt={m.createdAt} /> : null
}
function renderTournamentReport(m: ChatListMessage, words: PageMessages) {
  if (m.messageType !== 'scoring_notice' || typeof m.metadata?.reportId !== 'string' || typeof m.metadata.tournamentId !== 'string' ||
    !Array.isArray(m.metadata.managerHighlights)) return null
  const card = renderRedraftEvent(m)
  if (!card) return null
  const highlights = m.metadata.managerHighlights.slice(0, 3).flatMap(value => {
    if (!value || typeof value !== 'object') return []
    const row = value as { name?: unknown; avatarUrl?: unknown }
    if (typeof row.name !== 'string' || typeof row.avatarUrl !== 'string' ||
      !/^(https:\/\/|\/(?![/\\]))/.test(row.avatarUrl)) return []
    return [{ name: row.name, avatarUrl: row.avatarUrl }]
  })
  const { tournamentId, stage, period } = m.metadata
  const href = typeof stage === 'number' && Number.isInteger(stage) && stage >= 1 && stage <= 3 &&
    typeof period === 'number' && Number.isInteger(period) && period > 0 && period <= 999999
    ? seasonWeeklyStandingsPath(tournamentId, stage, period) : null
  return <div>{card}{href && <Link href={href} className="inline-flex min-h-11 items-center px-3 text-sm underline">{words.weeklyStandings}</Link>}{highlights.length > 0 && <ul className="flex flex-wrap gap-2 px-3 py-1 text-xs" aria-label={words.weeklyLeaders}>
    {highlights.map(({ name, avatarUrl }, index) => <li key={index} className="flex items-center gap-1">
      <img src={avatarUrl} alt="" width={20} height={20} loading="lazy" referrerPolicy="no-referrer" className="h-5 w-5 rounded-full object-cover" />
      {name}
    </li>)}
  </ul>}</div>
}

function redraftEventKind(m: ChatListMessage): string | null {
  const event = readRedraftChatEvent(m)
  return event && event.presentation === "bubble" ? event.kind : null
}

function buildDmChimmyPrompt(ask: ThreadAskChimmy, words: PageMessages): string {
  const lines = ask.recent.map((m) => `${m.name}: ${m.body}`).filter((line) => line.trim().length > 0)
  if (lines.length === 0) {
    return words.dmPrompt
  }
  return [
    words.dmPromptIntro,
    "",
    words.dmPromptRecent,
    ...lines,
    "",
    words.dmPromptAsk,
  ].join("\n")
}

export default function LeagueChatPanel({
  leagueId,
  leagueName = "League",
  dynastyBackground = false,
  dynastyClock = null,
  isCommissioner = false,
  onClose,
  className = "",
  channels = false,
  guillotine = false,
  redraftSport = null,
  pinnedMatchup = null,
}: Props) {
  const { data: session } = useSession()
  const { t, language } = useOptionalLanguage()
  const m = useMessages(leagueChatPageMessages)
  const { enabled: aiAssistantEnabled, loading: aiAvailabilityLoading } = useAIAssistantAvailability()
  const currentUserId = (session?.user as { id?: string } | undefined)?.id ?? null
  const searchParams = useSearchParams()
  const [activeTab, setActiveTab] = useState<ChatTabId>("league")
  const [threadKind, setThreadKind] = useState<"dm" | "group">("dm")
  const [broadcastOpen, setBroadcastOpen] = useState(false)
  const [aiDmContext, setAiDmContext] = useState<AIChatContext | null>(null)
  /*
   * Bumped when a commissioner broadcast goes out, so the league conversation remounts and
   * shows it straight away instead of on the next poll.
   */
  const [conversationEpoch, setConversationEpoch] = useState(0)
  const [channel, setChannel] = useState<LeagueChatChannelId>("general")

  const chatSource = useMemo(() => {
    const value = searchParams?.get("source")?.trim()
    return value || null
  }, [searchParams])
  /* A Survivor tribe channel. Read and posted through the shared thread route, which checks membership. */
  const tribeSource = chatSource?.startsWith("tribe_") ? chatSource : null
  /* Tribe channel icon: the tribe's round emblem mark, read from the Survivor summary (membership-checked). */
  const [tribeIcon, setTribeIcon] = useState<{ name: string; markUrl: string } | null>(null)
  useEffect(() => {
    if (!tribeSource) { setTribeIcon(null); return }
    const tribeId = tribeSource.slice("tribe_".length)
    let cancelled = false
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/survivor/summary`, { cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { tribes?: Array<{ id: string; name: string; markUrl?: string | null; tribeEmoji?: string | null }>; tribeEmojiInNames?: boolean } | null) => {
        const tribe = data?.tribes?.find(t => t.id === tribeId)
        // "Tribe emoji in names" (display only): the header shows the tribe's emoji beside its name.
        const name = tribe ? castawayNameWithTribeEmoji(tribe.name, tribe.tribeEmoji, Boolean(data?.tribeEmojiInNames)) : ""
        if (!cancelled) setTribeIcon(tribe?.markUrl ? { name, markUrl: tribe.markUrl } : null)
      })
      .catch(() => { if (!cancelled) setTribeIcon(null) })
    return () => { cancelled = true }
  }, [leagueId, tribeSource])

  const aiContextFromUrl = useMemo(() => readAIContextFromSearchParams(searchParams ?? undefined), [searchParams])
  const aiContext = useMemo<AIChatContext>(
    () => ({
      ...aiContextFromUrl,
      ...aiDmContext,
      source: aiDmContext?.source ?? aiContextFromUrl.source,
    }),
    [aiContextFromUrl, aiDmContext],
  )
  const chimmyToolContext = useMemo(
    () =>
      buildChimmyToolDisplayContext({
        source: aiContext.source ?? null,
        leagueName: aiContext.leagueName ?? leagueName,
        sport: aiContext.sport ?? null,
      }),
    [aiContext.leagueName, aiContext.source, aiContext.sport, leagueName],
  )

  const askChimmyAboutThread = useCallback((ask: ThreadAskChimmy) => {
    setAiDmContext({
      source: "messages_dm_ai",
      conversationId: ask.threadId,
      privateMode: ask.threadType === "dm",
      prompt: buildDmChimmyPrompt(ask, m),
      strategyMode: "dm_chat_review",
    })
    setActiveTab("ai")
  }, [m])

  const tabs: { id: ChatTabId; label: string; icon: React.ReactNode }[] = [
    { id: "league", label: m.tabLeague, icon: <Hash className="h-3.5 w-3.5" /> },
    { id: "dm", label: m.tabMessages, icon: <User2 className="h-3.5 w-3.5" /> },
    { id: "ai", label: "Chimmy", icon: <Sparkles className="h-3.5 w-3.5" /> },
  ]

  return (
    <section
      className={`flex min-h-0 flex-col rounded-2xl border shadow-xl ${className}`}
      style={
        dynastyBackground
          ? {
              /* Dynasty Era: ink, with the gold glow at the top (Chat.dc.html). */
              borderColor: "var(--dyn-rail,#1C2333)",
              background:
                "radial-gradient(120% 60% at 50% 0%, rgba(212,162,76,0.10), transparent 60%), var(--dyn-ink,#0B0F17)",
            }
          : { borderColor: "var(--border)", background: "var(--panel)" }
      }
      aria-label={m.chat}
      data-testid="league-chat-panel"
      data-dynasty-background={dynastyBackground ? "true" : undefined}
    >
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2.5" style={{ borderColor: "var(--border)" }}>
        <div className="flex min-w-0 items-center gap-2">
          {tribeIcon ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={tribeIcon.markUrl} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-full" data-testid="tribe-chat-channel-icon" />
          ) : dynastyBackground ? null : (
            <MessageCircle className="h-5 w-5 shrink-0" style={{ color: redraftSport ? "var(--rd-accent-text)" : "var(--accent-cyan-strong)" }} />
          )}
          {dynastyBackground && !tribeSource ? (
            <div className="min-w-0" data-testid="dynasty-chat-header">
              <p className="lcc-dyn-title truncate">{leagueName}</p>
              {dynastyClock ? (
                <DynastySeasonClockLine clock={dynastyClock} />
              ) : (
                <p className="text-[11px]" style={{ color: "var(--dyn-faint,#9AA4B2)" }}>
                  {m.subtitle}
                </p>
              )}
            </div>
          ) : (
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold" style={{ color: "var(--text)" }}>
              {leagueName}
            </p>
            <p className="text-[11px]" style={{ color: "var(--muted2)" }}>
              {tribeSource ? m.tribeSubtitle(tribeIcon?.name ?? null) : m.subtitle}
            </p>
          </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/*
            @everyone for commissioners: the multi-league broadcast modal, this league
            pre-selected. The server re-checks commissioner status on send.
          */}
          {isCommissioner && !tribeSource ? (
            <button
              type="button"
              onClick={() => setBroadcastOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold"
              style={{ borderColor: "var(--border)", color: "var(--accent-amber-strong)" }}
              title={m.sendEveryone}
              aria-label={m.sendEveryone}
              data-testid="composer-broadcast-open"
            >
              <Megaphone className="h-4 w-4" />
              <span className="hidden sm:inline">@everyone</span>
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-lg border p-1.5"
              style={{ borderColor: "var(--border)", background: "var(--panel2)", color: "var(--muted)" }}
              aria-label={m.closeChat}
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </header>

      {/* Redraft: the viewer's matchup, pinned. Not in a tribe channel — that is not the league's room. */}
      {redraftSport && !tribeSource ? <RedraftChatPinnedScore matchup={pinnedMatchup} /> : null}

      <div className="flex border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[11px] font-medium transition-colors"
            style={{
              background:
                activeTab === tab.id
                  ? redraftSport
                    ? "var(--rd-accent-soft)"
                    : "color-mix(in srgb, var(--accent-cyan-strong) 12%, transparent)"
                  : "transparent",
              color: activeTab === tab.id ? (redraftSport ? "var(--rd-accent-text)" : "var(--accent-cyan-strong)") : "var(--muted2)",
            }}
          >
            {tab.icon}
            <span className="sr-only sm:not-sr-only">{tab.label}</span>
          </button>
        ))}
      </div>

      {channels && !tribeSource && (activeTab === "league" || activeTab === "ai") ? (
        <nav className="lcc-strip" aria-label={m.channels} data-testid="league-chat-channels">
          {leagueChatChannelsFor({ guillotine }).map((c) => (
            <button
              key={c.id}
              type="button"
              className="lcc-chip"
              aria-pressed={activeTab === "league" && channel === c.id}
              title={m[ABOUT[c.id]]}
              onClick={() => {
                setChannel(c.id)
                setActiveTab("league")
              }}
              data-testid={`league-chat-channel-${c.id}`}
            >
              {dynastyBackground && c.id !== "graveyard" ? (
                t(`dynastyChat.channel.${c.id}`)
              ) : (
                <>
                  <span aria-hidden>#</span> {m[c.id]}
                </>
              )}
            </button>
          ))}
          <button
            type="button"
            className="lcc-chip lcc-chimmy"
            aria-pressed={activeTab === "ai"}
            title={m.aboutChimmy}
            onClick={() => setActiveTab("ai")}
            data-testid="league-chat-channel-chimmy"
          >
            <span aria-hidden>#</span> chimmy
          </button>
        </nav>
      ) : null}
      {channels && guillotine && !tribeSource && activeTab === "league" && channel === "graveyard" ? (
        <p className="px-3 pt-1 text-[12px]" style={{ color: "var(--muted2)" }} data-testid="league-chat-graveyard-note">
          {m.graveyardNote}
        </p>
      ) : null}

      {activeTab === "league" ? (
        <div className="af-cm af-cm-embed" data-mode="embed" data-testid="league-chat-conversation">
          <LeagueConversation
            key={`${leagueId}:${tribeSource ?? ""}:${channels ? channel : ""}:${conversationEpoch}`}
            leagueId={leagueId}
            leagueName={leagueName}
            isCommissioner={isCommissioner}
            viewerId={currentUserId}
            surface="page"
            source={tribeSource}
            channel={channels && !tribeSource ? channel : null}
            renderEvent={message => renderTournamentReport(message, m) ?? (redraftSport && !tribeSource ? renderRedraftEvent(message) : null)}
            eventKindFor={redraftSport && !tribeSource ? redraftEventKind : undefined}
            dynasty={dynastyBackground}
          />
        </div>
      ) : null}

      {activeTab === "dm" ? (
        <div className="af-cm af-cm-embed" data-mode="embed" data-testid="league-chat-messages">
          <div className="af-cm-kindswitch" role="group" aria-label={m.conversations}>
            <button
              type="button"
              className="af-cm-draft-toggle"
              data-on={threadKind === "dm"}
              aria-pressed={threadKind === "dm"}
              onClick={() => setThreadKind("dm")}
            >
              {m.dms}
            </button>
            <button
              type="button"
              className="af-cm-draft-toggle"
              data-on={threadKind === "group"}
              aria-pressed={threadKind === "group"}
              onClick={() => setThreadKind("group")}
            >
              {m.huddles}
            </button>
          </div>
          <ThreadPanel
            key={threadKind}
            kind={threadKind}
            privacy={messagesFor(chatPrivacyMessages, language)[threadKind === "dm" ? "dm" : "huddle"]}
            onAskChimmy={aiAssistantEnabled || aiAvailabilityLoading ? askChimmyAboutThread : undefined}
          />
        </div>
      ) : null}

      {activeTab === "ai" ? (
        <div className="min-h-0 flex-1 p-2">
          {aiAssistantEnabled || aiAvailabilityLoading ? (
            <ChimmyChatShell
              initialPrompt={aiContext.prompt ?? ""}
              clearUrlPromptAfterUse
              leagueName={leagueName}
              leagueId={aiContext.leagueId ?? leagueId}
              insightType={aiContext.insightType}
              teamId={aiContext.teamId ?? null}
              sport={aiContext.sport ?? null}
              season={aiContext.season ?? null}
              week={aiContext.week ?? null}
              conversationId={aiContext.conversationId ?? null}
              privateMode={Boolean(aiContext.privateMode)}
              targetUsername={aiContext.targetUsername ?? null}
              strategyMode={aiContext.strategyMode ?? null}
              source={aiContext.source}
              toolContext={chimmyToolContext}
              compact
              className="h-full min-h-[360px]"
            />
          ) : (
            <div
              data-testid="league-chat-ai-fallback"
              className="min-h-[360px] rounded-xl border p-4"
              style={{ borderColor: "var(--border)", background: "var(--panel2)" }}
            >
              <h3 className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                {m.chimmyOff}
              </h3>
              <p className="mt-2 text-xs" style={{ color: "var(--muted2)" }}>
                {m.chimmyOffBody}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={`/waiver-ai?leagueId=${encodeURIComponent(leagueId)}`}
                  className="rounded-md border px-2 py-1 text-xs"
                  style={{ borderColor: "var(--border)", color: "var(--text)" }}
                >
                  {m.openWaiverPlanner}
                </Link>
                <Link
                  href={`/core/trades?league=${encodeURIComponent(leagueId)}#trade-finder`}
                  className="rounded-md border px-2 py-1 text-xs"
                  style={{ borderColor: "var(--border)", color: "var(--text)" }}
                >
                  {m.openTradeFinder}
                </Link>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {isCommissioner && !tribeSource ? (
        <BroadcastModal
          open={broadcastOpen}
          onClose={() => {
            setBroadcastOpen(false)
            setConversationEpoch((n) => n + 1)
          }}
          defaultLeagueId={leagueId}
        />
      ) : null}
    </section>
  )
}
