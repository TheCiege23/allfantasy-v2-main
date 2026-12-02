/**
 * The redraft demo's sample league (owner, 2026-11-28: "add the new redraft screens to the demo"). Every name here is
 * SAMPLE data: invented teams and managers; the players are real MLB names used as examples, as the marketing page
 * does. Nothing here is read from or written to the database.
 *
 * Responses are keyed by a fragment of the request URL; the longest matching key wins (`demoResponseFor`).
 */
export const DEMO_REDRAFT_LEAGUE_ID = 'demo-redraft-mlb'
export const DEMO_WRITE_MESSAGE = 'This is a demo league. Create a league to make changes like this one.'

const now = Date.now()
const iso = (msAgo: number) => new Date(now - msAgo).toISOString()

export const DEMO_TEAMS = [
  'Diamond Kings', 'Bat Flips', 'Sluggers', 'Bullpen Mafia', 'Walk-Off Crew', 'Rally Caps',
  'Dinger Dynasty', 'Curveball Club', 'Grand Slammers', 'Bleacher Creatures', 'Sunday Sweepers', 'Your Team',
].map((teamName, i) => ({ id: `demo-t${i + 1}`, rosterId: `demo-r${i + 1}`, teamName, ownerName: i === 11 ? 'you' : `manager${i + 1}` }))
const YOU = DEMO_TEAMS[11]

/** Before the draft (the Draft day screen) and in season (League, Players, Trades, News, Dues). */
export function demoLeague(phase: 'predraft' | 'season') {
  return {
    id: DEMO_REDRAFT_LEAGUE_ID, name: 'Demo Redraft League', sport: 'MLB', season: 2027, teamCount: 12, platform: 'manual',
    format: 'redraft', leagueType: 'redraft', isDynasty: false,
    lifecycleState: phase === 'predraft' ? 'setup' : 'in_season', currentWeek: phase === 'predraft' ? null : 9,
    tradeDeadlineWeek: 18, settings: { playoff_teams: 6, playoff_start_week: 22 },
  }
}

export function demoDraftHomeProps() {
  return {
    leagueId: DEMO_REDRAFT_LEAGUE_ID, leagueName: 'Demo Redraft League', sport: 'MLB', teamCount: 12,
    teams: DEMO_TEAMS.map((t, i) => ({
      id: t.id, teamName: i < 8 ? t.teamName : `Team ${i + 1}`, ownerName: i < 8 ? t.ownerName : '', avatarUrl: null, draftPosition: i + 1, filled: i < 8,
    })),
    draftTypeLabel: 'Snake', rounds: 24, timerSeconds: 90, draftDateIso: null, scoringLabel: 'Points',
    inviteUrl: 'https://allfantasy.ai/join?code=DEMO', isCommissioner: false,
  }
}

const rule = (statKey: string, pointsValue: number, isOverridden = false) => ({ statKey, pointsValue, multiplier: 1, enabled: true, isOverridden })
const SLOTS = { C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: 3, UTIL: 1, SP: 2, RP: 2, P: 2, BN: 5, IL: 2 }
const STARTER_LABELS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'UTIL', 'SP', 'SP', 'RP', 'RP']

type P = [string, string, string, string, number, number, string]
// id, name, position, team, projection, ADP, season line
const PLAYERS: P[] = [
  ['dp1', 'Jasson Dominguez', 'OF', 'NYY', 9.1, 62, 'HR 14 · RBI 39 · SB 11'], ['dp2', 'Colt Keith', '2B', 'DET', 8.4, 140, 'HR 9 · RBI 33 · SB 3'],
  ['dp3', 'Jackson Holliday', 'SS', 'BAL', 8.9, 75, 'HR 10 · RBI 31 · SB 9'], ['dp4', 'Wyatt Langford', 'OF', 'TEX', 9.6, 48, 'HR 13 · RBI 41 · SB 12'],
  ['dp5', 'Shota Imanaga', 'SP', 'CHC', 13.8, 90, 'W 6 · K 71 · ERA 3.12'], ['dp6', 'Paul Skenes', 'SP', 'PIT', 17.2, 22, 'W 7 · K 92 · ERA 2.21'],
  ['dp7', 'Andres Munoz', 'RP', 'SEA', 5.9, 160, 'SV 14 · K 38 · ERA 2.05'], ['dp8', 'Jung Hoo Lee', 'OF', 'SF', 7.2, 180, 'HR 5 · RBI 24 · SB 6'],
  ['dp9', 'Evan Carter', 'OF', 'TEX', 8.0, 110, 'HR 8 · RBI 27 · SB 7'], ['dp10', 'Masyn Winn', 'SS', 'STL', 8.3, 130, 'HR 8 · RBI 30 · SB 10'],
]
const wire = ([id, name, position, team, projectedPoints, adp, line]: P) => ({
  id, name, position, team, sport: 'MLB', headshotUrl: null, imageUrl: null, teamLogoUrl: null, injuryStatus: null,
  fantasyPointsPerGame: projectedPoints * 0.9, projectedPoints, adp, aiAdp: null, aiAdpSampleSize: null, collegeClass: '', collegeClassLabel: null,
  soccerLeague: null, nflRookieIsRookie: null, nflRookieSource: null, lowConfidence: false, profileSource: null, statsSource: null,
  projectionsSource: null, normalizedStats: {}, normalizedProjections: {}, product: { unified: {}, yearsExp: 3 },
  rosteredPercent: Math.max(5, Math.round(90 - adp / 2.5)), seasonStatsSummary: line.split(' · '),
})

const standingRow = (t: (typeof DEMO_TEAMS)[number], i: number) => {
  const w = Math.max(0, 8 - Math.floor(i * 0.7)); const l = 8 - w
  return { rosterId: t.rosterId, teamName: t.teamName, wins: w, losses: l, ties: 0, pointsFor: 820 - i * 21.4, pointsAgainst: 700 + i * 9.1, rank: i + 1, streak: i % 3 === 0 ? 'W2' : 'L1' }
}
const ORDER = [0, 1, 11, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const STANDINGS = ORDER.map((idx, i) => standingRow(DEMO_TEAMS[idx], i))

const card = (id: string, a: number, ap: number, b: number, bp: number) => {
  const A = DEMO_TEAMS[a]; const B = DEMO_TEAMS[b]; const mine = a === 11 || b === 11
  return { id, label: null, status: 'live', mine, games: 1, homeWinProbability: ap > bp ? 0.68 : 0.34,
    home: { rosterId: A.rosterId, name: A.teamName, avatarUrl: null, record: '6-2', points: ap, projected: ap + 18, isYou: a === 11 },
    away: { rosterId: B.rosterId, name: B.teamName, avatarUrl: null, record: '5-3', points: bp, projected: bp + 15, isYou: b === 11 } }
}

const asset = (id: string, label: string, sublabel: string | null = null) => ({ id, label, sublabel, headshotUrl: null, accent: 'teal' as const })
const trade = (o: Record<string, unknown>) => ({ partnerAvatarUrl: null, participantSides: [], viewerIsParticipant: true, viewerRosterId: YOU.rosterId, ...o })

const NEWS: Array<[string, 'injury' | 'trade' | 'signing' | 'roster' | 'other', string | null]> = [
  ['Ronald Acuña Jr. placed on 10-day IL with a hamstring strain', 'injury', 'Ronald Acuña Jr.'],
  ['Mariners acquire reliever in trade with the Rays', 'trade', null],
  ['Orioles call up top shortstop prospect', 'roster', null],
  ['Mets release veteran left-hander', 'signing', null],
  ['Paul Skenes strikes out 11 in seven scoreless innings', 'other', 'Paul Skenes'],
  ['Twins sign free-agent outfielder to a one-year deal', 'signing', null],
]

/** URL fragment → response body. Longest matching fragment wins. */
export function demoResponses(): Record<string, unknown> {
  return {
    // Draft day
    '/api/league/settings': {
      league: { id: DEMO_REDRAFT_LEAGUE_ID, sport: 'MLB', leagueType: 'redraft', settings: { playoff_teams: 6, playoff_start_week: 22 }, tradeReviewHours: 24, draftPickTrading: true, irSlots: 2, waiverClearAfterGames: true, waiverHours: 48 },
      settings: {},
      scoringConfig: { rules: [rule('singles', 1), rule('doubles', 2), rule('triples', 3), rule('home_runs', 6, true), rule('rbis', 1), rule('runs', 1), rule('stolen_bases', 3, true), rule('walks', 1), rule('strikeouts', -1), rule('innings_pitched', 3), rule('wins', 5), rule('saves', 5), rule('earned_runs', -2), rule('pitch_strikeouts', 1)] },
    },
    '/draft-reminder-text': { enabled: false, phoneReady: false },
    // Your team's roster (Players & waivers reads it too) and the lineup slots the Draft day roster line reads.
    '/api/league/roster': {
      config: { slots: SLOTS },
      rosterId: YOU.rosterId, leagueWeek: 9, canEditLineup: false, faabRemaining: 74, lineupLockHelp: 'Each game locks at first pitch.',
      starterSlots: STARTER_LABELS.map((label, index) => ({ index, label, allowedPositions: [label], isFlexible: label === 'UTIL' })),
      roster: { lineup_sections: { starters: [], bench: [], ir: [], taxi: [], devy: [] } }, slotLimits: { starters: 13, bench: 5 }, unifiedRoster: [],
    },
    '/roster-settings': { config: { slots: SLOTS } },
    [`/api/commissioner/leagues/${DEMO_REDRAFT_LEAGUE_ID}/dues`]: {
      config: { enabled: true, amount: 50, currency: 'USD', dueDate: '2027-03-25', entries: DEMO_TEAMS.slice(0, 8).map((t) => ({ teamId: t.id, paid: true, paidSeasons: [2027], paidAt: iso(86_400_000 * 3), selfReportedAt: null, selfReportedNote: null, confirmedBy: 'commissioner' })), paymentLinks: [{ kind: 'leaguesafe', url: 'https://www.leaguesafe.com' }] },
      teams: DEMO_TEAMS.map((t) => ({ id: t.id, externalId: t.rosterId, teamName: t.teamName, ownerName: t.ownerName, avatarUrl: null })),
      currentSeason: 2027, isMultiSeason: false, isCommissioner: false, myTeamId: YOU.id, myTeamIds: [YOU.id], sport: 'MLB', leagueName: 'Demo Redraft League',
    },
    // League page
    '/week-cards': { season: 2027, week: 9, cards: [card('m1', 11, 84.2, 2, 61.5), card('m2', 0, 55, 3, 73.8), card('m3', 1, 40.1, 4, 49.6), card('m4', 5, 66.3, 6, 58.0)] },
    '/scoring/standings': { season: 2027, scoredWeeks: 8, viewerRosterId: YOU.rosterId, standings: STANDINGS },
    '/scoring/playoff-seeds': { seeds: [] },
    '/season-forecast': { teamForecasts: null },
    '/chat/moves': { moves: [
      { id: 'a1', kind: 'waiver', occurredAt: iso(3_600_000), teamName: 'Bat Flips', managerName: 'manager2', avatarUrl: null, involvedTeams: ['Bat Flips'], adds: [{ id: 'dp4', name: 'Wyatt Langford', position: 'OF', team: 'TEX', imageUrl: null }], drops: [{ id: 'x1', name: 'Evan Carter', position: 'OF', team: 'TEX', imageUrl: null }], bid: 14, picks: [] },
      { id: 'a2', kind: 'trade', occurredAt: iso(86_400_000), teamName: 'Sluggers', managerName: 'manager3', avatarUrl: null, involvedTeams: ['Sluggers', 'Rally Caps'], adds: [{ id: 'dp5', name: 'Shota Imanaga', position: 'SP', team: 'CHC', imageUrl: null }], drops: [], bid: null, picks: [] },
    ] },
    // Players & waivers
    [`/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/players`]: { players: PLAYERS.map(wire) },
    [`/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/claims?type=history`]: { claims: [], transactions: [
      { id: 'tx1', addPlayerId: 'dp4', dropPlayerId: 'dp9', faabBid: 14, roster: { id: DEMO_TEAMS[1].rosterId }, processedAt: iso(3_600_000) },
      { id: 'tx2', addPlayerId: 'dp4', dropPlayerId: null, faabBid: 9, roster: { id: DEMO_TEAMS[3].rosterId }, processedAt: iso(7_200_000) },
      { id: 'tx3', addPlayerId: 'dp1', dropPlayerId: 'dp8', faabBid: 6, roster: { id: DEMO_TEAMS[2].rosterId }, processedAt: iso(9_000_000) },
    ] },
    [`/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/claims`]: { claims: [] },
    [`/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/settings`]: { sport: 'MLB', waiverType: 'faab', faabBudget: 100, writeAuthority: { shadow: false } },
    [`/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/state`]: { state: { nextRunAt: new Date(now + 2 * 86_400_000).toISOString() } },
    [`/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/watchlist`]: { playerIds: [] },
    // Trades
    '/api/league/trades-panel': {
      activeTrades: [
        trade({ id: 'tr1', direction: 'incoming', status: 'pending', viewerIsReceiver: true, partnerName: 'Diamond Kings', proposerName: 'Diamond Kings', receiverName: 'Your Team', timestamp: iso(2 * 3_600_000), sent: [asset('a1', 'Masyn Winn', 'SS · STL')], received: [asset('a2', 'Andres Munoz', 'RP · SEA')] }),
        trade({ id: 'tr2', direction: 'outgoing', status: 'awaiting_votes', partnerName: 'Rally Caps', proposerName: 'Your Team', receiverName: 'Rally Caps', timestamp: iso(20 * 3_600_000), sent: [asset('a3', 'Colt Keith', '2B · DET')], received: [asset('a4', 'Jung Hoo Lee', 'OF · SF')] }),
      ],
      historyTrades: [
        trade({ id: 'h1', direction: 'outgoing', status: 'processed', partnerName: 'Bat Flips', timestamp: iso(5 * 86_400_000), sent: [asset('a5', 'Round 3, Pick 7')], received: [asset('a6', 'Round 4, Pick 2'), asset('a7', 'Round 6, Pick 2')] }),
        trade({ id: 'h2', direction: 'incoming', status: 'rejected', partnerName: 'Sluggers', timestamp: iso(9 * 86_400_000), sent: [asset('a8', 'Paul Skenes', 'SP · PIT')], received: [asset('a9', 'Evan Carter', 'OF · TEX')] }),
        trade({ id: 'h3', direction: 'outgoing', status: 'expired', partnerName: 'Walk-Off Crew', timestamp: iso(14 * 86_400_000), sent: [asset('a10', 'Jasson Dominguez', 'OF · NYY')], received: [asset('a11', 'Shota Imanaga', 'SP · CHC')] }),
      ],
      tradeBlock: [{ id: 'b1', playerId: 'dp3', name: 'Jackson Holliday', position: 'SS', team: 'BAL', ownerName: 'Bullpen Mafia' }],
    },
    // News (the league's sport only)
    '/player-news': { items: NEWS.map(([title, kind, playerName], i) => ({ id: `n${i}`, title, body: null, source: 'Sample story', url: null, playerName, imageUrl: null, publishedAt: iso((i + 1) * 2_700_000), kind })) },
  }
}
