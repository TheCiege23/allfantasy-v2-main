'use client'

import '@/components/core-app/af-core.css'
import '@/components/league/league-overview.css'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { BarChart3, Bell, ChevronDown, ChevronRight, ClipboardList, HeartPulse, Lock, MessageSquare, Settings2, Sparkles, UserPlus, type LucideIcon } from 'lucide-react'
import type { UserLeague, UserLeagueTeam } from '@/app/dashboard/types'
import { useEntitlements } from '@/hooks/useEntitlements'
import { RedraftCommunicationPanel } from '@/components/redraft/RedraftCommunicationPanel'
import { ManagerReplayInsightsCard } from '@/components/dashboard/ManagerReplayInsightsCard'
import { resolveRedraftIdentity } from '@/lib/league-media/redraftIdentity'
import { buildScoreBug, draftCountdown, type ScoreBug } from '@/lib/league-media/redraftLeagueHome'
import { loadYourWeekWithMatchup } from '@/components/league/native/LeagueYourWeekStrip'
import { RedraftScoreBug } from '@/components/league/native/redraft/RedraftScoreBug'
import '@/components/league/native/redraft-home.css'
import { nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'
import { getLeagueTypeMedia, resolveLeagueConceptIntroKey } from '@/lib/league-media/leagueTypeMedia'

/**
 * This week's score bug on the football Home — the same `matchup-center` load League home's strip
 * uses. Renders nothing until a head-to-head matchup loads.
 */
function RedraftHomeScoreBug({ leagueId, week, sport, onOpen }: { leagueId: string; week: number | null; sport: string; onOpen: () => void }) {
  const [bug, setBug] = useState<ScoreBug | null>(null)
  useEffect(() => {
    let cancelled = false
    loadYourWeekWithMatchup(leagueId, week).then((r) => {
      if (!cancelled) setBug(buildScoreBug(r.matchup))
    })
    return () => {
      cancelled = true
    }
  }, [leagueId, week])
  return bug ? <RedraftScoreBug bug={bug} sport={sport} onOpen={onOpen} /> : null
}

type NflRedraftLeagueHomeDashboardProps = {
  league: UserLeague
  leagueId: string
  teamSlots: UserLeagueTeam[]
  userTeamName?: string | null
  isCommissioner: boolean
  draftDateIso: string | null
  /**
   * True once a `RedraftSeason` row exists for this league (created by
   * `syncCompletedDraftToRedraftSeason` after the draft finalizes) — the
   * source of truth for "has this league actually completed its draft",
   * independent of `league.lifecycleState`/`status`. Genuinely pre-draft
   * leagues have no `RedraftSeason` yet, so this stays false for them.
   */
  hasActiveRedraftSeason: boolean
  onOpenSettings: (initialPanel?: string | null) => void
  onOpenTab: (tabId: string) => void
  /** The league's tab ids. Rows whose tab the league does not have are left out; matchup/roster ids differ by sport. */
  availableTabIds?: readonly string[]
  /** League rules popup + "What changed" card (LeagueRulesHomeHost) on League home. Replaces the members' rules row. */
  rulesSlot?: ReactNode
  /** Dynasty / specialty formats: one row per format tab (Picks, Taxi, Keepers, Chop, Zombie…), after the next-up card. */
  formatRows?: readonly { id: string; label: string }[]
  /** A format's one stakes card (Guillotine's chop line, Big Brother's week), above the rows. */
  formatSlot?: ReactNode
  /**
   * Replaces the built-in next-up card. Dynasty and specialty formats pass their "What's next?" panel: it
   * knows engine turns (HOH, council, chop) and opens the format walkthrough once after create.
   */
  nextSlot?: ReactNode
  /**
   * Synced from another site (Sleeper, Fantrax…). Managers join and set lineups there, so no Invite row and
   * no AllFantasy announcements panel; the caller's "What's next?" says where the league lives.
   */
  imported?: boolean
}

function formatDraftDate(draftDateIso: string | null): string | null {
  if (!draftDateIso) return null
  const parsed = new Date(draftDateIso)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

type Row = {
  id: string
  icon: LucideIcon
  label: string
  /** Short right-hand value, e.g. "1/12" or a lock badge. */
  value?: string
  locked?: boolean
  onClick?: () => void
  href?: string
}

const card = 'rounded-2xl border border-white/[0.08] bg-white/[0.03]'

function RowItem({ row }: { row: Row }) {
  const Icon = row.icon
  const inner = (
    <>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.07] text-white/80">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-white">{row.label}</span>
        {row.locked && row.value ? <span className="block truncate text-xs text-white/50">Included with {row.value}</span> : null}
      </span>
      {row.locked ? (
        <Lock className="h-4 w-4 shrink-0 text-white/45" aria-label="Locked" />
      ) : row.value ? (
        <span className="max-w-[45%] shrink-0 truncate text-sm font-semibold tabular-nums text-white/55">{row.value}</span>
      ) : null}
      <ChevronRight className="h-4 w-4 shrink-0 text-white/35" aria-hidden />
    </>
  )
  const cls = 'flex min-h-14 w-full touch-manipulation items-center gap-3 px-4 text-left transition hover:bg-white/[0.03] active:bg-white/[0.05]'
  const testId = `g32-home-row-${row.id}`
  if (row.href) {
    return (
      <Link href={row.href} className={cls} data-testid={testId}>
        {inner}
      </Link>
    )
  }
  return (
    <button type="button" onClick={row.onClick} className={cls} data-testid={testId}>
      {inner}
    </button>
  )
}

/**
 * THE redraft League home, every sport (owner, 2026-11-28: "simple like Sleeper… I don't like busy and the
 * customers don't like busy"). It used to stack a hero header, four action tiles, a "Suggested
 * checklist", a card explaining where chat is, three Intelligence tiles and an always-open
 * communication panel. Now, top to bottom:
 *   1. one status line (pre-draft or this week) and a small Replay intro link
 *   2. this week's score bug, in season
 *   3. ONE "next up" card: the draft before it, the matchup after
 *   4. a short list of rows, each one tap to where the job is done
 *   5. Announcements, folded behind one row
 * Keep it that way: a tile grid or checklist coming back is the busy screen coming back.
 */
export function NflRedraftLeagueHomeDashboard({
  league,
  leagueId,
  teamSlots,
  userTeamName,
  isCommissioner,
  draftDateIso,
  hasActiveRedraftSeason,
  onOpenSettings,
  onOpenTab,
  availableTabIds,
  rulesSlot,
  formatRows = [],
  formatSlot,
  nextSlot,
  imported = false,
}: NflRedraftLeagueHomeDashboardProps) {
  const entitlements = useEntitlements()
  const hasManagerIntelligence = entitlements.hasPro || entitlements.hasSupreme
  const hasCommissionerIntelligence = entitlements.hasCommissioner || entitlements.hasSupreme
  // `claimedByUserId` is set only when a real manager has claimed the slot; placeholder teams
  // created with the league must not count as joined.
  const joinedTeams = teamSlots.filter((team) => Boolean(team.claimedByUserId)).length
  const teamCount = league.teamCount ?? teamSlots.length
  const draftDate = formatDraftDate(draftDateIso)
  const currentWeek = league.currentWeek ?? null
  const redraft = resolveRedraftIdentity(league)
  // The season row loads after first paint; the league's own phase keeps an in-season league from flashing "Pre-draft".
  const phase = nativeLeaguePhase(league)
  const offseason = phase === 'Offseason'
  const seasonStarted = hasActiveRedraftSeason || phase === 'Regular season' || phase === 'Playoffs' || offseason
  const countdown = !seasonStarted ? draftCountdown(draftDateIso, Date.now()) : null
  /** First of `ids` this league has as a tab (every id counts when the list is not given). */
  const tab = (...ids: string[]): string | null => (availableTabIds ? ids.find((id) => availableTabIds.includes(id)) ?? null : ids[0])
  const matchupTab = tab('matchups', 'matchup', 'fixtures')
  const draftTab = tab('draft')
  const manageTab = tab('commissioner')
  const rosterTab = tab('roster', 'team', 'squad')
  const standingsTab = tab('standings', 'table', 'league')
  const primaryTab = offseason ? standingsTab ?? matchupTab : seasonStarted ? matchupTab : draftTab
  const showSeats = isCommissioner && !imported && !seasonStarted && teamCount > 0 && teamSlots.length === teamCount
  const inviting = showSeats && joinedTeams < teamCount
  const chatTab = tab('league_chat')
  const decideTab = tab('decide', 'ai_coaching')
  const [announcementsOpen, setAnnouncementsOpen] = useState(false)

  const replayIntro = () => {
    window.dispatchEvent(new CustomEvent('af:replay-league-intro', { detail: { leagueId } }))
  }

  // "MLB redraft" for redraft; "NFL · Dynasty", "NBA · Guillotine"… for every other format.
  const formatKey = resolveLeagueConceptIntroKey({
    leagueType: league.leagueType,
    leagueVariant: league.leagueVariant,
    settings: league.settings,
    isDynasty: league.isDynasty,
    guillotineMode: league.guillotineMode,
    bestBallMode: league.bestBallMode,
  })
  const sportLabel =
    formatKey === 'redraft'
      ? `${redraft?.sportLabel ?? String(league.sport ?? 'NFL')} redraft`
      : `${String(league.sport ?? '')} · ${getLeagueTypeMedia(formatKey).label}`
  const status = offseason
    ? `${sportLabel} · Season complete`
    : seasonStarted
      ? `${sportLabel} · ${phase === 'Playoffs' ? 'Playoffs' : currentWeek != null ? `Week ${currentWeek}` : 'In season'}`
      : `${sportLabel} · Pre-draft`

  const rows: (Row | null)[] = []
  if (nextSlot && draftTab && !imported && !seasonStarted && isCommissioner && joinedTeams < teamCount) {
    // The invite lives at the top of the Draft tab.
    rows.push({ id: 'invite', icon: UserPlus, label: 'Invite managers', value: `${joinedTeams}/${teamCount}`, onClick: () => onOpenTab('draft') })
  }
  if (rosterTab) rows.push({ id: 'roster', icon: ClipboardList, label: 'My roster', value: userTeamName ?? undefined, onClick: () => onOpenTab(rosterTab) })
  if (seasonStarted && standingsTab) rows.push({ id: 'standings', icon: BarChart3, label: 'Standings', onClick: () => onOpenTab(standingsTab) })
  if (chatTab) rows.push({ id: 'chat', icon: MessageSquare, label: 'League chat', onClick: () => onOpenTab(chatTab) })
  if (isCommissioner || !rulesSlot) {
    rows.push({ id: 'settings', icon: Settings2, label: isCommissioner ? 'League settings' : 'League rules', onClick: () => onOpenSettings(null) })
  }
  // One Intelligence row instead of three upsell tiles. Locked rows go to the plans page, never nowhere.
  if (isCommissioner) {
    rows.push(
      hasCommissionerIntelligence
        ? { id: 'intelligence', icon: HeartPulse, label: 'League Intelligence', href: `/league/${leagueId}/intelligence` }
        : { id: 'intelligence', icon: HeartPulse, label: 'League Intelligence', value: 'AF Commissioner', locked: true, href: '/pricing' },
    )
  } else {
    rows.push(
      hasManagerIntelligence
        ? decideTab
          ? { id: 'intelligence', icon: Sparkles, label: 'Manager Intelligence', onClick: () => onOpenTab(decideTab) }
          : null
        : { id: 'intelligence', icon: Sparkles, label: 'Manager Intelligence', value: 'AF Pro', locked: true, href: '/pricing' },
    )
  }

  return (
    <div className={`af-core af-league-overview flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5 lg:px-6${redraft ? ' rdh-football-home' : ''}`} data-testid="g32-nfl-redraft-home">
      <div className="mx-auto w-full max-w-2xl space-y-5 pb-8">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/50" data-testid="g32-home-status">{status}</p>
          <button type="button" onClick={replayIntro} className="min-h-11 shrink-0 px-1 text-xs font-semibold text-white/50 hover:text-white" data-testid="g32-replay-intro">
            Replay intro
          </button>
        </div>

        {seasonStarted && !offseason && matchupTab ? (
          <RedraftHomeScoreBug leagueId={leagueId} week={typeof currentWeek === 'number' ? currentWeek : null} sport={String(league.sport)} onOpen={() => onOpenTab(matchupTab)} />
        ) : null}

        {rulesSlot}

        {nextSlot ?? (
          <section className={card + ' league-step'} data-role={isCommissioner ? 'commissioner' : 'manager'} data-testid="g32-home-next">
            <div className="league-step-copy">
              <span className="league-step-role">
                {isCommissioner ? 'Commissioner' : userTeamName || 'My team'}
              </span>
              <h2>{offseason ? 'Season complete' : seasonStarted ? "This week's matchup" : 'Draft'}</h2>
              <p>{offseason ? 'See how everyone finished.' : seasonStarted
                ? isCommissioner ? 'Check scores and review league activity.' : 'Compare your team with your opponent before lineups lock.'
                : draftDate ? (countdown ? draftDate + ' · in ' + countdown.label : draftDate) : 'Draft time has not been set'}</p>
              {showSeats && <div className="league-step-seats">
                <progress value={joinedTeams} max={teamCount} aria-label="Teams claimed" />
                <span>{joinedTeams === teamCount ? 'All teams claimed' : joinedTeams + ' of ' + teamCount + ' teams claimed'}</span>
              </div>}
            </div>
            <div className="league-step-actions">
              {primaryTab && <button type="button" data-testid="g32-home-next-action" onClick={() => onOpenTab(primaryTab)}>
                {offseason && standingsTab ? 'Final standings' : seasonStarted ? 'Open matchup' :
                  inviting ? 'Invite managers' : 'Go to draft'}
              </button>}
              {isCommissioner && !imported ? (
                <button type="button" onClick={() => manageTab ? onOpenTab(manageTab) : onOpenSettings(null)}>
                  {manageTab ? 'Manage league' : 'Open settings'}
                </button>
              ) : rosterTab && (
                <button type="button" onClick={() => onOpenTab(rosterTab)}>View roster</button>
              )}
            </div>
          </section>
        )}

        {formatSlot}

        {formatRows.length ? (
          <nav aria-label="League format" className={`${card} divide-y divide-white/[0.06] overflow-hidden`} data-testid="g32-home-format-rows">
            {formatRows.map((row) => (
              <RowItem key={row.id} row={{ id: `format-${row.id}`, icon: Sparkles, label: row.label, onClick: () => onOpenTab(row.id) }} />
            ))}
          </nav>
        ) : null}

        <nav aria-label="League home" className={`${card} divide-y divide-white/[0.06] overflow-hidden`} data-testid="g32-home-rows">
          {rows.filter((row): row is Row => row != null).map((row) => (
            <RowItem key={row.id} row={row} />
          ))}
        </nav>

        {/* Announcements and notifications: kept, but folded — it was an always-open panel with two inputs. */}
        {imported ? null : <section className={`${card} overflow-hidden`}>
          <button
            type="button"
            onClick={() => setAnnouncementsOpen((v) => !v)}
            aria-expanded={announcementsOpen}
            className="flex min-h-14 w-full touch-manipulation items-center gap-3 px-4 text-left"
            data-testid="g32-home-announcements-toggle"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.07] text-white/80">
              <Bell className="h-4 w-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-white">{isCommissioner ? 'Announcements' : 'League updates'}</span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-white/35 transition ${announcementsOpen ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {announcementsOpen ? (
            <div className="border-t border-white/[0.06] px-2 pb-2">
              <RedraftCommunicationPanel leagueId={leagueId} isCommissioner={isCommissioner} onOpenChat={() => onOpenTab(chatTab ?? 'league_chat')} />
            </div>
          ) : null}
        </section>}

        {/* Renders nothing unless MANAGER_REPLAY_INSIGHTS_DASHBOARD_ENABLED=true. */}
        <ManagerReplayInsightsCard leagueId={leagueId} />
      </div>
    </div>
  )
}
