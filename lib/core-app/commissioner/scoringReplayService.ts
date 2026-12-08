import 'server-only'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { readScoringType, resolveLeagueCategories, scoringTypesForSport, validateScoringTypeChange, applyScoringTypeChange } from '@/lib/category-scoring/leagueScoringType'
import { scoringRulesFingerprint } from '@/lib/bestball/resultRuleStamp'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { commissionerScoringForSeason, keepPriorCommissionerScoring } from '@/lib/redraft/commissionerScoringHistory'
import { positionPremiumChoices, replayPositionPremiums } from './positionPremiumReplay'
import { nativeSeatMap, NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { decidedParityIds, object } from './parityWorkflow'
import { replayRotoCategories, replayScoringWeight, rotoPeriodsFromMatchups, teamStats, type RotoReplayPeriod, type ScoreReplayRow } from './scoringReplay'

export type ReplayedRule = {
  kind: 'weight'
  key: string
  label: string
  before: number
  after: number
  basis: string
} | {
  kind: 'position'
  key: string
  label: string
  before: number
  after: number
  basis: string
} | {
  kind: 'roto'
  key: string
  label: string
  categories: string[]
  replacement?: string
  basis: string
}

type League = { id: string; sport?: string | null; platform: string | null; leagueType?: string | null; leagueVariant?: string | null
  bestBallMode?: boolean | null; guillotineMode?: boolean | null; survivorMode?: boolean | null; settings: unknown; medianGame?: boolean | null; scoring?: string | null }
type Season = { id: string; season: number; status: string; currentWeek: number; playoffStartWeek: number }
type Evidence = NonNullable<ReturnType<typeof replayScoringWeight> | ReturnType<typeof replayRotoCategories>>

export function replayedRuleLabel(rule: ReplayedRule) {
  if (rule.kind === 'position') return rule.label + ' from ' + rule.before + '× to ' + rule.after + '×'
  return rule.kind === 'roto' ? rule.replacement ? 'Replace ' + rule.label + ' with ' + rule.replacement + ' in roto scoring' : 'Remove ' + rule.label + ' from roto scoring'
    : 'Change ' + rule.label + ' from ' + rule.before + ' to ' + rule.after + ' points'
}

function mode(league: League) {
  if (!league.sport || !isNativePlatform(league.platform) || league.guillotineMode || league.survivorMode || isBestBallLeagueRow(league)) return null
  if (/zombie|pirate|tournament|devy|c2c|big.brother/i.test([league.leagueType, league.leagueVariant].join(' '))) return null
  const format = weeklyFormat(league)
  return format === 'roto' ? 'roto' : format === 'head-to-head' && readScoringType(league.settings).mode === 'points' && !/roto|categor|season.points/i.test(league.scoring ?? '') && !league.medianGame ? 'weight' : null
}

function basis(league: League, type: ReplayedRule['kind'], settings = league.settings) {
  if (type === 'roto') {
    const scoring = readScoringType(settings)
    return JSON.stringify([scoring.mode, scoring.presetId, resolveLeagueCategories(settings, scoring.presetId)?.map((cat) => cat.id)])
  }
  return scoringRulesFingerprint({ sport: league.sport!, settings })
}

export function applyReplayedRule(league: League, rule: ReplayedRule, season: number) {
  const family = rule.kind === 'position' ? 'weight' : rule.kind
  if (mode(league) !== family || basis(league, family) !== rule.basis) return null
  const previous = object(league.settings)
  if (rule.kind === 'position') {
    const candidate = positionPremiumChoices(league.sport!, previous).find(({ key, before, after }) =>
      key === rule.key && before === rule.before && after === rule.after)
    return candidate ? keepPriorCommissionerScoring(previous, { ...previous, positionPremium: candidate.premium }, season) : null
  }
  if (rule.kind === 'roto') {
    const validation = validateScoringTypeChange(league.sport, { categoryIds: rule.categories }, readScoringType(previous))
    return validation.ok ? keepPriorCommissionerScoring(previous, applyScoringTypeChange(previous, validation.next, null), season) : null
  }
  const scoring = resolveLeagueScoringRules({ sport: league.sport!, settings: previous })
  if (!scoring || scoring.fantraxSoccer) return null
  const category = scoring.categories.find(({ key }) => key === rule.key)
  if (!category && rule.key !== 'te_premium') return null
  if ((category ? scoring.overrides[rule.key] ?? category.defaultPoints : 0) !== rule.before) return null
  const sportConfig = { ...object(previous.sportConfig), categoryPoints: { ...scoring.overrides, [rule.key]: rule.after },
    ...(rule.key === 'te_premium' ? { enableTEPremium: rule.after !== 0 } : {}) }
  const nfl = object(previous.nfl_scoring_config)
  return keepPriorCommissionerScoring(previous, { ...previous, sportConfig,
    ...(rule.key === 'te_premium' && Object.keys(nfl).length
      ? { nfl_scoring_config: { ...nfl, rules: { ...object(nfl.rules), te_premium: rule.after } } } : {}),
  }, season)
}

async function receptionsByTightEnds(db: Prisma.TransactionClient, league: League, season: number, games: ScoreReplayRow[]) {
  const seats = nativeSeatMap([...new Set(games.flatMap((game) => game.awayRosterId ? [game.homeRosterId, game.awayRosterId] : [game.homeRosterId]))])
  const weeks = [...new Set(games.map((row) => row.week))]
  const sport = league.sport!
  const rows = await db.leaguePlayerWeeklyScore.findMany({ where: { leagueId: league.id, source: NATIVE_PLAYER_SCORE_SOURCE,
    seasonYear: season, week: { in: weeks }, isStarter: true, isFinalized: true, rosterId: { in: [...seats.keys()] } },
    select: { playerId: true, week: true, rosterId: true }, take: 9000 })
  const players = [...new Set(rows.map((row) => row.playerId))]
  if (!players.length || rows.length === 9000) return new Map<string, number>()
  const [positions, stats] = await Promise.all([
    db.playerWeekPosition.findMany({ where: { sport, season, week: { in: weeks }, playerId: { in: players }, frozen: true },
      select: { playerId: true, week: true, position: true } }),
    db.playerWeeklyScore.findMany({ where: { sport, season, week: { in: weeks }, playerId: { in: players }, isFinalized: true },
      select: { playerId: true, week: true, stats: true } }),
  ])
  const pos = new Map(positions.map((row) => [row.week + ':' + row.playerId, row.position]))
  const rec = new Map(stats.map((row) => [row.week + ':' + row.playerId, object(row.stats)]))
  const totals = new Map<string, { count: number; sum: number; incomplete: boolean }>()
  for (const row of rows) {
    const id = row.week + ':' + seats.get(row.rosterId!)
    const player = row.week + ':' + row.playerId
    const current = totals.get(id) ?? { count: 0, sum: 0, incomplete: false }
    const position = pos.get(player)
    const raw = rec.get(player)
    current.count += 1
    if (!position || !raw) current.incomplete = true
    else if (position.toUpperCase().split(/[/, ]+/).includes('TE')) current.sum += Number(raw.rec ?? raw.receptions ?? 0)
    totals.set(id, current)
  }
  const verified = new Map<string, number>()
  for (const game of games) for (const [id, side] of [[game.homeRosterId, 'home'], [game.awayRosterId, 'away']] as const) {
    if (!id) continue
    const key = game.week + ':' + id
    const count = object(object(object(game.lineupSnapshots).redraftScoring)[side]).starterCount
    const row = totals.get(key)
    if (row && !row.incomplete && row.count === count && Number.isFinite(row.sum)) verified.set(key, row.sum)
  }
  return verified
}

async function rotoPeriods(db: Prisma.TransactionClient, leagueId: string, season: Season, games: ScoreReplayRow[]) {
  const [results, historical, seats] = await Promise.all([
    db.teamWeekResult.findMany({ where: { leagueId, status: 'final', season: season.season }, select: {
      week: true, rosterId: true, categoryBreakdown: true,
    }, take: 1500, orderBy: { week: 'asc' } }),
    db.redraftRoster.findMany({ where: { seasonId: season.id }, select: { id: true, ownerId: true } }),
    db.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true, platformUserId: true, managerUserId: true } }),
  ])
  if (!results.length) return rotoPeriodsFromMatchups(games)
  if (results.length === 1500) return []
  const ids = new Set(historical.map((row) => row.id))
  const bridge = new Map<string, string>()
  for (const seat of seats) {
    const owned = historical.filter((row) => row.ownerId === (seat.managerUserId ?? seat.platformUserId))
    const rosterId = seat.redraftRosterId && ids.has(seat.redraftRosterId) ? seat.redraftRosterId : owned.length === 1 ? owned[0].id : null
    if (rosterId) bridge.set(seat.id, rosterId)
  }
  const entries: RotoReplayPeriod[] = []
  for (const row of results) {
    const team = bridge.get(row.rosterId)
    const stats = Object.entries(object(object(row.categoryBreakdown).teamStats))
    if (!team || !stats.length || !stats.every(([, value]) => typeof value === 'number' && Number.isFinite(value))) continue
    entries.push({ team, week: row.week, stats: Object.fromEntries(stats) as Record<string, number> })
  }
  return new Set(entries.map((row) => row.team)).size === historical.length ? entries : []
}

export async function findScoringReplay(db: Prisma.TransactionClient, league: League, canPrepare: (db: Prisma.TransactionClient, season: Season) => Promise<boolean>, requestedId?: string) {
  const type = mode(league)
  if (!type) return null
  const sport = league.sport!
  const seasons = await db.redraftSeason.findMany({ where: { leagueId: league.id }, orderBy: { season: 'desc' }, take: 3,
    select: { id: true, season: true, status: true, currentWeek: true, playoffStartWeek: true } })
  const latest = seasons[0]
  if (!latest) return null
  const currentBasis = basis(league, type)
  if (!currentBasis) return null
  for (const season of seasons) {
    if (!['complete', 'completed'].includes(season.status)) continue
    if (basis(league, type, commissionerScoringForSeason(league.settings, season.season)) !== currentBasis) continue
    const rows = await db.redraftMatchup.findMany({
      where: { leagueId: league.id, seasonId: season.id, type: 'regular', isMedianMatchup: false, awayRosterId: { not: null } },
      select: { week: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, lineupSnapshots: true, status: true },
      take: 1500, orderBy: [{ week: 'asc' }, { id: 'asc' }],
    })
    if (rows.length === 1500) continue
    const unfinished = new Set(rows.filter((row) => row.status !== 'final').map((row) => row.week))
    const games = rows.filter((row) => !unfinished.has(row.week))
    const candidates: { rule: ReplayedRule; evidence: Evidence }[] = []
    const add = (rule: ReplayedRule, evidence: Evidence | null) => {
      if (evidence && evidence.beforeSpread - evidence.afterSpread >= (rule.kind === 'roto' ? 0.08 : 1)) candidates.push({ rule, evidence })
    }
    if (type === 'roto') {
      const scoring = readScoringType(league.settings)
      const categories = resolveLeagueCategories(league.settings, scoring.presetId)
      const catalog = scoringTypesForSport(sport).catalog
      const allowed = new Set(catalog.map((item) => item.id))
      if (!categories || categories.length < 4) continue
      const periods = await rotoPeriods(db, league.id, season, games)
      for (const removed of categories) {
        const remaining = categories.filter((cat) => cat.id !== removed.id)
        if (!remaining.every((cat) => allowed.has(cat.id))) continue
        if (remaining.length >= 4) add({ kind: 'roto', key: removed.id, label: removed.label, categories: remaining.map((cat) => cat.id), basis: currentBasis },
          replayRotoCategories(periods, categories, remaining))
        for (const replacement of catalog.filter((cat) => !categories.some(({ id }) => cat.id === id))) {
          const computation = replacement.computation
          const needed = computation.kind === 'sum' ? [computation.statKey]
            : [computation.numeratorStatKey, computation.denominatorStatKey, ...(computation.additionalNumeratorStatKeys ?? [])]
          if (!needed.every((key) => periods.some((row) => Object.hasOwn(row.stats, key)))) continue
          const next = categories.map((cat) => cat.id === removed.id ? replacement : cat)
          if (!validateScoringTypeChange(sport, { categoryIds: next.map(({ id }) => id) }, scoring).ok) continue
          add({ kind: 'roto', key: removed.id + ':' + replacement.id, label: removed.label, replacement: replacement.label,
            categories: next.map(({ id }) => id), basis: currentBasis }, replayRotoCategories(periods, categories, next))
        }
      }
    } else {
      const rules = resolveLeagueScoringRules({ sport, settings: league.settings })
      if (!rules || rules.fantraxSoccer) continue
      // Additive categories can be replayed directly from the stats that counted toward the sealed matchup.
      for (const cat of rules.categories) {
        if (cat.key === 'te_premium' || cat.minForBonus != null || cat.tierStatKey || /_bonus|_range|_yds_pts/.test(cat.key)) continue
        const before = rules.overrides[cat.key] ?? cat.defaultPoints
        const delta = Math.max(.01, Math.round(Math.abs(before) * 10) / 100)
        if (!Number.isFinite(before) || before <= 0) continue
        for (const after of [before + delta, Math.max(0, before - delta)].map((value) => Math.round(value * 100) / 100)) {
          add({ kind: 'weight', key: cat.key, label: cat.label, before, after, basis: currentBasis },
            replayScoringWeight(games, after - before, (row, side) => {
              const stats = teamStats(row, side)
              return stats ? stats[cat.key] ?? 0 : undefined
            }))
        }
      }
      const archivedSettings = commissionerScoringForSeason(league.settings, season.season)
      const premiumChoices = positionPremiumChoices(sport, league.settings)
      if (premiumChoices.length && basis(league, 'weight', archivedSettings) === currentBasis) {
        const effects = await replayPositionPremiums(db, { id: league.id, sport, settings: archivedSettings },
          season, games, premiumChoices.map(({ premium }) => premium))
        premiumChoices.forEach(({ key, label, before, after }, index) => {
          add({ kind: 'position', key, label, before, after, basis: currentBasis }, effects[index] ?? null)
        })
      }
      if (['NFL', 'NCAAF'].includes(sport) && games.length >= 6) {
        const category = rules.categories.find(({ key }) => key === 'te_premium')
        const before = category ? rules.overrides.te_premium ?? category.defaultPoints : 0
        if (Number.isFinite(before) && before >= 0 && before < 1.5) {
          const tightEnds = await receptionsByTightEnds(db, league, season.season, games)
          add({ kind: 'weight', key: 'te_premium', label: 'TE reception bonus', before, after: before + .25, basis: currentBasis },
            replayScoringWeight(games, .25, (row, side) => tightEnds.get(row.week + ':' + (side === 'home' ? row.homeRosterId : row.awayRosterId))))
        }
      }
    }
    const targetSeason = latest.season > season.season && await canPrepare(db, latest) ? latest.season : latest.season + 1
    const fingerprint = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)
    const idFor = (rule: ReplayedRule) => fingerprint([league.id, targetSeason, rule])
    const decided = decidedParityIds(league.settings)
    const previouslyDecided = (rule: ReplayedRule) => decided.has(idFor(rule))
      || seasons.some(({ season: archived }) => decided.has(fingerprint([league.id, targetSeason, archived, rule])))
    const available = candidates.filter(({ rule }) => !previouslyDecided(rule)).sort((a, b) => (b.evidence.beforeSpread - b.evidence.afterSpread) - (a.evidence.beforeSpread - a.evidence.afterSpread)
      || b.evidence.weeks - a.evidence.weeks || a.rule.key.localeCompare(b.rule.key))
    const featured = available.slice(0, 6)
    const premiumOffer = available.find(({ rule }) => rule.kind === 'position')
    if (premiumOffer && !featured.includes(premiumOffer)) featured[featured.length - 1] = premiumOffer
    const choices = featured.map(({ rule, evidence }) => ({ id: idFor(rule), label: replayedRuleLabel(rule),
      beforeSpread: evidence.beforeSpread, afterSpread: evidence.afterSpread }))
    const best = requestedId ? available.find(({ rule }) => idFor(rule) === requestedId) : available[0]
    if (!best) continue
    const id = idFor(best.rule)
    const teams = await db.redraftRoster.findMany({ where: { seasonId: season.id, id: { in: [...new Set([...best.evidence.teams.map((team) => team.team),
      ...best.evidence.changedGames.flatMap((game) => [game.home, game.away])])] } },
      select: { id: true, teamName: true } })
    const names = new Map(teams.map((team) => [team.id, team.teamName]))
    return { id, targetSeason, evidenceSeason: season.season, rule: best.rule, label: replayedRuleLabel(best.rule), choices,
      ...best.evidence, changedGames: best.evidence.changedGames.map((game) => ({ ...game, homeName: names.get(game.home) ?? 'Home team', awayName: names.get(game.away) ?? 'Away team' })),
      teams: best.evidence.teams.map((row) => ({ ...row, name: names.get(row.team) || 'Team' })) }
  }
  return null
}
