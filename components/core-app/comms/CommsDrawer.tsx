'use client'

import ThreadPanel, { type ThreadPanelShowing } from './ThreadPanel'
import { UnreadPlaces } from './UnreadPlaces'
import { useUnreadList } from './useUnreadList'
import { unreadPlaceKey, type UnreadPlace } from '@/lib/chat-core/unreadPlace'
import { availableImportPlatformsPhrase } from '@/lib/league-import/provider-ui-config'
import { LeagueScopePicker } from './LeagueScopePicker'
import { distinctLeagueLabels } from '@/lib/core-app/leagueNameCollision'
import { Bell, Eye, Lock, Maximize2, MessagesSquare, Minimize2, MoreHorizontal, Music, X } from 'lucide-react'
import dynamic from 'next/dynamic'
/*
 * Loaded only when someone opens the Music tab: most chat opens never touch it, and its module
 * graph (MusicKit loader, the music engine's exports) has no business in every chat panel.
 */
const MusicPanel = dynamic(() => import('@/components/app-music/MusicPanel'), { ssr: false })
import { LeagueConversation } from './LeagueConversation'
import { chatPrivacyMessages } from './privacyCopy'
import { useCommsKeyboardInset } from './useCommsKeyboardInset'
import { tabBadgeText, type CommsTabCounts } from './useCommsTabCounts'
import { readCommsUi, writeCommsUi } from './commsUiMemory'
import LeagueActivityFeed from './LeagueActivityFeed'
import { ChimmyPanel, type CommsLeague } from './ChimmyPanel'
import type { ChimmyPlanAllowanceView } from '@/lib/chimmy/planAllowanceView'
import Link from 'next/link'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { messagesFor } from '@/lib/i18n/messages'
import { useMessages } from '@/components/i18n/useMessages'
import { chatWindowMessages } from '@/lib/core-app/messages/chatActivity'
import { coreWidgetsMessages } from '@/lib/core-app/messages/coreWidgets'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { useOverlayContainment } from '../useOverlayContainment'
import '@/components/core-app/af-comms.css'
import type { CoreSurfaceKey } from '@/lib/core-app/coreSurface'

/*
 * The Chimmy tab's panel — and the envelope readers that sat beside it here — moved to
 * ./ChimmyPanel, so the full-page /chimmy/chat renders the same component rather than a copy.
 * Re-exported so every existing importer of these names keeps working.
 */
export { describeChimmyFailure, readAdvice, readToolsUsed } from './ChimmyPanel'
export type { CommsLeague } from './ChimmyPanel'

/**
 * 23a — the communications drawer. 23b — the same drawer, docked on desktop.
 *
 * ⚠ ONE SHELL, MULTIPLE PANELS — NOT SEPARATE SCREENS. The handoff's build note
 * is explicit, and the reason is the product argument for a drawer at all:
 * "never a page you navigate to and lose your place". Five routes would be five
 * navigations. Header, tab bar and scope chip live here once; each tab supplies
 * only its body.
 *
 * ⚠ DOCKED IS A MODE, NOT A SECOND COMPONENT. `mode="docked"` widens to 392px and
 * sits beside page content instead of over it; `mode="overlay"` is 352px and
 * covers. The handoff asked whether these are one responsive component or two
 * layouts — they are one, because every copy contract below has to hold in both,
 * and two files is how one of them quietly stops holding.
 *
 * ⚠ THE COPY CONTRACTS, AND WHERE EACH LIVES. Every one is a trust disclosure,
 * not decoration, and none of them is conditional:
 *
 *   1. A LEAGUE-TAB ANSWER SAYS WHO SEES IT — `chatWindowMessages.onlyYou`, rendered
 *      on every @chimmy answer in the league tab. It used to say "everyone in the
 *      league" while nothing posted it; it now says only the asker sees it.
 *   2. HUDDLE SAYS IT CANNOT SEE ROSTERS — `chatPrivacyMessages.huddle`, rendered on the
 *      panel every time it opens, not once on first visit.
 *   3. DMs SAY THEY ARE ALLFANTASY-ONLY — `chatPrivacyMessages.dm`. We do not read or mirror
 *      Sleeper or ESPN messages, and saying so is the commitment.
 *   4. CHIMMY ALWAYS SHOWS ITS CURRENT SCOPE — the chip in the header. A user must
 *      never have to guess what an answer was grounded in.
 *   5. DISCORD SAYS WHO CONTROLS IT — `DISCORD_PRIVACY`. Only the commissioner
 *      (or a co-commissioner) can connect, disconnect, or re-map the bridge; the
 *      tab shows the league's real invite — stored on the league, pasted by the
 *      commissioner or kept when the channel was made, never minted on a
 *      member's open — rather than pretending the server can be created on
 *      someone's behalf. Discord's own API refuses that past 10 guilds, so the
 *      flow is always "join the one your commissioner made".
 *
 * ⚠ AUTO-SCOPE IS FUNCTIONALLY REAL, NOT ILLUSTRATIVE. 23b's core value prop is
 * that a docked Chimmy follows the page: open it on a league's roster and the
 * scope reads that league, not "Global". `pageLeagueId` is passed from the route
 * and applied on open — see the effect below. The handoff warns specifically
 * against shipping this as copy over a static mock.
 *
 * ⚠ EVERY ROSTER RECOMMENDATION ENDS AT THE SOURCE PLATFORM. "Open Sleeper to set
 * it", never "Set lineup". AllFantasy is read-only and this is a hard product
 * constraint, so the phrasing pattern is centralised in `platformHandoff` (now in
 * ./ChimmyPanel, with the rest of the Chimmy tab) rather than retyped per answer.
 */

/*
 * 'music' (2026-11-15, user's call): the app-wide music controls live here as a tab rather than
 * as a widget of their own. ⚠ The tab owns NO audio — this drawer is remounted on every /core
 * screen change, so the player lives in the root layout (components/app-music/AppMusicDock.tsx)
 * and this tab only drives it. See components/app-music/musicBus.ts.
 */
export type CommsTab = 'league' | 'chimmy' | 'huddle' | 'dms' | 'discord' | 'music'

export type CommsDrawerProps = {
  leagueDraft?: import('@/lib/core-app/commissionerWeeklyPlan').ReviewedLeagueDraft
  /** Keys the saved Chimmy conversations, so one account's chat never loads for another. */
  userId?: string
  mode?: 'overlay' | 'docked'
  open: boolean
  onClose: () => void
  leagues: CommsLeague[]
  /**
   * The league the CURRENT PAGE is about. Drives 23b's auto-scoping. Null on
   * cross-league screens, where Global is the honest scope.
   */
  pageLeagueId: string | null
  /** Tokens per Chimmy message, read from the real pricing matrix. */
  chimmyTokenCost: number | null
  /**
   * The caller's included Chimmy answers today, when their plan includes Chimmy (AF Pro: 100 a day).
   * Null for everyone else — they see the token price. Refreshed from every answer's meta after that.
   */
  chimmyPlanAllowance?: ChimmyPlanAllowanceView | null
  /** Ids+counts the /core home is showing — see lib/core-app/homeSignals.ts. */
  homeSignals?: string | null
  /** Validated server-side and used only to describe the Core workflow in view. */
  pageSurface?: CoreSurfaceKey | null
  initialTab?: CommsTab
  /**
   * Seeds the private Chimmy composer with a question a screen wants asked.
   *
   * ⚠ DELIBERATELY NOT PASSED TO THE LEAGUE TAB. That panel posts its answers
   * to everyone in the league, and putting words a user never typed into a
   * public composer is a different act from putting them in a private one.
   */
  initialDraft?: string | null
  /**
   * The latest explicit open request, numbered so a repeat of the same request still applies.
   * `initialTab` follows only a CHANGE of tab, so asking twice for the tab the user has since
   * left did nothing; `seq` changes every time. `leagueId` rescopes the drawer.
   */
  openRequest?: {
    seq: number
    tab: CommsTab | null
    leagueId: string | null
    dmWith?: string | null
    /** A DM or huddle to open: a tapped message alert (commsEvents `threadId`). */
    threadId?: string | null
  } | null
  /**
   * Put the drawer back on the tab and league this user last had (see commsUiMemory.ts). Only the
   * chat bubble asks for this: a drawer opened on a specific tab must open on THAT tab, not on
   * wherever the user happened to be last.
   */
  rememberPlace?: boolean
  /**
   * Unread per tab, badged on every tab but the open one. Read by the chat bubble (CommsDock, via
   * useCommsTabCounts) rather than here, so the drawer itself makes no request just for opening.
   */
  tabCounts?: CommsTabCounts
  /**
   * Which conversations those counts are, listed under the tabs so nobody has to hunt for them
   * (UnreadPlaces). Read by the chat bubble, like `tabCounts`.
   */
  unreadPlaces?: UnreadPlace[]
  /** Told on every tab switch — the bubble re-reads `tabCounts`, since opening a tab is what clears it. */
  onTabChange?: (tab: CommsTab) => void
}


/* The Huddle and DM disclosures live in ./privacyCopy — the league page shows the same two. */

/*
 * 2026-09-14 (user's call): the fuller notice. The earlier text said only what
 * the BOT can see, which left out the part a member most needs — Discord's own
 * roles decide who can read the channel, and a server's owners and admins can
 * read private channels regardless of anything AllFantasy does.
 */
const DISCORD_PRIVACY =
  "Your league's Discord is your league's space. AllFantasy doesn't read it unless your commissioner turns " +
  'on two-way, and private AllFantasy DMs are never copied there. Discord roles and channel permissions ' +
  'decide who sees each channel; server owners and admins can read every channel.'

const TABS: Array<{ id: CommsTab; label: string; audience: string }> = [
  { id: 'league', label: 'League', audience: 'Everyone in one league' },
  { id: 'chimmy', label: 'Chimmy', audience: 'Just you' },
  { id: 'huddle', label: 'Huddle', audience: 'Only this Huddle’s members' },
  { id: 'dms', label: 'DMs', audience: 'One person' },
  { id: 'discord', label: 'Discord', audience: 'Discord channel members' },
  // Plays on your own device; nothing is shared with anyone.
  { id: 'music', label: 'Music', audience: 'Just you' },
]

const CHAT_TABS = TABS.filter((tab) => tab.id !== 'music')

const NO_PLACES: UnreadPlace[] = []
const NOTHING_SHOWING: ThreadPanelShowing = { threadId: null, listFailed: false }

/**
 * The expanded view's left pane: every league, its unread count, and "All leagues" (the cross-league
 * activity). Labels are the app's one rule for same-named leagues, as in the dropdown it stands in for.
 */
function LeagueList({
  leagues,
  value,
  counts,
  onPick,
}: {
  leagues: CommsLeague[]
  value: string | null
  counts?: Record<string, number>
  onPick: (id: string | null) => void
}) {
  const m = useMessages(chatWindowMessages)
  const labels = useMemo(() => distinctLeagueLabels(leagues), [leagues])
  const row = (id: string | null, label: string, n: number | undefined) => {
    const badge = tabBadgeText(n)
    return (
      <button
        key={id ?? 'all'}
        type="button"
        className="af-cm-leaguerow"
        data-on={value === id || undefined}
        aria-current={value === id ? 'true' : undefined}
        aria-label={badge ? m.unread(label, badge) : label}
        onClick={() => onPick(id)}
      >
        <span className="af-cm-leaguerow-av" aria-hidden="true">
          {id ? initialsOf(label) : <MessagesSquare size={16} />}
        </span>
        <span className="af-cm-leaguerow-name" aria-hidden="true">{label}</span>
        {badge ? <b className="af-cm-tabcount" aria-hidden="true">{badge}</b> : null}
      </button>
    )
  }
  return (
    <nav className="af-cm-leaguelist" aria-label={m.yourLeagues}>
      {row(null, m.allLeagues, undefined)}
      {leagues.map((l) => row(l.id, labels.get(l.id) ?? l.name, counts?.[l.id]))}
    </nav>
  )
}

function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '#'
}

/** A touch that starts here is not a tab swipe: the header, typing, a sideways-scrolling strip, a sheet. */
function swipeBlocked(target: HTMLElement): boolean {
  if (target.closest('.af-cm-head, input, textarea, select, [contenteditable="true"], [data-no-swipe], .af-chat-picker, .af-cm-sheet, .af-cm-viewer')) {
    return true
  }
  for (let el: HTMLElement | null = target; el && !el.classList.contains('af-cm'); el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const overflowX = getComputedStyle(el).overflowX
      if (overflowX === 'auto' || overflowX === 'scroll') return true
    }
  }
  return false
}

// ── League chat panel ──────────────────────────────────────────────────

/*
 * The conversation itself — load, poll, reactions, votes, pins, edit/delete, search, typing,
 * reply and the composer — is `LeagueConversation`, shared with the league page and the draft
 * room. This panel adds only what belongs to the drawer: the league picker, the cross-league
 * activity feed when no league is picked, and the public @chimmy mode.
 */
function LeaguePanel({
  leagueDraft,
  leagues,
  scopeId,
  onScope,
  chimmyTokenCost,
  chimmyPlanAllowance = null,
  userId,
}: {
  leagueDraft?: CommsDrawerProps['leagueDraft']
  leagues: CommsLeague[]
  scopeId: string | null
  onScope: (id: string | null) => void
  chimmyTokenCost: number | null
  chimmyPlanAllowance?: ChimmyPlanAllowanceView | null
  userId?: string
}) {
  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const m = messagesFor(chatWindowMessages, language)
  const [askChimmy, setAskChimmy] = useState(false)
  useEffect(() => { if (leagueDraft) setAskChimmy(false) }, [leagueDraft?.id])

  const scope = useMemo(() => leagues.find((l) => l.id === scopeId) ?? null, [leagues, scopeId])

  if (!scopeId) {
    return (
      <div className="af-cm-panel">
        <div className="af-cm-scope">
          <span className="af-cm-scope-label">{m.league}</span>
          <LeagueScopePicker leagues={leagues} value={scopeId} onChange={onScope} />
          <p className="af-cm-scope-note">
            {t('Choose a league to chat.')}
          </p>
        </div>

        {/*
          With no league picked, the useful thing is what has happened ACROSS
          them. Chat stays per-league (the note above still holds); this is the
          cross-league half the tab was missing, and every row names its own
          league because "somebody dropped a kicker" is unreadable across 60 of
          them.
        */}
        <div className="af-cm-thread">
          <details className="af-cm-disclosure">
            <summary>{t('Recent league activity')}</summary>
            <LeagueActivityFeed onOpenLeague={onScope} />
          </details>
        </div>
      </div>
    )
  }

  /*
   * @chimmy in the league tab answers about THIS league, with no home signals.
   * It was described as public, but no code posts the answer to league chat —
   * the disclosure attached to every answer now says so.
   */
  if (askChimmy) {
    return (
      <div className="af-cm-panel">
        <div className="af-cm-publicbar">
          <b>{m.chimmyIn(scope?.name ?? m.league)}</b>
          <span>{m.onlyYou}</span>
          <button type="button" className="af-cm-linkbtn" onClick={() => setAskChimmy(false)}>
            {m.backToChat}
          </button>
        </div>
        {/*
          ⚠ NO HOME SIGNALS ON THE PUBLIC TAB. Answers here are posted to
          everyone in the league. Grounding one in this user's own home state
          would put their other leagues' problems in front of their rivals.
        */}
        <ChimmyPanel
          leagues={leagues}
          scopeId={scopeId}
          onScope={onScope}
          tokenCost={chimmyTokenCost}
          planAllowance={chimmyPlanAllowance}
          publicMode
          homeSignals={null}
          pageSurface={null}
          userId={userId}
        />
      </div>
    )
  }

  return (
    <LeagueConversation
      reviewedDraft={leagueDraft?.leagueId === scopeId ? leagueDraft : undefined}
      leagueId={scopeId}
      leagueName={scope?.name ?? null}
      isCommissioner={Boolean(scope?.isCommissioner)}
      leagues={leagues}
      viewerId={userId ?? null}
      surface="drawer"
      onAskChimmy={() => setAskChimmy(true)}
      toolbarLead={
        <>
          <LeagueScopePicker leagues={leagues} value={scopeId} onChange={onScope} />
        </>
      }
    />
  )
}

// ── Discord panel ──────────────────────────────────────────────────────

type DiscordStatus = {
  botConfigured: boolean
  /** Head commissioner or co-commissioner — the same rule the setup routes enforce. */
  isCommissioner: boolean
  missingPermissions: string[] | null
  inboundAvailable?: boolean
  /** The league's stored invite; null until the commissioner has set one. Needs no channel. */
  inviteUrl: string | null
  channel: {
    channelName: string | null
    guildName: string | null
    channelUrl: string
    syncEnabled?: boolean
    syncOutbound?: boolean
    syncInbound?: boolean
  } | null
}

/**
 * 32a's `/core/discord` screen is the commissioner's full configuration surface
 * (direction picker, member linking, surface mapping). This tab is deliberately
 * smaller: a member-facing entry point that answers "is there a Discord for this
 * league, and how do I get into it" without leaving the drawer. Commissioners get
 * a link out to the full screen; nobody gets a control this tab cannot back with
 * a real API call — there is no "create a server" button here, because Discord's
 * own API refuses bot-created guilds past a 10-guild cap, so the honest flow is
 * always "join the one your commissioner already made".
 */
function DiscordPanel({
  leagues,
  scopeId,
  onScope,
}: {
  leagues: CommsLeague[]
  scopeId: string | null
  onScope: (id: string | null) => void
}) {
  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const [status, setStatus] = useState<DiscordStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Bumped by Try again, so the same league is read again. */
  const [attempt, setAttempt] = useState(0)

  const scope = useMemo(() => leagues.find((l) => l.id === scopeId) ?? null, [leagues, scopeId])
  /*
   * Something to join or open. An invite alone is enough — a commissioner can paste their server's
   * link without ever adding the bot — so it is checked before "is the bot configured".
   */
  const channel = status?.channel
  const leagueName = scope?.name ?? t('League')
  const heading = channel?.channelName
    ? '#' + channel.channelName
    : status?.inviteUrl || channel ? leagueName : t('No Discord yet for {league}').replace('{league}', leagueName)
  const managementHref = '/core/discord?league=' + encodeURIComponent(scopeId ?? '')
  const outbound = status?.botConfigured && channel?.syncEnabled && channel.syncOutbound
  const inbound = status?.botConfigured && channel?.syncEnabled && channel.syncInbound && status.inboundAvailable
  const sharing = outbound && inbound
    ? 'Messages sync in both directions.'
    : outbound
      ? 'League chat messages can appear in Discord.'
      : inbound
        ? 'Discord messages can appear in league chat.'
        : 'Messages stay on their original platform.'

  useEffect(() => {
    if (!scopeId) {
      setStatus(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/discord/league?leagueId=${encodeURIComponent(scopeId)}`)
      .then((res) => {
        if (!res.ok) throw new Error('discord status read failed')
        return res.json() as Promise<DiscordStatus>
      })
      .then((data) => {
        if (!cancelled) setStatus(data)
      })
      .catch(() => {
        /*
         * E3 (2026-09-25): this used to read "Could not load Discord status (Discord status returned
         * 500)." A status code is ours to log, not the customer's to read.
         */
        if (!cancelled) setError("Couldn't load this league's Discord. Try again.")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [scopeId, attempt])

  return (
    <div className="af-cm-panel">
      <div className="af-cm-scope">
        <LeagueScopePicker leagues={leagues} value={scopeId} onChange={onScope} />
      </div>

      <div className="af-cm-empty af-cm-empty--grow">
        {!scopeId ? (
          <>
            <p className="af-cm-empty-t">{t('Give your league its own Discord')}</p>
            {leagues.length === 0 ? (
              <Link href="/import" className="af-cm-linkbtn af-cm-primary-action">{t('Add a league first')}</Link>
            ) : (
              <p className="af-cm-empty-b">{t('Choose a league to find its Discord.')}</p>
            )}
          </>
        ) : loading || (!status && !error) ? (
          <p className="af-cm-empty-t" role="status">{t('Checking Discord…')}</p>
        ) : error ? (
          <>
            <p className="af-cm-empty-t" role="alert">{t(error)}</p>
            <button type="button" className="af-cm-linkbtn af-cm-primary-action" onClick={() => setAttempt((n) => n + 1)}>
              {t('Try again')}
            </button>
          </>
        ) : (
          <>
            <p className="af-cm-empty-t">{heading}</p>
            {channel?.guildName ? <p className="af-cm-empty-b">{channel.guildName}</p> : null}
            {channel ? (
              <a href={channel.channelUrl} target="_blank" rel="noopener noreferrer" className="af-cm-linkbtn af-cm-primary-action">
                {t('Open channel')}
              </a>
            ) : status?.inviteUrl ? (
              <a href={status.inviteUrl} target="_blank" rel="noopener noreferrer" className="af-cm-linkbtn af-cm-primary-action">
                {t('Join the league Discord')}
              </a>
            ) : status?.isCommissioner ? (
              <Link href={managementHref} className="af-cm-linkbtn af-cm-primary-action">{t('Set up Discord')}</Link>
            ) : null}
            {channel && status?.missingPermissions?.length ? (
              <p className="af-cm-empty-b af-cm-warn">
                {t(status.isCommissioner ? 'Reconnect the bot in Manage Discord.' : 'Ask your commissioner to reconnect Discord.')}
              </p>
            ) : null}
          </>
        )}
      </div>

      <details className="af-cm-disclosure af-cm-discord-details">
        <summary><Lock size={14} aria-hidden /> {t('Discord access and message sharing')}</summary>
        {channel ? <p>{t(sharing)}</p> : null}
        <p>{t(DISCORD_PRIVACY)}</p>
        <div className="af-cm-disclosure-actions">
          {channel && status?.inviteUrl ? (
            <a href={status.inviteUrl} target="_blank" rel="noopener noreferrer" className="af-cm-linkbtn">
              {t('Join the league Discord')}
            </a>
          ) : null}
          {status?.isCommissioner && (channel || status.inviteUrl) ? (
            <Link href={managementHref} className="af-cm-linkbtn">{t('Manage Discord')}</Link>
          ) : null}
        </div>
      </details>
    </div>
  )
}

// ── The drawer ─────────────────────────────────────────────────────────

export function CommsDrawer({
  leagueDraft,
  mode = 'overlay',
  open,
  onClose,
  pageLeagueId,
  chimmyTokenCost,
  chimmyPlanAllowance = null,
  homeSignals = null,
  pageSurface = null,
  initialTab = 'chimmy',
  initialDraft = null,
  openRequest = null,
  rememberPlace = false,
  tabCounts,
  unreadPlaces = NO_PLACES,
  onTabChange,
  userId,
  leagues: pageLeagues,
}: CommsDrawerProps) {
  const { language } = useOptionalLanguage()
  /*
   * A league opened from the unread list that this page did not hand over. The list covers every league
   * you are in; the page's own list can be shorter, and the picker has to be able to name the league
   * it is showing. Nothing is claimed about a league known only by name: no platform, no commissioner.
   */
  const [openedLeagues, setOpenedLeagues] = useState<CommsLeague[]>([])
  const leagues = useMemo(() => {
    const added = openedLeagues.filter((l) => !pageLeagues.some((known) => known.id === l.id))
    return added.length > 0 ? [...pageLeagues, ...added] : pageLeagues
  }, [pageLeagues, openedLeagues])
  const m = messagesFor(coreWidgetsMessages, language)
  const privacy = messagesFor(chatPrivacyMessages, language)
  const [tab, setTab] = useState<CommsTab>(initialTab)
  const toolsRef = useRef<HTMLDetailsElement>(null)
  const [scopeId, setScopeId] = useState<string | null>(pageLeagueId)
  const [dismissedLeagueDraft, setDismissedLeagueDraft] = useState<string | null>(null)
  /*
   * Expanded (2026-11-05, desktop only — the button is hidden under 1024px and the layout falls back
   * there): a wider panel, and the League tab becomes two panes — your leagues with their unread
   * counts on the left, the conversation on the right — the way Discord and Slack use a big screen.
   */
  const [wide, setWide] = useState(false)
  const panelRef = useRef<HTMLElement | null>(null)
  /** The backdrop. A SIBLING of the panel, so it needs an inert exemption — see below. */
  const scrimRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!open) return
    const viewport = window.visualViewport
    const sync = () => {
      panelRef.current?.style.setProperty('--af-comms-vh', `${viewport?.height ?? window.innerHeight}px`)
      panelRef.current?.style.setProperty('--af-comms-top', `${viewport?.offsetTop ?? 0}px`)
    }
    sync()
    viewport?.addEventListener('resize', sync)
    viewport?.addEventListener('scroll', sync)
    return () => { viewport?.removeEventListener('resize', sync); viewport?.removeEventListener('scroll', sync) }
  }, [open])

  /*
   * ⚠ 23b's CORE VALUE PROP, AND IT IS REAL. A docked drawer follows the page:
   * open it on a league's roster and Chimmy is already scoped to that league
   * rather than to "Global". This effect is that behaviour. Once the user picks a
   * different scope by hand, their choice stands until the page itself changes.
   *
   * 🛑 IT USED TO RUN ON EVERY OPEN, WHICH BROKE THE SENTENCE ABOVE. Closing the
   * bubble and opening it again threw a hand-picked league away and put the
   * page's scope (often "All leagues") back (user report, 2026-09-16). It now
   * follows only an actual change of the page's league, compared against the
   * last one it followed.
   *
   * ⚠ IT DOES NOT STAY MOUNTED ACROSS A /core NAVIGATION, as this comment used to say:
   * every screen change mounts a new shell, and a new drawer with it. Where the user was
   * is restored from commsUiMemory.ts below instead.
   */
  const followedPageLeague = useRef(pageLeagueId)
  useEffect(() => {
    if (followedPageLeague.current === pageLeagueId) return
    followedPageLeague.current = pageLeagueId
    setScopeId(pageLeagueId)
  }, [pageLeagueId])

  /*
   * CommsDock keeps this instance mounted and changes `initialTab` when an open
   * request names a tab ("ask Chimmy about this"). Read once in useState, that
   * request was ignored whenever the drawer had already been opened on another
   * tab. It follows the prop when the prop changes — not on every open — so a
   * plain reopen still returns to the tab the user left.
   */
  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  /*
   * Back where you were after a /core navigation — see commsUiMemory.ts for why the drawer does not
   * survive one on its own. Declared AFTER the `initialTab` effect so, on mount, the remembered tab
   * wins over the default. A remembered league comes back only on the same page league: moving to
   * another league's page is the page changing, and the drawer follows the page (above).
   */
  const restoredFor = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!rememberPlace || !userId || restoredFor.current === userId) return
    restoredFor.current = userId
    const saved = readCommsUi(userId)
    if (!saved) return
    if (saved.tab && TABS.some((t) => t.id === saved.tab)) setTab(saved.tab)
    if (
      saved.pageLeagueId === pageLeagueId &&
      saved.scopeId !== undefined &&
      (saved.scopeId === null || leagues.some((l) => l.id === saved.scopeId))
    ) {
      setScopeId(saved.scopeId)
    }
    // Once per signed-in user, on mount — later changes are the user's own and are written below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])
  useEffect(() => {
    if (!rememberPlace || !userId || restoredFor.current !== userId) return
    writeCommsUi(userId, { tab, scopeId, pageLeagueId })
  }, [rememberPlace, userId, tab, scopeId, pageLeagueId])

  /*
   * "Message @someone" (commsEvents.openDirectMessage). Held HERE until the DMs panel says it ran it:
   * that panel mounts only while its tab is shown, so a prop alone would start the conversation again
   * every time the user came back to the tab.
   */
  const [pendingDm, setPendingDm] = useState<string | null>(null)
  /** A conversation a tapped alert asked for; held until a thread panel has opened it (or cannot). */
  const [pendingThread, setPendingThread] = useState<string | null>(null)
  const clearPendingThread = useCallback(() => setPendingThread(null), [])
  /* The alert said "DMs" and the id is a huddle (or the reverse): the other tab opens it. */
  const openPendingThreadIn = useCallback((kind: 'dm' | 'group') => setTab(kind === 'group' ? 'huddle' : 'dms'), [])
  const openRequestSeq = openRequest?.seq ?? 0
  useEffect(() => {
    if (!openRequest) return
    if (openRequest.dmWith) setPendingDm(openRequest.dmWith)
    if (openRequest.threadId) setPendingThread(openRequest.threadId)
    if (openRequest.tab) setTab(openRequest.tab)
    if (openRequest.leagueId && leagues.some((l) => l.id === openRequest.leagueId)) {
      setScopeId(openRequest.leagueId)
    }
    // Keyed on the sequence number alone: each request applies once, when it is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequestSeq])

  /*
   * Opening the Chimmy tab is reading Chimmy's weekly lineup and waiver checks, so they stop counting
   * toward the bubble. Once per visit to the tab; the bubble re-reads its number when the drawer closes.
   */
  useEffect(() => {
    if (!open || tab !== 'chimmy' || !userId) return
    void fetch('/api/chat/unread', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'chimmy' }),
    }).catch(() => {})
  }, [open, tab, userId])

  /*
   * Full-screen overlay hygiene, from the one place that owns it: Escape, the
   * background scroll lock, background inertness, focus in on open and focus
   * back out on close.
   *
   * ⚠ `active` CARRIES THE MODE TEST, NOT JUST `open`. Docked (23b) sits BESIDE
   * page content rather than over it, so it is not modal and must take none of
   * this — trapping focus in a panel the user can see the page around, and
   * locking a page nothing is covering, are both worse than doing nothing.
   *
   * Three behaviours moved out of this file, none of which could stay local:
   *   - Escape was bound on `window` here and on `document` in the player card,
   *     so ONE keypress closed both. The hook's stack answers with the topmost.
   *   - the scroll lock captured `document.body.style.overflow` as though this
   *     drawer were its only owner. Open the player card first and this captured
   *     `'hidden'`, then wrote it back on close — leaving a page locked with no
   *     overlay on it. The hook reference-counts one lock instead.
   *   - focus landed on the panel and was never restored, dropping keyboard
   *     users on <body> at the top of the roster they came from.
   */
  /*
   * 🛑 THE SCRIM MUST BE NAMED, OR THE HOOK INERTS IT AND BACKDROP-CLOSE DIES.
   *
   * `applyInertForTopmost` walks the container's ancestor chain and marks every
   * sibling inert. This drawer renders its scrim as a SIBLING of the panel, so
   * the scrim was in that sweep — measured in Chromium at 1100×900:
   * `scrimHasInertAttr: true`, and a click at (8,8) left the drawer open. Inert
   * removes hit testing, so the scrim's `onClick` never fired.
   *
   * `PlayerCardSheet` escaped this only by accident of markup: its scrim WRAPS
   * the panel, so it is an ancestor, and ancestors are never inerted. The two
   * shapes are not interchangeable, and this one needs the exemption.
   */
  const keepClickable = useMemo(() => [scrimRef], [])

  useOverlayContainment({
    active: open && mode === 'overlay',
    containerRef: panelRef,
    onClose,
    keepClickableRefs: keepClickable,
  })

  /* The composer must stay above the on-screen keyboard — see the hook. */
  useCommsKeyboardInset(panelRef, open)

  /* The bubble owns the tab counts; it needs to know which tab is open to re-read them. */
  useEffect(() => {
    onTabChange?.(tab)
    // Keyed on the tab alone: a new callback identity is not a tab switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  /*
   * ONE underline that slides to the open tab (2026-11-05), instead of each tab drawing its own and
   * the line jumping. Measured, because compact tabs size to their label and badge, so no two are the
   * same width. Re-measured when the row resizes (a badge appears, the panel narrows).
   */
  const tabsRef = useRef<HTMLElement | null>(null)
  const [tabLine, setTabLine] = useState<{ left: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const nav = tabsRef.current
    if (!open || !nav) return
    const measure = () => {
      const on = nav.querySelector<HTMLElement>('[role="tab"][data-on="true"]')
      setTabLine(on ? { left: on.offsetLeft, width: on.offsetWidth } : null)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(nav)
    return () => ro.disconnect()
  }, [open, tab, tabCounts])

  /*
   * Swipe left / right on the panel body to move between tabs — on a phone that is how Discord and
   * Sleeper move between channels. Deliberately narrow so it never steals a gesture: a clearly
   * horizontal flick (70px+, under 40px of drift, under 600ms), not starting in the header, a text box,
   * a horizontally scrollable strip, or anything marked `data-no-swipe` (sheets, pickers).
   */
  const swipeStart = useRef<{ x: number; y: number; t: number } | null>(null)
  const onSwipeStart = (e: ReactTouchEvent) => {
    const target = e.target as HTMLElement | null
    if (e.touches.length !== 1 || !target || swipeBlocked(target)) {
      swipeStart.current = null
      return
    }
    const t = e.touches[0]!
    swipeStart.current = { x: t.clientX, y: t.clientY, t: Date.now() }
  }
  const onSwipeEnd = (e: ReactTouchEvent) => {
    const start = swipeStart.current
    swipeStart.current = null
    const t = e.changedTouches[0]
    if (!start || !t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) < 70 || Math.abs(dy) > 40 || Date.now() - start.t > 600) return
    const at = CHAT_TABS.findIndex((item) => item.id === tab)
    if (at < 0) return
    const next = dx < 0 ? at + 1 : at - 1
    if (next >= 0 && next < CHAT_TABS.length) setTab(CHAT_TABS[next]!.id)
  }

  /* What the DMs or Huddle panel has on screen; it unmounts with its tab, and this goes with it. */
  const [threadShowing, setThreadShowing] = useState(NOTHING_SHOWING)
  const threadKind = tab === 'dms' ? 'dm' : tab === 'huddle' ? 'group' : null
  useEffect(() => { if (!open || !threadKind) setThreadShowing(NOTHING_SHOWING) }, [open, threadKind])
  const unread = useUnreadList({
    open,
    places: unreadPlaces,
    onScreen: tab === 'league' && scopeId
      ? unreadPlaceKey({ kind: 'league', id: scopeId })
      : threadKind && threadShowing.threadId
        ? unreadPlaceKey({ kind: threadKind, id: threadShowing.threadId })
        : null,
    listedKind: threadShowing.listFailed || threadShowing.threadId ? null : threadKind,
  })
  const openUnread = (place: UnreadPlace) => {
    unread.pick(place)
    if (place.kind === 'league') {
      setOpenedLeagues((prev) =>
        leagues.some((l) => l.id === place.id)
          ? prev
          : [...prev, { id: place.id, name: place.name, platform: '', platformLeagueId: null }],
      )
      setScopeId(place.id)
      if (leagueDraft) setDismissedLeagueDraft(leagueDraft.id)
      setTab('league')
    } else if (place.kind === 'chimmy') {
      /* The check opens the lineup or waiver screen it is about, so the panel gets out of its way. */
      if (place.href) onClose()
      else setTab('chimmy')
      return
    } else {
      setPendingThread(place.id)
      setTab(place.kind === 'group' ? 'huddle' : 'dms')
    }
    /* The row that had focus is gone; keep a keyboard reader inside the panel. */
    panelRef.current?.focus({ preventScroll: true })
  }

  if (!open) return null

  const scopeName = leagues.find((l) => l.id === scopeId)?.name ?? null

  return (
    <>
      {mode === 'overlay' ? (
        <button
          type="button"
          ref={scrimRef}
          className="af-cm-scrim"
          aria-label={m.commsDrawerClose}
          onClick={onClose}
        />
      ) : null}

      <aside
        className="af-cm"
        data-mode={mode}
        data-wide={mode === 'overlay' && wide ? 'true' : undefined}
        ref={panelRef}
        tabIndex={-1}
        role={mode === 'overlay' ? 'dialog' : 'complementary'}
        aria-modal={mode === 'overlay' ? true : undefined}
        aria-label={coreUiCopy('Communications', language)}
        onTouchStart={onSwipeStart}
        onTouchEnd={onSwipeEnd}
      >
        {/*
          2026-11-01 redesign (owner: "when I open it, it looks crowded … as simple as Sleeper or
          Discord"). A short title with the audience line under it instead of a row of its own, and
          Notification settings as a bell beside Close instead of a footer on every tab. Both pieces of
          copy are unchanged; only where they sit moved.
        */}
        <header className="af-cm-head">
          <div className="af-cm-headtop">
            {/* 2026-11-12 visual pass: a mark beside the title, so the panel reads as a product and not a form. */}
            <span className="af-cm-brandmark" aria-hidden="true">
              <MessagesSquare size={18} strokeWidth={2.2} />
            </span>
            <span className="af-cm-brand">
              <h2 className="af-cm-title">{coreUiCopy(tab === 'music' ? 'Music' : 'Chat', language)}</h2>
              {/*
                Who can see what you type here. The tabs' whole distinction — so it says so, rather than
                leaving "Just you" floating under the tabs with nothing to say what it answers.
              */}
              <p className="af-cm-audience">
                <Eye size={12} aria-hidden />
                <span>{coreUiCopy('Who sees this:', language)} {coreUiCopy(TABS.find((t) => t.id === tab)!.audience, language)}</span>
              </p>
            </span>
            {/* Contract 4: current scope, always visible. */}
            {(tab === 'league' || tab === 'chimmy' || tab === 'discord') ? (
              <span className="af-cm-scopechip" data-global={scopeId == null}>
                {scopeName ?? m.commsDrawerGlobal}
              </span>
            ) : null}
            {mode === 'overlay' ? (
              <button
                type="button"
                className="af-cm-headbtn af-cm-widebtn"
                onClick={() => setWide((v) => !v)}
                aria-pressed={wide}
                aria-label={coreUiCopy(wide ? 'Shrink chat' : 'Expand chat', language)}
              >
                {wide ? <Minimize2 size={17} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
              </button>
            ) : null}
            <details className="af-cm-head-tools" ref={toolsRef} data-no-swipe>
              <summary className="af-cm-headbtn" aria-label={coreUiCopy('Chat tools', language)}>
                <MoreHorizontal size={18} aria-hidden />
              </summary>
              <div className="af-cm-tool-sheet">
                <button type="button" onClick={() => {
                  toolsRef.current?.removeAttribute('open')
                  setTab('music')
                  toolsRef.current?.querySelector('summary')?.focus()
                }}>
                  <Music size={16} aria-hidden /> {coreUiCopy('Music', language)}
                </button>
                <Link href="/settings?tab=notifications">
                  <Bell size={16} aria-hidden /> {coreUiCopy('Notification settings', language)}
                </Link>
              </div>
            </details>
            <button type="button" className="af-cm-close" onClick={onClose} aria-label={coreUiCopy('Close', language)}>
              <X size={18} aria-hidden />
            </button>
          </div>

          <nav
            ref={tabsRef}
            className="af-cm-tabs"
            data-line={tabLine ? 'true' : undefined}
            role="tablist"
            aria-label={m.commsDrawerChannels}
            onKeyDown={(event) => {
              const current = Math.max(0, CHAT_TABS.findIndex((item) => item.id === tab))
              const next = event.key === 'ArrowRight' ? (current + 1) % CHAT_TABS.length
                : event.key === 'ArrowLeft' ? (current - 1 + CHAT_TABS.length) % CHAT_TABS.length
                : event.key === 'Home' ? 0
                : event.key === 'End' ? CHAT_TABS.length - 1
                : -1
              if (next < 0) return
              event.preventDefault()
              setTab(CHAT_TABS[next].id)
              const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
              buttons[next]?.focus()
            }}
          >
            {CHAT_TABS.map((t, index) => {
              /* Not on the tab you are already reading: that number is what you are looking at. */
              const badge = tab === t.id ? null : tabBadgeText(tabCounts?.[t.id])
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  tabIndex={tab === t.id || (tab === 'music' && index === 0) ? 0 : -1}
                  className="af-cm-tab"
                  data-tab={t.id}
                  data-on={tab === t.id}
                  onClick={() => setTab(t.id)}
                  title={coreUiCopy(t.audience, language)}
                  aria-label={badge ? `${coreUiCopy(t.label, language)}, ${badge} ${coreUiCopy('unread', language)}` : undefined}
                >
                  <span>{coreUiCopy(t.label, language)}</span>
                  {badge ? (
                    <b className="af-cm-tabcount" data-testid={`comms-tab-count-${t.id}`} aria-hidden="true">
                      {badge}
                    </b>
                  ) : null}
                </button>
              )
            })}
            {tabLine ? (
              <span
                className="af-cm-tabline"
                aria-hidden="true"
                style={{ width: tabLine.width, transform: `translateX(${tabLine.left}px)` }}
              />
            ) : null}
          </nav>
        </header>

        {tab === 'music' ? null : (
          <UnreadPlaces
            places={unread.list}
            compact={unread.compact}
            expanded={unread.expanded}
            onExpand={unread.setExpanded}
            onPick={openUnread}
            language={language}
          />
        )}

        {tab === 'league' ? (
          <div className="af-cm-split" data-wide={wide || undefined}>
            {wide ? (
              <LeagueList
                leagues={leagues}
                value={scopeId}
                counts={tabCounts?.byLeague}
                onPick={(id) => { setScopeId(id); if (leagueDraft) setDismissedLeagueDraft(leagueDraft.id) }}
              />
            ) : null}
            <div className="af-cm-split-main">
              <LeaguePanel
                leagueDraft={leagueDraft?.leagueId === scopeId && leagueDraft.id !== dismissedLeagueDraft ? leagueDraft : undefined}
                leagues={leagues}
                scopeId={scopeId}
                onScope={id => { setScopeId(id); if (leagueDraft) setDismissedLeagueDraft(leagueDraft.id) }}
                chimmyTokenCost={chimmyTokenCost}
                chimmyPlanAllowance={chimmyPlanAllowance}
                userId={userId}
              />
            </div>
          </div>
        ) : tab === 'chimmy' ? (
          <ChimmyPanel
            key={userId ?? 'anonymous'}
            leagues={leagues}
            scopeId={scopeId}
            onScope={setScopeId}
            tokenCost={chimmyTokenCost}
            planAllowance={chimmyPlanAllowance}
            publicMode={false}
            homeSignals={homeSignals}
            pageSurface={pageSurface}
            initialDraft={initialDraft}
            initialDraftScopeId={openRequest?.leagueId ?? undefined}
            draftRequestKey={openRequestSeq}
            userId={userId}
          />
        ) : tab === 'huddle' ? (
          /*
           * 🛑 A KEY PER TAB, OR A HUDDLE OPENS UNDER "DMs". Both branches render ThreadPanel in the
           * same slot, so without keys React keeps ONE instance and only swaps its props: open a
           * huddle, tap DMs, and the huddle stayed open beneath the DM privacy note — group chat
           * labelled "One person" (live test 2026-09-25, phone-19). Keyed, each tab starts clean.
           */
          <ThreadPanel
            key="huddle"
            kind="group"
            privacy={privacy.huddle}
            openThreadId={pendingThread}
            onOpenThreadHandled={clearPendingThread}
            onOpenThreadIsOtherKind={openPendingThreadIn}
            onShowing={setThreadShowing}
          />
        ) : tab === 'dms' ? (
          <ThreadPanel
            key="dms"
            kind="dm"
            privacy={privacy.dm}
            startDmWith={pendingDm}
            onStartDmHandled={() => setPendingDm(null)}
            openThreadId={pendingThread}
            onOpenThreadHandled={clearPendingThread}
            onOpenThreadIsOtherKind={openPendingThreadIn}
            onShowing={setThreadShowing}
          />
        ) : tab === 'music' ? (
          <MusicPanel />
        ) : (
          <DiscordPanel key={scopeId ?? 'choose-league'} leagues={leagues} scopeId={scopeId} onScope={setScopeId} />
        )}

        {/* Notification settings moved to the header's bell (2026-11-01); only the fine print is left here. */}
        <footer className="af-cm-foot">
          {/*
            V10: this said "Read-only · AllFantasy never writes to your platform" inside a chat you type
            into. What is true is narrower, and it is the part that matters: we never change your
            league on the platform it lives on.
          */}
          {/* The support inbox (lib/support): a person answers, in /help and by email. A footLINK, not a
              footnote: footnotes are hidden on a phone, and this is the one line that must show there. */}
          <a href="/help" className="af-cm-footlink" data-testid="comms-get-help">{coreUiCopy('Need help? Message us', language)}</a>
          <span className="af-cm-footnote">{messagesFor(chatWindowMessages, language).neverChanges(availableImportPlatformsPhrase())}</span>
        </footer>
      </aside>
    </>
  )
}

export default CommsDrawer
