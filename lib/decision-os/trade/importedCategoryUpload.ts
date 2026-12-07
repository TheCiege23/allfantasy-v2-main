import { z } from 'zod'
import { categoryComponentKeys, categoryRecord, readImportedCategoryRules } from './importedCategoryRules'

import { readImportedPlayoffRules } from './importedPlayoffRules'

const key = z.string().regex(/^[\w.+:/-]{1,100}$/)
const slot = z.string().regex(/^(?:[A-Z0-9+/]{1,12}|pitchingOuts)$/)
const count = z.number().int().min(0).max(50_000)
const period = z.number().int().min(1).max(100)
const team = z.object({ id: key, seed: z.number().int().min(1).max(32) }).strict()
const bracketMatchup = z.object({
  id: key,
  week: period,
  home: key.nullable(),
  away: key.nullable(),
  winner: z.enum(['HOME', 'AWAY', 'BYE', 'UNDECIDED']),
  next: key.nullable(),
  underway: z.boolean().optional(),
  partial: z.object({ completed: z.number().int().min(1).max(11), home: z.record(key, z.number().finite()),
    away: z.record(key, z.number().finite()) }).strict().optional(),
}).strict()

export const uploadedCategorySchema = z.object({
  leagueId: key,
  platform: z.enum(['yahoo', 'espn', 'fantrax']),
  season: z.number().int().min(2000).max(2100),
  asOf: z.string().datetime({ offset: true }),
  totals: z.record(key, z.record(key, z.number().finite().min(-10_000_000).max(10_000_000))).optional(),
  usage: z.record(key, z.record(slot, z.object({ played: count, max: count.min(1) }).strict())).optional(),
  calendar: z.array(z.object({ week: period, startDay: z.string().date(), endDay: z.string().date() }).strict()).min(1).max(100).optional(),
  lineup: z.object({
    mode: z.enum(['daily', 'weekly']),
    gamesPlayedCaps: z.record(slot, count.min(1)),
    seasonPitchingOuts: count.nullable(),
    minimum: z.object({ stat: z.enum(['outs', 'g_start']), count: count.min(1), categories: z.array(key).min(1).max(50) }).strict().optional(),
  }).strict().optional(),
  playoffRules: z.object({ reseed: z.boolean(), tiebreaker: z.literal('higher_seed') }).strict().optional(),
  bracket: z.object({
    currentWeek: period, reseed: z.boolean(),
    tiebreaker: z.enum(['higher_seed', 'regular_season_head_to_head']),
    rounds: z.array(z.object({ week: period, length: z.number().int().min(1).max(12) }).strict()).min(1).max(5),
    seeds: z.array(team).min(2).max(32),
    games: z.array(bracketMatchup).min(1).max(64),
  }).strict().optional(),
}).strict()
export type UploadedCategory = z.infer<typeof uploadedCategorySchema>
export type UploadLeague = { id: string; platform: string; season: number; sport: string; settings: unknown; starters: unknown }
type UploadTeam = { externalId: string; teamName: string }
const optionalUsageKeys = ['outs', 'g_start']

export function validateCategoryUpload(input: unknown, league: UploadLeague, teams: UploadTeam[], lineupSlots: string[], now: Date) {
  const parsed = uploadedCategorySchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return { error: 'Check ' + (first?.path.join('.') || 'the snapshot fields') + '. ' + (first?.message ?? '') }
  }
  const data = parsed.data
  if (data.leagueId !== league.id || data.platform !== league.platform || data.season !== league.season) {
    return { error: 'This snapshot is for a different league, platform or season.' }
  }
  const observed = Date.parse(data.asOf)
  if (observed > now.getTime() || now.getTime() - observed > 30 * 86_400_000) return { error: 'Use the timestamp from when you read the league data, within the past 30 days.' }
  const ids = new Set(teams.map(({ externalId }) => externalId))
  if (ids.size < 2 || ids.size !== teams.length) return { error: 'Refresh the league’s team list and try again.' }
  const mode = readImportedCategoryRules(league).value
  if (data.playoffRules && !readImportedPlayoffRules(league, [...ids], null, data.playoffRules).value?.usesConfirmedEspnRules) {
    return { error: 'These ESPN playoff rules conflict with the import or the host has no missing rules this review can use.' }
  }
  if (!mode && (!data.playoffRules || data.totals || data.usage || data.lineup || data.bracket || data.calendar)) {
    return { error: 'Refresh the league to import its scoring categories first.' }
  }
  const fullField = (values: Record<string, unknown>) => Object.keys(values).length === ids.size && Object.keys(values).every((id) => ids.has(id))
  if (data.calendar && data.calendar.some((row, index) => row.startDay > row.endDay ||
    (index > 0 && (row.startDay <= data.calendar![index - 1]!.endDay || row.week <= data.calendar![index - 1]!.week)))) {
    return { error: 'List the host periods in order, with distinct dates and no overlap.' }
  }
  if (!data.totals && !data.usage && !data.lineup && !data.bracket && !data.calendar && !data.playoffRules) return { error: 'Add totals, usage, lineup rules or the championship bracket.' }
  if (!mode) return { data }
  if ((data.totals || data.usage) && mode.mode !== 'roto') return { error: 'Season totals and cap usage apply to a rotisserie league.' }
  if (data.totals) {
    if (!fullField(data.totals)) return { error: 'Include one totals row for every team listed in the template.' }
    const categories = [...new Set(mode.categories.flatMap(categoryComponentKeys))]
    const allowed = new Set([...categories, ...optionalUsageKeys])
    for (const [id, stats] of Object.entries(data.totals)) {
      if (Object.keys(stats).some((stat) => !allowed.has(stat))) return { error: 'Use the stat keys listed in the league template.' }
      const missing = categories.filter((stat) => stats[stat] === undefined)
      if (missing.length) return { error: (teams.find((team) => team.externalId === id)?.teamName ?? id) + ' is missing ' + missing.join(', ') + '.' }
    }
  }
  const normalizedSlots = new Set(lineupSlots)
  if (data.usage && (!fullField(data.usage) || Object.values(data.usage).some((usage) =>
    !Object.keys(usage).length || Object.keys(usage).some((key) => key !== 'pitchingOuts' && !normalizedSlots.has(key))))) {
    return { error: 'Include cap usage for every team and use only starter slots listed in the template.' }
  }
  if (data.lineup && (Object.keys(data.lineup.gamesPlayedCaps).some((key) => !normalizedSlots.has(key)) ||
    (data.lineup.seasonPitchingOuts != null && (league.sport !== 'MLB' || mode.mode !== 'roto')) ||
    (data.lineup.mode === 'weekly' && (Object.keys(data.lineup.gamesPlayedCaps).length || data.lineup.seasonPitchingOuts)))) {
    return { error: 'These lineup usage limits do not match the league’s sport, starter slots or lineup mode.' }
  }
  const minimum = data.lineup?.minimum
  if (minimum && (mode.mode !== 'roto' || (minimum.stat === 'outs' ? league.sport !== 'MLB' : league.sport !== 'NHL') ||
    minimum.categories.some((id) => !mode.categories.some((category) => category.id === id)))) {
    return { error: 'Choose the scored categories affected by your league’s season appearance minimum.' }
  }
  if (data.bracket) {
    const { currentWeek, seeds, rounds, games } = data.bracket
    const roundIds = new Set(rounds.map(({ week }) => week))
    const teamIds = new Set(seeds.map(({ id }) => id))
    const gameIds = new Set(games.map(({ id }) => id))
    const components = new Set(mode.categories.flatMap(categoryComponentKeys))
    const roundLengths = new Map(rounds.map(({ week, length }) => [week, length]))
    if (mode.mode === 'roto' || !roundIds.has(currentWeek) || rounds.length !== Math.ceil(Math.log2(seeds.length)) ||
      rounds.some((round, index) => index > 0 && round.week <= rounds[index - 1]!.week) || teamIds.size !== seeds.length ||
      seeds.some(({ id, seed }) => !ids.has(id) || seed > seeds.length) || new Set(seeds.map(({ seed }) => seed)).size !== seeds.length ||
      gameIds.size !== games.length || games.some((game) => !roundIds.has(game.week) ||
        [game.home, game.away].some((id) => id != null && !teamIds.has(id)) ||
        (game.next != null && !gameIds.has(game.next)) || (game.home != null && game.home === game.away) ||
        (game.winner === 'HOME' && game.home == null) || (game.winner === 'AWAY' && game.away == null) ||
        (game.winner === 'BYE' && (game.home == null || game.away != null)) ||
        (game.partial && (game.winner !== 'UNDECIDED' || !game.home || !game.away || game.week !== currentWeek ||
          game.partial.completed >= (roundLengths.get(game.week) ?? 0) || [game.partial.home, game.partial.away].some((side) =>
            [...components].some((key) => side[key] === undefined) || Object.keys(side).some((key) => !components.has(key) && !optionalUsageKeys.includes(key))))))) {
      return { error: 'Check the playoff field, unique seeds, actual round periods, winners and links between games.' }
    }
  }
  return { data }
}

export function categoryUploadTemplate(league: UploadLeague, teams: UploadTeam[], slots: string[], now: Date) {
  if (!['yahoo', 'espn', 'fantrax'].includes(league.platform)) return null
  const rules = readImportedCategoryRules(league).value
  const playoff = league.platform === 'espn' ? readImportedPlayoffRules(league, teams.map(({ externalId }) => externalId)).value : null
  const canConfirmPlayoffRules = Boolean(playoff?.bracketGap && playoff.observedRoundLengths)
  if (!rules && !canConfirmPlayoffRules) return null
  const fields = new Set(rules?.categories.flatMap(categoryComponentKeys))
  const fantrax = categoryRecord(categoryRecord(league.settings).fantrax_settings)
  const source = categoryRecord(categoryRecord(fantrax.categoryRulesSummary).minimum)
  if (rules?.mode === 'roto' && source.stat === 'g_start') fields.add('g_start')
  return { format: rules?.mode ?? 'points', teams, slots: [...new Set(slots)], statFields: [...fields], canConfirmPlayoffRules,
    snapshot: { leagueId: league.id, platform: league.platform, season: league.season, asOf: now.toISOString() } }
}
