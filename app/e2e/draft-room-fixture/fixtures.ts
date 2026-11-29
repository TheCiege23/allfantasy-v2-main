/**
 * SAMPLE data for /e2e/draft-room-fixture. Every team, manager and player here is invented; none is a
 * real person or a real league. Shapes follow the room's own API contract (the same responses
 * e2e/helpers/draftRoomUsability.ts stubs per test), so the REAL room renders with no database.
 */
import { isRoundReversed } from '@/lib/draft-order/pickOrder'
import type { DraftPickSnapshot, DraftSessionSnapshot, SlotOrderEntry } from '@/lib/live-draft-engine/types'

export const FIXTURE_LEAGUE_ID = 'e2e-fixture-draft'
const TEAMS = 10
const ROUNDS = 15
const MADE = 13 // picks already on the board; pick 14 (2.04, slot 7 in the snake) is the viewer's, on the clock
const VIEWER_ROSTER = 'fx-roster-7'

const MANAGERS = ['Mesa', 'Harbor', 'Juniper', 'Willow', 'Basalt', 'Cobalt', 'You', 'Quarry', 'Tundra', 'Saffron']

export const FIXTURE_SLOT_ORDER: SlotOrderEntry[] = MANAGERS.map((displayName, i) => ({
  slot: i + 1,
  rosterId: `fx-roster-${i + 1}`,
  displayName,
}))

/** Invented players, ADP order. */
const PLAYERS: Array<[string, string, string]> = [
  ['Atlas Runner', 'RB', 'NYJ'], ['Blaze Catcher', 'WR', 'DAL'], ['Core Signal', 'QB', 'KC'],
  ['Dune Sprinter', 'RB', 'ATL'], ['Ember Route', 'WR', 'MIN'], ['Flint Hands', 'WR', 'CIN'],
  ['Granite Back', 'RB', 'DET'], ['Harbor Deep', 'WR', 'MIA'], ['Iron Tight', 'TE', 'KC'],
  ['Jet Slot', 'WR', 'LAR'], ['Kestrel Arm', 'QB', 'BUF'], ['Lumen Cut', 'RB', 'SF'],
  ['Mason Seam', 'TE', 'BAL'], ['Nova Burst', 'RB', 'GB'], ['Orbit Fade', 'WR', 'PHI'],
  ['Pike Option', 'QB', 'PHI'], ['Quill Stretch', 'WR', 'HOU'], ['Ridge Power', 'RB', 'LV'],
  ['Slate Comeback', 'WR', 'SEA'], ['Thorn Wheel', 'TE', 'LAC'], ['Umber Dive', 'RB', 'NO'],
  ['Vale Post', 'WR', 'TB'], ['Wren Screen', 'RB', 'IND'], ['Xeno Fly', 'WR', 'ARI'],
  ['Yarrow Boot', 'QB', 'CHI'], ['Zephyr Leg', 'K', 'BAL'], ['Aspen Wall', 'DST', 'CLE'],
  ['Birch Flat', 'RB', 'JAX'], ['Cedar Curl', 'WR', 'NE'], ['Delta Edge', 'TE', 'SEA'],
]

/**
 * Invented baseball players, ADP order (owner, 2026-11-28: "switch the demo draft room to an MLB sample"). Real MLB
 * positions and club codes; the names are made up, as the football list's are.
 */
const PLAYERS_MLB: Array<[string, string, string]> = [
  ['Atlas Moonshot', 'OF', 'NYY'], ['Blaze Heater', 'SP', 'PIT'], ['Core Slugger', '1B', 'LAD'],
  ['Dune Stealer', 'SS', 'KC'], ['Ember Cutter', 'SP', 'PHI'], ['Flint Gapper', 'OF', 'SEA'],
  ['Granite Backstop', 'C', 'ATL'], ['Harbor Hook', 'SP', 'DET'], ['Iron Glove', '3B', 'CLE'],
  ['Jet Leadoff', 'OF', 'BAL'], ['Kestrel Closer', 'RP', 'SD'], ['Lumen Turner', '2B', 'HOU'],
  ['Mason Sinker', 'SP', 'TB'], ['Nova Launch', 'OF', 'ATL'], ['Orbit Slider', 'SP', 'NYM'],
  ['Pike Pivot', 'SS', 'TEX'], ['Quill Splitter', 'RP', 'MIL'], ['Ridge Mash', '1B', 'CHC'],
  ['Slate Bunt', '2B', 'MIA'], ['Thorn Framer', 'C', 'TOR'], ['Umber Knuckle', 'SP', 'BOS'],
  ['Vale Rally', '3B', 'ARI'], ['Wren Wheels', 'OF', 'CIN'], ['Xeno Setup', 'RP', 'MIN'],
  ['Yarrow Sweep', 'SP', 'SF'], ['Zephyr Pinch', 'OF', 'STL'], ['Aspen Corner', '3B', 'NYY'],
  ['Birch Changeup', 'SP', 'LAA'], ['Cedar Dinger', 'OF', 'OAK'], ['Delta Saver', 'RP', 'WSH'],
]

/** Baseball team names for the MLB sample, in seat order; seat 7 is the viewer's. */
const MLB_TEAM_NAMES = ['Diamond Kings', 'Bat Flips', 'Sluggers', 'Bullpen Mafia', 'Walk-Off Crew', 'Rally Caps', 'Your Team', 'Dinger Dynasty', 'Curveball Club', 'Grand Slammers']

/** Seats by name: the football sample names managers, the baseball sample names teams (the viewer is "You"). */
export function slotOrderFor(sport: 'NFL' | 'MLB' = 'NFL'): SlotOrderEntry[] {
  if (sport !== 'MLB') return FIXTURE_SLOT_ORDER
  return FIXTURE_SLOT_ORDER.map((e) => ({ ...e, displayName: e.rosterId === VIEWER_ROSTER ? 'You' : MLB_TEAM_NAMES[e.slot - 1] }))
}

/** The sport the sample draft is in: football by default (/e2e/draft-room-fixture), baseball for the demo. */
function playersFor(sport: 'NFL' | 'MLB' = 'NFL') {
  return sport === 'MLB' ? PLAYERS_MLB : PLAYERS
}

function slotFor(overall: number, linear = false, reversalRound: number | null = null): { round: number; slot: number; pickLabel: string } {
  const round = Math.ceil(overall / TEAMS)
  const inRound = ((overall - 1) % TEAMS) + 1
  // The app's one pick-order rule (lib/draft-order/pickOrder.ts): linear runs 1 → N; snake reverses, and a reversal
  // round repeats the round before's direction.
  const slot = isRoundReversed(round, { snake: !linear, reversalRound }) ? TEAMS - inRound + 1 : inRound
  return { round, slot, pickLabel: `${round}.${String(inRound).padStart(2, '0')}` }
}

export function fixturePoolEntries(sport: 'NFL' | 'MLB' = 'NFL') {
  return playersFor(sport).slice(MADE).map(([name, position, team], i) => ({
    playerId: `fx-p-${MADE + i + 1}`,
    name,
    position,
    team,
    adp: MADE + i + 1 + 0.4,
  }))
}

/**
 * `longClock`: a 4-hour pick clock with 3h05m left, so the room shows the long-clock extras (the
 * wall-clock "due" time beside the countdown, the planner cards). Open `?clock=long` to get it.
 */
/** `auction`: the same league as a redraft AUCTION, mid-bid on a nominated player (open `?draft=auction`). */
/** `mode`: how the draft runs — live (default), offline (the commissioner enters picks) or auto. Open `?mode=offline`. */
export type FixtureOptions = { longClock?: boolean; auction?: boolean; linear?: boolean; reversalRound?: number | null; sport?: 'NFL' | 'MLB'; mode?: 'live' | 'offline' | 'auto' }

export function buildFixtureSnapshot(nowMs: number, opts: FixtureOptions = {}): DraftSessionSnapshot {
  const timerSeconds = opts.longClock ? 4 * 3600 : 90
  const remainingSeconds = opts.longClock ? 3 * 3600 + 5 * 60 : 55
  const iso = new Date(nowMs).toISOString()
  const PICKED = playersFor(opts.sport)
  const ORDER = slotOrderFor(opts.sport)
  const picks: DraftPickSnapshot[] = PICKED.slice(0, MADE).map(([playerName, position, team], i) => {
    const overall = i + 1
    const s = slotFor(overall, opts.linear, opts.reversalRound ?? null)
    const owner = ORDER[s.slot - 1]
    return {
      id: `fx-pick-${overall}`,
      overall,
      round: s.round,
      slot: s.slot,
      rosterId: owner.rosterId,
      displayName: owner.displayName,
      playerName,
      position,
      team,
      byeWeek: opts.sport === 'MLB' ? null : 5 + (i % 9),
      playerId: `fx-p-${overall}`,
      tradedPickMeta: null,
      source: owner.rosterId === VIEWER_ROSTER ? 'user' : 'auto',
      pickLabel: s.pickLabel,
      createdAt: new Date(nowMs - (MADE - i) * 60_000).toISOString(),
    }
  })
  const next = slotFor(MADE + 1, opts.linear, opts.reversalRound ?? null)
  const onClock = ORDER[next.slot - 1]
  const endAt = new Date(nowMs + remainingSeconds * 1000).toISOString()
  return {
    id: 'fx-session-1',
    leagueId: FIXTURE_LEAGUE_ID,
    status: 'in_progress',
    draftType: opts.linear ? 'linear' : 'snake',
    rounds: ROUNDS,
    teamCount: TEAMS,
    thirdRoundReversal: opts.reversalRound != null,
    reversalRound: opts.reversalRound ?? null,
    onClockTradeTimerBehavior: 'inherit_remaining',
    inDraftPlayerTradesEnabled: false,
    customRankingsEnabled: false,
    timerSeconds,
    timerEndAt: endAt,
    pausedRemainingSeconds: null,
    slotOrder: ORDER,
    tradedPicks: [],
    version: 1,
    picks,
    currentPick: {
      overall: MADE + 1,
      round: next.round,
      slot: next.slot,
      rosterId: onClock.rosterId,
      displayName: onClock.displayName,
      pickLabel: next.pickLabel,
    },
    timer: { status: 'running', remainingSeconds, timerEndAt: endAt },
    updatedAt: iso,
    currentUserRosterId: VIEWER_ROSTER,
    orphanRosterIds: [],
    aiManagerEnabled: false,
    orphanDrafterMode: 'cpu',
    ...(opts.auction ? auctionFields(picks, nowMs, PICKED, ORDER) : {}),
  }
}

/** A $200 auction: every made pick carries a price, a player is on the block and the viewer is not high bidder. */
function auctionFields(picks: DraftPickSnapshot[], nowMs: number, PLAYERS: Array<[string, string, string]>, ORDER: SlotOrderEntry[]): Partial<DraftSessionSnapshot> {
  const budgets: Record<string, number> = {}
  for (const s of ORDER) budgets[s.rosterId] = 200
  picks.forEach((p, i) => {
    p.amount = Math.max(1, 62 - i * 4)
    budgets[p.rosterId] -= p.amount
  })
  const high = ORDER.find((s) => s.rosterId !== VIEWER_ROSTER)!
  const state = {
    nominationOrderIndex: MADE % TEAMS,
    currentNomination: { playerName: PLAYERS[MADE][0], position: PLAYERS[MADE][1], team: PLAYERS[MADE][2], playerId: `fx-p-${MADE + 1}` },
    currentBid: 18,
    currentBidderRosterId: high.rosterId,
    bidTimerEndAt: new Date(nowMs + 12_000).toISOString(),
    minNextBid: 19,
  }
  // As the engine does: in an auction the "on the clock" manager is whoever nominates.
  const nominator = ORDER[state.nominationOrderIndex]
  const overall = picks.length + 1
  return {
    draftType: 'auction',
    currentPick: { overall, round: Math.ceil(overall / TEAMS), slot: nominator.slot, rosterId: nominator.rosterId, displayName: nominator.displayName, pickLabel: `${Math.ceil(overall / TEAMS)}.${String(((overall - 1) % TEAMS) + 1).padStart(2, '0')}` },
    auction: { draftType: 'auction', budgetPerTeam: 200, budgets, auctionState: state, minBidIncrement: 1, nominationOrder: ORDER },
  }
}

/** Response bodies keyed by the path suffix after `/api/leagues/<id>/`, plus a few global paths. */
export function fixtureApiResponses(nowMs: number, opts: FixtureOptions = {}) {
  const snapshot = buildFixtureSnapshot(nowMs, opts)
  const sport = opts.sport ?? 'NFL'
  const pool = fixturePoolEntries(sport)
  return {
    snapshot,
    league: {
      'draft/session': { leagueId: FIXTURE_LEAGUE_ID, session: snapshot },
      // Presence: the viewer and four other managers have the room open (lib/draft-room/draftPresence.ts).
      'draft/live-sync': {
        leagueId: FIXTURE_LEAGUE_ID,
        updated: false,
        updatedAt: snapshot.updatedAt,
        session: snapshot,
        presence: { onlineRosterIds: [VIEWER_ROSTER, ...FIXTURE_SLOT_ORDER.filter((s) => s.rosterId !== VIEWER_ROSTER).slice(0, 4).map((s) => s.rosterId)] },
      },
      'draft/events': { leagueId: FIXTURE_LEAGUE_ID, updated: false, updatedAt: snapshot.updatedAt, session: snapshot },
      'draft/pool': { entries: pool, sport, count: pool.length },
      'draft/queue': {
        leagueId: FIXTURE_LEAGUE_ID,
        queue: pool.slice(0, 3).map((p) => ({ playerName: p.name, position: p.position, team: p.team, playerId: p.playerId })),
      },
      'draft/chat': {
        messages: [{ id: 'fx-m1', from: 'Mesa', text: 'Good luck everyone.', at: snapshot.updatedAt }],
        syncActive: true,
      },
      'draft/settings': {
        config: { queue_size_limit: 50, autopick_behavior: 'skip' },
        draftUISettings: {
          draftOrderRandomizationEnabled: false,
          pickTradeEnabled: false,
          tradedPickColorModeEnabled: true,
          tradedPickOwnerNameRedEnabled: true,
          aiAdpEnabled: false,
          aiQueueReorderEnabled: false,
          orphanTeamAiManagerEnabled: false,
          orphanDrafterMode: 'cpu',
          liveDraftChatSyncEnabled: true,
          autoPickEnabled: false,
          timerMode: 'per_pick',
          executionMode: opts.mode ?? 'live',
          slowDraftPauseWindow: null,
          commissionerForceAutoPickEnabled: false,
          commissionerPauseControlsEnabled: true,
        },
        idpRosterSummary: null,
        orphanStatus: { orphanRosterIds: [], recentActions: [] },
      },
      'roster-config': sport === 'MLB'
        ? {
            starterSlots: { C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: 3, UTIL: 1, SP: 2, RP: 2 },
            benchSlots: 2,
            taxiSlots: 0,
            devySlots: 0,
            orderedSlotLabels: ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'UTIL', 'SP', 'SP', 'RP', 'RP', 'BN', 'BN'],
          }
        : {
            starterSlots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DST: 1 },
            benchSlots: 6,
            taxiSlots: 0,
            devySlots: 0,
            orderedSlotLabels: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DST', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN'],
          },
      privacy: { inviteLink: null, inviteCode: null },
      'claim-roster': { alreadyClaimed: true, rosters: [] },
      'draft/trade-proposals': { proposals: [] },
      'draft/assistant-context': {
        sport,
        headlines: [],
        injuries: [],
        sportsFeed: { available: false, updatedAt: null, sourceKeys: [], digest: null },
      },
    } as Record<string, unknown>,
    global: {
      '/api/auth/session': {},
      '/api/league/settings': {
        league: {
          teams: FIXTURE_SLOT_ORDER.map((e) => ({
            id: e.rosterId,
            rosterId: e.rosterId,
            teamName: sport === 'MLB' ? MLB_TEAM_NAMES[e.slot - 1] : `${e.displayName} FC`,
            ownerName: e.displayName,
            displayName: e.displayName,
          })),
        },
      },
      '/api/league/ai-opponents/summary': { aiManagedDraftRosterIds: [], assignments: [] },
      '/api/subscription/entitlements': {},
      '/api/tokens/balance': { balance: 0, updatedAt: snapshot.updatedAt },
      '/api/music/artists': { artists: [] },
      '/api/draft/live-brain': { ok: true, insights: [] },
      '/api/ai/draft/recommend': { ok: true, recommendation: null },
    } as Record<string, unknown>,
  }
}
