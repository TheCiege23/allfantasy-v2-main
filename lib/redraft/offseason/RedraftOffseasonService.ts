import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { EVENT, getPlatformEvents } from '@/lib/events'
import { publishLeagueFanoutEvent } from '@/lib/league-events/publisher'
import { transitionLeagueStateInTransaction } from '@/server/services/leagueLifecycleService'
import { isNativeTournamentLeague } from '@/lib/bestball/tournamentCalendar'
import { isSeasonTotalBestBallLeague } from '@/lib/bestball/seasonTotalLeague'
import { readNativeTournamentResult } from '@/lib/bestball/nativeTournamentResult'
import { auditUserId } from '@/lib/league/systemActor'

export type EnterRedraftOffseasonResult = {
  ok: true
  snapshotId: string
  alreadyInOffseason: boolean
  /** The archived season year — what the record book and awards engines key on, as a string. */
  season: number
} | {
  ok: false
  code: 'SEASON_NOT_FOUND' | 'SEASON_NOT_COMPLETE' | 'LEAGUE_NOT_COMPLETED' | 'TOURNAMENT_RESULT_INCOMPLETE'
}

/**
 * Creates the immutable season-summary boundary and enters offseason. The existing
 * LeagueSeason schema preserves standings, roster composition, manager/franchise
 * display values, scoring format, and completion status. Rich transaction and
 * bracket history remain in their season-scoped source tables until a wider
 * snapshot schema is migrated.
 */
export async function enterRedraftOffseason(
  seasonId: string,
  actorUserId: string,
  options: {
    /**
     * Season roster ids, first place first, for a format that has neither a bracket nor a
     * tournament to read the finish from — guillotine ranks by survival, not by wins. Rosters it
     * omits follow in standings order.
     */
    finishOrder?: string[]
  } = {},
): Promise<EnterRedraftOffseasonResult> {
  const season = await prisma.redraftSeason.findUnique({
    where: { id: seasonId },
    select: {
      id: true,
      leagueId: true,
      season: true,
      sport: true,
      status: true,
      updatedAt: true,
      rosters: {
        orderBy: [{ wins: 'desc' }, { pointsFor: 'desc' }],
        select: {
          id: true,
          ownerId: true,
          ownerName: true,
          teamName: true,
          avatarUrl: true,
          wins: true,
          losses: true,
          ties: true,
          pointsFor: true,
          pointsAgainst: true,
          playoffSeed: true,
          players: {
            where: { droppedAt: null },
            orderBy: { addedAt: 'asc' },
            select: { playerId: true, playerName: true, position: true, team: true, slotType: true },
          },
        },
      },
      playoffBracket: { select: { id: true, status: true, structure: true } },
    },
  })
  if (!season) return { ok: false, code: 'SEASON_NOT_FOUND' }
  if (season.status !== 'complete') return { ok: false, code: 'SEASON_NOT_COMPLETE' }

  const league = await prisma.league.findUnique({
    where: { id: season.leagueId },
    select: {
      lifecycleState: true,
      bbContestId: true,
      bestBallMode: true,
      settings: true,
      bbTiebreaker: true,
      platformLeagueId: true,
      scoring: true,
      isDynasty: true,
      settingsSnapshotVersion: true,
      teams: {
        select: { id: true, claimedByUserId: true, platformUserId: true, teamName: true, ownerName: true },
      },
    },
  })
  if (!league || (league.lifecycleState !== 'completed' && league.lifecycleState !== 'offseason')) {
    return { ok: false, code: 'LEAGUE_NOT_COMPLETED' }
  }

  const existing = await prisma.leagueSeason.findUnique({
    where: { leagueId_season: { leagueId: season.leagueId, season: season.season } },
  })
  if (existing && league.lifecycleState === 'offseason') {
    /*
     * A re-run on an archived season still repairs its `SeasonResult` rows — from the archive's own
     * `teamRecords`, so the champion it names is the one the snapshot already recorded.
     */
    const archived = readArchivedSeasonResultSources(existing.teamRecords)
    if (archived.length > 0) {
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        await upsertNativeSeasonResults(tx, season.leagueId, season.season, archived)
      })
    }
    return { ok: true, snapshotId: existing.id, alreadyInOffseason: true, season: season.season }
  }

  const nativeTournament = isNativeTournamentLeague(league)
  const contest = nativeTournament && league.bbContestId
    ? await prisma.bestBallContest.findUnique({ where: { id: league.bbContestId }, include: { entries: true } })
    : null
  const tournament = nativeTournament ? readNativeTournamentResult(contest, season.rosters.map(r => r.id),
    league.bbTiebreaker === 'max_week' || league.bbTiebreaker === 'points_for' ? league.bbTiebreaker : 'advance_all') : null
  if (nativeTournament && !tournament) return { ok: false, code: 'TOURNAMENT_RESULT_INCOMPLETE' }

  const teamByOwner = new Map<string, (typeof league.teams)[number]>()
  for (const team of league.teams) {
    if (team.claimedByUserId) teamByOwner.set(team.claimedByUserId, team)
    if (team.platformUserId) teamByOwner.set(team.platformUserId, team)
  }
  /*
   * 🛑 THE CHAMPION WAS THE REGULAR-SEASON LEADER. `champion` was `records[0]`, and records
   * were ordered by wins then points — so `LeagueSeason.championName`,
   * `FranchiseSeason.wonChampionship` and every career rank built on them credited the top seed,
   * whoever actually won the bracket. The playoff finalizer already wrote the real result into
   * the bracket's `structure` (`championRosterId`, `runnerUpRosterId`, `finalStandings` with a
   * finish per team); it is read here, and the standings order is only the fallback for a
   * season that finished without a bracket.
   */
  const bracketResult = readBracketResult(season.playoffBracket?.structure)
  const finishIndex = !tournament && !bracketResult && options.finishOrder?.length
    ? new Map(options.finishOrder.map((id, index) => [id, index]))
    : null
  const rankByPoints = isSeasonTotalBestBallLeague(league)
  const regularOrder = rankByPoints
    ? [...season.rosters].sort((a, b) => b.pointsFor - a.pointsFor || a.id.localeCompare(b.id))
    : season.rosters
  // A survival finish has no regular-season table to lead; naming one would be noise.
  const standingsLeader = finishIndex ? null : regularOrder[0] ?? null
  const ranked = tournament
    ? [...season.rosters].sort((a, b) => tournament.finishByRosterId.get(a.id)! - tournament.finishByRosterId.get(b.id)!)
    : finishIndex
    ? regularOrder
        .map((roster, index) => ({ roster, index, finish: finishIndex.get(roster.id) }))
        .sort((a, b) => (a.finish ?? Number.MAX_SAFE_INTEGER) - (b.finish ?? Number.MAX_SAFE_INTEGER) || a.index - b.index)
        .map((row) => row.roster)
    : bracketResult
    ? regularOrder
        .map((roster, index) => ({ roster, index, finish: bracketResult.finishByRosterId.get(roster.id) }))
        .sort((a, b) => (a.finish ?? Number.MAX_SAFE_INTEGER) - (b.finish ?? Number.MAX_SAFE_INTEGER) || a.index - b.index)
        .map((row) => row.roster)
    : regularOrder
  const records = ranked.map((roster, index) => {
    const franchise = teamByOwner.get(roster.ownerId)
    return {
      snapshotVersion: 1,
      ...(rankByPoints ? { regularStandingsBasis: 'points' } : {}),
      seasonId: season.id,
      sport: season.sport,
      settingsVersion: league.settingsSnapshotVersion ?? null,
      franchiseId: franchise?.id ?? null,
      franchiseName: franchise?.teamName ?? roster.teamName ?? roster.ownerName,
      managerUserId: roster.ownerId,
      ownerId: roster.ownerId,
      managerAvatar: roster.avatarUrl,
      teamName: roster.teamName,
      isChampion: tournament ? tournament.championRosterIds.includes(roster.id) : bracketResult ? roster.id === bracketResult.championRosterId : index === 0,
      isRunnerUp: tournament ? tournament.runnerUpRosterIds.includes(roster.id) : bracketResult ? roster.id === bracketResult.runnerUpRosterId : index === 1,
      managerName: roster.ownerName,
      rosterId: roster.id,
      rank: tournament?.finishByRosterId.get(roster.id) ?? index + 1,
      tournamentContestId: contest?.id ?? null,
      tournamentRound: tournament?.entryByRosterId.get(roster.id)?.currentRound ?? null,
      tournamentPoints: tournament?.entryByRosterId.get(roster.id)?.totalPoints ?? null,
      tournamentChampion: tournament?.championRosterIds.includes(roster.id) ?? false,
      wins: roster.wins,
      losses: roster.losses,
      ties: roster.ties,
      pointsFor: roster.pointsFor,
      pointsAgainst: roster.pointsAgainst,
      playoffSeed: roster.playoffSeed,
      players: roster.players,
      playoffBracketId: season.playoffBracket?.id ?? null,
      playoffBracketStatus: season.playoffBracket?.status ?? null,
      completedAt: season.updatedAt.toISOString(),
    }
  })
  const champion = tournament ? records.find(r => tournament.championRosterIds.includes(r.rosterId)) : bracketResult
    ? records.find((r) => r.rosterId === bracketResult.championRosterId) ?? records[0]
    : records[0]
  const runnerUp = tournament ? records.find(r => tournament.runnerUpRosterIds.includes(r.rosterId)) : bracketResult
    ? records.find((r) => r.rosterId === bracketResult.runnerUpRosterId) ?? records[1]
    : records[1]
  const championNames = tournament ? records.filter(r => tournament.championRosterIds.includes(r.rosterId)).map(r => r.franchiseName).join(" & ") : champion?.franchiseName
  const regularSeasonWinner = !tournament && standingsLeader
    ? records.find((r) => r.rosterId === standingsLeader.id) ?? null
    : null

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`season-archive:${seasonId}`}, 0))`
    let snapshot = await tx.leagueSeason.findUnique({ where: { leagueId_season: { leagueId: season.leagueId, season: season.season } } })
    let created = false
    if (!snapshot) {
      snapshot = await tx.leagueSeason.create({
        data: {
          leagueId: season.leagueId,
          season: season.season,
          platformLeagueId: league.platformLeagueId,
          status: 'complete',
          championTeamId: tournament && tournament.championRosterIds.length > 1 ? null : champion?.franchiseId ?? null,
          championName: championNames ?? null,
          runnerUpName: runnerUp?.franchiseName ?? null,
          regularSeasonWinnerName: regularSeasonWinner?.franchiseName ?? null,
          teamRecords: records as unknown as Prisma.InputJsonValue,
          teamCount: records.length,
          scoringFormat: league.scoring,
          isDynasty: league.isDynasty,
        },
      })
      created = true

      // Phase 0 rank fix companion: `FranchiseSeason` (the table
      // `loadCareerLedger` reads for the career-rank calc) has never
      // been written anywhere in the codebase — native leagues silently
      // scored 0 toward rank. Write it here, from the SAME `records`/
      // `champion`/`runnerUp` this function already computed for
      // `LeagueSeason.teamRecords`, so the two models never disagree about
      // who the champion was. `madePlayoffs` is derived the same way the
      // legacy rank engine (`computeAndSaveRank.ts`) already does — a real
      // playoff seed assigned. Known limitation: only newly-completed
      // seasons from this point forward get a row; already-offseason
      // seasons short-circuit above (line ~83) before reaching this
      // transaction, so a real backfill for those is a separate, disclosed
      // follow-up, not attempted here.
      for (const record of records) {
        if (!record.rosterId) continue
        await tx.franchiseSeason.upsert({
          where: { leagueId_rosterId_season: { leagueId: season.leagueId, rosterId: record.rosterId, season: season.season } },
          update: {
            userId: record.managerUserId ?? null,
            wins: record.wins,
            losses: record.losses,
            ties: record.ties,
            pointsFor: record.pointsFor,
            pointsAgainst: record.pointsAgainst,
            madePlayoffs: tournament ? (record.tournamentRound ?? 1) > 1 : record.playoffSeed != null && record.playoffSeed > 0,
            wonChampionship: tournament ? record.tournamentChampion : record.rosterId === champion?.rosterId,
            runnerUp: tournament ? tournament.runnerUpRosterIds.includes(record.rosterId) : record.rosterId === runnerUp?.rosterId,
            finalRank: record.rank,
          },
          create: {
            leagueId: season.leagueId,
            rosterId: record.rosterId,
            userId: record.managerUserId ?? null,
            season: season.season,
            wins: record.wins,
            losses: record.losses,
            ties: record.ties,
            pointsFor: record.pointsFor,
            pointsAgainst: record.pointsAgainst,
            madePlayoffs: tournament ? (record.tournamentRound ?? 1) > 1 : record.playoffSeed != null && record.playoffSeed > 0,
            wonChampionship: tournament ? record.tournamentChampion : record.rosterId === champion?.rosterId,
            runnerUp: tournament ? tournament.runnerUpRosterIds.includes(record.rosterId) : record.rosterId === runnerUp?.rosterId,
            finalRank: record.rank,
          },
        })
      }

      await tx.leagueAuditLog.create({
        data: {
          leagueId: season.leagueId,
          // FK-constrained to AppUser; a `system:` actor is not one. See
          // lib/league/systemActor — this is what killed the first end-to-end
          // season run, mid-transaction, after the champion was already crowned.
          userId: auditUserId(actorUserId),
          actionType: 'season_snapshot_created',
          entityType: 'league_season',
          entityId: snapshot.id,
          afterState: { seasonId, season: season.season, snapshotId: snapshot.id },
          metadata: { idempotencyKey: `season-snapshot:${seasonId}`, source: 'engine:redraft-offseason' },
        },
      })
      await getPlatformEvents().emitInTx(tx, EVENT.SEASON_SNAPSHOT_CREATED, {
        leagueId: season.leagueId,
        seasonId,
        actor: { type: 'commissioner', id: actorUserId },
        idempotencyKey: `season-snapshot:${seasonId}`,
        source: 'engine:redraft-offseason',
        subjects: [{ kind: 'season_snapshot', id: snapshot.id }],
        payload: { seasonId, snapshotId: snapshot.id },
      })
    }

    /*
     * The record book and season awards read `SeasonResult`, which only the import paths ever
     * wrote — so a native league's record book was empty. Written OUTSIDE `if (!snapshot)` on
     * purpose: an archive another finalizer committed first must not leave these missing, and the
     * upsert on the unique key makes a retry a repair rather than a duplicate.
     */
    await upsertNativeSeasonResults(tx, season.leagueId, season.season, records)

    if (league.lifecycleState === 'completed') {
      await transitionLeagueStateInTransaction(tx, {
        leagueId: season.leagueId,
        nextState: 'offseason',
        actorUserId,
        source: 'engine:redraft-offseason',
        idempotencyKey: `offseason-enter:${seasonId}`,
        metadata: { seasonId, snapshotId: snapshot.id },
      })
      await getPlatformEvents().emitInTx(tx, EVENT.LEAGUE_ENTERED_OFFSEASON, {
        leagueId: season.leagueId,
        seasonId,
        actor: { type: 'commissioner', id: actorUserId },
        idempotencyKey: `league-offseason:${seasonId}`,
        source: 'engine:redraft-offseason',
        subjects: [{ kind: 'season_snapshot', id: snapshot.id }],
        payload: { seasonId, snapshotId: snapshot.id },
      })
    }
    return { snapshot, created }
  })

  await publishLeagueFanoutEvent({
    leagueId: season.leagueId,
    eventType: 'league_entered_offseason',
    // The champion is named in the one message every member receives at season's end — nothing
    // else announced the result (the playoff events go to the event log only).
    title: championNames ? `${championNames} won the championship` : 'League entered offseason',
    message: championNames
      ? `${championNames} are your ${season.season} champions. The league has entered the offseason — renewal and next-season planning are now available.`
      : 'The season is complete and the league has entered the offseason. Renewal and next-season planning are now available.',
    category: 'league_announcements',
    visibility: 'all_members',
    actorUserId,
    meta: { seasonId, snapshotId: result.snapshot.id },
    dedupeKey: `offseason-enter:${seasonId}`,
    actionHref: `/league/${season.leagueId}?tab=standings`,
    actionLabel: 'View season history',
  })

  return { ok: true, snapshotId: result.snapshot.id, alreadyInOffseason: !result.created, season: season.season }
}

/** One team's finished season, as `SeasonResult` needs it. `rosterId` is the season's RedraftRoster. */
export type NativeSeasonResultSource = {
  rosterId: string
  ownerId: string | null
  wins: number
  losses: number
  pointsFor: number
  pointsAgainst: number
  isChampion: boolean
}

/**
 * Upserts one `SeasonResult` per team of a finished native season.
 *
 * 🛑 KEYED BY THE LEAGUE'S GENERIC `Roster.id`, NEVER THE `RedraftRoster.id`. Every reader
 * (`buildSeasonResultManagerMap`, the record book, awards) resolves `SeasonResult.rosterId` through
 * the generic `Roster` rows to a manager, and a `RedraftRoster.id` changes every season, so keying
 * by it would split one manager's history into a stranger per year. The season's owner is matched
 * to `Roster.platformUserId` — the identity those readers use. An owner with no generic roster, or
 * one shared by two rosters, is SKIPPED rather than guessed: a row credited to the wrong manager is
 * worse than a missing one, and a later run can still fill it.
 */
export async function upsertNativeSeasonResults(
  tx: Prisma.TransactionClient,
  leagueId: string,
  seasonYear: number,
  sources: NativeSeasonResultSource[],
): Promise<{ written: number; skipped: number }> {
  if (sources.length === 0) return { written: 0, skipped: 0 }
  const rosters = await tx.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } })
  const rosterByOwner = new Map<string, string | null>()
  for (const roster of rosters) {
    if (!roster.platformUserId) continue
    // Two generic rosters for one owner is ambiguous; mark it so neither is chosen.
    rosterByOwner.set(roster.platformUserId, rosterByOwner.has(roster.platformUserId) ? null : roster.id)
  }

  const season = String(seasonYear)
  const used = new Set<string>()
  let written = 0
  let skipped = 0
  for (const source of sources) {
    const rosterId = source.ownerId ? rosterByOwner.get(source.ownerId) ?? null : null
    if (!rosterId || used.has(rosterId)) {
      skipped += 1
      continue
    }
    used.add(rosterId)
    const values = {
      wins: source.wins,
      losses: source.losses,
      pointsFor: source.pointsFor,
      pointsAgainst: source.pointsAgainst,
      champion: source.isChampion,
    }
    await tx.seasonResult.upsert({
      where: { uniq_season_result_league_season_roster: { leagueId, season, rosterId } },
      update: values,
      create: { leagueId, season, rosterId, ...values },
    })
    written += 1
  }
  if (skipped > 0) {
    console.warn('[redraft-offseason] season results skipped for unmapped owners', { leagueId, season, skipped })
  }
  return { written, skipped }
}

/** The per-team rows an existing `LeagueSeason.teamRecords` archive carries, for a repair run. */
export function readArchivedSeasonResultSources(teamRecords: unknown): NativeSeasonResultSource[] {
  if (!Array.isArray(teamRecords)) return []
  const out: NativeSeasonResultSource[] = []
  for (const row of teamRecords) {
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    if (typeof r.rosterId !== 'string' || !r.rosterId) continue
    const owner = typeof r.ownerId === 'string' ? r.ownerId : typeof r.managerUserId === 'string' ? r.managerUserId : null
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
    out.push({
      rosterId: r.rosterId,
      ownerId: owner,
      wins: num(r.wins),
      losses: num(r.losses),
      pointsFor: num(r.pointsFor),
      pointsAgainst: num(r.pointsAgainst),
      isChampion: r.isChampion === true,
    })
  }
  return out
}

type BracketResult = {
  championRosterId: string
  runnerUpRosterId: string | null
  finishByRosterId: Map<string, number>
}

/**
 * The finished bracket, as `finalizeNflRedraftPlayoffRuntimeSeason` wrote it into
 * `RedraftPlayoffBracket.structure`. Null when there is no finished bracket to read.
 */
export function readBracketResult(structure: unknown): BracketResult | null {
  if (!structure || typeof structure !== 'object' || Array.isArray(structure)) return null
  const s = structure as Record<string, unknown>
  const championRosterId = typeof s.championRosterId === 'string' && s.championRosterId ? s.championRosterId : null
  if (!championRosterId) return null
  const finishByRosterId = new Map<string, number>()
  if (Array.isArray(s.finalStandings)) {
    for (const row of s.finalStandings) {
      if (!row || typeof row !== 'object') continue
      const r = row as Record<string, unknown>
      if (typeof r.rosterId === 'string' && typeof r.finish === 'number' && Number.isFinite(r.finish)) {
        finishByRosterId.set(r.rosterId, r.finish)
      }
    }
  }
  const runnerUpRosterId = typeof s.runnerUpRosterId === 'string' && s.runnerUpRosterId ? s.runnerUpRosterId : null
  // A structure written without finalStandings still names the top two.
  if (!finishByRosterId.has(championRosterId)) finishByRosterId.set(championRosterId, 1)
  if (runnerUpRosterId && !finishByRosterId.has(runnerUpRosterId)) finishByRosterId.set(runnerUpRosterId, 2)
  return { championRosterId, runnerUpRosterId, finishByRosterId }
}