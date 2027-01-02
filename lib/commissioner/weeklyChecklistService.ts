import { isPirateLeague } from '@/lib/pirate/rules'
import { pirateWeekState } from '@/lib/pirate/service'
import { countOverduePirateRosters } from '@/lib/pirate/autopilot'
import { prisma } from '@/lib/prisma'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { BESTBALL_VARIANTS } from '@/lib/autocoach/bestBallShared'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { findGuillotineSeasonId } from '@/lib/guillotine/guillotineChopAudit'
import { waitingChopTiebreak } from '@/lib/guillotine/commissionerTiebreak'
import { buildWeeklyChecklist, isStarterSlot, isUnavailable, type ChecklistFormat, type ChecklistItem } from './weeklyChecklist'
import { buildZombieWeeklyChecklist } from './zombieWeeklyChecklist'
import { evaluateDangerousDrops } from '@/lib/zombie/ZombieValuableDropGuard'
import { zombieRosterDisplayNames } from '@/lib/zombie/zombieHomeSummary'
import { readSettlementHold } from '@/lib/zombie/settlementHoldReasons'

/**
 * Reads for the weekly commissioner checklist (./weeklyChecklist). The league must be AllFantasy-run,
 * in one of the formats `checklistFormat` names, with a season under way.
 */

const RUNNING_SEASON = new Set(['active', 'in_season', 'playoffs'])

type FormatFields = {
  platform: string | null
  leagueType: string | null
  leagueVariant: string | null
  isDynasty: boolean | null
  bestBallMode: boolean | null
  guillotineMode: boolean | null
  /** Required: an imported league made official on AllFantasy gets the native checklist (lib/league/switching). */
  settings: unknown
}

/**
 * The formats whose week runs on the redraft season tables this checklist reads. An ALLOW-list, not a
 * deny-list: survivor, zombie, Big Brother, pirate, salary cap, devy, C2C and any variant added later get no
 * checklist rather than one built for a different week.
 */
const COVERED_TYPES = new Set(['redraft', 'keeper', 'dynasty', 'guillotine', ...BESTBALL_VARIANTS])
/*
 * `king_of_the_hill` is here on purpose (2026-12-23): it is a Redraft or Keeper league with a crown on top
 * (lib/king-of-the-hill/rules.ts) and its week runs on exactly these tables, so it gets its base's checklist.
 * Left out, a King of the Hill commissioner had no weekly checklist, no desk and no league health at all.
 */
const COVERED_VARIANTS = new Set(['', 'redraft', 'keeper', 'dynasty', 'guillotine', 'king_of_the_hill', ...BESTBALL_VARIANTS])

export function checklistFormat(league: FormatFields): ChecklistFormat | null {
  if (resolveWriteAuthority(league) !== 'NATIVE') return null
  if (isPirateLeague(league)) return 'pirate'
  const type = String(league.leagueType ?? '').trim().toLowerCase()
  const variant = String(league.leagueVariant ?? '').trim().toLowerCase()
  if (!COVERED_TYPES.has(type) || !COVERED_VARIANTS.has(variant)) return null
  // The same tests the engines use: nativeGuillotineState (lib/league/nativeFormatPatch.ts), lineupSetsItself.
  if (league.guillotineMode === true || type === 'guillotine' || variant === 'guillotine') return 'guillotine'
  if (lineupSetsItself(league)) return 'best_ball'
  if (league.isDynasty === true || type === 'dynasty' || variant === 'dynasty') return 'dynasty'
  if (type === 'keeper' || variant === 'keeper') return 'keeper'
  return 'redraft'
}

/**
 * Is this AllFantasy league's season running (2026-12-02, league health)? The same test the checklist applies
 * below: the latest `RedraftSeason` is active / in season / in playoffs and past week 0. Anything else, a league
 * before its first draft or between seasons, is `not_in_season`: no lineups to set and no moves expected, so a
 * manager's quiet roster is normal and the health score's activity reading means nothing.
 */
export async function nativeSeasonPhase(leagueId: string): Promise<'in_season' | 'not_in_season'> {
  const season = await prisma.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: { season: 'desc' },
    select: { status: true, currentWeek: true },
  })
  return season && isRunningSeason(season) ? 'in_season' : 'not_in_season'
}

type SeasonRow = { season: number; status: string | null; currentWeek: number }

function isRunningSeason(s: { status: string | null; currentWeek: number }): boolean {
  return RUNNING_SEASON.has(String(s.status).toLowerCase()) && s.currentWeek >= 1
}

/** A season that got under way at some point: a week was played, or it finished. */
const FINISHED_SEASON = new Set(['complete', 'completed', 'final'])
const seasonWasPlayed = (s: SeasonRow) => s.currentWeek >= 1 || FINISHED_SEASON.has(String(s.status).toLowerCase())

/**
 * Where an AllFantasy league is in its year (2026-12-05). `in_season` is exactly nativeSeasonPhase's test (the
 * latest season is running); outside it, a league that has never played a week is `before_first_season`, so it
 * is not told it is "between seasons" or asked who is "back next season" before anyone has played.
 */
export type SeasonStage = 'in_season' | 'before_first_season' | 'between_seasons'

export function seasonStage(seasons: SeasonRow[]): SeasonStage {
  if (seasons.length === 0) return 'before_first_season'
  const latest = seasons.reduce((a, b) => (b.season > a.season ? b : a))
  if (isRunningSeason(latest)) return 'in_season'
  return seasons.some(seasonWasPlayed) ? 'between_seasons' : 'before_first_season'
}

/** seasonStage for many leagues in one query (My Leagues reads every league you run at once). */
export async function nativeSeasonStages(leagueIds: string[]): Promise<Map<string, SeasonStage>> {
  const out = new Map<string, SeasonStage>()
  if (leagueIds.length === 0) return out
  const rows = await prisma.redraftSeason.findMany({
    where: { leagueId: { in: leagueIds } },
    select: { leagueId: true, season: true, status: true, currentWeek: true },
  })
  for (const id of leagueIds) out.set(id, seasonStage(rows.filter((r) => r.leagueId === id)))
  return out
}

export function isPlainRedraft(league: FormatFields): boolean {
  return checklistFormat(league) === 'redraft'
}

export type WeeklyChecklistView =
  | { applies: false; reason: 'not_redraft' | 'no_season' | 'not_in_season' }
  | { applies: true; week: number; format: ChecklistFormat; items: ChecklistItem[] }

export async function readWeeklyChecklist(leagueId: string, now = new Date()): Promise<WeeklyChecklistView | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      platform: true, leagueType: true, leagueVariant: true, isDynasty: true, bestBallMode: true, guillotineMode: true,
      sport: true, settings: true, tradeDeadlineWeek: true,
    },
  })
  if (!league) return null
  // A zombie week runs on the zombie engine's own tables, not the redraft season this checklist reads below.
  if (resolveWriteAuthority(league) === 'NATIVE' && String(league.leagueVariant ?? '').trim().toLowerCase() === ZOMBIE_VARIANT) {
    return readZombieChecklist(leagueId)
  }
  const format = checklistFormat(league)
  // `not_redraft` is kept as the wire value: it means "a format this checklist does not cover".
  if (!format) return { applies: false, reason: 'not_redraft' }

  const season = await prisma.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: { season: 'desc' },
    select: { id: true, season: true, status: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })
  if (!season) return { applies: false, reason: 'no_season' }
  if (!RUNNING_SEASON.has(String(season.status).toLowerCase()) || season.currentWeek < 1) return { applies: false, reason: 'not_in_season' }

  const week = season.currentWeek
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000)
  const [lastWeekMatchups, redraftPending, redraftProcessed, rosters, redraftTrades, teams, wirePending, wireProcessed, leagueTrades] = await Promise.all([
    week > 1
      ? prisma.redraftMatchup.findMany({ where: { seasonId: season.id, week: week - 1 }, select: { status: true } })
      : Promise.resolve([] as Array<{ status: string }>),
    prisma.redraftWaiverClaim.findMany({ where: { seasonId: season.id, status: 'pending' }, select: { submittedAt: true } }),
    prisma.redraftWaiverClaim.count({ where: { seasonId: season.id, status: { not: 'pending' }, processedAt: { gte: weekAgo } } }),
    prisma.redraftRoster.findMany({
      where: { seasonId: season.id },
      select: {
        id: true, teamName: true, ownerName: true, isEliminated: true,
        // Slot types are position codes (QB, RB, FLX…) in redraft, so starters are "not a reserve slot".
        players: { where: { droppedAt: null }, select: { playerName: true, slotType: true, injuryStatus: true, byeWeek: true } },
      },
    }),
    // Accepted by both sides, held for the commissioner. A league-vote trade waits on the league, not on you.
    prisma.redraftTradeProposal.count({
      where: { seasonId: season.id, status: 'pending', acceptedAt: { not: null }, vetoMode: 'commissioner' },
    }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { id: true, teamName: true } }),
    // The waiver wire and the trade flow leagues use today. Until 2026-12-30 only the redraft tables above were read,
    // so this checklist said "no claims, no trades" whatever was waiting. A claim or trade lives in one table only.
    prisma.waiverClaim.findMany({ where: { leagueId, status: 'pending' }, select: { createdAt: true } }),
    prisma.waiverClaim.count({ where: { leagueId, status: { in: ['processed', 'failed'] }, processedAt: { gte: weekAgo } } }),
    prisma.afLeagueTrade.count({ where: { leagueId, status: 'awaiting_commissioner' } }),
  ])
  const pendingClaims = [...redraftPending, ...wirePending.map((c) => ({ submittedAt: c.createdAt }))]
  const processedClaimsLast7Days = redraftProcessed + wireProcessed
  const tradesAwaitingReview = redraftTrades + leagueTrades

  // The same layout the scoring engine and the lineup validator size a lineup by.
  const required = [...resolveRedraftRosterConfig(String(league.sport ?? 'NFL'), league.settings).starterCapacities.values()].reduce((a, b) => a + b, 0)
  // A team that is out — chopped in guillotine, knocked out of the playoffs — sets no lineup.
  const lineups = rosters.filter((r) => r.isEliminated !== true).map((r) => {
    const starters = r.players.filter((p) => isStarterSlot(p.slotType))
    return {
      teamName: r.teamName || r.ownerName || 'Unnamed team',
      required,
      filled: starters.length,
      unavailable: starters.filter((p) => isUnavailable(p, week)).map((p) => p.playerName),
    }
  })

  // Guillotine: who was chopped after last week (the chop audit's own rows, found the way it writes them),
  // and any tie held for the commissioner.
  let lastWeekChopped: string[] = []
  let chopTiebreak: { week: number; deadline: Date } | null = null
  if (format === 'guillotine') {
    chopTiebreak = waitingChopTiebreak(league.settings, season.season, now)
    const guillotineSeasonId = week > 1 ? await findGuillotineSeasonId(leagueId, season.season) : null
    if (guillotineSeasonId) {
      const chopped = await prisma.guillotineElimination.findMany({
        where: { seasonId: guillotineSeasonId, scoringPeriod: week - 1 },
        select: { eliminatedTeamName: true },
      })
      lastWeekChopped = chopped.map((c) => c.eliminatedTeamName || 'Unnamed team')
    }
  }

  return {
    applies: true,
    week,
    format,
    items: [
      ...(format === 'pirate' ? await readPirateChecklist(leagueId, now) : []),
      ...buildWeeklyChecklist(
      {
        leagueId,
        week,
        totalWeeks: season.totalWeeks,
        playoffStartWeek: season.playoffStartWeek,
        lastWeekMatchups,
        pendingClaims,
        processedClaimsLast7Days,
        lineups,
        tradesAwaitingReview,
        tradeDeadlineWeek: league.tradeDeadlineWeek ?? null,
        dues: readDues(league.settings, teams, season.season),
        format,
        lineupsSetThemselves: format === 'best_ball' || lineupSetsItself(league),
        lastWeekChopped,
        chopTiebreak,
      },
      now,
      ),
    ],
  }
}

async function readPirateChecklist(leagueId: string, now: Date): Promise<ChecklistItem[]> {
  const state = await pirateWeekState(leagueId)
  const href = `/league/${encodeURIComponent(leagueId)}?tab=pirate`
  const [total, protectedTeams, pending, overdue, reversedScores, overRoster] = await Promise.all([
    prisma.redraftRoster.count({ where: { seasonId: state.season.id, isEliminated: false } }),
    prisma.pirateProtectionSet.count({ where: { leagueId, seasonId: state.season.id, week: state.week, status: 'active' } }),
    prisma.pirateClaim.count({ where: { leagueId, seasonId: state.season.id, status: { in: ['awaiting_selection', 'pending', 'countered', 'queued'] } } }),
    prisma.pirateClaim.count({ where: { leagueId, seasonId: state.season.id, OR: [
      { status: 'selection_expired' },
      { status: { in: ['pending', 'countered'] }, deadlineAt: { lte: new Date(now.getTime() - 30 * 60_000) } },
    ] } }),
    prisma.pirateClaim.findMany({
      where: { leagueId, seasonId: state.season.id, status: 'transferred' },
      select: { winnerRosterId: true,
        matchup: { select: { status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } },
        playoffMatchup: { select: { status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } },
      },
    }),
    countOverduePirateRosters(state.league, state.season.id, now),
  ])
  const reversals = reversedScores.filter((row) => {
    const matchup = row.matchup ?? row.playoffMatchup
    if (!matchup || matchup.status !== 'final' || matchup.homeScore == null || matchup.awayScore == null) return false
    const winner = matchup.homeScore === matchup.awayScore ? null
      : matchup.homeScore > matchup.awayScore ? matchup.homeRosterId : matchup.awayRosterId
    return winner !== row.winnerRosterId
  }).length
  const items: ChecklistItem[] = [{
    id: 'pirate_claims', href, status: pending ? 'heads_up' : 'done',
    title: { en: 'Pirate claims', es: 'Reclamos piratas' },
    detail: { en: `${pending} awaiting a manager or automatic transfer.`, es: `${pending} en espera de un mánager o de un traspaso automático.` },
  }]
  if (state.enabled) items.unshift({
    id: 'pirate_protections', href, status: state.lockAt ? protectedTeams >= total ? 'done' : 'heads_up' : 'todo',
    title: { en: `Week ${state.week} protections`, es: `Protecciones de la semana ${state.week}` },
    detail: state.lockAt
      ? { en: `${protectedTeams} of ${total} teams saved a protection list.`, es: `${protectedTeams} de ${total} equipos guardaron sus protecciones.` }
      : { en: 'The scoring schedule is missing. Confirm it before the protection deadline.', es: 'Falta el calendario. Confírmalo antes de la fecha límite de protección.' },
  })
  if (overdue || reversals || overRoster) items.push({
    id: 'pirate_review', href, status: 'todo',
    title: { en: 'Review Pirate exceptions', es: 'Revisa las excepciones piratas' },
    detail: {
      en: `${overdue} overdue claims, ${reversals} score correction reversals and ${overRoster} teams over the roster limit to review.`,
      es: `${overdue} reclamos vencidos, ${reversals} correcciones de resultados y ${overRoster} equipos por encima del límite de plantilla por revisar.`,
    },
  })
  return items
}

const ZOMBIE_VARIANT = 'zombie'

/** Big drops with the names a commissioner knows. Off (and one small read) until they set a line. */
async function readZombieBigDrops(leagueId: string) {
  const flags = await evaluateDangerousDrops(leagueId)
  if (!flags.length) return []
  const [rosters, teams] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true, redraftRoster: { select: { teamName: true, ownerName: true } } }, orderBy: { id: 'asc' } }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { id: true, teamName: true, ownerName: true, externalId: true, platformUserId: true, claimedByUserId: true } }),
  ])
  const names = zombieRosterDisplayNames(rosters, teams)
  return flags.map((f) => ({ team: names[f.rosterId] ?? 'A team', player: f.playerName ?? 'a player', average: f.estimatedValue }))
}

/** The zombie league's week: the four states in which its engine waits for a person (./zombieWeeklyChecklist.ts). */
async function readZombieChecklist(leagueId: string): Promise<WeeklyChecklistView> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId }, select: { id: true, status: true, currentWeek: true, correctionHoldFromWeek: true } })
  if (!z) return { applies: false, reason: 'no_season' }
  if (z.currentWeek < 1) return { applies: false, reason: 'not_in_season' }
  const [hold, whisperer, bigDrops] = await Promise.all([
    readSettlementHold(z.id),
    prisma.zombieRoleWorkflow.findFirst({ where: { zombieLeagueId: z.id, kind: 'initial_offer', status: 'review_required' }, select: { id: true } }),
    // A heads-up, so its failure is logged and the checklist still loads.
    readZombieBigDrops(leagueId).catch((error) => {
      console.warn('[weekly-checklist] zombie big drops failed', { leagueId, error: error instanceof Error ? error.message : String(error) })
      return []
    }),
  ])
  return {
    applies: true,
    week: z.currentWeek,
    format: 'zombie',
    items: buildZombieWeeklyChecklist({
      leagueId,
      week: z.currentWeek,
      paused: z.status === 'paused',
      hold: hold ? { week: hold.week, reasonText: hold.reason.text } : null,
      correctionFromWeek: z.correctionHoldFromWeek,
      whispererReviewNeeded: Boolean(whisperer),
      bigDrops,
    }),
  }
}

/**
 * Unpaid teams by the SAME rule the action queue uses (lib/commissioner-workspace/inboxTasks.ts): a
 * team is paid when its entry says `paid`, or lists this season in `paidSeasons`. Null when the
 * league does not track dues.
 */
export function readDues(settings: unknown, teams: Array<{ id: string; teamName: string | null }>, season: number): { unpaid: string[]; total: number } | null {
  const s = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  const dues = s.dues_tracker && typeof s.dues_tracker === 'object' ? (s.dues_tracker as Record<string, unknown>) : null
  if (!dues || dues.enabled !== true || !teams.length) return null
  const entries = new Map(
    (Array.isArray(dues.entries) ? dues.entries : []).map((e) => {
      const r = e && typeof e === 'object' ? (e as Record<string, unknown>) : {}
      return [String(r.teamId), r] as const
    }),
  )
  const unpaid = teams.filter((t) => {
    const e = entries.get(t.id)
    return !(e && (Array.isArray(e.paidSeasons) && e.paidSeasons.length ? e.paidSeasons.map(Number).includes(Math.max(Number(dues.season) || 0, season)) : e.paid === true))
  })
  return { unpaid: unpaid.map((t) => t.teamName ?? 'Unnamed team'), total: teams.length }
}
