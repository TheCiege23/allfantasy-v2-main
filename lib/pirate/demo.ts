export const PIRATE_LEAGUE_ID = 'e2e-pirate-league'
export const PIRATE_HARNESS_STATES = ['winner', 'loser', 'quiet', 'locked', 'tour'] as const
export type PirateHarnessState = (typeof PIRATE_HARNESS_STATES)[number]

const p = (rosterId: string, playerId: string, playerName: string, position: string, team: string, slotType: string) =>
  ({ id: `${rosterId}-${playerId}`, playerId, playerName, position, team, slotType })

const MINE = 'r-mine'
const RIVAL = 'r-rival'
const OTHER = 'r-other'

const ROSTERS = [
  { id: MINE, ownerId: 'u1', ownerName: 'You', teamName: 'Black Pearl Ballers', players: [
    p(MINE, 'p1', 'Josh Allen', 'QB', 'BUF', 'starter'), p(MINE, 'p2', 'Bijan Robinson', 'RB', 'ATL', 'starter'),
    p(MINE, 'p3', 'Kyren Williams', 'RB', 'LAR', 'starter'), p(MINE, 'p4', 'Puka Nacua', 'WR', 'LAR', 'starter'),
    p(MINE, 'p5', 'Garrett Wilson', 'WR', 'NYJ', 'starter'), p(MINE, 'p6', 'Sam LaPorta', 'TE', 'DET', 'starter'),
    p(MINE, 'p7', 'Jaylen Waddle', 'WR', 'MIA', 'bench'), p(MINE, 'p8', 'Rhamondre Stevenson', 'RB', 'NE', 'bench'),
    p(MINE, 'p9', 'Justin Tucker', 'K', 'BAL', 'starter'), p(MINE, 'p10', 'Christian Watson', 'WR', 'GB', 'ir'),
  ] },
  { id: RIVAL, ownerId: 'u2', ownerName: 'Morgan', teamName: 'Davy Jones Lockers', players: [
    p(RIVAL, 'q1', 'Lamar Jackson', 'QB', 'BAL', 'starter'), p(RIVAL, 'q2', 'Saquon Barkley', 'RB', 'PHI', 'starter'),
    p(RIVAL, 'q3', 'Breece Hall', 'RB', 'NYJ', 'starter'), p(RIVAL, 'q4', "Ja'Marr Chase", 'WR', 'CIN', 'starter'),
    p(RIVAL, 'q5', 'Nico Collins', 'WR', 'HOU', 'starter'), p(RIVAL, 'q6', 'Trey McBride', 'TE', 'ARI', 'starter'),
    p(RIVAL, 'q7', 'DK Metcalf', 'WR', 'PIT', 'bench'), p(RIVAL, 'q8', 'Tony Pollard', 'RB', 'TEN', 'bench'),
  ] },
  { id: OTHER, ownerId: 'u3', ownerName: 'Sam', teamName: 'Jolly Rogers', players: [
    p(OTHER, 'o1', 'Jalen Hurts', 'QB', 'PHI', 'starter'), p(OTHER, 'o2', 'Jahmyr Gibbs', 'RB', 'DET', 'starter'),
    p(OTHER, 'o3', 'CeeDee Lamb', 'WR', 'DAL', 'starter'), p(OTHER, 'o4', 'Brock Bowers', 'TE', 'LV', 'starter'),
  ] },
]

// The practice week has seven starters per team. Keep the partial test fixtures above unchanged.
export const piratePracticeRosters = ROSTERS.map(roster => {
  const additions = roster.id === RIVAL ? [p(RIVAL, 'q9', 'Evan McPherson', 'K', 'CIN', 'starter')]
    : roster.id === OTHER ? [
      p(OTHER, 'o5', 'James Cook', 'RB', 'BUF', 'starter'),
      p(OTHER, 'o6', 'Amon-Ra St. Brown', 'WR', 'DET', 'starter'),
      p(OTHER, 'o7', 'Jake Elliott', 'K', 'PHI', 'starter'),
    ] : []
  return { ...roster, players: [...roster.players, ...additions] }
})

const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()

function claims(state: PirateHarnessState) {
  const base = { offeredPlayerId: null, counterPlayerId: null, transferredAt: null, resolutionNote: null, scoreCorrectionNeedsReversal: false, overflowGraceUntil: null }
  if (state === 'winner') {
    return [{ ...base, id: 'c1', week: 6, winnerRosterId: MINE, loserRosterId: RIVAL, playerId: null, status: 'awaiting_selection', deadlineAt: null, selectionDeadlineAt: hours(20) }]
  }
  if (state === 'tour') {
    return [
      { ...base, id: 'c1', week: 6, winnerRosterId: MINE, loserRosterId: RIVAL, playerId: null, status: 'awaiting_selection', deadlineAt: null, selectionDeadlineAt: hours(20) },
      { ...base, id: 'c2', week: 5, winnerRosterId: OTHER, loserRosterId: RIVAL, playerId: 'q8', status: 'transferred', deadlineAt: null, selectionDeadlineAt: null, transferredAt: hours(-120) },
    ]
  }
  if (state === 'loser') {
    return [
      { ...base, id: 'c1', week: 6, winnerRosterId: OTHER, loserRosterId: MINE, playerId: 'p5', status: 'pending', deadlineAt: hours(30), selectionDeadlineAt: null },
      { ...base, id: 'c0', week: 5, winnerRosterId: MINE, loserRosterId: RIVAL, playerId: 'q7', status: 'transferred', deadlineAt: null, selectionDeadlineAt: null, transferredAt: hours(-120) },
    ]
  }
  if (state === 'locked') {
    return [
      { ...base, id: 'c3', week: 5, winnerRosterId: MINE, loserRosterId: RIVAL, playerId: 'q7', status: 'transferred', deadlineAt: null, selectionDeadlineAt: null, transferredAt: hours(-30), overflowGraceUntil: hours(18), scoreCorrectionNeedsReversal: true },
      { ...base, id: 'c4', week: 4, winnerRosterId: OTHER, loserRosterId: RIVAL, playerId: 'q8', status: 'transferred', deadlineAt: null, selectionDeadlineAt: null, transferredAt: hours(-200) },
      { ...base, id: 'c5', week: 3, winnerRosterId: RIVAL, loserRosterId: OTHER, playerId: null, status: 'void', deadlineAt: null, selectionDeadlineAt: null, resolutionNote: 'Matchup was a tie after a stat correction.' },
    ]
  }
  return []
}

const LEGAL_LINEUP = {
  decision: 'legal', reason: 'Every starting slot was filled at lock.', issues: [], eventAt: hours(-72), snapshotCount: 1,
  snapshot: { capturedAt: hours(-72), injurySyncAt: hours(-73), lineupCertified: true, waiverWitnessCount: 0, players: [] },
}

export function pirateState(state: PirateHarnessState) {
  const rules = { protectionLimit: 3, claimHours: 24, selectionHours: 24, overflowGraceHours: 24, playoffClaims: false }
  const rosters = state === 'locked'
    ? ROSTERS.map((r) => (r.id === MINE ? { ...r, players: [...r.players, p(MINE, 'q7', 'DK Metcalf', 'WR', 'PIT', 'bench')] } : r))
    : state === 'tour' ? ROSTERS.map((r) => r.id === RIVAL ? { ...r, players: r.players.filter((x) => x.playerId !== 'q8') } // stolen in week 5
      : r.id === OTHER ? { ...r, players: [...r.players, p(OTHER, 'q8', 'Tony Pollard', 'RB', 'TEN', 'bench')] } : r)
    : ROSTERS
  const lineupPreviews: Record<string, { issues: string[]; reason: string }> = state === 'winner'
    ? { c1: { issues: ['TE slot empty at lock'], reason: 'Davy Jones Lockers started no tight end; Trey McBride was on the bench.' } }
    : {}
  const lineupEvidence: Record<string, typeof LEGAL_LINEUP> = state === 'tour' ? { c1: LEGAL_LINEUP } : {}
  return {
    league: { id: PIRATE_LEAGUE_ID, name: 'Plunder Bay', sport: 'NFL', rosterLimit: 10 },
    rules,
    season: { playoffStartWeek: 15 },
    week: state === 'locked' ? 6 : 7,
    lockAt: hours(state === 'locked' ? -2 : 52),
    canEditProtections: state !== 'locked',
    myRosterId: MINE,
    rosters,
    protections: [
      { rosterId: MINE, week: state === 'locked' ? 6 : 7, playerIds: ['p1', 'p2'], status: 'active', voidReason: null },
      { rosterId: RIVAL, week: 6, playerIds: ['q1', 'q2', 'q4'], status: 'active', voidReason: null },
      { rosterId: MINE, week: 6, playerIds: ['p1', 'p2', 'p4'], status: 'active', voidReason: null },
    ],
    lineupRulings: [],
    lineupPreviews,
    lineupEvidence,
    claims: claims(state),
  }
}
