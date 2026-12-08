import 'server-only'
import type { Prisma, PrismaClient } from '@prisma/client'
import { BlueprintOperationError } from './seasonBlueprintStore'
import { seasonContractHash } from './seasonCalendarVerification'
import { readTournamentGameLineups } from './seasonGameLineupEvidence'
import { buildTournamentRotoPeriod, rankTournamentRoto, type TournamentRotoPeriod } from './seasonMlbRoto'
import type { SeasonStageManifest } from './seasonNativeContract'
import { loadHistoricalPeriod } from './seasonProviderScores'
import type { SeasonRules } from './seasonRules'
import { readSeasonLiveScores, seasonLiveScoreTarget, seasonRotoProof } from './seasonScoreLedger'

const conflict = (message: string) => new BlueprintOperationError(message, 409)

export async function readSeasonRotoCorrection(tx: Prisma.TransactionClient, input: {
  tournamentId: string; leagueId: string; seasonId: string; manifest: SeasonStageManifest
  rule: SeasonRules['calendar']['periods'][number]; periods: number[]; now: Date; scoreId?: string
}) {
  const { tournamentId, leagueId, seasonId, manifest, rule, periods, now, scoreId } = input
  const preset = manifest.config.mlbRoto!
  const [season, receipts, publication] = await Promise.all([
    tx.redraftSeason.findUnique({
      where: { id: seasonId }, include: { rosters: { include: { players: true }, orderBy: { id: 'asc' } } },
    }),
    readSeasonLiveScores(tx, [leagueId], periods, manifest.manifestHash, manifest.stage ?? 1),
    tx.tournamentAuditLog.findFirst({ where: { id: manifest.publicationId, tournamentId, action: 'season_rules_published' }, select: { data: true } }),
  ])
  const prior = receipts.get(seasonLiveScoreTarget(leagueId, rule.number))
  const original = prior && seasonRotoProof(prior.proof)
  if (season?.sport !== 'MLB' || !publication || !prior || !original || prior.id !== scoreId) {
    throw conflict('This league period is missing its finalized roto evidence.')
  }
  const lineup = prior.proof.source === 'reviewed_opening' ? undefined : prior.proof.rotoLineup
  const startsAt = new Date(rule.startsAt), endsAt = new Date(rule.endsAt)
  const individualGame = manifest.config.rules?.lineupLock === 'individual_game'
  if (!individualGame && !lineup) throw conflict('The original period lineup is unavailable for this roto correction.')
  if (now.getTime() < Date.parse(rule.finalizesAt)) throw conflict('The official correction window is still open.')
  const db = tx as PrismaClient
  const gameLineups = individualGame ? await readTournamentGameLineups(db, {
    sport: 'MLB', tournamentId, leagueId, seasonId, season: season.season, period: rule.number,
    manifestHash: manifest.manifestHash, startsAt, endsAt,
  }) : undefined
  const players = lineup ?? season.rosters.flatMap(roster => roster.players.map(player => ({
    ...player, droppedAt: player.droppedAt?.toISOString() ?? null,
  })))
  const calendar = (publication.data as { calendar?: { periods?: { number: number; games: number }[] } } | null)?.calendar
  const minimumGames = calendar?.periods?.find(period => period.number === rule.number)?.games ?? 1
  const measured = await loadHistoricalPeriod(db, {
    leagueId, seasonId, sport: 'MLB', season: season.season, week: rule.number,
    frozenTournament: { players, startsAt, endsAt, now, minimumGames, gameLineups },
  })
  if (!measured.slateFinal || !measured.correctionsReady || measured.missingPlayerIds.length) {
    throw conflict('Verified MLB boxes are incomplete for the original lineups. Check again when the feed refreshes.')
  }
  const rosterIds = season.rosters.map(roster => roster.id)
  let roto: TournamentRotoPeriod
  try { roto = buildTournamentRotoPeriod(preset, rosterIds, measured) }
  catch { throw conflict('The revised MLB boxes are missing category stats or contain duplicate contributions.') }
  const hash = seasonContractHash(roto)
  const originalHash = seasonContractHash({ ...original, teams: [...original.teams].sort((a, b) => a.rosterId.localeCompare(b.rosterId)) })
  if (hash === originalHash) throw conflict('The MLB feed has no new category totals for this period.')
  const cumulative: TournamentRotoPeriod[] = []
  for (const period of periods) {
    const receipt = receipts.get(seasonLiveScoreTarget(leagueId, period))
    if (!receipt) {
      if (period <= rule.number || periods.some(next => next > period && receipts.has(seasonLiveScoreTarget(leagueId, next)))) {
        throw conflict('A finalized period is missing from the roto round.')
      }
      break
    }
    const totals = period === rule.number ? roto : seasonRotoProof(receipt.proof)
    if (!totals) throw conflict('A finalized period is missing its roto categories.')
    cumulative.push(totals)
  }
  const points = (snapshots: TournamentRotoPeriod[]) =>
    new Map([...rankTournamentRoto(preset, rosterIds, snapshots)].map(([id, rank]) => [id, rank.total]))
  return { roto, hash, lineup, weeklyPoints: points([roto]), standings: points(cumulative) }
}
