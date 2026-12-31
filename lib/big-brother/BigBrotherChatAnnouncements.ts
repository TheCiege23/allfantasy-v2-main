import { createHash } from 'node:crypto'
/**
 * [NEW] lib/big-brother/BigBrotherChatAnnouncements.ts
 * Post deterministic announcement payloads to league chat. Chimmy/bot posts; AI can narrate later.
 * PROMPT 3.
 *
 * 🛑 EVERY ONE OF THESE SAID "Roster 1a2b3c4d". No caller passed a name, so the house read ids. Names are looked up
 * here now (./houseNames.ts), so no caller can forget. A round of the game is a "Round" in every message and a
 * fantasy week is a "Week": they are different numbers in most leagues (./seasonPlan.ts).
 */

import { prisma } from '@/lib/prisma'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { formatHouseTime, formatPoints } from './houseClock'
import { loadBigBrotherTeamNames } from './houseNames'
import type { BigBrotherSeasonPlan } from './seasonPlan'

/** Get user ID to post as (league owner as fallback when no system user). */
async function getAnnouncer(leagueId: string, systemUserId?: string | null): Promise<{ userId: string; season: number | null }> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { userId: true, season: true },
  })
  return { userId: systemUserId || league?.userId || '', season: league?.season ?? null }
}

/** Build and post a league chat message. Returns only when league has an announcer. */
async function post(
  leagueId: string,
  message: string,
  options: { type?: string; metadata?: Record<string, unknown>; systemUserId?: string | null }
): Promise<void> {
  const { userId, season } = await getAnnouncer(leagueId, options.systemUserId)
  if (!userId) return
  // The season is part of the key: a renewed league plays round 1 again, and the same team can win it twice.
  const metadata = { ...options.metadata, ...(season != null ? { season } : {}) }
  await createLeagueChatMessage(leagueId, userId, message, {
    idempotencyKey: 'bb-announcement-' + createHash('sha256').update(`${leagueId}:${JSON.stringify(metadata)}`).digest('hex'),
    type: options.type ?? 'text',
    metadata: { bigBrother: true, ...metadata, chimmy: true },
  })
}

const by = (at: Date | null | undefined) => (at ? ` by ${formatHouseTime(at)}` : '')
const until = (at: Date | null | undefined) => (at ? ` until ${formatHouseTime(at)}` : '')
const list = (names: string[]) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The draft is done and the game is on: how it is played and when the first round is decided. */
export async function announceSeasonStart(args: { leagueId: string; plan: BigBrotherSeasonPlan; systemUserId?: string | null }): Promise<void> {
  const { plan } = args
  const double = plan.rounds.some((week, i) => plan.rounds[i - 1] === week)
  await post(
    args.leagueId,
    [
      `🏠 The house is open. ${plan.teams} teams moved in, and one is evicted each round until ${plan.finalists} are left.`,
      `Week ${plan.rounds[0] ?? plan.startWeek} is the first competition: the top score becomes Head of Household and nominates two teams.`,
      double ? 'Some weeks have two evictions, so the season fits. They are marked on the house schedule.' : null,
      `The jury picks the winner in Week ${plan.finaleWeek}.`,
    ].filter(Boolean).join(' '),
    { metadata: { event: 'season_started', startWeek: plan.startWeek, finaleWeek: plan.finaleWeek }, systemUserId: args.systemUserId },
  )
}

/** A game that opened before its league had drafted was taken back (./startBigBrotherSeason.ts). */
export async function announceWaitingForDraft(args: { leagueId: string; systemUserId?: string | null }): Promise<void> {
  await post(
    args.leagueId,
    '🏠 The house opened too early: the first round started before this league had drafted. It has been cleared, and the game starts on its own once the draft is done.',
    { metadata: { event: 'waiting_for_draft' }, systemUserId: args.systemUserId },
  )
}

/**
 * Announce HOH winner. Deterministic payload; AI can add flavor in a separate message.
 */
export async function announceHOHWinner(args: {
  leagueId: string
  week: number
  hohRosterId: string
  hohDisplayName?: string
  /** The winning score, when points decided it. */
  points?: number | null
  /** The fantasy week that decided it. */
  fantasyWeek?: number | null
  /** When nominations are due. */
  dueAt?: Date | null
  /** Two teams leave before the next games. */
  doubleEviction?: boolean
  /** Three teams left: the other two are nominated, and only the Head of Household votes. */
  finalThree?: boolean
  systemUserId?: string | null
}): Promise<void> {
  const names = args.hohDisplayName ? {} : await loadBigBrotherTeamNames(args.leagueId, [args.hohRosterId])
  const name = args.hohDisplayName ?? names[args.hohRosterId] ?? 'A new team'
  const score = args.points != null ? ` with ${formatPoints(args.points)} points${args.fantasyWeek ? ` in Week ${args.fantasyWeek}` : ''}` : ''
  await post(
    args.leagueId,
    `🏠 Round ${args.week}: ${name} won Head of Household${score}. ${args.finalThree ? 'Three teams are left, so that team alone decides which of the other two is evicted.' : `That team is safe, and picks two teams for eviction${by(args.dueAt)}.`}${args.doubleEviction ? ' This is a double eviction week, so every deadline is shorter.' : ''}`,
    { metadata: { event: 'hoh_winner', week: args.week, hohRosterId: args.hohRosterId }, systemUserId: args.systemUserId }
  )
}

/**
 * Nomination ceremony: who is on the block.
 */
export async function announceNominationCeremony(args: {
  leagueId: string
  week: number
  nominee1RosterId: string
  nominee2RosterId: string
  name1?: string
  name2?: string
  /** The Head of Household let the deadline pass, or there was no one else to pick. */
  automatic?: 'deadline' | 'only_two' | null
  systemUserId?: string | null
}): Promise<void> {
  const names = args.name1 && args.name2 ? {} : await loadBigBrotherTeamNames(args.leagueId, [args.nominee1RosterId, args.nominee2RosterId])
  const n1 = args.name1 ?? names[args.nominee1RosterId] ?? 'One team'
  const n2 = args.name2 ?? names[args.nominee2RosterId] ?? 'another team'
  const why =
    args.automatic === 'deadline' ? ' The Head of Household missed the deadline, so the league rule picked them.'
      : args.automatic === 'only_two' ? ' They are the only two teams left to nominate.' : ''
  await post(
    args.leagueId,
    `📌 Round ${args.week}: ${n1} and ${n2} are nominated for eviction.${why}`,
    {
      metadata: {
        event: 'nomination_ceremony',
        week: args.week,
        nominee1RosterId: args.nominee1RosterId,
        nominee2RosterId: args.nominee2RosterId,
      },
      systemUserId: args.systemUserId,
    }
  )
}

/**
 * Veto draw: who is playing for the veto.
 */
export async function announceVetoDraw(args: {
  leagueId: string
  week: number
  participantRosterIds: string[]
  displayNames?: Record<string, string>
  systemUserId?: string | null
}): Promise<void> {
  const known = args.displayNames ?? (await loadBigBrotherTeamNames(args.leagueId, args.participantRosterIds))
  const names = args.participantRosterIds.map((id) => known[id]).filter((n): n is string => Boolean(n))
  await post(
    args.leagueId,
    `🎲 Round ${args.week}: playing for the Veto are ${list(names)}.`,
    {
      metadata: { event: 'veto_draw', week: args.week, participantRosterIds: args.participantRosterIds },
      systemUserId: args.systemUserId,
    }
  )
}

/** Who won the Veto, on which player, and how long they have to decide. */
export async function announceVetoWinner(args: {
  leagueId: string
  week: number
  vetoWinnerRosterId: string
  playerName?: string | null
  points?: number | null
  dueAt?: Date | null
  /** Using it would leave nobody to nominate instead, so it only keeps its holder safe. */
  cannotBeUsed?: boolean
  systemUserId?: string | null
}): Promise<void> {
  const names = await loadBigBrotherTeamNames(args.leagueId, [args.vetoWinnerRosterId])
  const winner = names[args.vetoWinnerRosterId] ?? 'A new team'
  const how = args.points != null ? ` ${args.playerName ? `${args.playerName}'s` : "Its best starter's"} ${formatPoints(args.points)} points won it.` : ''
  const next = args.cannotBeUsed
    ? ' There is nobody left to nominate instead, so the nominations stand.'
    : ` That team can take one nominee off the block${by(args.dueAt)}, or leave things as they are.`
  await post(args.leagueId, `🔑 Round ${args.week}: ${winner} won the Veto.${how}${next}`, {
    metadata: { event: 'veto_winner', week: args.week, vetoWinnerRosterId: args.vetoWinnerRosterId },
    systemUserId: args.systemUserId,
  })
}

/** The Veto was used and the Head of Household owes a replacement. */
export async function announceVetoUsed(args: {
  leagueId: string
  week: number
  vetoWinnerRosterId: string | null
  savedRosterId: string
  dueAt?: Date | null
  systemUserId?: string | null
}): Promise<void> {
  const names = await loadBigBrotherTeamNames(args.leagueId, [args.savedRosterId, ...(args.vetoWinnerRosterId ? [args.vetoWinnerRosterId] : [])])
  const saved = names[args.savedRosterId] ?? 'one nominee'
  const winner = args.vetoWinnerRosterId ? names[args.vetoWinnerRosterId] ?? 'The winner' : 'The winner'
  const line = args.vetoWinnerRosterId === args.savedRosterId ? `${winner} used the Veto to save itself` : `${winner} used the Veto to save ${saved}`
  await post(args.leagueId, `🔑 Round ${args.week}: ${line}. The Head of Household names a replacement${by(args.dueAt)}.`, {
    metadata: { event: 'veto_used', week: args.week, savedRosterId: args.savedRosterId },
    systemUserId: args.systemUserId,
  })
}

/**
 * The final block and the open vote: what the Veto did, who can be evicted, and when voting closes.
 */
export async function announceVotingOpen(args: {
  leagueId: string
  week: number
  nomineeRosterIds: string[]
  vetoWinnerRosterId?: string | null
  vetoUsed: boolean
  replacementRosterId?: string | null
  /** At the final three only the Head of Household is left to vote. */
  soleVoterRosterId?: string | null
  dueAt?: Date | null
  systemUserId?: string | null
}): Promise<void> {
  const ids = [...args.nomineeRosterIds, args.vetoWinnerRosterId, args.replacementRosterId, args.soleVoterRosterId].filter((id): id is string => Boolean(id))
  const names = await loadBigBrotherTeamNames(args.leagueId, ids)
  const name = (id: string | null | undefined, fallback: string) => (id ? names[id] ?? fallback : fallback)
  const block = list(args.nomineeRosterIds.map((id) => name(id, 'a team')))
  const veto =
    args.vetoUsed && args.replacementRosterId ? `${name(args.replacementRosterId, 'A new team')} is the replacement nominee. `
      : args.vetoWinnerRosterId ? 'The Veto was not used. ' : ''
  const vote = args.soleVoterRosterId
    ? `${name(args.soleVoterRosterId, 'The Head of Household')} decides alone who is evicted${by(args.dueAt)}.`
    : `Voting is open${until(args.dueAt)}. Your vote is private.`
  await post(args.leagueId, `🗳️ Round ${args.week}: ${veto}${block} ${args.nomineeRosterIds.length === 1 ? 'is' : 'are'} up for eviction. ${vote}`, {
    metadata: { event: 'voting_open', week: args.week, nomineeRosterIds: args.nomineeRosterIds, closesAt: args.dueAt?.toISOString() ?? null },
    systemUserId: args.systemUserId,
  })
}

/** A decision the league's rules leave to the commissioner is due, and what happens if they do not make it. */
export async function announceCommissionerNeeded(args: { leagueId: string; week: number; what: 'nominations' | 'replacement' | 'tie'; until: Date; systemUserId?: string | null }): Promise<void> {
  const line =
    args.what === 'tie' ? 'the vote is tied, and the commissioner breaks the tie'
      : args.what === 'replacement' ? 'the Head of Household named no replacement, so the commissioner picks one'
        : 'the Head of Household named no nominees, so the commissioner steps in'
  await post(args.leagueId, `⏳ Round ${args.week}: ${line}. If nothing is decided by ${formatHouseTime(args.until)}, season points decide it.`, {
    metadata: { event: 'commissioner_needed', week: args.week, what: args.what },
    systemUserId: args.systemUserId,
  })
}

/** How an eviction was settled when the ballots alone did not settle it. */
export type EvictionDecidedBy = 'votes' | 'tie_points' | 'tie_hoh' | 'tie_random' | 'tie_commissioner' | 'no_votes_points' | 'calendar'

export interface EvictionStory {
  hohRosterId: string | null
  nomineeRosterIds: string[]
  vetoWinnerRosterId: string | null
  vetoSavedRosterId: string | null
  replacementRosterId: string | null
}

/**
 * Eviction result: who was evicted, the vote (per visibility settings), how the round went, and what comes next.
 */
export async function announceEviction(args: {
  leagueId: string
  week: number
  evictedRosterId: string
  evictedName?: string
  voteCount: Record<string, number>
  showExactTotals: boolean
  tieBreakUsed?: boolean
  decidedBy?: EvictionDecidedBy
  juryEnrolled?: boolean
  releasedPlayerCount?: number
  /** Teams still in the house. */
  remaining?: number
  /** The fantasy week that decides the next Head of Household; null when the finale is next. */
  nextWeek?: number | null
  /** The round, for the short story under the result. */
  story?: EvictionStory | null
  closedAt?: Date | null
  systemUserId?: string | null
}): Promise<void> {
  const s = args.story
  const ids = [args.evictedRosterId, ...Object.keys(args.voteCount), s?.hohRosterId, ...(s?.nomineeRosterIds ?? []), s?.vetoWinnerRosterId, s?.vetoSavedRosterId, s?.replacementRosterId]
    .filter((id): id is string => Boolean(id))
  const names = await loadBigBrotherTeamNames(args.leagueId, [...new Set(ids)])
  const name = (id: string) => (id === args.evictedRosterId && args.evictedName ? args.evictedName : names[id] ?? 'a team')
  const evicted = name(args.evictedRosterId)
  const evictedVotes = args.voteCount[args.evictedRosterId] ?? 0
  const total = Object.values(args.voteCount).reduce((sum, n) => sum + n, 0)
  const decidedBy = args.decidedBy ?? (args.tieBreakUsed ? 'tie_points' : 'votes')

  const result =
    decidedBy === 'calendar' ? `${evicted} is evicted. There are more teams than weeks left, so the team with the fewest season points leaves now.`
      : decidedBy === 'no_votes_points' ? `${evicted} is evicted. Nobody voted, so the nominee with fewer season points goes.`
        : args.showExactTotals ? `${evicted} is evicted, ${evictedVotes} to ${total - evictedVotes}.`
          : `${evicted} is evicted with ${plural(evictedVotes, 'vote')}.`
  const tie =
    decidedBy === 'tie_points' ? ' The vote was tied, so the nominee with fewer season points goes.'
      : decidedBy === 'tie_hoh' ? ' The vote was tied, and the Head of Household broke the tie.'
        : decidedBy === 'tie_random' ? ' The vote was tied, and a random draw broke the tie.'
          : decidedBy === 'tie_commissioner' ? ' The vote was tied, and the commissioner broke the tie.' : ''
  const after = [
    args.juryEnrolled ? 'They join the jury.' : null,
    args.releasedPlayerCount ? `Their ${plural(args.releasedPlayerCount, 'player')} ${args.releasedPlayerCount === 1 ? 'is' : 'are'} on waivers now.` : null,
  ].filter(Boolean).join(' ')

  let story = ''
  if (s?.hohRosterId && s.nomineeRosterIds.length === 2) {
    const parts = [`${name(s.hohRosterId)} was Head of Household and nominated ${list(s.nomineeRosterIds.map(name))}.`]
    if (s.vetoWinnerRosterId) {
      parts.push(s.vetoSavedRosterId
        ? `${name(s.vetoWinnerRosterId)} won the Veto and saved ${s.vetoSavedRosterId === s.vetoWinnerRosterId ? 'itself' : name(s.vetoSavedRosterId)}${s.replacementRosterId ? `, and ${name(s.replacementRosterId)} went up instead` : ''}.`
        : `${name(s.vetoWinnerRosterId)} won the Veto and did not use it.`)
    }
    story = `\nHow it happened: ${parts.join(' ')}`
  }
  const next =
    args.remaining == null ? ''
      : args.nextWeek != null ? `\n${plural(args.remaining, 'team')} left. The top score in Week ${args.nextWeek} is the next Head of Household.`
        : `\n${plural(args.remaining, 'team')} left. The jury votes next.`

  await post(args.leagueId, `🚪 Round ${args.week}: ${result}${tie}${after ? ` ${after}` : ''}${story}${next}`, {
    metadata: {
      event: 'eviction',
      week: args.week,
      evictedRosterId: args.evictedRosterId,
      // The other nominee's total only where the league shows exact totals: a message's metadata is readable too.
      voteCount: args.showExactTotals ? args.voteCount : { [args.evictedRosterId]: evictedVotes },
      juryEnrolled: args.juryEnrolled,
      ...(args.closedAt ? { closedAt: args.closedAt.toISOString() } : {}),
    },
    systemUserId: args.systemUserId,
  })
}

/** The commissioner put a team back in the house. */
export async function announceEvictionUndone(args: { leagueId: string; week: number; rosterId: string; dueAt?: Date | null; systemUserId?: string | null }): Promise<void> {
  const names = await loadBigBrotherTeamNames(args.leagueId, [args.rosterId])
  await post(
    args.leagueId,
    `↩️ Round ${args.week}: the commissioner undid the eviction. ${names[args.rosterId] ?? 'The team'} is back in the house with its players, and voting is open again${until(args.dueAt)}.`,
    { metadata: { event: 'eviction_undone', week: args.week, rosterId: args.rosterId, closesAt: args.dueAt?.toISOString() ?? null }, systemUserId: args.systemUserId },
  )
}

/**
 * Jury welcome (when threshold is reached).
 */
export async function announceJuryWelcome(args: {
  leagueId: string
  juryRosterIds: string[]
  displayNames?: Record<string, string>
  systemUserId?: string | null
}): Promise<void> {
  const known = args.displayNames ?? (await loadBigBrotherTeamNames(args.leagueId, args.juryRosterIds))
  const names = args.juryRosterIds.map((id) => known[id]).filter((n): n is string => Boolean(n))
  await post(
    args.leagueId,
    `⚖️ The jury starts now, with ${list(names)}. Every team evicted from here on joins it, and the jury picks the winner.`,
    {
      metadata: { event: 'jury_welcome', juryRosterIds: args.juryRosterIds },
      systemUserId: args.systemUserId,
    }
  )
}

/** The finalists are set and the jury has the floor. */
export async function announceFinaleOpen(args: { leagueId: string; finalistRosterIds: string[]; juryRosterIds: string[]; dueAt: Date; systemUserId?: string | null }): Promise<void> {
  const names = await loadBigBrotherTeamNames(args.leagueId, [...args.finalistRosterIds, ...args.juryRosterIds])
  const finalists = list(args.finalistRosterIds.map((id) => names[id]).filter((n): n is string => Boolean(n)))
  const jury = args.juryRosterIds.map((id) => names[id]).filter((n): n is string => Boolean(n))
  await post(
    args.leagueId,
    jury.length
      ? `🏁 The finale: ${finalists} made it to the end. The jury (${list(jury)}) votes for the winner by ${formatHouseTime(args.dueAt)}. A tie goes to the finalist with more season points.`
      : `🏁 The finale: ${finalists} made it to the end. This season has no jury, so the finalist with more season points wins on ${formatHouseTime(args.dueAt)}.`,
    { metadata: { event: 'finale_open', finalistRosterIds: args.finalistRosterIds, closesAt: args.dueAt.toISOString() }, systemUserId: args.systemUserId },
  )
}

export type FinaleDecidedBy = 'votes' | 'tie_points' | 'no_votes_points'

/**
 * Finale: winner announcement.
 */
export async function announceFinaleWinner(args: {
  leagueId: string
  winnerRosterId: string
  winnerName?: string
  voteCount?: number
  /** Ballots cast, so the message can say "5 of 9". */
  ballots?: number
  decidedBy?: FinaleDecidedBy
  /** The league shows exact vote counts; otherwise only the result is said, as with every eviction. */
  showExactTotals?: boolean
  systemUserId?: string | null
}): Promise<void> {
  const names = args.winnerName ? {} : await loadBigBrotherTeamNames(args.leagueId, [args.winnerRosterId])
  const name = args.winnerName ?? names[args.winnerRosterId] ?? 'The winner'
  const how =
    args.decidedBy === 'no_votes_points' ? ' No jury votes were cast, so season points decided it.'
      : args.decidedBy === 'tie_points' ? ' The jury was tied, so season points decided it.'
        : args.showExactTotals === false ? " The jury's votes decided it."
        : args.voteCount != null ? ` The jury gave them ${args.ballots != null ? `${args.voteCount} of ${plural(args.ballots, 'vote')}` : plural(args.voteCount, 'vote')}.` : ''
  await post(
    args.leagueId,
    `🏆 ${name} wins Big Brother and the league championship.${how} Congratulations!`,
    {
      metadata: { event: 'finale_winner', winnerRosterId: args.winnerRosterId, ...(args.showExactTotals === false ? {} : { voteCount: args.voteCount }) },
      systemUserId: args.systemUserId,
    }
  )
}
