import type { BigBrotherCycle, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { resolveSeasonStartWeek } from '@/lib/redraft/seasonStartWeek'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'
import { announceSeasonStart, announceWaitingForDraft } from './BigBrotherChatAnnouncements'
import { evictForCalendar } from './BigBrotherEvictionService'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { getExcludedRosterIds } from './bigBrotherGuard'
import { BIG_BROTHER_SEASON_PLAN_KEY, buildBigBrotherSeasonPlan, planNextRound, readBigBrotherSeasonPlan, type BigBrotherSeasonPlan } from './seasonPlan'

type Db = Prisma.TransactionClient | typeof prisma

/**
 * Where a league's game stands before a round is touched.
 *   - `playing`: a season plan is saved, so rounds, scores and deadlines all follow it.
 *   - `waiting_for_draft`: AllFantasy's draft for this season has not put players on teams yet.
 *   - `waiting_for_schedule`: drafted, but its sport's week cannot be read yet (no schedule, or the season is over).
 *   - `too_few_teams`: there is no game with fewer than four teams.
 *   - `run_by_hand`: AllFantasy does not play this league's season (an imported league, or one with no draft here).
 *     Its house works exactly as it did: the commissioner moves it, from whatever scores the league records.
 */
export type BigBrotherGameState =
  | { state: 'playing'; plan: BigBrotherSeasonPlan; justStarted: boolean }
  | { state: 'waiting_for_draft' | 'waiting_for_schedule' | 'too_few_teams' | 'run_by_hand' | 'not_big_brother'; plan: null; justStarted: false }

const not = (state: Exclude<BigBrotherGameState['state'], 'playing'>): BigBrotherGameState => ({ state, plan: null, justStarted: false })

/** Write the plan into the league's settings without touching any other setting. */
export async function saveBigBrotherSeasonPlan(db: Db, leagueId: string, plan: BigBrotherSeasonPlan): Promise<void> {
  await db.$executeRaw`
    UPDATE leagues SET settings = jsonb_set(CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END,
      ARRAY[${BIG_BROTHER_SEASON_PLAN_KEY}]::text[], ${JSON.stringify(plan)}::jsonb)
    WHERE id = ${leagueId}`
}

/** The league's newest season, and whether anybody has been drafted onto a team in it. */
async function newestSeason(leagueId: string) {
  const season = await prisma.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, season: true, sport: true, totalWeeks: true, status: true },
  })
  if (!season) return null
  const drafted = season.status !== 'setup' && (await prisma.redraftRosterPlayer.findFirst({ where: { roster: { seasonId: season.id } }, select: { id: true } })) != null
  return { ...season, drafted }
}

/**
 * Start the game once the league has drafted. Safe to call on every sweep: a started season is left exactly as it is.
 *
 * 🛑 THE GAME STARTED WHEN THE LEAGUE WAS CREATED. Its first round opened with the league, before anyone had a player,
 * and the first Head of Household was drawn at random within the hour. Now the first round waits for the draft, and the
 * plan (./seasonPlan.ts) puts every round on a fantasy week the league really plays. A league caught by the old start
 * has those empty rounds removed; a round that already evicted somebody is never touched.
 *
 * A renewed league keeps its league row, so last year's house is still on it: that game is filed in the log and
 * cleared, or every team would start the new season already evicted.
 */
export async function ensureBigBrotherSeasonStarted(leagueId: string, now = new Date()): Promise<BigBrotherGameState> {
  const config = await getBigBrotherConfig(leagueId)
  if (!config?.configId) return not('not_big_brother')
  const { configId } = config
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true } })
  if (!league || !isNativePlatform(league.platform)) return not('run_by_hand')

  const saved = readBigBrotherSeasonPlan(league.settings)
  const season = await newestSeason(leagueId)
  if (saved && (!season || season.season === saved.season)) return { state: 'playing', plan: saved, justStarted: false }

  const rounds = await prisma.bigBrotherCycle.findMany({ where: { leagueId, configId }, orderBy: { week: 'asc' } })
  const played = rounds.some((r) => r.evictedRosterId != null)
  if (!season?.drafted) {
    const drafting = season != null || (await prisma.draftSession.findFirst({ where: { leagueId }, select: { id: true } })) != null
    if (!drafting) return not('run_by_hand')
    if (rounds.length > 0 && !played && !saved) {
      await prisma.$transaction((tx) => clearRounds(tx, { leagueId, configId, rounds, event: 'early_rounds_removed' }))
      await announceWaitingForDraft({ leagueId }).catch(() => undefined)
    }
    return not('waiting_for_draft')
  }
  // A house that evicted people without a plan was being run by hand; it carries on that way.
  if (played && !saved) return not('run_by_hand')

  const teams = await prisma.roster.count({ where: { leagueId } })
  if (teams < 4) return not('too_few_teams')
  const start = await resolveSeasonStartWeek({ sport: seasonSportToLeagueSport(season.sport), seasonYear: season.season, regularSeasonEnd: season.totalWeeks }, { now })
  // Guessing week 1 would decide the first Head of Household on games played before anyone had a team.
  if (start.reason === 'week_unknown' || start.reason === 'postseason') return not('waiting_for_schedule')
  const plan = buildBigBrotherSeasonPlan({ season: season.season, teams, finaleFormat: config.finaleFormat, startWeek: start.startWeek, totalWeeks: season.totalWeeks, startedAt: now })

  const started = await prisma.$transaction(async (tx) => {
    // One starter at a time: two sweeps meeting here must not open two first rounds.
    await tx.$queryRaw`SELECT id FROM big_brother_league_configs WHERE id = ${configId} FOR UPDATE`
    const fresh = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (readBigBrotherSeasonPlan(fresh?.settings)?.season === season.season) return false
    if (rounds.length) {
      if (played) await fileAwaySeason(tx, { leagueId, configId, rounds, season: saved?.season ?? null })
      await clearRounds(tx, { leagueId, configId, rounds, event: played ? 'previous_season_cleared' : 'early_rounds_removed' })
    }
    await saveBigBrotherSeasonPlan(tx, leagueId, plan)
    await openRound(tx, { leagueId, configId, round: 1, now, event: 'season_started', fantasyWeek: plan.rounds[0] ?? plan.startWeek })
    return true
  })
  if (started) await announceSeasonStart({ leagueId, plan }).catch(() => undefined)
  return { state: 'playing', plan, justStarted: started }
}

async function openRound(tx: Prisma.TransactionClient, args: { leagueId: string; configId: string; round: number; now: Date; event: string; fantasyWeek: number | null }) {
  const { leagueId, configId, round, now } = args
  const cycle = await tx.bigBrotherCycle.create({ data: { leagueId, configId, week: round, phase: 'HOH_OPEN', createdAt: now } })
  await tx.bigBrotherAuditLog.create({
    data: { leagueId, configId, eventType: 'phase_transition', createdAt: now, metadata: { event: args.event, cycleId: cycle.id, week: round, toPhase: 'HOH_OPEN', fantasyWeek: args.fantasyWeek } },
  })
  return cycle
}

/** Last season's game, kept in the log before it is cleared. */
async function fileAwaySeason(tx: Prisma.TransactionClient, args: { leagueId: string; configId: string; rounds: BigBrotherCycle[]; season: number | null }) {
  const { leagueId, configId } = args
  const [jury, finale] = await Promise.all([
    tx.bigBrotherJuryMember.findMany({ where: { leagueId, configId }, select: { rosterId: true, evictedWeek: true } }),
    tx.bigBrotherAuditLog.findFirst({ where: { leagueId, configId, eventType: 'finale_vote' }, orderBy: { createdAt: 'desc' }, select: { metadata: true } }),
  ])
  await tx.bigBrotherAuditLog.create({
    data: { leagueId, configId, eventType: 'season_archived', metadata: JSON.parse(JSON.stringify({ season: args.season, rounds: args.rounds, jury, finale: finale?.metadata ?? null })) as Prisma.InputJsonValue },
  })
  // The published winner is read by its event type, so last season's must stop answering for this one.
  await tx.bigBrotherAuditLog.updateMany({ where: { leagueId, configId, eventType: { in: ['finale_vote', 'finale_opened'] } }, data: { eventType: 'season_archived' } })
}

async function clearRounds(tx: Prisma.TransactionClient, args: { leagueId: string; configId: string; rounds: BigBrotherCycle[]; event: string }) {
  const { leagueId, configId, rounds } = args
  await tx.bigBrotherAuditLog.create({ data: { leagueId, configId, eventType: 'phase_transition', metadata: { event: args.event, rounds: rounds.length } } })
  await tx.bigBrotherFinaleVote.deleteMany({ where: { leagueId } })
  await tx.bigBrotherJuryMember.deleteMany({ where: { leagueId, configId } })
  // Ballots and Head of Household room guests go with their round.
  await tx.bigBrotherCycle.deleteMany({ where: { leagueId, configId, id: { in: rounds.map((r) => r.id) } } })
}

/**
 * Open the next round of a planned season, right after an eviction. The plan is followed as saved, or laid out again
 * when it no longer fits (./seasonPlan.ts planNextRound); teams no remaining week can evict leave first.
 */
export async function openNextBigBrotherRound(input: { leagueId: string; configId: string; plan: BigBrotherSeasonPlan; lastRound: number; now: Date; systemUserId?: string | null }): Promise<{ round: number; cycleId: string } | null> {
  const { leagueId, configId, plan, lastRound, now } = input
  const [rosters, evicted, season] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, select: { id: true } }),
    getExcludedRosterIds(leagueId),
    prisma.redraftSeason.findFirst({ where: { leagueId, season: plan.season }, orderBy: { createdAt: 'desc' }, select: { currentWeek: true } }),
  ])
  const out = new Set(evicted)
  let inHouse = rosters.map((r) => r.id).filter((id) => !out.has(id))
  const next = planNextRound({ plan, round: lastRound + 1, remaining: inHouse.length, currentWeek: season?.currentWeek ?? plan.startWeek })
  const played = next.rounds.slice(0, lastRound)
  const ahead = next.rounds.slice(lastRound)
  if (ahead.length === 0) return null
  // A team that leaves for lack of weeks is a round of its own, filed under the week just played.
  const rounds = [...played, ...Array.from({ length: next.cut }, () => played.at(-1) ?? plan.startWeek), ...ahead]
  if (rounds.length !== plan.rounds.length || rounds.some((week, i) => week !== plan.rounds[i])) {
    await saveBigBrotherSeasonPlan(prisma, leagueId, { ...plan, rounds })
    await prisma.bigBrotherAuditLog.create({ data: { leagueId, configId, eventType: 'phase_transition', metadata: { event: 'rounds_replanned', rounds, cut: next.cut } } })
  }
  for (let i = 1; i <= next.cut; i++) {
    const gone = await evictForCalendar({ leagueId, configId, round: lastRound + i, candidates: inHouse, now, nextWeek: ahead[0] ?? null, systemUserId: input.systemUserId })
    inHouse = inHouse.filter((id) => id !== gone)
  }
  const round = lastRound + next.cut + 1
  const cycle = await prisma.$transaction((tx) => openRound(tx, { leagueId, configId, round, now, event: 'round_opened', fantasyWeek: rounds[round - 1] ?? null }))
  return { round, cycleId: cycle.id }
}
