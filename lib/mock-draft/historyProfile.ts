import type { ManagerRecord } from '@/lib/competitive-edge/managerRecord'
import type { MockWeeklyRefreshStatus } from './weeklyRefreshTypes'
import type { MockPlayerNewsSignal } from './mockPlayerNews'
import { shuffleTimes } from '@/lib/draft/draftSettingsPolicy'

export type MockManagerHistory = {
  drafts: number
  picks: number
  facts: string[]
  gaps: string[]
  firstRoundPosition: string | null
  earlyPosition: string | null
  waiverPosition: string | null
  acquiredPosition: string | null
}

export type MockHistoryResponse =
  | { status: 'ready'; leagueId: string; profiles: Record<string, MockManagerHistory>; weekly?: MockWeeklyRefreshStatus; playerNews?: MockPlayerNewsSignal[]; dynastyRosterDepth?: { keyedBy: "manager" | "team"; positions: Record<string, string[]> } }
  | { status: 'locked' | 'unavailable' }

function positionAfter(facts: ReadonlyArray<{ key: string }>, prefix: string): string | null {
  const suffix = facts.find((fact) => fact.key.startsWith(prefix))?.key.slice(prefix.length)
  return suffix && /^[A-Z0-9-]{1,12}$/.test(suffix) ? suffix : null
}

export function buildMockManagerHistory(record: ManagerRecord, nativeTeamOnly = false): MockManagerHistory {
  const { drafts, trades, waivers } = record
  if (nativeTeamOnly) {
    const waiverFacts = waivers.available ? waivers.data.facts : []
    return {
      drafts: 0, picks: 0, firstRoundPosition: null, earlyPosition: null, acquiredPosition: null,
      waiverPosition: waivers.available && waivers.data.sufficient && !waivers.data.stale
        ? positionAfter(waiverFacts, 'waiver.position.') : null,
      facts: waiverFacts.slice(0, 3).map((fact) => fact.text),
      gaps: ['Native team history can describe this season’s moves. Older picks and trades cannot always be credited to the manager who made them.'],
    }
  }
  const draftFacts = drafts.available ? drafts.data.facts : []
  const tradeFacts = trades.available ? trades.data.facts : []
  const waiverFacts = waivers.available ? waivers.data.facts : []
  const gaps: string[] = []
  if (!drafts.available) gaps.push(drafts.reason)
  else if (drafts.data.unattributedSeasons.length > 0) {
    gaps.push(`Some picks could not be matched to a manager in ${drafts.data.unattributedSeasons.join(', ')}.`)
  }
  if (!trades.available) gaps.push(trades.reason)
  if (!waivers.available) gaps.push(waivers.reason)
  return {
    drafts: drafts.available ? drafts.data.drafts : 0,
    picks: drafts.available ? drafts.data.picks : 0,
    facts: [...draftFacts.slice(0, 3), ...tradeFacts.slice(0, 3), ...waiverFacts.slice(0, 3)].map((fact) => fact.text),
    gaps,
    firstRoundPosition: drafts.available && drafts.data.sufficient ? positionAfter(draftFacts, 'draft.first_round.') : null,
    earlyPosition: drafts.available && drafts.data.sufficient ? positionAfter(draftFacts, 'draft.early.') : null,
    waiverPosition: waivers.available && waivers.data.sufficient && !waivers.data.stale
      ? positionAfter(waiverFacts, 'waiver.position.')
      : null,
    acquiredPosition: trades.available && trades.data.coverage.sufficient && !trades.data.coverage.stale
      ? positionAfter(tradeFacts, 'trade.acquired.')
      : null,
  }
}

/** Small adjustments let observed moves break close ties on the board. ADP and roster fit lead. */
export function mockHistoryScore(
  profile: MockManagerHistory | undefined,
  position: string,
  round: number,
  fillsNeed: boolean,
): number {
  if (!profile) return 0
  const pos = position.trim().toUpperCase()
  const draft = round === 1 && pos === profile.firstRoundPosition ? 9 : round <= 3 && pos === profile.earlyPosition ? 6 : 0
  const roster = fillsNeed ? Number(pos === profile.waiverPosition) * 2 + Number(pos === profile.acquiredPosition) * 2 : 0
  return draft + roster
}

/** Attach only a uniquely matched, current manager. A team number can be reused across seasons. */
export function matchMockHistoryProfiles(
  records: ReadonlyArray<ManagerRecord>,
  teams: ReadonlyArray<{ externalId: string; platformUserId: string | null }>,
  nativeTeamOnly = false,
): Record<string, MockManagerHistory> {
  const matches = new Map<string, string[]>()
  for (const team of teams) {
    const owner = team.platformUserId?.trim()
    if (!owner) continue
    const ids = matches.get(owner) ?? []
    ids.push(team.externalId)
    matches.set(owner, ids)
  }
  const byTeam = new Map(records.map((record) => [record.manager.teamExternalId, record]))
  return Object.fromEntries([...matches].flatMap(([owner, [externalId, ...otherTeams]]) => {
    const record = externalId !== undefined && otherTeams.length === 0 ? byTeam.get(externalId) : undefined
    return record ? [[owner, buildMockManagerHistory(record, nativeTeamOnly)] as const] : []
  }))
}

export function mockHistoryForManager(
  profiles: Record<string, MockManagerHistory> | null | undefined,
  manager: { managerId: string; isOrphan: boolean },
): MockManagerHistory | undefined {
  const key = manager.managerId.trim()
  return profiles && !manager.isOrphan && Object.hasOwn(profiles, key) ? profiles[key] : undefined
}

/** Unseeded practice order, holding the slot selected by the person starting the mock. */
export function randomizeMockOpponents<T extends { slot: number }>(
  managers: readonly T[],
  userSlot: number,
  random: () => number = Math.random,
): T[] {
  const bySlot = [...managers].sort((a, b) => a.slot - b.slot)
  const opponents = shuffleTimes(bySlot.filter((manager) => manager.slot !== userSlot), 1, random)
  return bySlot.map((manager) => {
    if (manager.slot === userSlot) return manager
    const opponent = opponents.shift()!
    return { ...opponent, slot: manager.slot }
  })
}
