'use client'

import { useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import { RenewLeagueModal } from '@/components/league-settings/RenewLeagueModal'
import { LeagueSettingsHubView, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { NativeStandingsScreen } from '@/components/league/native/screens/NativeStandingsScreen'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'
import { PirateHome } from '@/components/pirate/PirateHome'
import { PostDraftView } from '@/components/app/draft-room/PostDraftView'
import {
  buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildPirateRuleGroups, buildTypeRuleGroups, buildWaiverGroups,
  resolveHubKind, type HubSettingsPayload,
} from '@/lib/league-settings-hub/hubModel'
import { piratePlayoffStartNote, readPirateRules } from '@/lib/pirate/rules'
import { PirateRulesEditor } from '@/components/league-settings/home/PirateRulesEditor'
import { pirateState } from '@/lib/pirate/demo'
import { MISSED_PICK_NOTE } from '@/lib/pirate/missedSteal'
import '@/components/core-app/af-core.css'

/** Harness only (app/e2e is 404 in production). Real components; every number and name below is sample data. */

type Base = 'redraft' | 'keeper' | 'best_ball'
const baseOf = (state: string): Base => (state === 'redraft' || state === 'best_ball' ? state : 'keeper')
const STORED: Record<Base, { leagueType: string; label: string }> = {
  redraft: { leagueType: 'pirate', label: 'Pirate Redraft' },
  keeper: { leagueType: 'keeper', label: 'Pirate Keeper' },
  best_ball: { leagueType: 'best_ball', label: 'Pirate Best Ball' },
}

// ── Renew: what GET /api/commissioner/leagues/[id]/renew answers for a Pirate League. ──
function renewInfo(base: Base) {
  return {
    currentSeason: 2026, nextSeason: 2027, members: [], orphanMembers: [], renewalCompleted: false,
    draftTeams: ['Black Pearl', 'Sea Wolves', 'Kraken Crew', 'Salty Dogs'].map((displayName, i) => ({ rosterId: `R-${i + 1}`, displayName })),
    defaultDraftOrder: 'standings',
    leagueType: base === 'keeper' ? 'keeper' : 'pirate',
    pirateFormatLabel: STORED[base].label,
    ...(base === 'best_ball' ? { keepBestBallFormat: true } : {}),
  }
}

// ── League Setup: `League.settings` as creation writes it for a Pirate League. ──
function hubData(base: Base): HubViewData {
  const kind = resolveHubKind({ leagueType: STORED[base].leagueType, leagueVariant: 'pirate' })
  const p: HubSettingsPayload = {
    league: { teamCount: 12, tradeDeadlineWeek: 12, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6, ...(base === 'keeper' ? { keeperCount: 3 } : {}) },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {
      conceptSetup: { pirate: { ...readPirateRules({}), baseFormat: base, weeklyCommissionerSummary: false } },
      conceptRules: { extensions: { pirate: { protectionLimit: 4, claimHours: 12 } } },
    },
  }
  return {
    leagueId: 'pirate-audit', kind, leagueName: 'Plunder Bay', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null,
    myTeam: { name: 'Black Pearl', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    pirateRules: buildPirateRuleGroups(p, { keeper: kind === 'keeper' }), pirateVariant: true,
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: { link: null, filled: 12, capacity: 12 }, draftHistory: null, seasons: [], standings: [], highScores: [],
  } as unknown as HubViewData
}

// ── Standings: a finished four-team bracket. The league page's ids (g-*) on the rows, the season's (s-*) in the bracket. ──
const TEAMS = ['Black Pearl', 'Sea Wolves', 'Kraken Crew', 'Salty Dogs', 'Jolly Rogers', 'Dead Reckoning', 'Powder Monkeys', 'Bilge Rats']
const WINS = [11, 10, 9, 8, 6, 5, 4, 3]
const standings = {
  season: 2026, scoredWeeks: 14, viewerRosterId: 'g-2',
  standings: TEAMS.map((teamName, i) => ({ rosterId: `g-${i + 1}`, seasonRosterId: `s-${i + 1}`, teamName, wins: WINS[i], losses: 14 - WINS[i], ties: 0, pointsFor: 1720 - i * 61.4, pointsAgainst: 1490 + i * 22.5, rank: i + 1 })),
}
const game = (matchupId: string, home: number, away: number, homeScore: number, awayScore: number) => ({
  matchupId, homeRosterId: `s-${home}`, awayRosterId: `s-${away}`, homeSeed: home, awaySeed: away, homeScore, awayScore,
  winnerRosterId: `s-${homeScore > awayScore ? home : away}`, status: 'final',
})
const runtime = {
  playoffs: {
    seeds: [1, 2, 3, 4].map((seed) => ({ seed, rosterId: `s-${seed}`, displayName: TEAMS[seed - 1] })),
    eliminatedRosterIds: ['s-5', 's-6', 's-7', 's-8'],
    bracket: {
      generated: true, championRosterId: 's-2',
      rounds: [
        { roundId: 'sf', roundNumber: 1, roundName: 'Semifinals', status: 'complete', matchups: [game('sf1', 1, 4, 131.2, 118.6), game('sf2', 2, 3, 127.9, 120.4)] },
        { roundId: 'f', roundNumber: 2, roundName: 'Championship', status: 'complete', matchups: [game('f1', 1, 2, 119.4, 124.8)] },
      ],
    },
  },
}

// ── Post-draft recap: eight teams, one round. ──
const slotOrder = TEAMS.map((displayName, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName }))
const session = {
  id: 'pirate-audit-draft', leagueId: 'pirate-audit', status: 'completed', draftType: 'snake', rounds: 1, teamCount: TEAMS.length, slotOrder,
  picks: slotOrder.map((slot, i) => ({
    id: `pk${i + 1}`, overall: i + 1, round: 1, slot: slot.slot, rosterId: slot.rosterId, displayName: slot.displayName,
    playerName: `Sample Player ${i + 1}`, position: ['RB', 'WR', 'QB', 'TE'][i % 4], team: 'KC', playerId: `p${i + 1}`, byeWeek: null,
  })),
}
const GRADES = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+']
function recapSections(graded: boolean) {
  return {
    leagueNarrativeRecap: 'Plunder Bay finished a one-round sample draft.',
    strategyRecap: 'Running backs and receivers went first.',
    bestWorstValueExplanation: 'Sample Player 8 was the steal of the round.',
    chimmyDraftDebrief: 'Bilge Rats set the pace with an A build.',
    teamGradeExplanations: graded
      ? [...TEAMS].reverse().map((displayName, i) => ({
          rank: i + 1, rosterId: `r${TEAMS.length - i}`, displayName, grade: GRADES[i], score: 94.2 - i * 4.7,
          explanation: `${displayName} finished ${i + 1}${['st', 'nd', 'rd'][i] ?? 'th'} with grade ${GRADES[i]}.`,
        }))
      : [],
  }
}

// ── Missed steals: the commissioner's list, the manager's line, and the same steal after it is reopened. ──
let reopened = false
function missedDeck(state: string) {
  const deck = pirateState('winner')
  const [open] = deck.claims
  const [mine, rival, other] = deck.rosters.map((roster) => roster.id)
  const missed = { ...open, status: 'passed', selectionDeadlineAt: null as string | null, resolutionNote: MISSED_PICK_NOTE, missedSteal: true }
  const claims = state === 'manager' ? [missed]
    : [{ ...missed, winnerRosterId: other, loserRosterId: rival }, { ...missed, id: 'c0', week: 4, winnerRosterId: rival, loserRosterId: mine }]
  if (reopened || state === 'reopened') claims[0] = { ...claims[0], status: 'awaiting_selection', selectionDeadlineAt: open.selectionDeadlineAt, missedSteal: false }
  return { ...deck, lineupPreviews: {}, claims }
}

// ── Playoff steals: the rules screen before and after the switch, and the Deck while the first round waits. ──
function playoffRules(state: string) {
  const on = state !== 'before'
  return readPirateRules({ pirate: { protectionLimit: 3, keepLastWeekLocks: true, playoffClaims: on,
    ...(on ? { playoffClaimsFrom: { season: 2026, week: state === 'none-left' ? null : 16 } } : {}) } })
}
function playoffDeck(state: string) {
  const deck = pirateState('quiet')
  const open = state === 'deck-open'
  return { ...deck, rules: playoffRules(state), season: { season: 2026, playoffStartWeek: 15 }, week: open ? 16 : 15,
    lockAt: open ? deck.lockAt : new Date(Date.now() - 2 * 3_600_000).toISOString(),
    canEditProtections: open, protectionsEnabled: open, protections: [], claims: [] }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Answer the part's own API reads from the sample data; every other same-origin API call is a 404. */
function installFetch(part: string, state: string) {
  if (typeof window === 'undefined') return
  const w = window as Window & { __pirateAuditFetch?: boolean }
  if (w.__pirateAuditFetch) return
  w.__pirateAuditFetch = true
  const real = window.fetch.bind(window)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return real(input, init)
    const path = url.pathname
    if (part === 'renew' && path.endsWith('/renew')) {
      return (init?.method ?? 'GET') === 'GET'
        ? json(renewInfo(baseOf(state)))
        : json({ ok: true, nextSeason: 2027, orphanCount: 0, dispersalDraftEligible: false, listedInFinder: false, draft: null })
    }
    if (part === 'standings') {
      if (path.endsWith('/scoring/standings')) return json(standings)
      if (path.endsWith('/playoff-runtime')) return json(runtime)
      if (path.endsWith('/scoring/playoff-seeds')) return json({ seeds: [] })
    }
    if (part === 'crown' && path.endsWith('/pirate')) {
      if (url.searchParams.get('view') === 'week') {
        return json({ action: null, champion: { season: 2026, championName: 'Sea Wolves' }, previousChampion: { season: 2025, championName: 'Black Pearl' } })
      }
      const s = pirateState('quiet')
      return json(url.searchParams.get('view') === 'rules' ? { rules: s.rules } : s)
    }
    if (part === 'missed') {
      if (path.endsWith('/commissioner')) {
        reopened = true
        return json({ message: 'Steal reopened. We’re letting both managers know.' })
      }
      if (path.endsWith('/pirate')) return json(missedDeck(state))
    }
    if (part === 'playoffs' && path.endsWith('/pirate')) {
      if (state.startsWith('deck')) return json(url.searchParams.get('view') === 'week' ? { action: null } : playoffDeck(state))
      const rules = playoffRules((init?.method ?? 'GET') === 'GET' ? state : 'saved')
      return json({ rules, playoffStealsNote: piratePlayoffStartNote(rules, 2026) })
    }
    if (part === 'grades' && path.endsWith('/draft/recap')) {
      if (state === 'loading') return new Promise<Response>(() => undefined)
      if (state === 'failed') return json({ error: 'The recap could not be built.' }, 500)
      return json({ sections: recapSections(state !== 'none') })
    }
    return json({ error: 'Not part of this preview.' }, 404)
  }) as typeof window.fetch
}

const noop = () => {}
const TABS = [
  { id: 'native_home', label: 'League home' }, { id: 'matchups', label: 'Matchups' }, { id: 'pirate', label: 'Pirate Deck' }, { id: 'roster', label: 'My Team' },
  { id: 'waivers', label: 'Waivers' }, { id: 'trades', label: 'Trades' }, { id: 'standings', label: 'Standings' }, { id: 'league_chat', label: 'League Chat' },
]

export default function PirateAuditPreviewClient({ part, state }: { part: string; state: string }) {
  useState(() => installFetch(part, state))
  const base = baseOf(state)
  const league = {
    id: 'pirate-audit', name: 'Plunder Bay', sport: 'NFL', season: 2026, currentWeek: 17, teamCount: 8, platform: 'manual',
    leagueType: 'pirate', leagueVariant: 'pirate', format: 'pirate', settings: { playoff_team_count: 4 },
  } as unknown as UserLeague

  const body =
    part === 'renew' ? <RenewLeagueModal leagueId="pirate-audit" isOpen onClose={noop} />
    : part === 'rules' ? (
        <LeagueSettingsHubView
          data={hubData(base)}
          initialTab="setup"
          cb={{
            onToggleSetting: noop, onSaveTeamName: async () => null, onSaveNote: async () => null, onToggleNotification: noop,
            onToggleLeagueNotifications: noop, onToggleCoCommissioner: noop, onInviteCoOwner: async () => null, onOpenEditor: noop, onCopy: noop,
          }}
        />
      )
    : part === 'standings' ? (
        <NativeLeagueWorkspace native league={league} leagues={[league]} tabs={TABS} activeTab="standings" isCommissioner={false} onSelectTab={noop} onOpenSettings={noop}
          seasonFacts={{ totalWeeks: 17, playoffStartWeek: 15, draftComplete: true }} leftPanel={null} rightPanel={null}>
          <NativeStandingsScreen league={league} isCommissioner={false} onSelectTab={noop} />
        </NativeLeagueWorkspace>
      )
    : part === 'crown' ? <PirateActionLauncher leagueId="pirate-audit" primary="steal" live home onSelectTab={noop} />
    : part === 'missed' ? <PirateHome leagueId="pirate-audit" isCommissioner={state !== 'manager'} />
    : part === 'playoffs' ? (state.startsWith('deck')
        ? <PirateHome leagueId="pirate-audit" isCommissioner={state !== 'deck-manager'} />
        : <PirateRulesEditor leagueId="pirate-audit" />)
    : part === 'grades' ? (
        <div className="af-draft-dark">
          <PostDraftView leagueId="pirate-audit" leagueName="Plunder Bay" sport="NFL" session={session as never} currentUserRosterId="r1" slotOrder={slotOrder as never} />
        </div>
      )
    : <p>Unknown part. See app/e2e/pirate-audit/page.tsx for the list.</p>

  return (
    <div className="af-pirate-audit-preview" data-testid="pirate-audit-preview" data-part={part} style={{ minHeight: '100vh', fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif' }}>
      {/* The page follows the app's mode, as /league does, so a light-mode problem shows up here too. */}
      <style>{'.af-pirate-audit-preview{background:#050814;color:#e6edf7}html[data-mode="light"] .af-pirate-audit-preview{background:var(--bg,#f7f8fb);color:#0f172a}'}</style>
      {part === 'standings' ? body : <div style={{ maxWidth: 1180, margin: '0 auto', padding: '14px 12px 48px' }}>{body}</div>}
    </div>
  )
}
